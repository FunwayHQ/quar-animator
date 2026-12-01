/**
 * Direct Selection Tool for Quar Animator
 * Allows editing individual path points and bezier handles
 */

import type {
  CanvasPointerEvent,
  PathNode,
  Vector2,
  Node,
  Rect,
  Matrix3,
  ImageNode,
} from '@quar/types';
import { BaseTool, artboardLabelAt, type ToolContext } from './BaseTool';
import { vec2, mat3, rect } from '../math';
import { convertPointType as convertPointTypeUtil } from '../path/pointUtils';
import {
  getPolygonBounds,
  getPathBounds,
  getAllPoints,
  getSubpathBoundaries,
  setAllPoints,
  getContourRange,
} from '../path/pathUtils';
import {
  deletePathPoints,
  insertPathPoint,
  nearestPathSegment,
  pointFrameLookup,
  type PathSkinPose,
} from '../path/pathEditing';
import { getTextLocalBounds } from '../font/textPlacement';
import { isEffectivelyLocked } from '../SceneGraph';
import {
  type DirectGesture,
  MarqueeGesture,
  linearPart,
  offsetToLocal,
  localOffset,
} from './direct/DirectGesture';
import { PointDragGesture } from './direct/PointDragGesture';
import { HandleDragGesture } from './direct/HandleDragGesture';
import { BendGesture } from './direct/BendGesture';
import { editablePoints, getImagePoints, withPoints } from './direct/vertexSource';

// ============================================================================
// Types
// ============================================================================

/** What the user is interacting with */
interface PointHit {
  type: 'point';
  nodeId: string;
  pointIndex: number;
}

interface HandleHit {
  type: 'handle-in' | 'handle-out';
  nodeId: string;
  pointIndex: number;
}

interface SegmentHit {
  type: 'segment';
  nodeId: string;
  segmentIndex: number; // Index of the start point of the segment
  t: number; // Parameter along the segment (0-1)
}

