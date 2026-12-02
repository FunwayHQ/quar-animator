/**
 * Direct Selection Tool for Quar Animator
 * Allows editing individual path points and bezier handles
 */

import type { CanvasPointerEvent, Vector2, Node, Rect, Matrix3, ImageNode } from '@quar/types';
import { BaseTool, artboardLabelAt, type ToolContext } from './BaseTool';
import { vec2, mat3, rect } from '../math';
import { convertPointType as convertPointTypeUtil } from '../path/pointUtils';
import {
  getAllPoints,
  getSubpathBoundaries,
  setAllPoints,
  getContourRange,
} from '../path/pathUtils';
import { deletePathPoints, insertPathPoint } from '../path/pathEditing';
import type {
  HandleTarget,
  PathHitTester,
  PathTarget,
  PointTarget,
  SegmentTarget,
} from '../path/PathHitTester';
import { isEffectivelyLocked } from '../SceneGraph';
import { getNodeLocalBounds, transformBoundsToWorld } from '../selection/localBounds';
import { clipsAllowPoint, drawnHitAt, hitRole } from '../selection/layerHit';
import { drawnShapeOf, shapeReach } from '../selection/shapeHit';
import {
  type DirectGesture,
  MarqueeGesture,
  offsetToLocal,
  localOffset,
} from './direct/DirectGesture';
import { PointDragGesture } from './direct/PointDragGesture';
import { HandleDragGesture } from './direct/HandleDragGesture';
import { BendGesture } from './direct/BendGesture';
import { PullHandlesGesture } from './direct/PullHandlesGesture';
import { editablePoints, isOutlineShape, outlinePath, withPoints } from '../path/vertexSource';

/** The layers Direct Selection picks from the canvas: those with points to edit, or to be. */
/** The grace round a shape's drawing a click still picks it in, in screen pixels (T7.1). */
const HIT_GRACE_PX = 5;

const DIRECT_HIT_TYPES = new Set<Node['type']>([
  'rectangle',
  'ellipse',
  'polygon',
  'path',
  'text',
  'image',
]);

// ============================================================================
// Types
// ============================================================================

/** What the user is interacting with: the path hit-tester's targets (T3.4) */
type PointHit = PointTarget;
type HandleHit = HandleTarget;
type SegmentHit = SegmentTarget;
type Hit = PathTarget | null;

interface SelectedPoint {
  nodeId: string;
  pointIndex: number;
}

// ============================================================================
// DirectSelectionTool Class
// ============================================================================

export class DirectSelectionTool extends BaseTool {
  readonly type = 'direct-selection' as const;
  readonly cursor = 'default';

  // The picked points when the app keeps none (a bare context): else its own
  private ownPoints: readonly SelectedPoint[] = [];

  // Current hover state
  private currentHover: Hit = null;

  // The drag held now (T2.6), and where it was pressed
  private gesture: DirectGesture | null = null;
  private dragStartPoint: Vector2 | null = null;
  // A press on one of several picked points: released as a click, the pick
  // narrows to it (T6.22, P15)
  private narrowTo: SelectedPoint | null = null;

  // Arrow-key nudges: one undo step per run of presses
  private nudgeUndoPushed = false;

  // The hit-tester of the event being handled (T3.4): what it measures, once
  private hits: PathHitTester | null = null;

  // Double-click detection
  private lastClickTime: number = 0;
  private lastClickPosition: Vector2 | null = null;
  private doubleClickThreshold: number = 300; // ms
  private doubleClickDistance: number = 5; // world units

  constructor(context: ToolContext) {
    super(context);
  }

  // --------------------------------------------------------------------------
  // Pointer Events
  // --------------------------------------------------------------------------

