/**
 * Pen Tool for Quar Animator
 * Creates custom bezier paths by clicking and dragging
 */

import type { CanvasPointerEvent, Node, PathNode, PathPoint, Vector2 } from '@quar/types';
import { BaseTool, type ToolContext } from './BaseTool';
import { isSpaceKey } from './DragCreateTool';
import { editablePoints } from '../path/vertexSource';
import { createDefaultTransform, isEffectivelyLocked } from '../SceneGraph';
import { vec2, mat3 } from '../math';
import {
  convertPointType as convertPointTypeUtil,
  updateHandleWithSymmetry,
} from '../path/pointUtils';
import { centerPathNodeGeometry, getSubpathBoundaries, reversePath } from '../path/pathUtils';
import { deletePathPoints, insertPathPoint, transformContour } from '../path/pathEditing';
import { nearestTarget, type Reachable } from '../path/PathHitTester';

/** A crosshair with a small + or − beside it (the Pen over a selected path). */
function badgeCursor(sign: 'add' | 'remove' | 'continue'): string {
  const cross = 'M8 1v14M1 8h14';
  const badge =
    sign === 'add' ? 'M16 19h7M19.5 15.5v7' : sign === 'remove' ? 'M16 19h7' : 'M17 22l5-7';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none">` +
    `<path d="${cross} ${badge}" stroke="#fff" stroke-width="3"/>` +
    `<path d="${cross} ${badge}" stroke="#000" stroke-width="1.2"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 8 8, crosshair`;
}

const ADD_POINT_CURSOR = badgeCursor('add');
const REMOVE_POINT_CURSOR = badgeCursor('remove');
const CONTINUE_PATH_CURSOR = badgeCursor('continue');

// ============================================================================
// PenTool Class
// ============================================================================

// What a press while drawing drags: a new point's handles, a placed point's
// handle, or a placed point
type HandleDragMode = 'none' | 'new-point' | 'existing-handle' | 'move-point';

/** A point of the path drawn so far, or one of its handle ends, under the pointer. */
export type PenTarget = { kind: 'point' | 'handle-in' | 'handle-out'; index: number };

/** A press dragged further than this, in screen pixels, pulls out handles: a smooth point. */
const SMOOTH_DRAG_PX = 3;

/**
 * `to` held to the nearest 45° direction from `from`, as far along it as the
 * pointer is (Shift with the Pen, as in Illustrator).
 */
export function constrainTo45(from: Vector2, to: Vector2): Vector2 {
  const offset = vec2.subtract(to, from);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(offset.y, offset.x) / step) * step;
  const direction = { x: Math.cos(angle), y: Math.sin(angle) };
  const length = vec2.dot(offset, direction);
  return vec2.add(from, vec2.multiply(direction, length));
}

interface HandleDragState {
  mode: HandleDragMode;
  pointIndex: number;
  handleType: 'in' | 'out';
  /** A point moved: from the pointer to the point, as pressed. */
  offset?: Vector2;
}

export class PenTool extends BaseTool {
  readonly type = 'pen' as const;
  readonly cursor = 'crosshair';

  private currentPath: PathPoint[] = [];
  /** Where the pointer is while drawing (Shift-held to 45°): the rubber band runs to it. */
  private pointer: Vector2 | null = null;
  private isDrawing: boolean = false;
  /** Not drawing: what a click on a path under the pointer would do */
  private hoverEdit: 'add' | 'remove' | 'continue' | null = null;
  /** Drawing: the point or handle end of the path drawn so far under the pointer */
  private drawnHover: PenTarget | null = null;
  /**
   * Drawing on from an open path's end: the path as it was, and whether from
   * its start (the points are drawn reversed, then turned back)
   */
  private continuing: { node: PathNode; fromStart: boolean } | null = null;
  private isDraggingHandle: boolean = false;
  private previewNode: PathNode | null = null;
  /** The pointer's last place, unsnapped: where Space starts moving the point from. */
  private lastRaw: Vector2 | null = null;
  /** Space held while a new point's handle is dragged out: the point follows from here (P12). */
  private spaceFrom: Vector2 | null = null;
  /** The other paths' points a new point snaps onto, while drawing (they don't change meanwhile). */
  private snapTargetsCache: Vector2[] | null = null;

