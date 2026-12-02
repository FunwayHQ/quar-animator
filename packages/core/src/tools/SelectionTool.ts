/**
 * Selection Tool for Quar Animator
 * Selects, moves, and resizes shapes
 */

import type { CanvasPointerEvent, Node, Vector2, Rect } from '@quar/types';
import { BaseTool, artboardLabelAt, type ToolContext } from './BaseTool';
import { vec2, rect, mat3 } from '../math';
import { SelectionManager } from '../selection/SelectionManager';
import { TransformHandles } from '../selection/TransformHandles';
import { getSymbolBounds } from '../symbols/symbolResolver';
import { isEffectivelyLocked } from '../SceneGraph';
import { getNodeLocalBounds, pointInImage, transformBoundsToWorld } from '../selection/localBounds';
import {
  clipsAllowPoint,
  clipsAllowRect,
  drawnHitAt,
  drawnTouchesRect,
  hitRole,
  type HitRole,
} from '../selection/layerHit';
import { drawnShapeOf, shapeReach } from '../selection/shapeHit';
import { getSelectionFrame, type SelectionFrame } from '../selection/selectionFrame';
import {
  calculateSmartGuideSnap,
  snapEdgeToTargets,
  guideAxis,
  type SmartGuide,
  type SmartGuideTarget,
} from './smartGuides';
import type { SelectionGesture } from './selection/SelectionGesture';
import { MoveGesture, translateRect, worldDeltaToLocal } from './selection/MoveGesture';
import { ResizeGesture, type ResizeSnap } from './selection/ResizeGesture';
import { RotateGesture } from './selection/RotateGesture';
import { PivotGesture } from './selection/PivotGesture';
import { frameMiddle, pivotKind, pivotSnapPoints } from '../selection/pivot';
import { MIN_DRAG_PX } from './DragCreateTool';
import { isOutlineShape } from '../path/vertexSource';

export { textResizeAfterHandle } from './selection/resizeAdapters';

function smartGuidesEqual(a: SmartGuide[], b: SmartGuide[]): boolean {
  return (
    a.length === b.length &&
    a.every((guide, index) => {
      const other = b[index];
      if (!other || guide.kind !== other.kind || guide.id !== other.id) return false;
      if (guide.kind === 'alignment' && other.kind === 'alignment') {
        return (
          guide.position === other.position &&
          guide.start === other.start &&
          guide.end === other.end
        );
      }
      if (guide.kind === 'spacing' && other.kind === 'spacing') {
        return (
          guide.label === other.label &&
          guide.from.x === other.from.x &&
          guide.from.y === other.from.y &&
          guide.to.x === other.to.x &&
          guide.to.y === other.to.y
        );
      }
      return false;
    })
  );
}

// ============================================================================
// Types
// ============================================================================

/** The grace round a shape's drawing a click still hits it in, in screen pixels (T7.1). */
const HIT_GRACE_PX = 5;
/** The marquee's: it touches a shape where it's drawn, give or take a pixel. */
const MARQUEE_GRACE_PX = 1;
/** How near the pivot's ring a press takes hold of it, in screen pixels (T7.4). */
const PIVOT_HIT_PX = 6;
/**
 * A layer smaller than this on screen (either way) is moved from anywhere:
 * its pivot would take up most of it. Zoomed in, its pivot can be dragged.
 */
const PIVOT_MIN_FRAME_PX = 24;
/** How near a corner, side middle or the middle a dragged pivot snaps to it, in screen pixels. */
const PIVOT_SNAP_PX = 8;

type SelectionMode =
  | 'idle'
  | 'selecting'
  | 'moving'
  | 'marquee'
  | 'resizing'
  | 'rotating'
  | 'pivoting';

// ============================================================================
// SelectionTool Class
// ============================================================================

export class SelectionTool extends BaseTool {
  readonly type = 'selection' as const;
  readonly cursor = 'default';

  private mode: SelectionMode = 'idle';
  private startPoint: Vector2 | null = null;
  private marqueeRect: Rect | null = null;
  /** The move, resize or turn held now (T2.5). */
  private gesture: SelectionGesture | null = null;
  /** An Alt-press on layers: once it's a drag, copies of them move instead (S18). */
  private copyOnDrag = false;
  /**
   * A double-click's second press on a shape: released without a drag, its
   * points show in Direct Selection (T6.20); dragged, it moves as a press
   * does, so a quick click-then-drag still moves the shape.
   */
  private pointsOnRelease: string | null = null;
  /** Where the gesture last followed the pointer: Shift or Alt redo it there (S24). */
  private lastPointer: Vector2 | null = null;
  private activeSmartGuides: SmartGuide[] = [];

  // Resize/rotation infrastructure
  private selectionManager: SelectionManager;
  private transformHandles: TransformHandles;
  private currentCursor: string = 'default';
  private nudgeUndoPushed: boolean = false;

  constructor(context: ToolContext) {
    super(context);
    this.selectionManager = new SelectionManager();
    this.transformHandles = new TransformHandles();
  }

  /**
   * Get the current cursor (may change based on handle hover)
   */
  getCursor(): string {
    return this.currentCursor;
  }

  // --------------------------------------------------------------------------
  // Pointer Events
  // --------------------------------------------------------------------------

  onPointerDown(event: CanvasPointerEvent): void {
    // No outline while a button is down
    this.context.setHoveredLayer?.(null);
    // Only handle left mouse button
    if (event.button !== 0) return;
    // A new gesture: its change, if any, makes a step of its own
    this.endChange();
    this.pointsOnRelease = null;

    // Sync symbol definitions to selectionManager for symbol-instance bounds
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);