  onPointerDown(event: CanvasPointerEvent): void {
    this.hits = null;
    this.prunePoints();
    // Only handle left mouse button
    if (event.button !== 0) return;
    // A new gesture: its change, if any, makes a step of its own
    this.endChange();
    // No outline while a button is down
    this.context.setHoveredLayer?.(null);
    this.narrowTo = null;

    const worldPos = { ...event.worldPosition };
    this.dragStartPoint = worldPos;

    // Check for double-click on segment (not while Shift/Ctrl/Cmd toggles the selection)
    const now = Date.now();
    if (
      !this.addsToSelection(event) &&
      this.lastClickPosition &&
      now - this.lastClickTime < this.doubleClickThreshold &&
      vec2.distance(worldPos, this.lastClickPosition) < this.screenPx(this.doubleClickDistance)
    ) {
      // Double-click detected - check if we're hitting a segment (not a point)
      const pointHit = this.hitTestPoint(worldPos);
      if (!pointHit) {
        const segmentHit = this.hitTestSegment(worldPos);
        if (segmentHit) {
          this.addPointToSegment(segmentHit);
          this.lastClickTime = 0;
          this.lastClickPosition = null;
          return;
        }
      }
    }
    this.lastClickTime = now;
    this.lastClickPosition = worldPos;

    // Alt on a point: a drag pulls out its handles, a click switches its
    // type (on release, once it's clearly a click: T6.21)
    if (event.altKey) {
      const pointHit = this.hitTestPoint(worldPos);
      const node = pointHit && this.context.sceneGraph.getNode(pointHit.nodeId);
      if (pointHit && node) {
        this.selectPoint(pointHit.nodeId, pointHit.pointIndex, false);
        this.beginGesture(
          new PullHandlesGesture(
            this.context,
            this.changeStarter,
            pointHit.nodeId,
            pointHit.pointIndex,
            this.pointFrames(node)(pointHit.pointIndex),
            worldPos
          )
        );
        return;
      }
    }

    // The nearest point, or handle of a picked point (T3.4, P2): a handle
    // drag (its undo step comes with the first move)…
    const hit = this.hitTestPointOrHandle(worldPos);
    const hitNode = hit && this.context.sceneGraph.getNode(hit.nodeId);
    if (hit && hitNode && hit.type !== 'point') {
      const frame = this.pointFrames(hitNode)(hit.pointIndex);
      this.beginGesture(new HandleDragGesture(this.context, this.changeStarter, hit, frame));
      return;
    }

    // …or a point's
    const pointHit = hit?.type === 'point' ? hit : null;
    if (pointHit) {
      const isAlreadySelected = this.isPointSelected(pointHit.nodeId, pointHit.pointIndex);

      if (this.addsToSelection(event)) {
        // Shift/Ctrl/Cmd+click: toggle the point's selection
        if (isAlreadySelected) {
          this.deselectPoint(pointHit.nodeId, pointHit.pointIndex);
          // Don't start dragging if we just deselected
          return;
        } else {
          this.selectPoint(pointHit.nodeId, pointHit.pointIndex, true);
        }
      } else if (!isAlreadySelected) {
        // Click on unselected point: select only this point
        this.selectPoint(pointHit.nodeId, pointHit.pointIndex, false);
      } else if (this.selectedPoints.length > 1) {
        // One of several picked: a drag moves them all, a click picks it alone
        this.narrowTo = { nodeId: pointHit.nodeId, pointIndex: pointHit.pointIndex };
      }

      // A drag of the picked points (their undo step comes with the first
      // move): the pressed point snaps, the rest move with it
      const pressed = this.context.sceneGraph.getNode(pointHit.nodeId);
      const pressedPoint = editablePoints(pressed)?.[pointHit.pointIndex];
      const grabbed =
        pressed && pressedPoint
          ? mat3.transformPoint(
              this.pointFrames(pressed)(pointHit.pointIndex),
              pressedPoint.position
            )
          : null;
      this.beginGesture(
        new PointDragGesture(
          this.context,
          this.changeStarter,
          this.selectedPoints,
          (node) => this.pointFrames(node),
          worldPos,
          (delta) => (grabbed ? this.snapDragDelta(delta, grabbed) : delta)
        )
      );
      return;
    }

    // On a segment: a drag bends it (a click still picks the layer, on release)
    const segmentHit = this.hitTestSegment(worldPos);
    const segmentNode = segmentHit && this.context.sceneGraph.getNode(segmentHit.nodeId);
    const segmentPath = outlinePath(segmentNode ?? undefined);
    if (segmentHit && segmentNode && segmentPath) {
      this.beginGesture(
        new BendGesture(
          this.context,
          this.changeStarter,
          segmentPath,
          segmentHit.segmentIndex,
          segmentHit.t,
          this.pointFrames(segmentNode)(segmentHit.segmentIndex),
          worldPos,
          this.addsToSelection(event),
          // A bend picks its layer, if it isn't picked already
          (nodeId) => {
            if (this.context.getSelectedIds().has(nodeId)) return;
            this.clearPointSelection();
            this.context.setSelectedIds([nodeId]);
          }
        )
      );
      return;
    }

    // Nothing of a path here: a drag draws a marquee to pick points, and a
    // click picks a layer (handled on release, once it's clearly a click)
    this.beginGesture(new MarqueeGesture(this.context, worldPos, this.addsToSelection(event)));
  }

  /** A drag starts: the tool is busy until its release or Escape. */
  private beginGesture(gesture: DirectGesture): void {
    this.gesture = gesture;
    this.state.isDragging = true;
  }

