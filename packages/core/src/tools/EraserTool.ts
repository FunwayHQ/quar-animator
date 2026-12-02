/**
 * Eraser Tool for Quar Animator
 *
 * Stroke mode: accumulates a freehand stroke, then takes it out of every
 * visible, unlocked shape it reaches. A filled shape loses the area under
 * it, keeping its own curves elsewhere (the cut edge refitted as curves); a
 * line (an open path, or a shape drawn by its stroke alone) is cut where the
 * trail crosses it, its pieces open and on the curve it was (T7.3, D19).
 * Point mode: deletes individual path points that the eraser touches.
 * Supports undo via onTransformStart.
 */

import type {
  CanvasPointerEvent,
  EllipseNode,
  Matrix3,
  Node,
  PathNode,
  PathPoint,
  PolygonNode,
  RectangleNode,
  Vector2,
} from '@quar/types';
import { BaseTool, type ErasedLayer, type ToolContext } from './BaseTool';
import { vec2, mat3 } from '../math';
import { applyCornerRadius, createEllipsePath, getPathLength } from '../path/pathUtils';
import { generateBrushOutline, cornerPoint } from '../path/brushOutline';
import { strokeForOpening, transformContour } from '../path/pathEditing';
import { getShapeOutlinePoints } from '../path/shapeToPath';
import {
  closedRing,
  curvedContours,
  rangesOutside,
  subContour,
  trackContour,
  type CutSource,
  type TrackedContour,
} from '../path/curveCut';
import { paintOf } from '../selection/shapeHit';
import { getNodeLocalBounds, transformBoundsToWorld } from '../selection/localBounds';
import {
  fillRuleOf,
  nodeWorldRings,
  performBoolean,
  polygonToContours,
  ringsToPolygon,
} from '../boolean/booleanOps';
import type { MultiPolygon, Polygon, Ring } from 'polygon-clipping';

// ============================================================================
// Types
// ============================================================================

export type EraserMode = 'stroke' | 'point';

export interface EraserToolOptions {
  /** Eraser size in pixels (default: 10) */
  size: number;
  /** Eraser mode: 'stroke' boolean-subtracts, 'point' deletes individual points */
  mode: EraserMode;
}

// ============================================================================
// EraserTool Class
// ============================================================================

export class EraserTool extends BaseTool {
  readonly type = 'eraser' as const;
  readonly cursor = 'crosshair';

  private options: EraserToolOptions = {
    size: 10,
    mode: 'stroke',
  };

  private undoPushed: boolean = false;

  /** Accumulated world-space positions for the stroke outline (stroke mode) */
  private strokePoints: Vector2[] = [];

  /** Minimum distance between samples (in screen pixels) */
  private static MIN_POINT_DIST = 2;

  /**
   * How closely a cut follows curves, on the page: half a screen pixel, and
   * never coarser than a unit (D27). What's cut is kept as the layer's
   * outline, so it's cut as finely as the screen shows it, or finer.
   */
  private cutTolerance(): number {
    return Math.min(1, this.screenPx(0.5));
  }

  constructor(context: ToolContext) {
    super(context);
  }

  // --------------------------------------------------------------------------
  // Options
  // --------------------------------------------------------------------------

  getOptions(): Readonly<EraserToolOptions> {
    return { ...this.options };
  }

  setOptions(options: Partial<EraserToolOptions>): void {
    this.options = { ...this.options, ...options };
  }

  setSize(size: number): void {
    this.options.size = Math.max(1, Math.min(100, size));
  }

  setMode(mode: EraserMode): void {
    this.options.mode = mode;
  }

  // --------------------------------------------------------------------------
  // Pointer Events
  // --------------------------------------------------------------------------

  onPointerDown(event: CanvasPointerEvent): void {
    if (event.button !== 0) return;

    this.undoPushed = false;
    this.state.isDragging = true;

    if (this.options.mode === 'stroke') {
      this.strokePoints = [{ ...event.worldPosition }];
    } else {
      this.erasePoints(event.worldPosition, this.screenPx(this.options.size));
    }
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.state.isDragging) return;