    const worldPos = { ...event.worldPosition };
    const screenPos = { ...event.screenPosition };
    this.startPoint = worldPos;

    // First, check if clicking on a transform handle (if there's a selection)
    // Skip transform handle check on double-click — double-click should enter group/text edit
    const selectedIds = this.context.getSelectedIds();
    // The pivot's ring, before the handles: a drag moves it, a double-click
    // puts it back in the middle (T7.4)
    const pivot = this.pivotUnder(selectedIds, screenPos);
    // (A double-click on one not placed is a double-click on the layer)
    const placed = pivot ? !!this.context.sceneGraph.getNode(pivot.id)?.pivotPlaced : false;
    if (pivot && (event.clickCount !== 2 || placed)) {
      if (event.clickCount === 2) {
        this.beginChange();
        if (this.context.setPivot?.(pivot.id, frameMiddle(pivot.frame), false)) this.endChange();
        else this.revertBegunChange();
        return;
      }
      this.beginGesture(
        'pivoting',
        new PivotGesture(
          this.context,
          pivot.id,
          pivot.at,
          worldPos,
          pivotSnapPoints(pivot.frame),
          this.screenPx(PIVOT_SNAP_PX)
        )
      );
      return;
    }
    if (selectedIds.size > 0 && event.clickCount !== 2) {
      const displayResult = this.frameOf(selectedIds);

      if (displayResult) {
        const { bounds, rotation } = displayResult;
        const hitHandle = this.transformHandles.hitTest(
          screenPos,
          bounds,
          this.context.camera,
          rotation
        );

        if (hitHandle?.startsWith('rotate-')) {
          // Artboards don't turn, alone or with other layers (T1.21): the
          // rest turn about their own pivot, as if selected without them
          const ids = this.turningIds(selectedIds);
          if (ids.length === 0) return;
          // A turn (its undo step comes with the first move) about one
          // point, the angle measured round it
          const pivot = this.rotationPivotOf(ids) ?? displayResult.bounds.center;
          this.beginGesture('rotating', new RotateGesture(this.context, ids, pivot, worldPos));
          return;
        } else if (hitHandle && !this.onlyBones(selectedIds)) {
          // A resize (bones have no size to resize); its undo step comes
          // with the first change of size
          const resized = this.movableSelectionIds(selectedIds);
          this.beginGesture(
            'resizing',
            new ResizeGesture(
              this.context,
              resized,
              hitHandle,
              bounds,
              rotation,
              worldPos,
              this.resizeSnap(resized),
              (guides) => this.publishSmartGuides(guides),
              this.placedPivotOf(resized)
            )
          );
          return;
        }
      }
    }

    // Artboards are selected from their top-left corner, like frame labels in
    // Figma. Their interior remains available for selecting child objects.
    const rawHit = this.hitTestArtboardCorner(screenPos) ?? this.hitTest(worldPos);
    const enteredGroupId = this.context.getEnteredGroupId?.() ?? null;
    const hitNode = rawHit ? this.resolveHitToScope(rawHit) : null;

    // Double-click on a group, artboard, or symbol instance to enter it, the
    // layer in it under the pointer selected (S21): one level at a time
    if (
      event.clickCount === 2 &&
      hitNode &&
      (hitNode.type === 'group' ||
        hitNode.type === 'artboard' ||
        hitNode.type === 'symbol-instance')
    ) {
      this.context.setEnteredGroupId?.(hitNode.id);
      const inside = this.layerAt(worldPos, screenPos);
      if (inside && !inside.leavesGroup && inside.id !== hitNode.id) {
        this.context.setSelectedIds([inside.id]);
      }
      return;
    }

    // Double-click on a path to switch to direct selection for vertex editing
    if (event.clickCount === 2 && hitNode && hitNode.type === 'path') {
      this.context.setSelectedIds([hitNode.id]);
      this.context.setActiveTool('direct-selection');
      return;
    }

    // Double-click on a text node to enter inline text editing
    if (event.clickCount === 2 && hitNode && hitNode.type === 'text') {
      this.context.setSelectedIds([hitNode.id]);
      this.context.onEnterTextEdit?.(hitNode.id);
      return;
    }

    // Click on a node outside the entered group: exit group and select at root scope
    if (rawHit && !hitNode && enteredGroupId) {
      this.context.setEnteredGroupId?.(null);
      this.context.setSelectedIds([this.resolveToRootScope(rawHit).id]);
      return;
    }