  /**
   * What a gesture calls at its first change: the undo step begins (T2.2),
   * and the shapes it edits become paths inside it (T6.20).
   */
  private readonly changeStarter = (edited: Set<string>): void => {
    this.beginChange();
    for (const id of edited) this.editedAsPath(id);
  };

  /**
   * A layer about to have its points edited, once its undo step has begun:
   * a rectangle, ellipse or polygon becomes a path first (in place, its id
   * and animation kept, Q5), so the edit lands on points it really has.
   */
  private editedAsPath(nodeId: string): Node | undefined {
    const node = this.context.sceneGraph.getNode(nodeId);
    if (isOutlineShape(node) && this.context.convertShapeToPath?.(nodeId)) {
      this.hits = null; // it measured the shape
      return this.context.sceneGraph.getNode(nodeId);
    }
    return node;
  }

  /** A click off any point or handle: select, enter or convert the layer there. */
  private handleNodeClick(worldPos: Vector2, additive: boolean): void {
    // No path point/handle hit — try node-level hit testing (groups, other
    // shapes); an artboard is picked by its name label, as with Selection
    const rawHit =
      artboardLabelAt(
        this.context.sceneGraph,
        this.context.camera,
        this.context.camera.worldToScreen(worldPos)
      ) ?? this.hitTestNode(worldPos);
    const enteredGroupId = this.context.getEnteredGroupId?.() ?? null;
    const hitNode = rawHit ? this.resolveHitToScope(rawHit) : null;

    // Click on a group that's already selected → enter it
    if (hitNode && hitNode.type === 'group') {
      const selectedIds = this.context.getSelectedIds();
      if (selectedIds.has(hitNode.id)) {
        // Already selected → enter the group, the layer clicked selected in
        // it so its points show (as Selection's double-click, Q8)
        this.context.setEnteredGroupId?.(hitNode.id);
        this.clearPointSelection();
        const inside = rawHit ? this.resolveHitToScope(rawHit) : null;
        if (inside && inside.id !== hitNode.id) this.context.setSelectedIds([inside.id]);
        else this.context.clearSelection();
      } else {
        // Not selected → select the group
        this.clearPointSelection();
        if (additive) {
          this.context.addToSelection(hitNode.id);
        } else {
          this.context.setSelectedIds([hitNode.id]);
        }
      }
      return;
    }

    // Click on a non-path node → select it (a shape too: its points show,
    // and it stays a shape until they're edited, T6.20)
    if (hitNode && hitNode.type !== 'path') {
      this.clearPointSelection();
      if (additive) {
        this.context.addToSelection(hitNode.id);
      } else {
        this.context.setSelectedIds([hitNode.id]);
      }
      return;
    }

    // Click on a path (node-level, not on a specific point) → select the path
    if (hitNode && hitNode.type === 'path') {
      this.clearPointSelection();
      if (additive) {
        this.context.addToSelection(hitNode.id);
      } else {
        this.context.setSelectedIds([hitNode.id]);
      }
      return;
    }

    // Click outside the entered group → exit group, select root ancestor
    if (rawHit && !hitNode && enteredGroupId) {
      this.context.setEnteredGroupId?.(null);
      this.clearPointSelection();
      this.context.setSelectedIds([this.resolveToRootScope(rawHit).id]);
      return;
    }

    // Clicked on empty space - clear both point and node selection
    if (!additive) {
      if (enteredGroupId) {
        this.context.setEnteredGroupId?.(null);
      }
      this.clearPointSelection();
      this.context.clearSelection();
    }
  }

  onPointerMove(event: CanvasPointerEvent): void {
    this.hits = null;
    this.prunePoints();
    const worldPos = { ...event.worldPosition };

    if (!this.state.isDragging) {
      // What a press would take hold of: lit, and shown by the cursor; off
      // the selected layers' points, the layer a click would select is
      // outlined (T6.22)
      this.currentHover = this.hitTestPointOrHandle(worldPos) || this.hitTestSegment(worldPos);
      this.context.setHoveredLayer?.(this.currentHover ? null : this.layerToSelectAt(worldPos));
      return;
    }

    if (!this.dragStartPoint || !this.gesture) return;
    this.gesture.update(worldPos, event.altKey || event.ctrlKey, event.shiftKey);
  }