    if (this.options.mode === 'stroke') {
      const minDist = this.screenPx(Math.max(EraserTool.MIN_POINT_DIST, this.options.size * 0.1));
      const last = this.strokePoints[this.strokePoints.length - 1]!;
      if (vec2.distance(last, event.worldPosition) >= minDist) {
        this.strokePoints.push({ ...event.worldPosition });
      }
    } else {
      this.erasePoints(event.worldPosition, this.screenPx(this.options.size));
    }
  }

  onPointerUp(_event: CanvasPointerEvent): void {
    if (!this.state.isDragging) return;

    if (this.options.mode === 'stroke') {
      this.finalizeStrokeErase();
    }

    this.strokePoints = [];
    this.undoPushed = false;
    this.resetState();
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.cancel();
    } else if (event.key === '[') {
      this.setSize(this.options.size - 5);
    } else if (event.key === ']') {
      this.setSize(this.options.size + 5);
    }
  }

  // --------------------------------------------------------------------------
  // Preview
  // --------------------------------------------------------------------------

  getPreviewNode(): PathNode | null {
    if (
      this.options.mode !== 'stroke' ||
      !this.state.isDragging ||
      this.strokePoints.length === 0
    ) {
      return null;
    }

    const outline = this.generateEraserOutline();
    if (!outline || outline.length < 3) return null;

    return {
      id: '__eraser-preview__',
      name: 'Eraser Preview',
      type: 'path',
      parent: null,
      children: [],
      transform: {
        position: { x: 0, y: 0 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        anchor: { x: 0, y: 0 },
        skew: { x: 0, y: 0 },
      },
      visible: true,
      locked: false,
      opacity: 0.3,
      blendMode: 'normal',
      points: outline,
      closed: true,
      fills: [{ type: 'solid', color: { r: 255, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
      strokes: [],
    };
  }

  // --------------------------------------------------------------------------
  // Stroke Erase Logic (Boolean Subtraction)
  // --------------------------------------------------------------------------

  /**
   * Push undo once per erase gesture (on first actual mutation).
   */
  private ensureUndo(): void {
    if (!this.undoPushed) {
      this.context.onTransformStart?.();
      this.undoPushed = true;
    }
  }

  /**
   * Generate a closed outline from the accumulated stroke points.
   * For single-click (< 2 points), creates a circle fallback.
   */
  private generateEraserOutline(): PathPoint[] | null {
    const eraserRadius = this.screenPx(this.options.size);

    if (this.strokePoints.length < 2) {
      // Single-click: a circle, so its notch is round (D19)
      const center = this.strokePoints[0];
      if (!center) return null;
      return createEllipsePath(center.x, center.y, eraserRadius, eraserRadius);
    }

    // Convert Vector2[] → corner PathPoint[] (spine)
    const spine = this.strokePoints.map((p) => cornerPoint(p));

    // Build uniform widths array: diameter (generateBrushOutline halves internally)
    const diameter = 2 * eraserRadius;
    const widths = Array(spine.length).fill(diameter) as number[];

    return generateBrushOutline(spine, widths);
  }

  /**
   * Finalize the stroke-mode erase: the trail's outline, taken out of every
   * shape it reaches.
   */
  private finalizeStrokeErase(): void {
    const outline = this.generateEraserOutline();
    if (!outline || outline.length < 3) return;

    // The trail on the page, each vertex where on its outline it is
    const tolerance = this.cutTolerance();
    const trailContour = trackContour(outline, true, mat3.identity(), tolerance);
    if (trailContour.ring.length < 3) return;
    const trail: MultiPolygon = [[closedRing(trailContour)]];
    const trailBox = ringBox(trailContour.ring);

    // Collect candidate nodes (don't modify during traversal)
    const candidates: Array<{
      node: ErasableNode;
      parentId: string | null;
    }> = [];

    this.context.sceneGraph.traverseVisible((node) => {
      // Skip unsupported types
      if (
        node.type !== 'path' &&
        node.type !== 'rectangle' &&
        node.type !== 'ellipse' &&
        node.type !== 'polygon'
      ) {
        return; // continue traversal
      }

      // Skip locked nodes
      if (node.locked) return;

      candidates.push({ node, parentId: node.parent });
    });

    // Process each candidate
    const cuts: ErasedLayer[] = [];
    const removedIds = new Set<string>();

    for (const { node, parentId } of candidates) {
      const left = this.eraseFrom(node, trail, trailContour, trailBox);
      if (left === null) continue;
      this.ensureUndo();
      // The largest piece stays this layer; each other one is a copy of it
      const [first, ...rest] = left;
      if (!first) {
        removedIds.add(node.id);
        continue;
      }

      // Where the node sits among its siblings now: shapes this stroke already
      // erased or replaced have shifted it since the candidates were collected
      const siblingIds = parentId
        ? (this.context.sceneGraph.getNode(parentId)?.children ?? [])
        : this.context.sceneGraph.getRootNodes().map((n) => n.id);
      const index = siblingIds.indexOf(node.id);

      // The layer stays in its place, the copies just above it (as the
      // pieces of a path cut at a point are)
      this.context.sceneGraph.removeNode(node.id);
      this.context.sceneGraph.addNode(first, parentId ?? undefined);
      if (index >= 0) this.context.sceneGraph.moveNode(node.id, parentId, index);
      const copies = rest.map((piece, k) => {
        const copy = { ...piece, id: this.context.generateId(), name: `${node.name} ${k + 2}` };
        this.context.sceneGraph.addNode(copy, parentId ?? undefined);
        if (index >= 0) this.context.sceneGraph.moveNode(copy.id, parentId, index + 1 + k);
        return copy.id;
      });
      cuts.push({ id: node.id, copies });
    }

    if (cuts.length > 0) this.context.onErase?.(cuts);
    // Layers erased whole go with their animation
    this.removeLayers([...removedIds]);

    // Update selection: a cut layer stays picked with its pieces; erased ones go
    if (cuts.length > 0 || removedIds.size > 0) {
      const selectedIds = this.context.getSelectedIds();
      const copiesOf = new Map(cuts.map((cut) => [cut.id, cut.copies]));
      const newSelection = [...selectedIds]
        .filter((id) => !removedIds.has(id))
        .flatMap((id) => [id, ...(copiesOf.get(id) ?? [])]);
      const changed =
        newSelection.length !== selectedIds.size || newSelection.some((id) => !selectedIds.has(id));
      if (changed) this.context.setSelectedIds(newSelection);
    }
  }

  /**
   * What's left of a layer once the trail is taken out of it: the layers it
   * becomes, largest first (none: erased whole), or null when the trail
   * doesn't change it.
   */
  private eraseFrom(
    node: ErasableNode,
    trail: MultiPolygon,
    trailContour: TrackedContour,
    trailBox: Box
  ): PathNode[] | null {
    const worldMatrix = this.context.sceneGraph.getWorldTransform(node.id);
    // Quick rejection by its box
    const outline = outlineOf(node, worldMatrix);
    if (outline.box && !boxesMeet(outline.box, trailBox)) return null;
    const toLocal = mat3.invert(worldMatrix);
    if (!toLocal) return null;
    return isLine(node)
      ? this.cutLine(node, worldMatrix, trail)
      : this.cutFill(node, worldMatrix, toLocal, outline, trail, trailContour, trailBox);
  }

  /**
   * A filled shape: the area under the trail taken out. What's left keeps
   * the shape's own curves where it runs along them, and the trail's edge
   * as a few smooth curves (D19).
   */
  private cutFill(
    node: ErasableNode,
    worldMatrix: Matrix3,
    toLocal: Matrix3,
    outline: ShapeOutline,
    trail: MultiPolygon,
    trailContour: TrackedContour,
    trailBox: Box
  ): PathNode[] | null {
    const tolerance = this.cutTolerance();
    // Then by the trail touching its outline: a trail in its hole or past a
    // curve inside its box leaves it alone, without the cost of a cut (both
    // kept while the shape stays the same)
    const rings = ringsOf(node, outline, tolerance / matrixScale(worldMatrix));
    if (!rings) return null;
    const fillRule = fillRuleOf(node);
    if (!trailTouches(rings, fillRule, trail, trailBox)) return null;
    const shape = contoursOf(node);
    if (!shape || !shape.closed) return null;

    // Its contours on the page, each vertex where on its curves it is
    const tracked = shape.contours.map(({ points }) =>
      trackContour(points, true, worldMatrix, tolerance)
    );
    const shapePoly = ringsToPolygon(tracked.map(closedRing), fillRule);

    let result: MultiPolygon;
    try {
      result = performBoolean(shapePoly, trail, 'subtract');
    } catch {
      return null; // polygon-clipping can throw on degenerate input
    }
    if (!result || result.length === 0 || polygonToContours(result).length === 0) return [];
    // The result the same as the shape (a trail that only grazed it): no
    // change. One pass over both, point by point
    if (sameContours(polygonToContours(shapePoly), polygonToContours(result))) return null;

    // A brush stroke keeps what was erased, in its own space, to take it out
    // again when its Width or Profile redraws it
    const erased = trail.map((polygon) =>
      polygon.map((ring) => ring.map(([x, y]) => mat3.transformPoint(toLocal, { x, y })))
    );
    // Back into the layer's own space, so it stays itself (its id, transform,
    // look and animation), only its outline erased
    const sources: CutSource[] = [
      ...tracked.map((contour) => ({ contour, toLayer: null })),
      // A dragged trail's outline is a polyline: its edge is refitted as
      // curves. A click's circle is curves already
      {
        contour: trailContour,
        toLayer: toLocal,
        refit: !trailContour.points.some((point) => point.handleIn || point.handleOut),
      },
    ];
    return erasedPieces(shapePoly, result)
      .map((polygons) => curvedContours(polygons, sources, toLocal, tolerance))
      .filter((piece) => piece.length > 0)
      .map((piece) => erasedLayer(node, piece, { erased }));
  }

  /**
   * A line (an open path, or a shape drawn by its stroke alone): cut where
   * the trail covers it, the stroke left on the pieces outside it, each the
   * curve it was, open. Contours the trail misses stay as they are: closed
   * ones together as one layer.
   */
  private cutLine(
    node: ErasableNode,
    worldMatrix: Matrix3,
    trail: MultiPolygon
  ): PathNode[] | null {
    const shape = contoursOf(node);
    if (!shape) return null;
    const tolerance = this.cutTolerance();
    const open: PathPoint[][] = [];
    const untouchedClosed: PathPoint[][] = [];
    let touched = false;
    for (const { points, original } of shape.contours) {
      const ranges = rangesOutside(
        trackContour(points, shape.closed, worldMatrix, tolerance),
        trail
      );
      if (ranges === null) {
        (shape.closed ? untouchedClosed : open).push(original);
        continue;
      }
      touched = true;
      for (const [from, to] of ranges) {
        const piece = subContour(points, from, to);
        // A speck left between two cuts goes
        if (getPathLength(transformContour(piece, worldMatrix), false) >= 2 * tolerance) {
          open.push(piece);
        }
      }
    }
    if (!touched) return null;
    const layers = [
      ...open.map((contour) => ({ contours: [contour], closed: false })),
      ...(untouchedClosed.length > 0 ? [{ contours: untouchedClosed, closed: true }] : []),
    ];
    const length = ({ contours, closed }: { contours: PathPoint[][]; closed: boolean }) =>
      contours.reduce((sum, contour) => sum + getPathLength(contour, closed), 0);
    return layers
      .sort((a, b) => length(b) - length(a))
      .map(({ contours, closed }) => erasedLayer(node, contours, { closed }));
  }

  // --------------------------------------------------------------------------
  // Point Erase Logic
  // --------------------------------------------------------------------------

  /**
   * Point eraser mode: delete individual points from path nodes (their main
   * contour), opening a closed one. Uses world transforms for correct point
   * positioning. The app is told which points went, as Direct Selection's
   * Delete tells it, so their keyframes go and the others' follow their points.
   */
  private erasePoints(worldPos: Vector2, radius: number): void {
    const pathsToUpdate: Map<string, PathNode> = new Map();
    const pathsToRemove: string[] = [];
    const pointsDeleted = new Map<
      string,
      { before: PathNode; indices: number[]; opensAt: number | null }
    >();

    // traverseVisible skips hidden nodes (and their subtrees); the locked guard
    // mirrors stroke-mode erasing so point mode also leaves locked/hidden paths
    // untouched.
    this.context.sceneGraph.traverseVisible((node) => {
      if (node.type !== 'path') return;
      if (node.locked) return;

      const pathNode = node;
      const worldMatrix = this.context.sceneGraph.getWorldTransform(node.id);

      // Check each point in the path
      const pointsToKeep: number[] = [];
      for (let i = 0; i < pathNode.points.length; i++) {
        const point = pathNode.points[i]!;
        const worldPoint = mat3.transformPoint(worldMatrix, point.position);
        const distance = vec2.distance(worldPoint, worldPos);
        if (distance > radius) {
          pointsToKeep.push(i);
        }
      }

      if (pointsToKeep.length < pathNode.points.length) {
        if (pointsToKeep.length < 2) {
          pathsToRemove.push(pathNode.id);
        } else {
          // A closed path opens where the points went: it starts with the
          // first point kept after them (erase C from A-B-C-D: D-A-B)
          const opensAt = pathNode.closed ? firstAfterGap(pointsToKeep) : 0;
          const order = [...pointsToKeep.slice(opensAt), ...pointsToKeep.slice(0, opensAt)];
          pathsToUpdate.set(pathNode.id, {
            ...pathNode,
            points: order.map((i) => pathNode.points[i]!),
            closed: false,
            ...(pathNode.closed ? strokeForOpening(pathNode, this.context.defaultStroke) : {}),
          });
          const kept = new Set(pointsToKeep);
          pointsDeleted.set(pathNode.id, {
            before: structuredClone(pathNode),
            indices: pathNode.points.map((_point, i) => i).filter((i) => !kept.has(i)),
            opensAt: pathNode.closed ? opensAt : null,
          });
        }
      }
    });

    if (pathsToRemove.length > 0 || pathsToUpdate.size > 0) {
      this.ensureUndo();
    }

    this.removeLayers([...pathsToRemove]);

    for (const [nodeId, updatedNode] of pathsToUpdate) {
      this.context.sceneGraph.updateNode(nodeId, {
        points: updatedNode.points,
        closed: updatedNode.closed,
        strokes: updatedNode.strokes,
      });
      const deleted = pointsDeleted.get(nodeId);
      if (deleted) {
        // The app hears of each step, so keyframes follow the points: the
        // points deleted, then the path (as it was then) opened
        this.context.onPathPointsChange?.(nodeId, deleted.before, {
          kind: 'delete',
          indices: deleted.indices,
        });
        if (deleted.opensAt !== null) {
          const removed = new Set(deleted.indices);
          const shortened: PathNode = {
            ...deleted.before,
            points: deleted.before.points.filter((_point, i) => !removed.has(i)),
          };
          this.context.onPathPointsChange?.(nodeId, shortened, {
            kind: 'open',
            at: deleted.opensAt,
          });
        }
      }
    }

    // Clear selection if any erased nodes were affected
    const selectedIds = this.context.getSelectedIds();
    const newSelection = [...selectedIds].filter((id) => !pathsToRemove.includes(id));
    if (newSelection.length !== selectedIds.size) {
      this.context.setSelectedIds(newSelection);
    }
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  onDeactivate(): void {
    if (this.state.isDragging) {
      this.strokePoints = [];
      this.undoPushed = false;
      this.resetState();
    }
  }

  /**
   * Escape mid-stroke: a stroke erases nothing (it cuts on release); points
   * already erased come back, with their keyframes, by the app's revert.
   */
  cancel(): boolean {
    if (!this.state.isDragging) return false;
    if (this.undoPushed) this.context.revertChange?.();
    this.onDeactivate();
    return true;
  }
}

// ============================================================================
// Cut Layers
// ============================================================================

type ErasableNode = PathNode | RectangleNode | EllipseNode | PolygonNode;

/**
 * Whether the Eraser cuts a layer as a line: an open path, or a shape drawn
 * by its stroke alone (no fill drawn). A brush stroke is a filled outline.
 */
function isLine(node: ErasableNode): boolean {
  if (node.type === 'path' && node.brushData) return false;
  if (node.type === 'path' && !node.closed) return true;
  const { fills, reach } = paintOf(node);
  return !fills && reach > 0;
}

/**
 * A layer's contours in its own space, as it's drawn (rounded corners made
 * curves), each with the contour as the layer holds it; and whether they're
 * closed. A shape's are the path Convert to Path makes of it.
 */
function contoursOf(
  node: ErasableNode
): { contours: Array<{ points: PathPoint[]; original: PathPoint[] }>; closed: boolean } | null {
  const shape = node.type === 'path' ? node : getShapeOutlinePoints(node);
  if (!shape || shape.points.length < 2) return null;
  const { closed } = shape;
  const contours = [shape.points, ...(shape.subpaths ?? [])]
    .filter((contour) => contour.length >= 2)
    .map((original) => ({ points: applyCornerRadius(original, closed), original }));
  return contours.length > 0 ? { contours, closed } : null;
}

/** A ring's box. */
function ringBox(ring: Ring): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * What's left of a shape, as the layers it makes: a shape of one part the
 * stroke cuts into several becomes one layer for each, largest first; any
 * other shape (one already of several parts, say a word in outlines) stays
 * one layer.
 */
function erasedPieces(shape: MultiPolygon, left: MultiPolygon): MultiPolygon[] {
  if (left.length < 2) return [left];
  let parts: number;
  try {
    parts = performBoolean(shape, [], 'union').length;
  } catch {
    parts = shape.length;
  }
  if (parts !== 1) return [left];
  return [...left].sort((a, b) => polygonArea(b) - polygonArea(a)).map((polygon) => [polygon]);
}

/** A polygon's area: its outline's, less its holes'. */
function polygonArea([outline, ...holes]: Polygon): number {
  const ringArea = (ring: Ring) => {
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      sum += (ring[j]![0] + ring[i]![0]) * (ring[j]![1] - ring[i]![1]);
    }
    return Math.abs(sum) / 2;
  };
  return outline ? holes.reduce((area, hole) => area - ringArea(hole), ringArea(outline)) : 0;
}

/**
 * The layer a shape becomes once erased: the same layer — its id, name,
 * place, transform, look, effects and binding — as a path of `contours`
 * (in its own space). A brush stroke also keeps its painted line, Width and
 * Profile, with what was `erased` noted to take out again when it's redrawn.
 * A filled shape's (`cut.erased` given) are closed, apart and nested, so
 * holes go by even-odd; a line's are open pieces, or the closed contours it
 * kept, by their own rule.
 */
function erasedLayer(
  node: ErasableNode,
  contours: PathPoint[][],
  cut: { erased: Vector2[][][] } | { closed: boolean }
): PathNode {
  const [points, ...subpaths] = contours;
  const filled = 'erased' in cut;
  const outline = {
    points: points ?? [],
    subpaths: subpaths.length > 0 ? subpaths : undefined,
    closed: filled ? true : cut.closed,
  };
  const evenOdd = filled && outline.subpaths !== undefined;
  if (node.type === 'path') {
    const path = structuredClone(node);
    return {
      ...path,
      ...outline,
      fillRule: evenOdd ? 'evenodd' : path.fillRule,
      ...(path.brushData && filled
        ? {
            brushData: {
              ...path.brushData,
              erased: [...(path.brushData.erased ?? []), ...cut.erased],
            },
          }
        : {}),
    };
  }
  return {
    id: node.id,
    name: node.name,
    type: 'path',
    parent: node.parent,
    children: [],
    transform: structuredClone(node.transform),
    visible: node.visible,
    locked: node.locked,
    opacity: node.opacity,
    blendMode: node.blendMode ?? 'normal',
    ...(node.effects ? { effects: structuredClone(node.effects) } : {}),
    ...(node.exports ? { exports: structuredClone(node.exports) } : {}),
    ...(node.skinData ? { skinData: structuredClone(node.skinData) } : {}),
    ...outline,
    fillRule: evenOdd ? 'evenodd' : undefined,
    fills: structuredClone(node.fills),
    strokes: structuredClone(node.strokes),
  };
}

/**
 * Where a closed contour's kept points (ascending indices) start once it
 * opens at the points erased: after the first gap, going round from the
 * start (the last kept to the first, when the gap is at the end).
 */
function firstAfterGap(kept: number[]): number {
  for (let i = 1; i < kept.length; i++) {
    if (kept[i]! !== kept[i - 1]! + 1) return i;
  }
  return 0;
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/**
 * What the Eraser works out about a shape (its box on the page, and its
 * outline there), kept while its geometry and its place stay the same. The
 * scene graph changes nodes in place, but an edit always hands a shape new
 * point arrays or sizes, so those (by reference) and the world matrix tell
 * whether the shape is as it was.
 */
interface ShapeOutline {
  geometry: unknown[];
  matrix: Matrix3;
  box: Box | null;
  rings?: Ring[] | null;
  /** The tolerance the rings were tessellated with, in the shape's own units. */
  ringsTolerance?: number;
}

const outlines = new WeakMap<Node, ShapeOutline>();

/** The fields a shape's outline is made from. */
function geometryOf(node: Node): unknown[] {
  switch (node.type) {
    case 'path':
      return [node.points, node.subpaths, node.closed, node.fillRule];
    case 'rectangle':
      return [
        node.width,
        node.height,
        node.cornerRadius,
        node.transform.anchor.x,
        node.transform.anchor.y,
      ];
    case 'ellipse':
      return [node.radiusX, node.radiusY];
    case 'polygon':
      return [node.radius, node.sides, node.innerRadius];
    default:
      return [node];
  }
}

function outlineOf(node: Node, matrix: Matrix3): ShapeOutline {
  const geometry = geometryOf(node);
  const known = outlines.get(node);
  if (
    known &&
    known.geometry.every((value, i) => value === geometry[i]) &&
    known.matrix.a === matrix.a &&
    known.matrix.b === matrix.b &&
    known.matrix.c === matrix.c &&
    known.matrix.d === matrix.d &&
    known.matrix.tx === matrix.tx &&
    known.matrix.ty === matrix.ty
  ) {
    return known;
  }
  // Its curves and every contour, as the selection measures it
  const local = getNodeLocalBounds(node);
  const world = local ? transformBoundsToWorld(local, matrix) : null;
  const entry: ShapeOutline = {
    geometry,
    matrix: { ...matrix },
    box: world
      ? { minX: world.x, minY: world.y, maxX: world.x + world.width, maxY: world.y + world.height }
      : null,
  };
  outlines.set(node, entry);
  return entry;
}

/** Its contours on the page, its curves within `tolerance` of its own units. */
function ringsOf(node: Node, outline: ShapeOutline, tolerance: number): Ring[] | null {
  if (outline.rings === undefined || outline.ringsTolerance !== tolerance) {
    outline.rings = nodeWorldRings(node, outline.matrix, tolerance);
    outline.ringsTolerance = tolerance;
  }
  return outline.rings;
}

/** How much a matrix scales lengths, on average (1 for one that flattens). */
function matrixScale(m: Matrix3): number {
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  return scale > 1e-9 && Number.isFinite(scale) ? scale : 1;
}

function boxesMeet(a: Box, b: Box): boolean {
  return !(b.maxX < a.minX || b.minX > a.maxX || b.maxY < a.minY || b.minY > a.maxY);
}

/**
 * Whether the eraser's trail reaches a shape (its contours, filled by its
 * rule): an edge of one crosses or touches an edge of the other, or one lies
 * inside the other. Edges outside the trail's box are passed over, so a big
 * shape the trail misses costs a pass over its points rather than a cut.
 */
function trailTouches(
  rings: Ring[],
  fillRule: 'nonzero' | 'evenodd',
  trail: MultiPolygon,
  trailBox: Box
): boolean {
  const trailEdges: Array<[number, number, number, number]> = [];
  for (const polygon of trail) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i]!;
        const [bx, by] = ring[(i + 1) % ring.length]!;
        trailEdges.push([ax, ay, bx, by]);
      }
    }
  }
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[(i + 1) % ring.length]!;
      if (
        Math.max(ax, bx) < trailBox.minX ||
        Math.min(ax, bx) > trailBox.maxX ||
        Math.max(ay, by) < trailBox.minY ||
        Math.min(ay, by) > trailBox.maxY
      ) {
        continue;
      }
      for (const [cx, cy, dx, dy] of trailEdges) {
        if (segmentsMeet(ax, ay, bx, by, cx, cy, dx, dy)) return true;
      }
    }
  }
  // No edges meet: the trail lies wholly in the shape's fill or out of it,
  // and each of the shape's contours wholly inside the trail or out of it
  const trailPoint = trail[0]?.[0]?.[0];
  if (trailPoint) {
    const winding = windingNumber(trailPoint, rings);
    if (fillRule === 'evenodd' ? winding % 2 !== 0 : winding !== 0) return true;
  }
  return rings.some((ring) => {
    const point = ring[0];
    return point !== undefined && insideMultiPolygon(point, trail);
  });
}