type Hit = PointHit | HandleHit | SegmentHit | null;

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

  // Selection state - which points are selected
  private selectedPoints: SelectedPoint[] = [];

  // Current hover state
  private currentHover: Hit = null;

  // The drag held now (T2.6), and where it was pressed
  private gesture: DirectGesture | null = null;
  private dragStartPoint: Vector2 | null = null;

  // Arrow-key nudges: one undo step per run of presses
  private nudgeUndoPushed = false;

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
    this.prunePoints();
    // Only handle left mouse button
    if (event.button !== 0) return;
    // A new gesture: its change, if any, makes a step of its own
    this.endChange();

    const worldPos = { ...event.worldPosition };
    this.state.startWorldPos = worldPos;
    this.dragStartPoint = worldPos;

    // Check for double-click on segment (not while Shift/Ctrl/Cmd toggles the selection)
    const now = Date.now();
    if (
      !this.addsToSelection(event) &&
      this.lastClickPosition &&
      now - this.lastClickTime < this.doubleClickThreshold &&
      vec2.distance(worldPos, this.lastClickPosition) <
        this.doubleClickDistance / this.context.camera.zoom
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

    // Alt+click on point to convert point type
    if (event.altKey) {
      const pointHit = this.hitTestPoint(worldPos);
      if (pointHit) {
        this.convertPointType(pointHit.nodeId, pointHit.pointIndex);
        return;
      }
    }

    // Hit test for handles first (higher priority), then points
    const handleHit = this.hitTestHandle(worldPos);
    const handleNode = handleHit && this.context.sceneGraph.getNode(handleHit.nodeId);
    if (handleHit && handleNode) {
      // A handle drag (its undo step comes with the first move)
      const frame = this.pointFrames(handleNode)(handleHit.pointIndex);
      this.beginGesture(new HandleDragGesture(this.context, this.changeStarter, handleHit, frame));
      return;
    }

    // Hit test for points
    const pointHit = this.hitTestPoint(worldPos);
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
    if (segmentHit && segmentNode?.type === 'path') {
      this.beginGesture(
        new BendGesture(
          this.context,
          this.changeStarter,
          segmentNode,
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

  /** What a gesture calls at its first change: the undo step begins (T2.2). */
  private readonly changeStarter = (): void => this.beginChange();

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
        // Already selected → enter the group
        this.context.setEnteredGroupId?.(hitNode.id);
        this.clearPointSelection();
        this.context.clearSelection();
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

    // Click on a convertible shape → convert to path for point editing
    if (
      hitNode &&
      (hitNode.type === 'rectangle' || hitNode.type === 'ellipse' || hitNode.type === 'polygon') &&
      this.context.convertShapeToPath
    ) {
      const newId = this.context.convertShapeToPath(hitNode.id);
      if (newId) {
        this.clearPointSelection();
        // Select all points of the new path node for immediate editing
        const newNode = this.context.sceneGraph.getNode(newId);
        if (newNode && newNode.type === 'path') {
          const allPts = getAllPoints(newNode);
          for (let i = 0; i < allPts.length; i++) {
            this.selectedPoints.push({ nodeId: newId, pointIndex: i });
          }
        }
        return;
      }
    }

    // Click on a non-path node → select it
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
    this.prunePoints();
    const worldPos = { ...event.worldPosition };
    this.state.currentWorldPos = worldPos;

    if (!this.state.isDragging) {
      // Update hover state for cursor feedback
      this.currentHover =
        this.hitTestHandle(worldPos) ||
        this.hitTestPoint(worldPos) ||
        this.hitTestSegment(worldPos);
      return;
    }

    if (!this.dragStartPoint || !this.gesture) return;
    this.gesture.update(worldPos, event.altKey || event.ctrlKey);
  }

  onPointerUp(_event: CanvasPointerEvent): void {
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
    const target = vec2.add(grabbed, delta);
    const zoom = this.context.camera.zoom;

    let nearest: Vector2 | null = null;
    let nearestDistance = 6 / zoom;
    for (const node of [...this.getPathNodes(), ...this.getImageNodes()]) {
      const points = editablePoints(node) ?? [];
      const frames = this.pointFrames(node);
      points.forEach((point, pointIndex) => {
        if (this.isPointSelected(node.id, pointIndex)) return; // they're moving too
        const world = mat3.transformPoint(frames(pointIndex), point.position);
        const distance = vec2.distance(world, target);
        if (distance < nearestDistance) {
          nearest = world;
          nearestDistance = distance;
        }
      });
    }
    if (nearest) return vec2.subtract(nearest, grabbed);

    const grid = this.context.getSnapToGrid?.() ? (this.context.getGridSize?.() ?? 20) : null;
    const guides = this.context.getSnapToGuides?.() ? (this.context.getGuides?.() ?? []) : [];
    const snapAxis = (value: number, axis: 'x' | 'y'): number => {
      let best: number | null = null;
      let bestDistance = 5 / zoom;
      for (const guide of guides) {
        if (guide.axis !== axis) continue;
        const distance = Math.abs(guide.position - value);
        if (distance < bestDistance) {
          best = guide.position;
          bestDistance = distance;
        }
      }
      if (best !== null) return best;
      return grid ? Math.round(value / grid) * grid : value;
    };
    return vec2.subtract({ x: snapAxis(target.x, 'x'), y: snapAxis(target.y, 'y') }, grabbed);
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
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
      const node = this.context.sceneGraph.getNode(nodeId);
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

  private hitTestPoint(worldPos: Vector2): PointHit | null {
    const hitRadius = 8 / this.context.camera.zoom;

    // Test path nodes
    const paths = this.getPathNodes();
    for (const node of paths) {
      const allPts = getAllPoints(node);
      const frames = this.pointFrames(node);
      for (let i = 0; i < allPts.length; i++) {
        const point = allPts[i]!;
        const pointWorldPos = mat3.transformPoint(frames(i), point.position);
        if (vec2.distance(worldPos, pointWorldPos) < hitRadius) {
          return { type: 'point', nodeId: node.id, pointIndex: i };
        }
      }
    }

    // Test image nodes (4 corner vertices)
    const images = this.getImageNodes();
    for (const node of images) {
      const pts = getImagePoints(node);
      const frames = this.pointFrames(node);
      for (let i = 0; i < pts.length; i++) {
        const pointWorldPos = mat3.transformPoint(frames(i), pts[i]!.position);
        if (vec2.distance(worldPos, pointWorldPos) < hitRadius) {
          return { type: 'point', nodeId: node.id, pointIndex: i };
        }
      }
    }

    return null;
  }

  private hitTestHandle(worldPos: Vector2): HandleHit | null {
    const hitRadius = 6 / this.context.camera.zoom;

    // Only show handles for selected points
    for (const sel of this.selectedPoints) {
      const node = this.context.sceneGraph.getNode(sel.nodeId) as PathNode;
      if (!node || node.type !== 'path') continue;

      const point = getAllPoints(node)[sel.pointIndex];
      if (!point) continue;

      const frame = this.pointFrames(node)(sel.pointIndex);
      const pointWorldPos = mat3.transformPoint(frame, point.position);
      const linearMatrix = linearPart(frame);

      // Test handle in
      if (point.handleIn) {
        const handleWorldOffset = mat3.transformPoint(linearMatrix, point.handleIn);
        const handleWorldPos = vec2.add(pointWorldPos, handleWorldOffset);
        if (vec2.distance(worldPos, handleWorldPos) < hitRadius) {
          return { type: 'handle-in', nodeId: node.id, pointIndex: sel.pointIndex };
        }
      }

      // Test handle out
      if (point.handleOut) {
        const handleWorldOffset = mat3.transformPoint(linearMatrix, point.handleOut);
        const handleWorldPos = vec2.add(pointWorldPos, handleWorldOffset);
        if (vec2.distance(worldPos, handleWorldPos) < hitRadius) {
          return { type: 'handle-out', nodeId: node.id, pointIndex: sel.pointIndex };
        }
      }
    }

    return null;
  }

  /** The segment nearest the pointer, within reach, measured along its curve. */
  private hitTestSegment(worldPos: Vector2): SegmentHit | null {
    const hitRadius = 8 / this.context.camera.zoom;
    let best: (SegmentHit & { distance: number }) | null = null;
    for (const node of this.getPathNodes()) {
      const nearest = nearestPathSegment(
        node,
        this.getNodeWorldMatrix(node),
        worldPos,
        hitRadius,
        this.skinPose(node)
      );
      if (nearest && (!best || nearest.distance < best.distance)) {
        best = { type: 'segment', nodeId: node.id, ...nearest };
      }
    }
    if (!best) return null;
    const { distance: _distance, ...hit } = best;
    return hit;
  }

  // --------------------------------------------------------------------------
  // Selection Management
  // --------------------------------------------------------------------------

  private selectPoint(nodeId: string, pointIndex: number, additive: boolean): void {
    if (!additive) {
      this.selectedPoints = [];
    }

    // Check if already selected
    if (!this.isPointSelected(nodeId, pointIndex)) {
      this.selectedPoints.push({ nodeId, pointIndex });
    }

    // Also select the node in the scene
    if (!additive) {
      this.context.setSelectedIds([nodeId]);
    } else {
      this.context.addToSelection(nodeId);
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
    const layers = [...this.getPathNodes(), ...this.getImageNodes()];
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
    const selectedNodeIds = this.context.getSelectedIds();
    this.selectedPoints = [];

    for (const nodeId of selectedNodeIds) {
      const node = this.context.sceneGraph.getNode(nodeId);
      if (node?.type === 'path') {
        const allPts = getAllPoints(node);
        for (let i = 0; i < allPts.length; i++) {
          this.selectedPoints.push({ nodeId, pointIndex: i });
        }
      }
    }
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
      const node = this.context.sceneGraph.getNode(nodeId) as PathNode;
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
    const node = this.context.sceneGraph.getNode(hit.nodeId) as PathNode;
    if (!node || node.type !== 'path') return;
    this.context.onTransformStart?.();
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
    const node = this.context.sceneGraph.getNode(nodeId) as PathNode;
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

    this.context.onTransformStart?.();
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
   * Get path nodes that are in the current scope (respects group entry).
   * At root level: only root-level paths. Inside a group: only children of that group.
   */
  private getPathNodes(): PathNode[] {
    const paths: PathNode[] = [];
    this.context.sceneGraph.traverseVisible((node: Node) => {
      if (node.type === 'path' && !this.isLockedInScene(node)) {
        const resolved = this.resolveHitToScope(node);
        if (resolved && resolved.id === node.id) {
          paths.push(node);
        }
      }
    });
    return paths;
  }

  /** Get image nodes in scope that support vertex editing. */
  private getImageNodes(): ImageNode[] {
    const images: ImageNode[] = [];
    this.context.sceneGraph.traverseVisible((node: Node) => {
      if (node.type === 'image' && !this.isLockedInScene(node)) {
        const resolved = this.resolveHitToScope(node);
        if (resolved && resolved.id === node.id) {
          images.push(node);
        }
      }
    });
    return images;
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
    const hitTolerance = 8 / this.context.camera.zoom;

    this.context.sceneGraph.traverseVisible((node: Node) => {
      if (node.type === 'group') return; // Skip groups — hit children, resolve up
      if (this.isLockedInScene(node)) return; // clicks pass through locked layers

      const localBounds = this.getLocalBoundsForNode(node);
      if (!localBounds) return;

      const worldMatrix: Matrix3 = node.parent
        ? this.context.sceneGraph.getWorldTransform(node.id)
        : mat3.compose(node.transform.position, node.transform.rotation, node.transform.scale);

      const worldBounds = this.transformBoundsToWorld(localBounds, worldMatrix);

      let testBounds = worldBounds;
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

  /**
   * Get local-space AABB for any node type.
   */
  private getLocalBoundsForNode(node: Node): Rect | null {
    switch (node.type) {
      case 'rectangle': {
        const anchor = node.transform.anchor;
        return {
          x: -node.width * anchor.x,
          y: -node.height * anchor.y,
          width: node.width,
          height: node.height,
        };
      }
      case 'ellipse':
        return {
          x: -node.radiusX,
          y: -node.radiusY,
          width: node.radiusX * 2,
          height: node.radiusY * 2,
        };
      case 'polygon':
        return getPolygonBounds(0, 0, node.radius, node.sides, 1, 1, node.innerRadius);
      case 'path': {
        const primaryBounds = getPathBounds(node.points, node.closed);
        if (!primaryBounds) return null;
        if (!node.subpaths || node.subpaths.length === 0) return primaryBounds;
        const allBounds = [primaryBounds];
        for (const sp of node.subpaths) {
          const spBounds = getPathBounds(sp, true);
          if (spBounds) allBounds.push(spBounds);
        }
        return allBounds.length === 1
          ? primaryBounds
          : allBounds.reduce((a, b) => rect.union(a, b));
      }
      case 'text':
        return getTextLocalBounds(node);
      case 'image': {
        const imgNode = node;
        const anchor = node.transform.anchor;
        const w = imgNode.width;
        const h = imgNode.height;
        const x0 = -w * anchor.x;
        const y0 = -h * anchor.y;
        const x1 = x0 + w;
        const y1 = y0 + h;

        // Account for vertex offsets [BL, BR, TL, TR]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const vo: [Vector2, Vector2, Vector2, Vector2] | undefined = imgNode.vertexOffsets;
        if (vo) {
          const corners = [
            { x: x0 + vo[0].x, y: y0 + vo[0].y },
            { x: x1 + vo[1].x, y: y0 + vo[1].y },
            { x: x0 + vo[2].x, y: y1 + vo[2].y },
            { x: x1 + vo[3].x, y: y1 + vo[3].y },
          ];
          let minX = corners[0]!.x,
            minY = corners[0]!.y;
          let maxX = corners[0]!.x,
            maxY = corners[0]!.y;
          for (let i = 1; i < 4; i++) {
            if (corners[i]!.x < minX) minX = corners[i]!.x;
            if (corners[i]!.y < minY) minY = corners[i]!.y;
            if (corners[i]!.x > maxX) maxX = corners[i]!.x;
            if (corners[i]!.y > maxY) maxY = corners[i]!.y;
          }
          return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        }

        return { x: x0, y: y0, width: w, height: h };
      }
      default:
        return null;
    }
  }

  /**
   * Transform local bounds through a world matrix to get world-space AABB.
   */
  private transformBoundsToWorld(localBounds: Rect, worldMatrix: Matrix3): Rect {
    const { x, y, width, height } = localBounds;
    const corners = [
      mat3.transformPoint(worldMatrix, { x, y }),
      mat3.transformPoint(worldMatrix, { x: x + width, y }),
      mat3.transformPoint(worldMatrix, { x: x + width, y: y + height }),
      mat3.transformPoint(worldMatrix, { x, y: y + height }),
    ];
    let minX = corners[0]!.x,
      minY = corners[0]!.y,
      maxX = corners[0]!.x,
      maxY = corners[0]!.y;
    for (let i = 1; i < 4; i++) {
      if (corners[i]!.x < minX) minX = corners[i]!.x;
      if (corners[i]!.y < minY) minY = corners[i]!.y;
      if (corners[i]!.x > maxX) maxX = corners[i]!.x;
      if (corners[i]!.y > maxY) maxY = corners[i]!.y;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /**
   * Get the world transform matrix for a node, including parent chain.
   * Excludes the node's own anchor to keep local-space math consistent.
   */
  private getNodeWorldMatrix(node: PathNode | Node) {
    const local = mat3.compose(
      node.transform.position,
      node.transform.rotation,
      node.transform.scale
    );
    if (!node.parent) return local;
    const parentWorld = this.context.sceneGraph.getWorldTransform(node.parent);
    return mat3.multiply(parentWorld, local);
  }

  /**
   * Where each of the node's points is drawn, by flat index: its world
   * matrix — or, for a path or image its bones bend, each point's own map
   * (posedPointFrames), so points sit where the canvas shows them and edits
   * made there go back to where they are at rest.
   */
  private pointFrames(node: Node): (index: number) => Matrix3 {
    const world = this.getNodeWorldMatrix(node);
    if (node.type !== 'path' && node.type !== 'image') return () => world;
    const points = editablePoints(node) ?? [];
    return pointFrameLookup(points, world, this.skinPose(node));
  }

  /** A bound node's skinning now, as the renderer has it (null when it isn't bound). */
  private skinPose(node: Node): PathSkinPose | null {
    if ((node.type !== 'path' && node.type !== 'image') || !node.skinData) return null;
    const vertices = this.context.getTessellatedVertices?.(node.id);
    const deformed = this.context.getDeformedVertices?.(node.id);
    const linear = this.context.getVertexSkinMatrices?.(node.id);
    return vertices && deformed && linear ? { vertices, deformed, linear } : null;
  }

  // --------------------------------------------------------------------------
  // Public Accessors
  // --------------------------------------------------------------------------

  /**
   * Get currently selected points
   */
  getSelectedPoints(): SelectedPoint[] {
    this.prunePoints();
    return [...this.selectedPoints];
  }

  /** Pick these points: the app's, after it changed the paths (a cut, say). */
  setSelectedPoints(points: SelectedPoint[]): void {
    this.selectedPoints = points.map((point) => ({ ...point }));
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
        const node = sg.getNode(nodeId);
        count =
          node?.type === 'path'
            ? getAllPoints(node).length
            : node?.type === 'image'
              ? getImagePoints(node).length
              : 0;
        counts.set(nodeId, count);
      }
      return count;
    };
    const kept = this.selectedPoints.filter(
      ({ nodeId, pointIndex }) => selected.has(nodeId) && pointIndex < countOf(nodeId)
    );
    if (kept.length !== this.selectedPoints.length) this.selectedPoints = kept;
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
    this.context.setEnteredGroupId?.(null);
    this.endDrag();
    this.lastClickTime = 0;
    this.lastClickPosition = null;
    this.currentHover = null;
  }
}