    if (hitNode) {
      const selectedIds = new Set(this.context.getSelectedIds());
      const isAlreadySelected = selectedIds.has(hitNode.id);
      if (
        event.clickCount === 2 &&
        isOutlineShape(hitNode) &&
        this.context.convertShapeToPath &&
        !this.addsToSelection(event)
      ) {
        this.pointsOnRelease = hitNode.id;
      }

      if (this.addsToSelection(event)) {
        // Ctrl/Cmd/Shift+click: toggle selection
        if (isAlreadySelected) {
          // Remove from selection. That's all the click does: no move starts,
          // so a slight wobble before release doesn't drag the rest along
          const newIds = [...selectedIds].filter((id) => id !== hitNode.id);
          this.context.setSelectedIds(newIds);
          return;
        } else {
          // Add to selection
          selectedIds.add(hitNode.id);
          this.context.addToSelection(hitNode.id);
        }
      } else if (!isAlreadySelected) {
        // Click on unselected node: select only this node
        selectedIds.clear();
        selectedIds.add(hitNode.id);
        this.context.setSelectedIds([hitNode.id]);
      }

      // A move (its undo step comes with the first move) of the movable
      // selected layers: not locked ones, nor those inside other selected ones
      const movingIds = this.movableSelectionIds(selectedIds);
      this.publishSmartGuides([]);
      this.beginGesture('moving', this.moveOf(movingIds, worldPos));
      // With Alt, a drag moves copies of them (S18)
      this.copyOnDrag = event.altKey && movingIds.length > 0 && !!this.context.duplicateLayers;
    } else {
      // Clicked on empty space
      if (!this.addsToSelection(event)) {
        // If inside a group, exit group first
        if (enteredGroupId) {
          this.context.setEnteredGroupId?.(null);
        }
        // Clear selection
        this.context.clearSelection();
      }

      // Start marquee selection
      this.mode = 'marquee';
      this.state.isDragging = true;
      this.marqueeRect = { x: worldPos.x, y: worldPos.y, width: 0, height: 0 };
    }
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.state.isDragging) {
      // The cursor for a handle under the pointer; else the layer a click
      // would select is outlined (S19)
      const onHandle = this.updateCursorForHover(event.screenPosition);
      const layer = onHandle ? null : this.layerAt(event.worldPosition, event.screenPosition);
      this.context.setHoveredLayer?.(layer?.id ?? null);
    }

    if (!this.state.isDragging || !this.startPoint) return;

    const worldPos = { ...event.worldPosition };

    if (this.gesture) {
      if (this.copyOnDrag) {
        // An Alt-drag: nothing moves until it's a drag, then copies do
        if (!this.draggedFrom(this.startPoint, event.screenPosition)) return;
        this.moveCopies(this.startPoint);
      }
      // Its undo step comes with its first move (T2.2)
      this.beginChange();
      this.gesture.update(worldPos, event.shiftKey, event.altKey);
      this.lastPointer = worldPos;
    } else if (this.mode === 'marquee') {
      // Update marquee rectangle
      this.marqueeRect = rect.fromPoints(this.startPoint, worldPos);
    }
  }

  onPointerUp(event: CanvasPointerEvent): void {
    // A shape double-clicked, not dragged: its points, in Direct Selection
    const points =
      this.pointsOnRelease &&
      this.startPoint &&
      !this.draggedFrom(this.startPoint, event.screenPosition)
        ? this.pointsOnRelease
        : null;
    if (this.gesture instanceof PivotGesture) {
      // Its change comes at the release: one the app won't make takes no step
      if (!this.gesture.commit()) this.revertBegunChange();
    } else if (this.gesture) {
      // Only a gesture that moved tells the app: a click without a move
      // never reparents or keys
      this.gesture.commit();
    } else if (this.mode === 'marquee' && this.startPoint) {
      // Update marquee rect with final position
      this.marqueeRect = rect.fromPoints(this.startPoint, event.worldPosition);

      // Select all nodes within marquee — a click on empty canvas is no marquee:
      // it would pick up whatever's bounding box holds the point
      const start = this.context.camera.worldToScreen(this.startPoint);
      const dragged =
        Math.abs(start.x - event.screenPosition.x) >= 3 ||
        Math.abs(start.y - event.screenPosition.y) >= 3;
      const nodesInMarquee = dragged ? this.getNodesInRect(this.marqueeRect) : [];

      if (this.addsToSelection(event)) {
        // Add to existing selection
        for (const node of nodesInMarquee) {
          this.context.addToSelection(node.id);
        }
      } else if (nodesInMarquee.length > 0) {
        // Replace selection
        this.context.setSelectedIds(nodesInMarquee.map((n) => n.id));
      }
    }

    // Reset state
    this.endChange();
    this.forgetGesture();
    this.currentCursor = 'default';
    if (points) {
      this.context.setSelectedIds([points]);
      this.context.setActiveTool('direct-selection');
    }
  }

  /** A move of these layers from a press at `from`, snapping as their box lands. */
  private moveOf(ids: string[], from: Vector2): MoveGesture {
    const box =
      this.selectionManager.getSelectionBounds(new Set(ids), this.context.sceneGraph)?.rect ?? null;
    const targets = this.smartGuideTargets(ids);
    return new MoveGesture(
      this.context,
      ids,
      from,
      box,
      (moved) => this.snapMovedBox(moved, targets),
      (guides) => this.publishSmartGuides(guides)
    );
  }

  /** Whether the pointer has gone far enough from the press to be a drag. */
  private draggedFrom(start: Vector2, screenPos: Vector2): boolean {
    const from = this.context.camera.worldToScreen(start);
    return (
      Math.abs(from.x - screenPos.x) >= MIN_DRAG_PX || Math.abs(from.y - screenPos.y) >= MIN_DRAG_PX
    );
  }

  /**
   * An Alt-drag becomes a move of copies (S18): the undo step first, so
   * undo or Escape takes the copies away too; then the app copies the
   * layers where they are, with their animation, and the copies are the
   * selection and move. The layers themselves stay put.
   */
  private moveCopies(from: Vector2): void {
    this.copyOnDrag = false;
    if (!(this.gesture instanceof MoveGesture)) return;
    this.beginChange();
    const copies = this.context.duplicateLayers?.([...this.gesture.ids]) ?? [];
    if (copies.length === 0) return;
    this.context.setSelectedIds(copies);
    this.gesture = this.moveOf(copies, from);
  }

  /** A move, resize or turn starts: the tool is busy until its release or Escape. */
  private beginGesture(mode: SelectionMode, gesture: SelectionGesture): void {
    this.mode = mode;
    this.gesture = gesture;
    this.state.isDragging = true;
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    const selectedIds = this.context.getSelectedIds();

    switch (event.key) {
      case 'Shift':
      case 'Alt':
        this.followModifiers(event);
        break;

      case 'Escape': {
        // Cancel the drag; with none, go up a level or clear the selection
        if (this.cancel()) break;
        // Inside a group: go up one level, to the group around it if there's
        // one (as in Figma), and select the group left
        const groupId = this.context.getEnteredGroupId?.() ?? null;
        if (groupId) {
          this.context.setEnteredGroupId?.(this.scopeAround(groupId));
          this.context.setSelectedIds([groupId]);
        } else {
          this.context.clearSelection();
        }
        break;
      }

      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        // Nudge selected nodes
        if (selectedIds.size === 0) break;
        event.preventDefault();
        if (!this.nudgeUndoPushed) {
          this.context.onTransformStart?.();
          this.nudgeUndoPushed = true;
        }
        const snapOn = this.context.getSnapToGrid?.() ?? false;
        const gridSize = this.context.getGridSize?.() ?? 20;
        const nudgeAmount = snapOn ? gridSize : event.shiftKey ? 10 : 1;
        const nudge = this.getArrowDelta(event.key, nudgeAmount);
        const movable = this.movableSelectionIds(selectedIds);
        // With the grid on, the selection's box lands on it, all of it by one delta
        const box = snapOn
          ? this.selectionManager.getSelectionBounds(new Set(movable), this.context.sceneGraph)
              ?.rect
          : undefined;
        const delta = box
          ? vec2.add(nudge, this.snapMovedBox(translateRect(box, nudge), null).offset)
          : nudge;

        for (const id of movable) {
          const node = this.context.sceneGraph.getNode(id);
          if (node) {
            const localDelta = worldDeltaToLocal(this.context.sceneGraph, node, delta);
            const newPos = vec2.add(node.transform.position, localDelta);
            this.context.sceneGraph.updateNode(id, {
              transform: {
                ...node.transform,
                position: newPos,
              },
            });
          }
        }
        break;
      }
    }
  }

  onKeyUp(event: KeyboardEvent): void {
    if (event.key === 'Shift' || event.key === 'Alt') this.followModifiers(event);
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight'
    ) {
      if (this.nudgeUndoPushed) {
        this.nudgeUndoPushed = false;
        const nudged = new Set(this.movableSelectionIds(this.context.getSelectedIds()));
        this.context.onTransformComplete?.(nudged, 'move');
      }
    }
  }

  // --------------------------------------------------------------------------
  // Hit Testing
  // --------------------------------------------------------------------------

  /**
   * Ids that should actually receive a move/resize/rotate: drops locked nodes
   * (F053) and any node whose ancestor is also selected, so a selected group and
   * its descendant don't both get the transform and double-apply it (F052).
   */
  private movableSelectionIds(ids: Set<string>): string[] {
    const sg = this.context.sceneGraph;
    const result: string[] = [];
    for (const id of ids) {
      const node = sg.getNode(id);
      if (!node || isEffectivelyLocked(sg, node)) continue;
      let parentId = node.parent;
      let ancestorSelected = false;
      while (parentId) {
        if (ids.has(parentId)) {
          ancestorSelected = true;
          break;
        }
        parentId = sg.getNode(parentId)?.parent ?? null;
      }
      if (!ancestorSelected) result.push(id);
    }
    // A bound mesh follows its bones: when any of them moves too, moving the
    // mesh as well would carry it twice as far
    const moving = new Set(result);
    const movesWithSelection = (boneId: string) => {
      for (let id: string | null = boneId; id; id = sg.getNode(id)?.parent ?? null) {
        if (moving.has(id)) return true;
      }
      return false;
    };
    return result.filter((id) => {
      const skin = (sg.getNode(id) as { skinData?: { inverseBindMatrices: object } } | undefined)
        ?.skinData;
      return !skin || !Object.keys(skin.inverseBindMatrices).some(movesWithSelection);
    });
  }

  /**
   * Convert a world-space delta into a node's parent-local frame using the
   * linear part (rotation + scale, no translation) of the parent world
   * transform, so children of scaled/rotated groups move correctly (F050).
   */
  /**
   * Find the topmost node at the given world position
   */
  hitTest(worldPoint: Vector2): Node | null {
    let hitNode: Node | null = null;
    const sg = this.context.sceneGraph;
    const entered = this.context.getEnteredGroupId?.() ?? null;

    // In render order: the last hit is the topmost
    sg.traverseVisible((node) => {
      // Artboard backgrounds should not intercept clicks on their contents.
      // The frame itself is hit-tested separately at its top-left corner.
      // Clicks pass through locked layers, and what's in a locked group (F053)
      if (node.type === 'artboard' || isEffectivelyLocked(sg, node)) return;
      // Nor can hidden bones be picked off the canvas
      if (this.context.isHiddenOnCanvas?.(node.id)) return;
      // Hit where it's drawn (T7.1): not a closed boolean group's layers or a mask
      const role = hitRole(sg, node, entered);
      if (role === 'skip') return;
      if (this.isPointInNode(worldPoint, node, role) && clipsAllowPoint(sg, node, worldPoint)) {
        hitNode = node;
      }
    });

    return hitNode;
  }

  /**
   * The layer a plain click here would select, by a click's own rules: its
   * scope (the group you're in), locks, hidden bones, artboard labels.
   * `leavesGroup`: it's outside the group you're in, which a click leaves.
   * Null when a click would select nothing.
   */
  layerAt(worldPoint: Vector2, screenPoint: Vector2): { id: string; leavesGroup: boolean } | null {
    const rawHit = this.hitTestArtboardCorner(screenPoint) ?? this.hitTest(worldPoint);
    if (!rawHit) return null;
    const hitNode = this.resolveHitToScope(rawHit);
    if (hitNode) return { id: hitNode.id, leavesGroup: false };
    if (this.context.getEnteredGroupId?.()) {
      return { id: this.resolveToRootScope(rawHit).id, leavesGroup: true };
    }
    return null;
  }

  /**
   * Whether a selected layer is under this point, even beneath others: a
   * right-click there keeps the selection, as in Figma (a bone over the
   * shape bound to it, say).
   */
  selectionAt(worldPoint: Vector2): boolean {
    const sg = this.context.sceneGraph;
    const entered = this.context.getEnteredGroupId?.() ?? null;
    for (const id of this.context.getSelectedIds()) {
      const node = sg.getNode(id);
      if (!node || node.type === 'artboard' || !node.visible) continue;
      if (this.context.isHiddenOnCanvas?.(id)) continue;
      const role = hitRole(sg, node, entered);
      if (role === 'skip') continue;
      if (this.isPointInNode(worldPoint, node, role) && clipsAllowPoint(sg, node, worldPoint)) {
        return true;
      }
    }
    return false;
  }

  /** Find an artboard whose top-left corner label was clicked. */
  private hitTestArtboardCorner(screenPoint: Vector2): Node | null {
    return artboardLabelAt(this.context.sceneGraph, this.context.camera, screenPoint);
  }

  /** Walk a hit node up to its root-level selectable ancestor. */
  /**
   * The group a step up from this entered one: its parent when that's a
   * group or symbol instance, else none (the top level, where an artboard's
   * or a bone's layers are picked too).
   */
  private scopeAround(groupId: string): string | null {
    const sg = this.context.sceneGraph;
    const parentId = sg.getNode(groupId)?.parent ?? null;
    const parent = parentId ? sg.getNode(parentId) : undefined;
    return parent && (parent.type === 'group' || parent.type === 'symbol-instance')
      ? parent.id
      : null;
  }

  private resolveToRootScope(hitNode: Node): Node {
    let current = hitNode;
    while (current.parent !== null) {
      const parent = this.context.sceneGraph.getNode(current.parent);
      if (!parent) break;
      // Bones are NOT groups, and artboards form their own selection scope.
      // A canvas click inside a frame should select its content, not the frame.
      if (parent.type === 'bone' || parent.type === 'artboard') break;
      current = parent;
    }
    return current;
  }

  /**
   * Walk a hit node up to the appropriate scope level based on enteredGroupId.
   * - If enteredGroupId is null: walk up to root-level ancestor (parent === null)
   * - If enteredGroupId is set: walk up to immediate child of that group
   * - Returns null if the node is not a descendant of the entered group
   */
  private resolveHitToScope(hitNode: Node): Node | null {
    const enteredGroupId = this.context.getEnteredGroupId?.() ?? null;

    if (enteredGroupId === null) return this.resolveToRootScope(hitNode);

    // Walk up to immediate child of the entered group
    // First verify the hit node is a descendant of the entered group
    let current = hitNode;

    // Check if current is the entered group itself — shouldn't select it
    if (current.id === enteredGroupId) return null;

    // Walk up until we find a node whose parent is the entered group
    while (current.parent !== enteredGroupId) {
      if (current.parent === null) {
        // Reached root without finding entered group — node is outside
        return null;
      }
      const parent = this.context.sceneGraph.getNode(current.parent);
      if (!parent) return null;
      current = parent;
    }
    return current;
  }

  /**
   * Check if a point is inside a node's bounds
   */
  /** Whether every selected layer is a bone. */
  private onlyBones(ids: Set<string>): boolean {
    return [...ids].every((id) => this.context.sceneGraph.getNode(id)?.type === 'bone');
  }

  /**
   * Whether a point hits a layer where it's drawn (T7.1): a shape inside its
   * fill and along its strokes, a closed boolean group where its result is
   * (`layerHit`); text, pictures, symbols and bound meshes by their box.
   */
  private isPointInNode(point: Vector2, node: Node, role: HitRole = 'paint'): boolean {
    if (node.type === 'bone') {
      // Near the bone itself: a diagonal bone's bounding box takes clicks far from it
      const inverse = mat3.invert(this.context.sceneGraph.getWorldTransform(node.id));
      if (!inverse) return false;
      const local = mat3.transformPoint(inverse, point);
      const along = Math.max(0, Math.min(node.length, local.x));
      const reach = Math.max(node.length * 0.15, 4) + this.screenPx(4);
      return Math.hypot(local.x - along, local.y) <= reach;
    }

    // A corner-warped picture is hit inside the quad it's drawn in (S15)
    if (node.type === 'image' && node.vertexOffsets) {
      const inverse = mat3.invert(this.context.sceneGraph.getWorldTransform(node.id));
      return inverse !== null && pointInImage(node, mat3.transformPoint(inverse, point));
    }

    const sg = this.context.sceneGraph;
    const grace = this.screenPx(HIT_GRACE_PX);
    if (node.type === 'group' && node.booleanOp) {
      return drawnHitAt(sg, node, point, grace, role) === true;
    }

    const bounds = this.getNodeBounds(node);
    if (!bounds) return false;

    // A layer the canvas draws bent (a bound mesh) keeps its posed box
    const shape = this.context.posedBounds?.(node.id) ? null : drawnShapeOf(node);
    if (shape) {
      // Its box (with its strokes' reach) first: most layers are nowhere near
      const margin = shapeReach(shape, sg.getWorldTransform(node.id), grace);
      if (!rect.contains(rect.expand(bounds, margin), point)) return false;
      return drawnHitAt(sg, node, point, grace, role) === true;
    }

    // A bound path keeps its (posed) box, a little wider to catch a thin one
    if (node.type === 'path') {
      const hitTolerance = this.screenPx(8);
      const expandedBounds = {
        x: bounds.x - hitTolerance,
        y: bounds.y - hitTolerance,
        width: Math.max(bounds.width, hitTolerance * 2) + hitTolerance * 2,
        height: Math.max(bounds.height, hitTolerance * 2) + hitTolerance * 2,
      };
      return rect.contains(expandedBounds, point);
    }

    return rect.contains(bounds, point);
  }

  /**
   * A node's box on the page: its own box (the one measure, `localBounds`)
   * through its world transform, or, for a selected bound mesh, its posed box. IK targets and Vitruvian switches are small
   * icons with a box of a fixed size on screen; a symbol instance is measured
   * by its symbol's artwork.
   */
  private getNodeBounds(node: Node): Rect | null {
    // A selected bound mesh is where its bones pose it
    const posed = this.context.posedBounds?.(node.id);
    if (posed) return posed;
    const local = this.ownBox(node);
    return local
      ? transformBoundsToWorld(local, this.context.sceneGraph.getWorldTransform(node.id))
      : null;
  }

  private ownBox(node: Node): Rect | null {
    switch (node.type) {
      case 'ik-target':
      case 'vitruvian': {
        const size = this.screenPx(16);
        return { x: -size / 2, y: -size / 2, width: size, height: size };
      }
      case 'symbol-instance': {
        const defs = this.context.getSymbolDefinitions?.() ?? [];
        const def = defs.find((d) => d.id === node.symbolId);
        if (!def || def.sceneGraphJSON.nodes.length === 0) return null;
        const box = getSymbolBounds(def.sceneGraphJSON.nodes, defs, new Set([def.id]));
        return box.width > 0 && box.height > 0 ? box : null;
      }
      default:
        return getNodeLocalBounds(node);
    }
  }

  /**
   * Get all nodes that intersect with the given rectangle,
   * scoped through resolveHitToScope to respect group entry.
   */
  private getNodesInRect(selectionRect: Rect): Node[] {
    const hitTolerance = this.screenPx(8);
    const scopedIds = new Set<string>();
    const scopedNodes: Node[] = [];
    const sg = this.context.sceneGraph;
    const entered = this.context.getEnteredGroupId?.() ?? null;
    const add = (node: Node) => {
      const scoped = this.resolveHitToScope(node);
      if (scoped && !scopedIds.has(scoped.id)) {
        scopedIds.add(scoped.id);
        scopedNodes.push(scoped);
      }
    };

    sg.traverseVisible((node) => {
      // The box ignores frames, locked layers and what's in a locked group
      if (node.type === 'artboard' || isEffectivelyLocked(sg, node)) return;
      if (this.context.isHiddenOnCanvas?.(node.id)) return;
      // What it touches where it's drawn (T7.1), inside its masks and frames
      const role = hitRole(sg, node, entered);
      if (role === 'skip') return;
      const reaching = clipsAllowRect(sg, node, selectionRect);
      if (!reaching) return;
      const grace = this.screenPx(MARQUEE_GRACE_PX);
      if (node.type === 'group' && node.booleanOp) {
        if (drawnTouchesRect(sg, node, reaching, grace, role)) add(node);
        return;
      }
      let bounds = this.getNodeBounds(node);
      if (!bounds) return;
      const shape = this.context.posedBounds?.(node.id) ? null : drawnShapeOf(node);
      if (shape) {
        const margin = shapeReach(shape, sg.getWorldTransform(node.id), grace);
        if (rect.intersects(reaching, rect.expand(bounds, margin))) {
          if (drawnTouchesRect(sg, node, reaching, grace, role)) add(node);
        }
        return;
      }

      // A bound path keeps its (posed) box, a little wider to catch a thin one
      if (node.type === 'path') {
        bounds = {
          x: bounds.x - hitTolerance,
          y: bounds.y - hitTolerance,
          width: Math.max(bounds.width, hitTolerance * 2) + hitTolerance * 2,
          height: Math.max(bounds.height, hitTolerance * 2) + hitTolerance * 2,
        };
      }

      if (rect.intersects(reaching, bounds)) add(node);
    });

    return scopedNodes;
  }

  // --------------------------------------------------------------------------
  // Public Accessors
  // --------------------------------------------------------------------------

  /**
   * Get the current marquee rectangle (for rendering)
   */
  getMarqueeRect(): Rect | null {
    return this.marqueeRect;
  }

  /**
   * Get current selection mode
   */
  getMode(): SelectionMode {
    return this.mode;
  }

  // --------------------------------------------------------------------------
  // Snap Helpers
  // --------------------------------------------------------------------------

  private publishSmartGuides(guides: SmartGuide[]): void {
    if (smartGuidesEqual(this.activeSmartGuides, guides)) return;
    this.activeSmartGuides = guides;
    this.context.onSmartGuidesChange?.(guides);
  }

  /** What smart guides line a move of these layers up with: the other layers' boxes. */
  private smartGuideTargets(movingIds: string[]): SmartGuideTarget[] {
    const sceneGraph = this.context.sceneGraph;
    const movingSet = new Set(movingIds);
    const targets: SmartGuideTarget[] = [];
    if (movingSet.size === 0) return targets;

    const isInsideMovingGroup = (node: Node): boolean => {
      let parentId = node.parent;
      while (parentId) {
        if (movingSet.has(parentId)) return true;
        parentId = sceneGraph.getNode(parentId)?.parent ?? null;
      }
      return false;
    };

    sceneGraph.traverseVisible((node) => {
      if (movingSet.has(node.id) || isInsideMovingGroup(node)) return;
      // A group bound contains its descendants. Don't use it as a target while
      // one of those descendants is being moved independently.
      if (
        node.type === 'group' &&
        movingIds.some((id) =>
          sceneGraph.getAncestors(id).some((ancestor) => ancestor.id === node.id)
        )
      ) {
        return;
      }
      // Rigging handles are editor controls rather than layout objects.
      if (node.type === 'bone' || node.type === 'ik-target' || node.type === 'vitruvian') return;

      const bounds = this.selectionManager.getSelectionBounds(new Set([node.id]), sceneGraph)?.rect;
      if (bounds) targets.push({ id: node.id, bounds });
    });
    return targets;
  }

  private snapValue(value: number): number {
    if (!this.context.getSnapToGrid?.()) return value;
    const grid = this.context.getGridSize?.() ?? 20;
    return Math.round(value / grid) * grid;
  }

  /**
   * Find the closest guide for a set of edge values along one axis.
   * Returns the snap offset to apply, or null if no guide is close enough.
   */
  private snapToGuide(edgeValues: number[], axis: 'x' | 'y'): number | null {
    if (!this.context.getSnapToGuides?.()) return null;
    const guides = this.context.getGuides?.() ?? [];
    const threshold = this.screenPx(5);
    let bestOffset: number | null = null;
    let bestDist = threshold;
    for (const g of guides) {
      if (g.axis !== axis) continue;
      for (const val of edgeValues) {
        const dist = Math.abs(val - g.position);
        if (dist < bestDist) {
          bestDist = dist;
          bestOffset = g.position - val;
        }
      }
    }
    return bestOffset;
  }

  /**
   * How far to shift a moved selection's world box so it snaps (S5): to a
   * ruler guide (any edge or the middle, within a few pixels) or else the
   * grid (its top left corner), each axis on its own; else, when asked, to
   * what smart guides find among `targets` (none for a nudge). Returns the
   * shift and the smart guides used.
   */
  private snapMovedBox(
    box: Rect,
    targets: SmartGuideTarget[] | null
  ): { offset: Vector2; guides: SmartGuide[] } {
    const gridEnabled = this.context.getSnapToGrid?.() ?? false;
    const guideEnabled = this.context.getSnapToGuides?.() ?? false;
    const left = box.x;
    const bottom = box.y;
    const right = left + box.width;
    const top = bottom + box.height;
    const smartSnap =
      targets && guideEnabled
        ? calculateSmartGuideSnap(box, targets, this.screenPx(6))
        : { offset: { x: 0, y: 0 }, guides: [] };

    const axis = (
      edges: number[],
      corner: number,
      name: 'x' | 'y'
    ): { offset: number; smart: boolean } => {
      const guide = guideEnabled ? this.snapToGuide(edges, name) : null;
      if (guide != null) return { offset: guide, smart: false };
      if (gridEnabled) return { offset: this.snapValue(corner) - corner, smart: false };
      return { offset: smartSnap.offset[name], smart: true };
    };
    const x = axis([left, right, (left + right) / 2], left, 'x');
    const y = axis([top, bottom, (top + bottom) / 2], top, 'y');

    // Smart guides drawn only for an axis they decided
    const guides = smartSnap.guides.filter((guide) =>
      guideAxis(guide) === 'x' ? x.smart : y.smart
    );
    return { offset: { x: x.offset, y: y.offset }, guides };
  }

  /**
   * How a resize of these layers snaps the edges it moves (S20), each axis
   * on its own as a move's box does: to a ruler guide a few pixels away, else
   * the grid, else (with guides on) another layer's edge or middle, whose
   * smart guide is drawn.
   */
  private resizeSnap(ids: string[]): ResizeSnap {
    const targets = this.smartGuideTargets(ids);
    return (edges, box) => {
      const gridEnabled = this.context.getSnapToGrid?.() ?? false;
      const guideEnabled = this.context.getSnapToGuides?.() ?? false;
      const guides: SmartGuide[] = [];
      const axis = (value: number | undefined, name: 'x' | 'y'): number => {
        if (value === undefined) return 0;
        const guide = this.snapToGuide([value], name);
        if (guide != null) return guide;
        if (gridEnabled) return this.snapValue(value) - value;
        if (!guideEnabled) return 0;
        const span =
          name === 'x'
            ? { start: box.y, end: box.y + box.height }
            : { start: box.x, end: box.x + box.width };
        const smart = snapEdgeToTargets(name, value, span, targets, this.screenPx(6));
        if (!smart) return 0;
        guides.push(...smart.guides);
        return smart.offset;
      };
      return { offset: { x: axis(edges.x, 'x'), y: axis(edges.y, 'y') }, guides };
    };
  }

  // --------------------------------------------------------------------------
  // Private Helpers
  // --------------------------------------------------------------------------

  private getArrowDelta(key: string, amount: number): Vector2 {
    switch (key) {
      case 'ArrowUp':
        return { x: 0, y: amount }; // World Y-up: increase Y = move up on screen
      case 'ArrowDown':
        return { x: 0, y: -amount }; // World Y-up: decrease Y = move down on screen
      case 'ArrowLeft':
        return { x: -amount, y: 0 };
      case 'ArrowRight':
        return { x: amount, y: 0 };
      default:
        return { x: 0, y: 0 };
    }
  }

  /** The cursor for what's under the pointer: a handle's, else the default. Whether it's over a handle. */
  private updateCursorForHover(screenPos: Vector2): boolean {
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size === 0) {
      this.currentCursor = 'default';
      return false;
    }
    if (this.pivotUnder(selectedIds, screenPos)) {
      this.currentCursor = 'move';
      return true;
    }

    const displayResult = this.frameOf(selectedIds);

    if (!displayResult) {
      this.currentCursor = 'default';
      return false;
    }

    const { bounds, rotation } = displayResult;
    const hitHandle = this.transformHandles.hitTest(
      screenPos,
      bounds,
      this.context.camera,
      rotation
    );

    if (hitHandle) {
      this.currentCursor = this.transformHandles.getCursor(hitHandle);
    } else {
      this.currentCursor = 'default';
    }
    return hitHandle !== null;
  }

  /**
   * The point a rotate drag turns the selection about, in world space: the
   * running drag's, else the one the next drag would use. Null when nothing
   * can turn (no selection, or artboards alone).
   */
  getRotationPivot(): Vector2 | null {
    if (this.gesture instanceof RotateGesture) return { ...this.gesture.pivot };
    if (this.gesture instanceof PivotGesture) return { ...this.gesture.at };
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size === 0) return null;
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);
    return this.rotationPivotOf(this.turningIds(selectedIds));
  }

  /**
   * Where the pivot being dragged is now (T7.4), the same object until it
   * moves again; null when none is (before its first move, too).
   */
  getPivotDrag(): Readonly<Vector2> | null {
    return this.gesture instanceof PivotGesture && this.gesture.changed ? this.gesture.at : null;
  }

  /**
   * The pivot whose ring is under the pointer: one layer selected whose
   * pivot can move (selection/pivot.ts), the ring within PIVOT_HIT_PX.
   */
  private pivotUnder(
    selectedIds: Set<string>,
    screenPos: Vector2
  ): { id: string; at: Vector2; frame: SelectionFrame } | null {
    if (!this.context.setPivot || selectedIds.size !== 1) return null;
    const ids = this.turningIds(selectedIds);
    const id = ids[0];
    const node = id !== undefined ? this.context.sceneGraph.getNode(id) : undefined;
    if (!node || ids.length !== 1 || !pivotKind(node, this.context.sceneGraph)) return null;
    const frame = this.frameOf(ids);
    if (!frame) return null;
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);
    const zoom = this.context.camera.zoom;
    const { width, height } = frame.bounds.rect;
    if (Math.min(width, height) * zoom < PIVOT_MIN_FRAME_PX) return null;
    const at = this.selectionManager.getRotationPivot(ids, this.context.sceneGraph, frame);
    const onScreen = this.context.camera.worldToScreen(at);
    if (vec2.distance(onScreen, screenPos) > PIVOT_HIT_PX) return null;
    return { id: node.id, at, frame };
  }

  /** One layer's pivot placed by hand, which an Alt-resize goes about (T7.4); else null. */
  private placedPivotOf(ids: string[]): Vector2 | null {
    if (ids.length !== 1) return null;
    const id = ids[0]!;
    if (!this.context.sceneGraph.getNode(id)?.pivotPlaced) return null;
    const m = this.context.sceneGraph.getWorldTransform(id);
    return { x: m.tx, y: m.ty };
  }

  /** The selected layers the rotate handle turns: the movable ones, artboards left out. */
  private turningIds(selectedIds: Set<string>): string[] {
    const sg = this.context.sceneGraph;
    return this.movableSelectionIds(selectedIds).filter(
      (id) => sg.getNode(id)?.type !== 'artboard'
    );
  }

  /** Where these layers turn round: one's own pivot, else their frame's center. */
  private rotationPivotOf(ids: string[]): Vector2 | null {
    if (ids.length === 0) return null;
    const frame = this.frameOf(ids);
    return frame
      ? this.selectionManager.getRotationPivot(ids, this.context.sceneGraph, frame)
      : null;
  }

  /**
   * The selection's frame: the box the canvas draws round it (T3.3), bound
   * meshes where their bones pose them.
   */
  private frameOf(ids: Iterable<string>): SelectionFrame | null {
    return getSelectionFrame(ids, this.context.sceneGraph, {
      symbols: this.context.getSymbolDefinitions?.() ?? [],
      posed: this.context.posedBounds,
    });
  }

  /** Escape mid-gesture: a move, resize or rotate goes back, a box select goes (T2.1). */
  cancel(): boolean {
    if (this.gesture) {
      this.gesture.cancel();
      this.forgetGesture();
      this.revertBegunChange();
      return true;
    }
    if (this.mode === 'marquee') {
      // Cancel marquee selection
      this.marqueeRect = null;
      this.startPoint = null;
      this.mode = 'idle';
      this.state.isDragging = false;
      return true;
    }
    return false;
  }

  isBusy(): boolean {
    return this.mode !== 'idle';
  }

  /**
   * Reset all transient state when tool is deactivated
   */
  onDeactivate(): void {
    // A drag left mid-way goes back, as Escape would have it (S28)
    this.cancel();
    this.forgetGesture();
    this.currentCursor = 'default';
    this.context.setHoveredLayer?.(null);
    // The entered group stays entered, so the next tool draws into it (D18)
  }

  /** Layers stay where the new scene has them: the move, resize or turn is only forgotten. */
  abandon(): void {
    this.forgetGesture();
    this.endChange();
  }

  /**
   * Shift or Alt down or up mid-drag: the gesture follows at once, where
   * the pointer is (S24), not when it next moves. Nothing before it's moved.
   */
  private followModifiers(event: KeyboardEvent): void {
    if (!this.gesture?.changed || !this.lastPointer) return;
    this.gesture.update(this.lastPointer, event.shiftKey, event.altKey);
  }

  private forgetGesture(): void {
    this.lastPointer = null;
    this.mode = 'idle';
    this.state.isDragging = false;
    this.startPoint = null;
    this.marqueeRect = null;
    this.gesture = null;
    this.copyOnDrag = false;
    this.pointsOnRelease = null;
    this.publishSmartGuides([]);
  }
}