/** How many times the rings wind round a point (counter-clockwise counting up). */
function windingNumber(point: [number, number], rings: Ring[]): number {
  const [x, y] = point;
  let winding = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[(i + 1) % ring.length]!;
      const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
      if (ay <= y) {
        if (by > y && side > 0) winding++;
      } else if (by <= y && side < 0) {
        winding--;
      }
    }
  }
  return winding;
}

function orientation(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  return Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
}

function onSegment(ax: number, ay: number, bx: number, by: number, px: number, py: number) {
  return (
    Math.min(ax, bx) <= px &&
    px <= Math.max(ax, bx) &&
    Math.min(ay, by) <= py &&
    py <= Math.max(ay, by)
  );
}

/** Whether segments AB and CD cross or touch. */
function segmentsMeet(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const o1 = orientation(ax, ay, bx, by, cx, cy);
  const o2 = orientation(ax, ay, bx, by, dx, dy);
  const o3 = orientation(cx, cy, dx, dy, ax, ay);
  const o4 = orientation(cx, cy, dx, dy, bx, by);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) ||
    (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) ||
    (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) ||
    (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by))
  );
}

/** Even-odd over every ring: holes are rings inside their polygon's outer one. */
function insideMultiPolygon(point: [number, number], polygons: MultiPolygon): boolean {
  const [x, y] = point;
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]!;
        const [xj, yj] = ring[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
  }
  return inside;
}

/** Whether two sets of contours have the same points, in order, within 0.01. */
function sameContours(a: PathPoint[][], b: PathPoint[][]): boolean {
  const flatA = a.flat();
  const flatB = b.flat();
  if (flatA.length !== flatB.length) return false;
  for (let i = 0; i < flatA.length; i++) {
    const p = flatA[i]!.position;
    const q = flatB[i]!.position;
    if (Math.abs(p.x - q.x) > 0.01 || Math.abs(p.y - q.y) > 0.01) return false;
  }
  return true;
}