  // Handle manipulation state
  private handleDragState: HandleDragState = {
    mode: 'none',
    pointIndex: -1,
    handleType: 'out',
  };

  constructor(context: ToolContext) {
    super(context);
  }

  // --------------------------------------------------------------------------
  // Pointer Events
  // --------------------------------------------------------------------------

  onPointerDown(event: CanvasPointerEvent): void {
    // Only handle left mouse button
    if (event.button !== 0) return;

    const last = this.isDrawing ? this.currentPath[this.currentPath.length - 1] : undefined;
    this.lastRaw = { ...event.worldPosition };

    if (this.isDrawing && this.finishesAt(event)) {
      this.finalizePath(false);
      return;
    }

    // On a selected path: a click on a segment adds a point, on a point removes it
    if (!this.isDrawing && this.editSelectedPath(event.worldPosition)) return;

    // On an open path's end: draw on from there
    if (!this.isDrawing) {
      const end = this.openPathEndAt(event.worldPosition);
      if (end) {
        this.startContinuing(end.node, end.fromStart);
        return;
      }
    }

    if (!this.isDrawing) {
      // Start new path
      this.isDrawing = true;
      this.currentPath = [];
      this.previewNode = this.createPathNode([]);
    }
    const worldPos = this.placeAt(event, last);

    // On the path drawn so far (T3.4, P6): the Pen tests it itself, with
    // the keys held, the nearest point or handle end winning
    const target = this.drawnTargetAt(event.worldPosition);
    if (target?.kind === 'point') {
      // Alt switches a point between corner and smooth (the first one too:
      // it doesn't close the path)
      if (event.altKey) {
        if (this.isDrawnNow(target.index)) this.convertPointType(target.index);
        return;
      }
      // The first point closes the path (two points are enough); with only
      // itself, a press there places the next point on it (a loop's start)
      if (target.index === 0) {
        if (this.canClose()) {
          this.finalizePath(true);
          return;
        }
      } else if (this.isDrawnNow(target.index)) {
        // Another point drawn now: dragged, it moves
        const point = this.currentPath[target.index]!;
        this.isDraggingHandle = true;
        this.handleDragState = {
          mode: 'move-point',
          pointIndex: target.index,
          handleType: 'out',
          offset: vec2.subtract(point.position, event.worldPosition),
        };
        return;
      }
    } else if (target) {
      // A handle end: dragged, the handle turns (its twin with it on a smooth point)
      this.isDraggingHandle = true;
      this.handleDragState = {
        mode: 'existing-handle',
        pointIndex: target.index,
        handleType: target.kind === 'handle-in' ? 'in' : 'out',
      };
      return;
    }

    // On another open path's end: the path drawn joins onto it (P16)
    const other = event.altKey
      ? null
      : this.openPathEndAt(event.worldPosition, this.continuing?.node.id);
    if (other && this.currentPath.length > 0) {
      this.joinOnto(other.node, other.fromStart);
      return;
    }

    // Add new point
    const newPoint: PathPoint = {
      position: worldPos,
      handleIn: null,
      handleOut: null,
      type: 'corner',
    };

    this.currentPath.push(newPoint);
    this.isDraggingHandle = true;

    this.updatePreviewNode();
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.isDrawing) {
      this.hoverEdit =
        this.selectedPathTarget(event.worldPosition)?.edit ??
        (this.openPathEndAt(event.worldPosition) ? 'continue' : null);
      return;
    }