  onPointerUp(_event: CanvasPointerEvent): void {
    this.hits = null;
    this.prunePoints();
    const gesture = this.gesture;
    const pressed = this.dragStartPoint;
    if (gesture) {
      gesture.commit();
      // A marquee picks the points in its box; a click (a marquee or a bend
      // that never moved far) picks the layer there
      if (gesture instanceof MarqueeGesture && gesture.rect) {
        this.selectPointsInRect(gesture.rect, gesture.additive);
      } else if (
        pressed &&
        (gesture instanceof MarqueeGesture || (gesture instanceof BendGesture && !gesture.changed))
      ) {
        this.handleNodeClick(pressed, gesture.additive);
      } else if (gesture instanceof PointDragGesture && !gesture.changed && this.narrowTo) {
        this.selectedPoints = [this.narrowTo];
      } else if (gesture instanceof PullHandlesGesture && !gesture.changed) {
        // An Alt-click: the point switches between corner and smooth
        this.endDrag();
        this.convertPointType(gesture.nodeId, gesture.pointIndex);
        return;
      }
    }
    this.endDrag();
  }

  /**
   * Escape mid-drag: the dragged points, handles or segment go back where they
   * were and the release changes nothing; the picked points stay picked.
   */
  private cancelDrag(): void {
    this.gesture?.cancel();
    this.revertBegunChange();
    this.endDrag();
  }

  /** Forget the drag in progress (on release, Escape or leaving the tool). */
  private endDrag(): void {
    this.endChange();
    this.narrowTo = null;
    this.gesture = null;
    this.dragStartPoint = null;
    this.state.isDragging = false;
  }