    // Over the path drawn so far: what a press would take hold of
    this.drawnHover = this.isDraggingHandle ? null : this.drawnTargetAt(event.worldPosition);
    // Over another open path's end: a press joins onto it (P16)
    this.hoverEdit =
      !this.isDraggingHandle &&
      !this.drawnHover &&
      this.openPathEndAt(event.worldPosition, this.continuing?.node.id)
        ? 'continue'
        : null;

    const last = this.currentPath[this.currentPath.length - 1];
    // Where a click would place the next point: held to 45° by Shift, else
    // snapped, so the line to the pointer ends there (P12)
    const worldPos = this.isDraggingHandle ? { ...event.worldPosition } : this.placeAt(event, last);
    this.pointer = worldPos;

    // Space held while dragging out a new point's handle: the point moves (P12)
    if (this.spaceFrom && this.isDraggingHandle && this.handleDragState.mode === 'none') {
      const point = this.currentPath[this.currentPath.length - 1];
      if (point) {
        point.position = vec2.add(
          point.position,
          vec2.subtract(event.worldPosition, this.spaceFrom)
        );
      }
      this.spaceFrom = { ...event.worldPosition };
      this.lastRaw = { ...event.worldPosition };
      this.updatePreviewNode();
      return;
    }
    this.lastRaw = { ...event.worldPosition };

    // If mouse button was released (e.g. mouseUp on overlay element), stop dragging
    if (this.isDraggingHandle && event.buttons === 0) {
      this.isDraggingHandle = false;
      this.handleDragState = { mode: 'none', pointIndex: -1, handleType: 'out' };
    }

    if (this.isDraggingHandle && this.currentPath.length > 0) {
      if (this.handleDragState.mode === 'existing-handle') {
        // Dragging an existing handle
        this.updateExistingHandle(worldPos);
      } else if (this.handleDragState.mode === 'move-point') {
        // Moving a placed point, its handles with it
        const { pointIndex, offset } = this.handleDragState;
        const to = vec2.add(event.worldPosition, offset ?? { x: 0, y: 0 });
        this.movePoint(pointIndex, this.snapPoint(to, this.snapTargets()));
      } else {
        // Creating a new point - update handle of the last point
        const lastPoint = this.currentPath[this.currentPath.length - 1]!;
        const target = event.shiftKey
          ? constrainTo45(lastPoint.position, event.worldPosition)
          : worldPos;
        const handleOut = vec2.subtract(target, lastPoint.position);

        // A handle once it's dragged out past the click's jitter, on screen (P7)
        if (vec2.length(handleOut) > this.screenPx(SMOOTH_DRAG_PX)) {
          lastPoint.handleOut = handleOut;
          if (event.altKey) {
            // Alt breaks the pair: the incoming handle stays where it is
            lastPoint.type = 'corner';
          } else {
            lastPoint.handleIn = { x: -handleOut.x, y: -handleOut.y };
            lastPoint.type = 'smooth';
          }
        }
      }

      this.updatePreviewNode();
    }
  }

  /**
   * Update an existing handle position during drag
   */
  private updateExistingHandle(worldPos: Vector2): void {
    const { pointIndex, handleType } = this.handleDragState;
    const point = this.currentPath[pointIndex];
    if (!point) return;

    const handleOffset = vec2.subtract(worldPos, point.position);
    const updated = updateHandleWithSymmetry(point, handleType, handleOffset);

    // Apply result back to the mutable path array
    this.currentPath[pointIndex] = updated;
  }

  onPointerUp(_event: CanvasPointerEvent): void {
    this.isDraggingHandle = false;
    this.spaceFrom = null;
    this.handleDragState = { mode: 'none', pointIndex: -1, handleType: 'out' };
  }

  /**
   * Where a press puts a point (P12): with Shift, on the line from the last
   * point held to 45°; else snapped, onto another path's point within reach,
   * else onto guides and the grid when those are on.
   */
  private placeAt(event: CanvasPointerEvent, last: PathPoint | undefined): Vector2 {
    if (event.shiftKey && last) return constrainTo45(last.position, event.worldPosition);
    return this.snapPoint(event.worldPosition, this.snapTargets());
  }

  /** The points, in world space, of the other paths that are seen and unlocked. */
  private snapTargets(): Vector2[] {
    if (this.snapTargetsCache) return this.snapTargetsCache;
    const sceneGraph = this.context.sceneGraph;
    const targets: Vector2[] = [];
    sceneGraph.traverseVisible((node) => {
      if (node.type !== 'path' || node.id === this.continuing?.node.id) return;
      if (isEffectivelyLocked(sceneGraph, node) || this.context.isHiddenOnCanvas?.(node.id)) return;
      const world = sceneGraph.getWorldTransform(node.id);
      for (const point of editablePoints(node) ?? []) {
        targets.push(mat3.transformPoint(world, point.position));
      }
    });
    // Kept while drawing: the other paths don't change meanwhile
    if (this.isDrawing) this.snapTargetsCache = targets;
    return targets;
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    if (!this.isDrawing) return;

    // Space held while dragging out a new point's handle moves the point (P12)
    if (isSpaceKey(event)) {
      if (this.isDraggingHandle && this.handleDragState.mode === 'none' && this.lastRaw) {
        this.spaceFrom ??= { ...this.lastRaw };
      }
      return;
    }

    switch (event.key) {
      // Both finish the path, open, and keep it, as in Figma and Illustrator
      // (P11, Q2); a lone point goes
      case 'Escape':
      case 'Enter':
        this.finalizePath(false);
        break;

      case 'Backspace':
      case 'Delete':
        this.removeLastPoint();
        break;
    }
  }

  /**
   * Whether this press finishes the path being drawn, open (P11): the second
   * press of a double-click (the first placed its last point), or a click
   * away from the path with Ctrl or Cmd held, as in Illustrator.
   */
  private finishesAt(event: CanvasPointerEvent): boolean {
    if ((event.clickCount ?? 1) >= 2) return true;
    return (event.ctrlKey || event.metaKey) && !this.drawnTargetAt(event.worldPosition);
  }

  onKeyUp(event: KeyboardEvent): void {
    // Let go of Space: the drag pulls the handle out again, from where the point is now
    if (isSpaceKey(event)) this.spaceFrom = null;
  }

  /** While a point's handle is dragged out (the button held). */
  isBusy(): boolean {
    return this.isDraggingHandle;
  }

  /** Escape: the path being drawn is finished, open, and kept (P11, Q2); a lone point goes. */
  cancel(): boolean {
    if (this.isDrawing) this.finalizePath(false);
    else if (this.isDraggingHandle) this.cancelPath();
    else return false;
    return true;
  }

  /** Undo while drawing takes back the last point, as Backspace does (not mid-drag). */
  undoStep(): boolean {
    if (!this.isDrawing || this.isDraggingHandle) return false;
    this.removeLastPoint();
    return true;
  }

  /** The last point goes; back to the path being continued, it's left as it was. */
  private removeLastPoint(): void {
    if (this.continuing && this.currentPath.length <= this.continuing.node.points.length) {
      this.cancelPath();
    } else if (this.currentPath.length > 0) {
      this.currentPath.pop();
      if (this.currentPath.length === 0) {
        this.cancelPath();
      } else {
        this.updatePreviewNode();
      }
    }
  }

  // --------------------------------------------------------------------------
  // Preview
  // --------------------------------------------------------------------------

  getPreviewNode(): PathNode | null {
    return this.previewNode;
  }

  // --------------------------------------------------------------------------
  // Public Methods
  // --------------------------------------------------------------------------

  /**
   * Check if the pen tool is currently drawing a path
   */
  isCurrentlyDrawing(): boolean {
    return this.isDrawing;
  }

  /**
   * Get the current path points
   */
  getCurrentPath(): PathPoint[] {
    return [...this.currentPath];
  }

  /**
   * The line to the pointer while drawing (from the last point, curving out
   * along its handle), and whether a click there would close the path.
   * Null when not drawing, or while a handle is being dragged out.
   */
  getRubberBand(): { to: Vector2; closing: boolean } | null {
    const to = this.pointer;
    if (!this.isDrawing || this.isDraggingHandle || this.currentPath.length === 0 || !to) {
      return null;
    }
    return { to: { ...to }, closing: this.isNearFirstPoint(to) };
  }

  /** Over the first point of a path that a click there would close. */
  private isNearFirstPoint(pos: Vector2): boolean {
    if (!this.canClose()) return false;
    const target = this.drawnTargetAt(pos);
    return target?.kind === 'point' && target.index === 0;
  }

  /** A path of two points or more closes at its first point. */
  private canClose(): boolean {
    return this.currentPath.length >= 2;
  }

  /** A point drawn now (a continued path's own points stay as they are). */
  private isDrawnNow(index: number): boolean {
    return index >= (this.continuing?.node.points.length ?? 0);
  }

  /**
   * What a press while drawing takes hold of on the path drawn so far
   * (T3.4, P6): the nearest of its first point (to close it), the points
   * drawn now and their handle ends — a point before a handle on a tie.
   */
  private drawnTargetAt(at: Vector2): PenTarget | null {
    if (!this.isDrawing || this.currentPath.length === 0) return null;
    const path = this.currentPath;
    const from = this.continuing?.node.points.length ?? 0;
    const pointReach = this.screenPx(10);
    const handleReach = this.screenPx(6);
    function* candidates(): Generator<Reachable<PenTarget>> {
      for (let index = 0; index < path.length; index++) {
        if (index > 0 && index < from) continue;
        yield { target: { kind: 'point', index }, at: path[index]!.position, reach: pointReach };
      }
      for (let index = from; index < path.length; index++) {
        const { position, handleIn, handleOut } = path[index]!;
        if (handleIn) {
          const at = vec2.add(position, handleIn);
          yield { target: { kind: 'handle-in', index }, at, reach: handleReach };
        }
        if (handleOut) {
          const at = vec2.add(position, handleOut);
          yield { target: { kind: 'handle-out', index }, at, reach: handleReach };
        }
      }
    }
    return nearestTarget(candidates(), at);
  }

  /** Drawing: the point or handle end under the pointer, for the overlay to light up. */
  getHoverTarget(): PenTarget | null {
    return this.isDrawing ? this.drawnHover : null;
  }

  /** A placed point moved, its handles with it (they're offsets from it). */
  private movePoint(pointIndex: number, worldPos: Vector2): void {
    if (!this.isDrawing || pointIndex < 0 || pointIndex >= this.currentPath.length) return;

    const point = this.currentPath[pointIndex];
    if (point) {
      point.position = { ...worldPos };
      this.updatePreviewNode();
    }
  }

  /**
   * Drawing, over a point or handle end that a drag moves: the move cursor.
   * Over a selected path: + to add a point on a segment, − to remove a point.
   */
  getCursor(): string {
    // (The first point closes the path, or takes the next point: no move)
    const over = this.getHoverTarget();
    if (over && (over.kind !== 'point' || (over.index > 0 && this.isDrawnNow(over.index)))) {
      return 'move';
    }
    if (this.hoverEdit === 'add') return ADD_POINT_CURSOR;
    if (this.hoverEdit === 'remove') return REMOVE_POINT_CURSOR;
    if (this.hoverEdit === 'continue') return CONTINUE_PATH_CURSOR;
    return this.cursor;
  }

  // --------------------------------------------------------------------------
  // Private Methods
  // --------------------------------------------------------------------------

  /**
   * What's under the pointer on a selected (unlocked) path: one of its points
   * (but not an open path's ends, which a click starts drawing from) to
   * remove, or a segment to add a point to.
   */
  private selectedPathTarget(
    worldPos: Vector2
  ):
    | { edit: 'remove'; node: PathNode; index: number }
    | { edit: 'add'; node: PathNode; segmentIndex: number; t: number }
    | null {
    const radius = this.screenPx(8);
    // Where they're drawn: a bound path as its bones pose it (T3.4, P10)
    const tester = this.pathHitTester();
    const selected = this.context.getSelectedIds();
    const layers: PathNode[] = [];
    this.context.sceneGraph.traverseVisible((node: Node) => {
      if (node.type === 'path' && selected.has(node.id) && !this.isLockedInScene(node)) {
        layers.push(node);
      }
    });
    layers.reverse(); // topmost first

    const point = tester.pointAt(worldPos, layers, radius);
    const pointNode = point && layers.find((layer) => layer.id === point.nodeId);
    if (point && pointNode) {
      // An open path's end isn't removed: a click there draws on from it
      if (this.isOpenEnd(pointNode, point.pointIndex)) return null;
      return { edit: 'remove', node: pointNode, index: point.pointIndex };
    }

    const segment = tester.segmentAt(worldPos, layers, radius);
    const segmentNode = segment && layers.find((layer) => layer.id === segment.nodeId);
    if (segment && segmentNode) {
      return { edit: 'add', node: segmentNode, segmentIndex: segment.segmentIndex, t: segment.t };
    }
    return null;
  }

  /** The first or last point of an open path's contour. */
  private isOpenEnd(node: PathNode, index: number): boolean {
    if (node.closed) return false;
    const boundaries = getSubpathBoundaries(node);
    return boundaries.some((start, c) => {
      const end = boundaries[c + 1];
      return end !== undefined && end > start && (index === start || index === end - 1);
    });
  }

  private isLockedInScene(node: Node): boolean {
    return isEffectivelyLocked(this.context.sceneGraph, node);
  }

  /**
   * The end of an open path (one contour, unlocked) under the pointer, the
   * topmost such path winning.
   */
  private openPathEndAt(
    worldPos: Vector2,
    exceptId?: string
  ): { node: PathNode; fromStart: boolean } | null {
    const reach = this.screenPx(10);
    let found: { node: PathNode; fromStart: boolean } | null = null;
    this.context.sceneGraph.traverseVisible((node: Node) => {
      if (node.type !== 'path' || node.closed || (node.subpaths?.length ?? 0) > 0) return;
      if (node.id === exceptId) return;
      if (node.points.length < 2 || this.isLockedInScene(node)) return;
      const toWorld = this.context.sceneGraph.getWorldTransform(node.id);
      const near = (point: PathPoint) =>
        vec2.distance(mat3.transformPoint(toWorld, point.position), worldPos) < reach;
      if (near(node.points[node.points.length - 1]!)) found = { node, fromStart: false };
      else if (near(node.points[0]!)) found = { node, fromStart: true };
    });
    return found;
  }

  /** Pick up drawing an open path from one end: its points, in world space, become the path drawn. */
  private startContinuing(node: PathNode, fromStart: boolean): void {
    const m = this.context.sceneGraph.getWorldTransform(node.id);
    const linear = { ...m, tx: 0, ty: 0 };
    const world = node.points.map((point) => ({
      ...point,
      position: mat3.transformPoint(m, point.position),
      handleIn: point.handleIn ? mat3.transformPoint(linear, point.handleIn) : null,
      handleOut: point.handleOut ? mat3.transformPoint(linear, point.handleOut) : null,
    }));
    this.currentPath = fromStart ? reversePath(world) : world;
    this.continuing = { node: structuredClone(node), fromStart };
    this.isDrawing = true;
    this.isDraggingHandle = false;
    // The path itself shows what's there; the overlay draws the rest
    this.previewNode = null;
    this.hoverEdit = null;
  }

  /**
   * A press on another open path's end while drawing (P16): the two become
   * one path, the click's end their meeting point.
   * - A new path: the other path takes the points drawn, as if carried on
   *   from that end, so its layer, keyframes and settings stay.
   * - Carrying a path on: the other path's points go on after the ones
   *   drawn, and its layer goes, as Edit › Path › Join would have it.
   */
  private joinOnto(other: PathNode, atStart: boolean): void {
    const otherWorld = transformContour(
      other.points,
      this.context.sceneGraph.getWorldTransform(other.id)
    );
    if (this.continuing) {
      // From the end clicked on, the other path's points follow the ones drawn
      this.currentPath = [...this.currentPath, ...(atStart ? otherWorld : reversePath(otherWorld))];
      this.finishContinuing(false, other.id);
      return;
    }
    // The other path, carried on from the end clicked on by the points drawn
    // (their order turned, so they run on from that end)
    this.currentPath = [
      ...(atStart ? reversePath(otherWorld) : otherWorld),
      ...reversePath(this.currentPath),
    ];
    this.continuing = { node: structuredClone(other), fromStart: atStart };
    this.finishContinuing(false);
  }

  /**
   * Put the points drawn on back into the path continued (in its own space,
   * the right way round), closing it when asked; undoable, its keyframes kept.
   * `absorbed`: a path joined onto it, whose layer goes.
   */
  private finishContinuing(closed: boolean, absorbed?: string): void {
    if (!this.continuing) return;
    const { node, fromStart } = this.continuing;
    const added = this.currentPath.length - node.points.length;
    const inverse = mat3.invert(this.context.sceneGraph.getWorldTransform(node.id));
    if ((added <= 0 && !closed) || !inverse || !this.context.sceneGraph.getNode(node.id)) {
      this.cancelPath();
      return;
    }
    const linear = { ...inverse, tx: 0, ty: 0 };
    const drawn = this.currentPath.map((point) => ({
      ...point,
      position: mat3.transformPoint(inverse, point.position),
      handleIn: point.handleIn ? mat3.transformPoint(linear, point.handleIn) : null,
      handleOut: point.handleOut ? mat3.transformPoint(linear, point.handleOut) : null,
    }));
    const points = fromStart ? reversePath(drawn) : drawn;
    const newPoints = fromStart ? points.slice(0, added) : points.slice(points.length - added);

    this.context.onTransformStart?.();
    this.context.sceneGraph.updateNode(node.id, {
      points,
      closed,
      // Closed, it can take a fill: the Pen's own, if it had none
      ...(closed && node.fills.length === 0 ? { fills: [this.context.defaultFill] } : {}),
    });
    if (added > 0 || closed) {
      // A close too, so the path's Shape keyframes close with it (P8)
      this.context.onPathPointsChange?.(node.id, node, {
        kind: 'extend',
        at: fromStart ? 'start' : 'end',
        points: added > 0 ? newPoints : [],
        ...(closed ? { closed: true } : {}),
      });
    }
    if (absorbed) this.removeLayers([absorbed]);
    this.resetPenState();
    this.context.setSelectedIds([node.id]);
    this.context.setActiveTool('selection');
  }

  /** Add or remove a point of a selected path under the pointer; true when it did. */
  private editSelectedPath(worldPos: Vector2): boolean {
    const target = this.selectedPathTarget(worldPos);
    if (!target) return false;
    const { node } = target;
    const before = structuredClone(node);
    if (target.edit === 'remove') {
      const remaining = deletePathPoints(node, [target.index]);
      // A path keeps at least two points: the click does nothing more
      if (!remaining) return true;
      this.context.onTransformStart?.();
      this.context.sceneGraph.updateNode(node.id, remaining);
      this.context.onPathPointsChange?.(node.id, before, {
        kind: 'delete',
        indices: [target.index],
      });
    } else {
      this.context.onTransformStart?.();
      this.context.sceneGraph.updateNode(
        node.id,
        insertPathPoint(node, target.segmentIndex, target.t)
      );
      this.context.onPathPointsChange?.(node.id, before, {
        kind: 'insert',
        segmentIndex: target.segmentIndex,
        t: target.t,
      });
    }
    this.hoverEdit = this.selectedPathTarget(worldPos)?.edit ?? null;
    return true;
  }

  private finalizePath(closed: boolean): void {
    if (this.continuing) {
      this.finishContinuing(closed);
      return;
    }
    if (this.currentPath.length < 2) {
      this.cancelPath();
      return;
    }

    // Check for degenerate path (all points and their handles at essentially
    // the same location). The handles count: points that meet can still have
    // handles curving the path out into a loop.
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const p of this.currentPath) {
      const reach = [p.position];
      if (p.handleIn) reach.push(vec2.add(p.position, p.handleIn));
      if (p.handleOut) reach.push(vec2.add(p.position, p.handleOut));
      for (const { x, y } of reach) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX - minX < 0.1 && maxY - minY < 0.1) {
      this.cancelPath();
      return;
    }

    // Create final path node and center geometry for correct rotation pivot
    const node = this.createPathNode(this.currentPath, closed);
    // Its outline in a color that shows where it's drawn
    const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    const stroke = this.context.strokeAt?.(center) ?? this.context.defaultStroke;
    // An open path is its stroke: seen even when new layers are drawn without one (T6.11)
    node.strokes = [closed || stroke.visible ? stroke : { ...stroke, visible: true }];
    centerPathNodeGeometry(node);

    // Add to scene graph
    this.context.onTransformStart?.();
    this.addDrawnNode(node);

    // Reset state BEFORE switching tools to prevent recursive finalizePath
    // (setActiveTool triggers onDeactivate, which would call finalizePath again
    // if isDrawing is still true)
    this.resetPenState();

    // Select the new node
    this.context.setSelectedIds([node.id]);

    // Switch to selection tool
    this.context.setActiveTool('selection');
  }

  private cancelPath(): void {
    this.resetPenState();
  }

  private resetPenState(): void {
    this.drawnHover = null;
    this.currentPath = [];
    this.continuing = null;
    this.isDrawing = false;
    this.isDraggingHandle = false;
    this.previewNode = null;
    this.pointer = null;
    this.lastRaw = null;
    this.spaceFrom = null;
    this.snapTargetsCache = null;
    this.resetState();
  }

  private updatePreviewNode(): void {
    if (this.previewNode) {
      this.previewNode.points = [...this.currentPath];
    }
  }

  /**
   * Convert point type between corner and smooth
   * - If smooth/symmetric: convert to corner (remove handles)
   * - If corner: convert to smooth (add default handles)
   */
  private convertPointType(pointIndex: number): void {
    const point = this.currentPath[pointIndex];
    if (!point) return;

    const prevPoint = this.currentPath[pointIndex - 1] ?? null;
    const nextPoint = this.currentPath[pointIndex + 1] ?? null;

    this.currentPath[pointIndex] = convertPointTypeUtil(
      point,
      prevPoint ? prevPoint.position : null,
      nextPoint ? nextPoint.position : null
    );

    this.updatePreviewNode();
  }

  private createPathNode(points: PathPoint[], closed: boolean = false): PathNode {
    const transform = createDefaultTransform();
    transform.position = { x: 0, y: 0 };
    transform.anchor = { x: 0, y: 0 };

    return {
      id: this.context.generateId(),
      name: 'Path',
      type: 'path',
      parent: null,
      children: [],
      transform,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      points: points.map((p) => ({ ...p, position: { ...p.position } })),
      closed,
      fills: closed ? [this.context.defaultFill] : [],
      strokes: [this.context.defaultStroke],
    };
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  onDeactivate(): void {
    // Finalize any in-progress path when switching tools
    if (this.isDrawing && this.currentPath.length >= 2) {
      this.finalizePath(false);
    } else {
      this.cancelPath();
    }
  }
}