  /**
   * A point drag's world delta, snapped by where it takes the pressed point:
   * onto another point within reach (always), else onto guides and the grid
   * when those snap settings are on (a guide wins on its axis when close).
   */
  private snapDragDelta(delta: Vector2, grabbed: Vector2): Vector2 {
    const others: Vector2[] = [];
    for (const node of this.editableLayers()) {
      const points = editablePoints(node) ?? [];
      const frames = this.pointFrames(node);
      points.forEach((point, pointIndex) => {
        if (this.isPointSelected(node.id, pointIndex)) return; // they're moving too
        others.push(mat3.transformPoint(frames(pointIndex), point.position));
      });
    }
    return vec2.subtract(this.snapPoint(vec2.add(grabbed, delta), others), grabbed);
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    this.hits = null;
    this.prunePoints();
    switch (event.key) {
      case 'Delete':
      case 'Backspace':
        this.deleteSelectedPoints();
        break;

      case 'Escape': {
        if (this.cancel()) break;
        const groupId = this.context.getEnteredGroupId?.() ?? null;
        if (this.selectedPoints.length > 0) {
          this.clearPointSelection();
        } else if (groupId) {
          // Exit group and select the group itself
          this.context.setEnteredGroupId?.(null);
          this.context.setSelectedIds([groupId]);
        } else {
          // No points selected, not in group — return to selection tool
          this.context.setActiveTool('selection');
        }
        break;
      }

      case 'a':
        if (event.ctrlKey || event.metaKey) {
          // Select all points in selected paths
          event.preventDefault();
          this.selectAllPointsInSelectedPaths();
        }
        break;

      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (this.selectedPoints.length === 0) break;
        event.preventDefault();
        if (!this.nudgeUndoPushed) {
          this.context.onTransformStart?.();
          this.nudgeUndoPushed = true;
        }
        // As the Selection tool nudges layers: a grid step when snapping, else 1 (Shift: 10)
        const amount = this.context.getSnapToGrid?.()
          ? (this.context.getGridSize?.() ?? 20)
          : event.shiftKey
            ? 10
            : 1;
        const delta = {
          x: event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0,
          // World Y runs up
          y: event.key === 'ArrowUp' ? amount : event.key === 'ArrowDown' ? -amount : 0,
        };
        this.nudgeSelectedPoints(delta);
        break;
      }
    }
  }

  onKeyUp(event: KeyboardEvent): void {
    if (!event.key.startsWith('Arrow') || !this.nudgeUndoPushed) return;
    this.nudgeUndoPushed = false;
    // Keyed like a drag when auto-keyframe is on
    const nodeIds = new Set(this.selectedPoints.map((sp) => sp.nodeId));
    this.context.onTransformComplete?.(nodeIds, 'vertex-move');
  }

  /** Move the selected points by a world-space delta (each path in its own space). */
  private nudgeSelectedPoints(worldDelta: Vector2): void {
    const byNode = new Map<string, number[]>();
    for (const sel of this.selectedPoints) {
      byNode.set(sel.nodeId, [...(byNode.get(sel.nodeId) ?? []), sel.pointIndex]);
    }
    for (const [nodeId, indices] of byNode) {
      const node = this.editedAsPath(nodeId);
      const current = editablePoints(node);
      if (!node || !current) continue;
      const frames = this.pointFrames(node);
      const points = [...current];
      for (const index of indices) {
        const point = points[index];
        if (!point) continue;
        const offset = localOffset(offsetToLocal(frames(index)), worldDelta);
        points[index] = { ...point, position: vec2.add(point.position, offset) };
      }
      this.context.sceneGraph.updateNode(nodeId, withPoints(node, points));
    }
  }

  // --------------------------------------------------------------------------
  // Hit Testing
  // --------------------------------------------------------------------------

  /** The nearest point under the pointer, topmost layer first. */
  private hitTestPoint(worldPos: Vector2): PointHit | null {
    return this.tester.pointAt(worldPos, this.pointLayers(), this.screenPx(8));
  }

  /**
   * The nearest point, or handle of a picked point, under the pointer
   * (T3.4, P2): nearest wins, the topmost layer on a tie, a point before a
   * handle — so a point whose handles are short on screen still drags.
   */
  private hitTestPointOrHandle(worldPos: Vector2): PointHit | HandleHit | null {
    return this.tester.pointOrHandleAt(worldPos, this.pointLayers(), this.selectedPoints, {
      point: this.screenPx(8),
      handle: this.screenPx(6),
    });
  }

  /** The segment nearest the pointer, within reach, measured along its curve. */
  private hitTestSegment(worldPos: Vector2): SegmentHit | null {
    return this.tester.segmentAt(
      worldPos,
      this.pointLayers().filter((node) => node.type !== 'image'),
      this.screenPx(8)
    );
  }

  // --------------------------------------------------------------------------
  // Selection Management
  // --------------------------------------------------------------------------

  private selectPoint(nodeId: string, pointIndex: number, additive: boolean): void {
    const kept = additive ? this.selectedPoints : [];
    const already = kept.some((p) => p.nodeId === nodeId && p.pointIndex === pointIndex);
    this.selectedPoints = already ? [...kept] : [...kept, { nodeId, pointIndex }];

    // Its layer is selected too: alone, unless it is already (the other
    // selected layers' points stay shown, to be picked, T6.22)
    if (additive) {
      this.context.addToSelection(nodeId);
    } else if (!this.context.getSelectedIds().has(nodeId)) {
      this.context.setSelectedIds([nodeId]);
    }
  }

  private deselectPoint(nodeId: string, pointIndex: number): void {
    this.selectedPoints = this.selectedPoints.filter(
      (sel) => !(sel.nodeId === nodeId && sel.pointIndex === pointIndex)
    );
  }

  private isPointSelected(nodeId: string, pointIndex: number): boolean {
    return this.selectedPoints.some(
      (sel) => sel.nodeId === nodeId && sel.pointIndex === pointIndex
    );
  }

  private clearPointSelection(): void {
    this.selectedPoints = [];
  }

  /**
   * Pick the points (of the paths and images in reach) inside a world-space
   * rectangle, adding to the picked ones with Shift; their layers become the
   * selection, so their points show.
   */
  private selectPointsInRect(area: Rect, additive: boolean): void {
    const picked: SelectedPoint[] = additive ? [...this.selectedPoints] : [];
    // In the order they're drawn (bottom up), paths before pictures, as picked before
    const layers = [...this.getOutlinedLayers().reverse(), ...this.getImageNodes().reverse()];
    for (const node of layers) {
      const points = editablePoints(node) ?? [];
      const frames = this.pointFrames(node);
      points.forEach((point, pointIndex) => {
        const world = mat3.transformPoint(frames(pointIndex), point.position);
        if (
          rect.contains(area, world) &&
          !picked.some((p) => p.nodeId === node.id && p.pointIndex === pointIndex)
        ) {
          picked.push({ nodeId: node.id, pointIndex });
        }
      });
    }
    this.selectedPoints = picked;
    const nodeIds = [...new Set(picked.map((p) => p.nodeId))];
    if (additive) nodeIds.forEach((id) => this.context.addToSelection(id));
    else if (nodeIds.length > 0) this.context.setSelectedIds(nodeIds);
  }

  /** The marquee being dragged, in world space (null when there isn't one). */
  getMarqueeRect(): Rect | null {
    return this.gesture instanceof MarqueeGesture ? this.gesture.rect : null;
  }

  private selectAllPointsInSelectedPaths(): void {
    const picked: SelectedPoint[] = [];
    for (const nodeId of this.context.getSelectedIds()) {
      const path = outlinePath(this.context.sceneGraph.getNode(nodeId));
      if (path && !this.isLockedInScene(path)) {
        getAllPoints(path).forEach((_, pointIndex) => picked.push({ nodeId, pointIndex }));
      }
    }
    this.selectedPoints = picked;
  }

  // --------------------------------------------------------------------------
  // Point Operations
  // --------------------------------------------------------------------------

  private deleteSelectedPoints(): void {
    if (this.selectedPoints.length === 0) return;

    // Push undo snapshot before deleting
    this.context.onTransformStart?.();

    // Group by node
    const pointsByNode = new Map<string, number[]>();
    for (const sel of this.selectedPoints) {
      const indices = pointsByNode.get(sel.nodeId) || [];
      indices.push(sel.pointIndex);
      pointsByNode.set(sel.nodeId, indices);
    }

    // Delete points from each node, respecting contour boundaries
    for (const [nodeId, indices] of pointsByNode) {
      const node = this.editedAsPath(nodeId);
      if (!node || node.type !== 'path') continue;
      const before = structuredClone(node);

      const remaining = deletePathPoints(node, indices);
      if (!remaining) {
        // Remove the entire path if less than 2 points remain
        this.removeLayers([nodeId]);
      } else {
        this.context.sceneGraph.updateNode(nodeId, remaining);
        this.context.onPathPointsChange?.(nodeId, before, { kind: 'delete', indices });
      }
    }

    this.clearPointSelection();
  }

  private addPointToSegment(hit: SegmentHit): void {
    if (!outlinePath(this.context.sceneGraph.getNode(hit.nodeId))) return;
    this.context.onTransformStart?.();
    const node = this.editedAsPath(hit.nodeId);
    if (!node || node.type !== 'path') return;
    const before = structuredClone(node);

    // Split the curve where it was hit (t is the same in local space), so
    // its shape doesn't change
    this.context.sceneGraph.updateNode(hit.nodeId, insertPathPoint(node, hit.segmentIndex, hit.t));
    this.context.onPathPointsChange?.(hit.nodeId, before, {
      kind: 'insert',
      segmentIndex: hit.segmentIndex,
      t: hit.t,
    });

    // Select the new point (flat index = hit.segmentIndex + 1)
    this.selectPoint(hit.nodeId, hit.segmentIndex + 1, false);
  }

  /**
   * Convert point type between corner and smooth
   * - If smooth/symmetric: convert to corner (remove handles)
   * - If corner: convert to smooth (add default handles based on neighbors)
   */
  private convertPointType(nodeId: string, pointIndex: number): void {
    if (!editablePoints(this.context.sceneGraph.getNode(nodeId))?.[pointIndex]) return;
    this.context.onTransformStart?.();
    const node = this.editedAsPath(nodeId);
    if (!node || node.type !== 'path') return;

    const allPts = getAllPoints(node);
    const point = allPts[pointIndex];
    if (!point) return;

    // Resolve neighbors within the same contour
    const boundaries = getSubpathBoundaries(node);
    const { start, end } = getContourRange(boundaries, pointIndex);
    const contourLen = end - start;
    const localIdx = pointIndex - start;

    const prevIdx = localIdx > 0 ? pointIndex - 1 : node.closed ? end - 1 : -1;
    const nextIdx = localIdx < contourLen - 1 ? pointIndex + 1 : node.closed ? start : -1;

    const prevPoint = prevIdx >= 0 ? allPts[prevIdx] : null;
    const nextPoint = nextIdx >= 0 && nextIdx !== pointIndex ? allPts[nextIdx] : null;

    const newAll = [...allPts];
    newAll[pointIndex] = convertPointTypeUtil(
      point,
      prevPoint ? prevPoint.position : null,
      nextPoint ? nextPoint.position : null
    );
    const split = setAllPoints(node, newAll);
    this.context.sceneGraph.updateNode(nodeId, {
      points: split.points,
      subpaths: split.subpaths,
    });
    // Its handles changed like a handle drag's: keyed the same way
    this.context.onTransformComplete?.(new Set([nodeId]), 'vertex-move');

    // Select the converted point
    this.selectPoint(nodeId, pointIndex, false);
  }

  // --------------------------------------------------------------------------
  // Helper Methods
  // --------------------------------------------------------------------------

  /**
   * The paths and pictures in the current scope (inside the group entered,
   * else at the top level), unlocked, topmost first: the layers whose
   * points can be picked.
   */
  private editableLayers(): Node[] {
    // Shapes too, when the app can make them paths as they're edited (T6.20)
    const shapes = !!this.context.convertShapeToPath;
    const layers: Node[] = [];
    this.context.sceneGraph.traverseVisible((node: Node) => {
      const editable =
        node.type === 'path' || node.type === 'image' || (shapes && isOutlineShape(node));
      if (editable && !this.isLockedInScene(node)) {
        if (this.resolveHitToScope(node)?.id === node.id) layers.push(node);
      }
    });
    return layers.reverse();
  }

  /**
   * The editable layers that are selected, topmost first: those whose points
   * are shown, and so the only ones a press takes hold of (T6.22, P15). A
   * click on another selects it (and the marquee picks any layer's points).
   */
  private pointLayers(): Node[] {
    const selected = this.context.getSelectedIds();
    return this.editableLayers().filter((node) => selected.has(node.id));
  }

  /** The layer a click here would select, when it isn't selected already (for its outline). */
  private layerToSelectAt(worldPos: Vector2): string | null {
    const hit = this.hitTestNode(worldPos);
    const layer = hit ? this.resolveHitToScope(hit) : null;
    return layer && !this.context.getSelectedIds().has(layer.id) ? layer.id : null;
  }

  /** The paths in scope, and the shapes shown as the paths they'd become, topmost first. */
  private getOutlinedLayers(): Node[] {
    return this.editableLayers().filter((node) => node.type !== 'image');
  }

  /** The pictures in scope (their corners can be pulled), topmost first. */
  private getImageNodes(): ImageNode[] {
    return this.editableLayers().filter((node): node is ImageNode => node.type === 'image');
  }

  /** Locked, or inside a locked group: not editable on the canvas. */
  private isLockedInScene(node: Node): boolean {
    return isEffectivelyLocked(this.context.sceneGraph, node);
  }

  // --------------------------------------------------------------------------
  // Node-Level Hit Testing (for groups and non-path nodes)
  // --------------------------------------------------------------------------

  /**
   * Walk a hit node up to its root-level selectable ancestor. Artboards are a
   * scope of their own, as for the Selection tool: what's on one is edited
   * as on the page, not taken for the artboard. Bones aren't groups either.
   */
  private resolveToRootScope(hitNode: Node): Node {
    let current = hitNode;
    while (current.parent !== null) {
      const parent = this.context.sceneGraph.getNode(current.parent);
      if (!parent) break;
      if (parent.type === 'bone' || parent.type === 'artboard') break;
      current = parent;
    }
    return current;
  }

  /**
   * Walk a hit node up to the appropriate scope level based on enteredGroupId.
   */
  private resolveHitToScope(hitNode: Node): Node | null {
    const enteredGroupId = this.context.getEnteredGroupId?.() ?? null;

    if (enteredGroupId === null) return this.resolveToRootScope(hitNode);

    let current = hitNode;
    if (current.id === enteredGroupId) return null;

    while (current.parent !== enteredGroupId) {
      if (current.parent === null) return null;
      const parent = this.context.sceneGraph.getNode(current.parent);
      if (!parent) return null;
      current = parent;
    }
    return current;
  }

  /**
   * Find the topmost node at the given world position (any type, not just paths).
   */
  private hitTestNode(worldPos: Vector2): Node | null {
    let hitNode: Node | null = null;
    const hitTolerance = this.screenPx(8);
    const sg = this.context.sceneGraph;
    const entered = this.context.getEnteredGroupId?.() ?? null;
    const grace = this.screenPx(HIT_GRACE_PX);

    sg.traverseVisible((node: Node) => {
      // Groups are hit through their layers, a closed boolean group where its result is
      if (node.type === 'group' && !node.booleanOp) return;
      if (this.isLockedInScene(node)) return; // clicks pass through locked layers
      // Where it's drawn, as the Selection tool hits it (T7.1)
      const role = hitRole(sg, node, entered);
      if (role === 'skip' || !clipsAllowPoint(sg, node, worldPos)) return;
      if (node.type === 'group') {
        if (drawnHitAt(sg, node, worldPos, grace, role)) hitNode = node;
        return;
      }

      const localBounds = DIRECT_HIT_TYPES.has(node.type) ? getNodeLocalBounds(node) : null;
      if (!localBounds) return;

      const world = sg.getWorldTransform(node.id);
      const worldBounds = transformBoundsToWorld(localBounds, world);

      const shape = drawnShapeOf(node);
      if (shape) {
        const margin = shapeReach(shape, world, grace);
        if (
          rect.contains(rect.expand(worldBounds, margin), worldPos) &&
          drawnHitAt(sg, node, worldPos, grace, role)
        ) {
          hitNode = node;
        }
        return;
      }

      let testBounds = worldBounds;
      // A bound path keeps its box, a little wider to catch a thin one
      if (node.type === 'path') {
        testBounds = {
          x: worldBounds.x - hitTolerance,
          y: worldBounds.y - hitTolerance,
          width: Math.max(worldBounds.width, hitTolerance * 2) + hitTolerance * 2,
          height: Math.max(worldBounds.height, hitTolerance * 2) + hitTolerance * 2,
        };
      }

      if (rect.contains(testBounds, worldPos)) {
        hitNode = node;
      }
    });

    return hitNode;
  }

  /** The hit-tester of the event being handled: made on first use, dropped at the next event. */
  private get tester(): PathHitTester {
    this.hits ??= this.pathHitTester();
    return this.hits;
  }

  /**
   * Where each of the node's points is drawn, by flat index: its world
   * matrix — or, for a path or image its bones bend, each point's own map
   * (posedPointFrames), so points sit where the canvas shows them and edits
   * made there go back to where they are at rest. Posed once an event (P17).
   */
  private pointFrames(node: Node): (index: number) => Matrix3 {
    return this.tester.frames(node);
  }

  // --------------------------------------------------------------------------
  // Public Accessors
  // --------------------------------------------------------------------------

  /**
   * Get currently selected points
   */
  getSelectedPoints(): SelectedPoint[] {
    this.prunePoints();
    return this.selectedPoints.map((point) => ({ ...point }));
  }

  /** Pick these points (the app's own, on a context that doesn't keep them). */
  setSelectedPoints(points: SelectedPoint[]): void {
    this.selectedPoints = points;
  }

  /**
   * The picked points: the app's, read each time (its store is the only
   * copy, T3.5), or the tool's own on a context without them.
   */
  private get selectedPoints(): readonly SelectedPoint[] {
    return this.context.getPickedPoints?.() ?? this.ownPoints;
  }

  /**
   * Pick these points: written to the app (copies, so nothing is shared),
   * unless they're the ones picked already (the panels needn't redraw).
   */
  private set selectedPoints(points: readonly SelectedPoint[]) {
    const now = this.selectedPoints;
    const same =
      points.length === now.length &&
      points.every((p, i) => p.nodeId === now[i]?.nodeId && p.pointIndex === now[i]?.pointIndex);
    if (same) return;
    const copy = points.map((point) => ({ ...point }));
    if (this.context.setPickedPoints) this.context.setPickedPoints(copy);
    else this.ownPoints = copy;
  }

  /**
   * Drop picked points that went away: their layer isn't selected any more
   * (another was picked in the Layers panel), was removed, or has fewer
   * points now (an undo). A key or a drag then acts only on what's shown.
   */
  private prunePoints(): void {
    if (this.selectedPoints.length === 0) return;
    const selected = this.context.getSelectedIds();
    const sg = this.context.sceneGraph;
    const counts = new Map<string, number>();
    const countOf = (nodeId: string): number => {
      let count = counts.get(nodeId);
      if (count === undefined) {
        count = editablePoints(sg.getNode(nodeId))?.length ?? 0;
        counts.set(nodeId, count);
      }
      return count;
    };
    const kept = this.selectedPoints.filter(
      ({ nodeId, pointIndex }) => selected.has(nodeId) && pointIndex < countOf(nodeId)
    );
    if (kept.length !== this.selectedPoints.length) this.selectedPoints = kept;
  }

  /** The point or handle a press would take hold of now: lit in the overlay (T6.22). */
  getHoverTarget(): PointHit | HandleHit | null {
    const hover = this.currentHover;
    return hover && hover.type !== 'segment' ? hover : null;
  }

  /**
   * Get current cursor based on hover state
   */
  getCursor(): string {
    if (this.currentHover) {
      if (this.currentHover.type === 'point') {
        return 'move';
      } else if (
        this.currentHover.type === 'handle-in' ||
        this.currentHover.type === 'handle-out'
      ) {
        return 'crosshair';
      } else if (this.currentHover.type === 'segment') {
        return 'pointer'; // Drag to bend, double-click to add a point
      }
    }
    return this.cursor;
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  onActivate(): void {
    // When activating, clear the point selection
    // User can click to select specific points
    this.selectedPoints = [];
  }

  isBusy(): boolean {
    return this.gesture !== null;
  }

  /** Escape mid-drag: the points, handles or box go back (T2.1). */
  cancel(): boolean {
    if (!this.gesture) return false;
    this.cancelDrag();
    return true;
  }

  /** Points stay where the new scene has them: the drag is only forgotten. */
  abandon(): void {
    this.endDrag();
  }

  onDeactivate(): void {
    // A drag left mid-way goes back, as Escape would have it (as Selection's, S28)
    this.cancel();
    this.clearPointSelection();
    // The entered group stays entered, so the next tool draws into it (D18)
    this.endDrag();
    this.lastClickTime = 0;
    this.lastClickPosition = null;
    this.currentHover = null;
    this.context.setHoveredLayer?.(null);
  }
}
