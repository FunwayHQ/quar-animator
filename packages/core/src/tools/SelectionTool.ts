/**
 * Selection Tool for Quar Animator
 * Selects, moves, and resizes shapes
 */

import type { CanvasPointerEvent, Node, Vector2, Rect, Matrix3 } from '@quar/types';
import { BaseTool, artboardLabelAt, type ToolContext } from './BaseTool';
import { vec2, rect, mat3 } from '../math';
import { SelectionManager } from '../selection/SelectionManager';
import { TransformHandles } from '../selection/TransformHandles';
import { getPolygonBounds, getPathBounds } from '../path/pathUtils';
import { getTextLocalBounds } from '../font/textPlacement';
import { getSymbolBounds } from '../symbols/symbolResolver';
import { isEffectivelyLocked } from '../SceneGraph';
import { pointInImage } from '../selection/localBounds';
import { calculateSmartGuideSnap, type SmartGuide, type SmartGuideTarget } from './smartGuides';
import type { SelectionGesture } from './selection/SelectionGesture';
import { MoveGesture, translateRect, worldDeltaToLocal } from './selection/MoveGesture';
import { ResizeGesture } from './selection/ResizeGesture';
import { RotateGesture } from './selection/RotateGesture';

export { textResizeAfterHandle } from './selection/resizeAdapters';

/**
 * Transform a local-space AABB through a world matrix and return the new AABB.
 */
function transformBoundsToWorld(localBounds: Rect, worldMatrix: Matrix3): Rect {
  const { x, y, width, height } = localBounds;
  const corners = [
    mat3.transformPoint(worldMatrix, { x, y }),
    mat3.transformPoint(worldMatrix, { x: x + width, y }),
    mat3.transformPoint(worldMatrix, { x: x + width, y: y + height }),
    mat3.transformPoint(worldMatrix, { x, y: y + height }),
  ];

  let minX = corners[0]!.x;
  let minY = corners[0]!.y;
  let maxX = corners[0]!.x;
  let maxY = corners[0]!.y;
  for (let i = 1; i < 4; i++) {
    if (corners[i]!.x < minX) minX = corners[i]!.x;
    if (corners[i]!.y < minY) minY = corners[i]!.y;
    if (corners[i]!.x > maxX) maxX = corners[i]!.x;
    if (corners[i]!.y > maxY) maxY = corners[i]!.y;
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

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

type SelectionMode = 'idle' | 'selecting' | 'moving' | 'marquee' | 'resizing' | 'rotating';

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
    // Only handle left mouse button
    if (event.button !== 0) return;
    // A new gesture: its change, if any, makes a step of its own
    this.endChange();

    // Sync symbol definitions to selectionManager for symbol-instance bounds
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);

    const worldPos = { ...event.worldPosition };
    const screenPos = { ...event.screenPosition };
    this.startPoint = worldPos;
    this.state.startWorldPos = worldPos;

    // First, check if clicking on a transform handle (if there's a selection)
    // Skip transform handle check on double-click — double-click should enter group/text edit
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size > 0 && event.clickCount !== 2) {
      const displayResult = this.selectionManager.getSelectionBoundsForDisplay(
        selectedIds,
        this.context.sceneGraph
      );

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
            new ResizeGesture(this.context, resized, hitHandle, bounds, rotation, worldPos)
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

    // Double-click on a group, artboard, or symbol instance to enter it
    if (
      event.clickCount === 2 &&
      hitNode &&
      (hitNode.type === 'group' ||
        hitNode.type === 'artboard' ||
        hitNode.type === 'symbol-instance')
    ) {
      this.context.setEnteredGroupId?.(hitNode.id);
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
      const box =
        this.selectionManager.getSelectionBounds(new Set(movingIds), this.context.sceneGraph)
          ?.rect ?? null;
      const targets = this.smartGuideTargets(movingIds);
      this.publishSmartGuides([]);
      this.beginGesture(
        'moving',
        new MoveGesture(
          this.context,
          movingIds,
          worldPos,
          box,
          (moved) => this.snapMovedBox(moved, targets),
          (guides) => this.publishSmartGuides(guides)
        )
      );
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
    // Update cursor based on handle hover when not dragging
    if (!this.state.isDragging) {
      this.updateCursorForHover(event.screenPosition);
    }

    if (!this.state.isDragging || !this.startPoint) return;

    const worldPos = { ...event.worldPosition };
    this.state.currentWorldPos = worldPos;

    if (this.gesture) {
      // Its undo step comes with its first move (T2.2)
      this.beginChange();
      this.gesture.update(worldPos, event.shiftKey, event.altKey);
    } else if (this.mode === 'marquee') {
      // Update marquee rectangle
      this.marqueeRect = rect.fromPoints(this.startPoint, worldPos);
    }
  }

  onPointerUp(event: CanvasPointerEvent): void {
    if (this.gesture) {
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

    // Traverse in reverse order (top to bottom in render order)
    this.context.sceneGraph.traverseVisible((node) => {
      // Artboard backgrounds should not intercept clicks on their contents.
      // The frame itself is hit-tested separately at its top-left corner.
      // Clicks pass through locked layers, and what's in a locked group (F053)
      if (node.type === 'artboard' || isEffectivelyLocked(this.context.sceneGraph, node)) return;
      // Nor can hidden bones be picked off the canvas
      if (this.context.isHiddenOnCanvas?.(node.id)) return;
      if (this.isPointInNode(worldPoint, node)) {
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
    for (const id of this.context.getSelectedIds()) {
      const node = sg.getNode(id);
      if (!node || node.type === 'artboard' || !node.visible) continue;
      if (this.context.isHiddenOnCanvas?.(id)) continue;
      if (this.isPointInNode(worldPoint, node)) return true;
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

  private isPointInNode(point: Vector2, node: Node): boolean {
    if (node.type === 'bone') {
      // Near the bone itself: a diagonal bone's bounding box takes clicks far from it
      const inverse = mat3.invert(this.context.sceneGraph.getWorldTransform(node.id));
      if (!inverse) return false;
      const local = mat3.transformPoint(inverse, point);
      const along = Math.max(0, Math.min(node.length, local.x));
      const reach = Math.max(node.length * 0.15, 4) + 4 / this.context.camera.zoom;
      return Math.hypot(local.x - along, local.y) <= reach;
    }

    // A corner-warped picture is hit inside the quad it's drawn in (S15)
    if (node.type === 'image' && node.vertexOffsets) {
      const inverse = mat3.invert(this.context.sceneGraph.getWorldTransform(node.id));
      return inverse !== null && pointInImage(node, mat3.transformPoint(inverse, point));
    }

    const bounds = this.getNodeBounds(node);
    if (!bounds) return false;

    // For paths, expand the bounds by a hit tolerance to make thin paths easier to select
    if (node.type === 'path') {
      const hitTolerance = 8 / this.context.camera.zoom; // 8 screen pixels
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
   * Get the axis-aligned bounding box of a node in world space
   */
  private getNodeBounds(node: Node): Rect | null {
    const transform = node.transform;

    // Get local-space AABB (geometry centered at local origin)
    let localBounds: Rect | null = null;

    switch (node.type) {
      case 'rectangle': {
        const anchor = transform.anchor;
        localBounds = {
          x: -node.width * anchor.x,
          y: -node.height * anchor.y,
          width: node.width,
          height: node.height,
        };
        break;
      }
      case 'ellipse': {
        localBounds = {
          x: -node.radiusX,
          y: -node.radiusY,
          width: node.radiusX * 2,
          height: node.radiusY * 2,
        };
        break;
      }
      case 'polygon': {
        localBounds = getPolygonBounds(0, 0, node.radius, node.sides, 1, 1, node.innerRadius);
        break;
      }
      case 'path': {
        const primaryBounds = getPathBounds(node.points, node.closed);
        if (primaryBounds && node.subpaths && node.subpaths.length > 0) {
          let minX = primaryBounds.x,
            maxX = primaryBounds.x + primaryBounds.width;
          let minY = primaryBounds.y,
            maxY = primaryBounds.y + primaryBounds.height;
          for (const sp of node.subpaths) {
            const spB = getPathBounds(sp, true);
            if (spB) {
              minX = Math.min(minX, spB.x);
              maxX = Math.max(maxX, spB.x + spB.width);
              minY = Math.min(minY, spB.y);
              maxY = Math.max(maxY, spB.y + spB.height);
            }
          }
          localBounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        } else {
          localBounds = primaryBounds;
        }
        break;
      }
      case 'text': {
        localBounds = getTextLocalBounds(node);
        break;
      }
      case 'image':
      case 'video': {
        const anchor = transform.anchor;
        localBounds = {
          x: -node.width * anchor.x,
          y: -node.height * anchor.y,
          width: node.width,
          height: node.height,
        };
        break;
      }
      case 'bone': {
        const halfH = Math.max(node.length * 0.15, 4);
        localBounds = { x: 0, y: -halfH, width: node.length, height: halfH * 2 };
        break;
      }
      case 'artboard': {
        const anchor = transform.anchor;
        localBounds = {
          x: -node.width * anchor.x,
          y: -node.height * anchor.y,
          width: node.width,
          height: node.height,
        };
        break;
      }
      case 'symbol-instance': {
        // Compute bounds from the resolved symbol definition
        const defs = this.context.getSymbolDefinitions?.() ?? [];
        const symNode = node;
        const def = defs.find((d) => d.id === symNode.symbolId);
        if (def && def.sceneGraphJSON.nodes.length > 0) {
          const symBounds = getSymbolBounds(def.sceneGraphJSON.nodes, defs, new Set([def.id]));
          if (symBounds.width > 0 && symBounds.height > 0) {
            localBounds = {
              x: symBounds.x,
              y: symBounds.y,
              width: symBounds.width,
              height: symBounds.height,
            };
          }
        }
        break;
      }
      case 'ik-target':
      case 'vitruvian': {
        // IK targets and vitruvian nodes are small icons — use a fixed screen-size hitbox
        const hitSize = 16 / this.context.camera.zoom;
        localBounds = {
          x: -hitSize / 2,
          y: -hitSize / 2,
          width: hitSize,
          height: hitSize,
        };
        break;
      }
      default:
        return null;
    }

    if (!localBounds) return null;

    // For nested nodes (children of groups), use full world transform so
    // bounds are in world space. For root nodes, skip anchor offset since
    // local geometry already accounts for it via explicit offsets like -width*anchor.x.
    let worldMatrix: Matrix3;
    if (node.parent) {
      worldMatrix = this.context.sceneGraph.getWorldTransform(node.id);
    } else {
      worldMatrix = mat3.compose(transform.position, transform.rotation, transform.scale);
    }

    return transformBoundsToWorld(localBounds, worldMatrix);
  }

  /**
   * Get all nodes that intersect with the given rectangle,
   * scoped through resolveHitToScope to respect group entry.
   */
  private getNodesInRect(selectionRect: Rect): Node[] {
    const hitTolerance = 8 / this.context.camera.zoom; // 8 screen pixels
    const scopedIds = new Set<string>();
    const scopedNodes: Node[] = [];

    this.context.sceneGraph.traverseVisible((node) => {
      // The box ignores frames, locked layers and what's in a locked group
      if (node.type === 'artboard' || isEffectivelyLocked(this.context.sceneGraph, node)) return;
      if (this.context.isHiddenOnCanvas?.(node.id)) return;
      let bounds = this.getNodeBounds(node);
      if (!bounds) return;

      // For paths, expand bounds to make thin paths easier to marquee select
      if (node.type === 'path') {
        bounds = {
          x: bounds.x - hitTolerance,
          y: bounds.y - hitTolerance,
          width: Math.max(bounds.width, hitTolerance * 2) + hitTolerance * 2,
          height: Math.max(bounds.height, hitTolerance * 2) + hitTolerance * 2,
        };
      }

      if (rect.intersects(selectionRect, bounds)) {
        const scoped = this.resolveHitToScope(node);
        if (scoped && !scopedIds.has(scoped.id)) {
          scopedIds.add(scoped.id);
          scopedNodes.push(scoped);
        }
      }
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
    const threshold = 5 / this.context.camera.zoom;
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
        ? calculateSmartGuideSnap(box, targets, 6 / this.context.camera.zoom)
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
    const guides = smartSnap.guides.filter((guide) => {
      const along =
        guide.kind === 'alignment' ? guide.axis : guide.from.y === guide.to.y ? 'x' : 'y';
      return along === 'x' ? x.smart : y.smart;
    });
    return { offset: { x: x.offset, y: y.offset }, guides };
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

  /**
   * Update cursor based on handle hover
   */
  private updateCursorForHover(screenPos: Vector2): void {
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size === 0) {
      this.currentCursor = 'default';
      return;
    }

    const displayResult = this.selectionManager.getSelectionBoundsForDisplay(
      selectedIds,
      this.context.sceneGraph
    );

    if (!displayResult) {
      this.currentCursor = 'default';
      return;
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
  }

  /**
   * The point a rotate drag turns the selection about, in world space: the
   * running drag's, else the one the next drag would use. Null when nothing
   * can turn (no selection, or artboards alone).
   */
  getRotationPivot(): Vector2 | null {
    if (this.gesture instanceof RotateGesture) return { ...this.gesture.pivot };
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size === 0) return null;
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);
    return this.rotationPivotOf(this.turningIds(selectedIds));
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
    const sg = this.context.sceneGraph;
    const frame = this.selectionManager.getSelectionBoundsForDisplay(new Set(ids), sg);
    return frame ? this.selectionManager.getRotationPivot(ids, sg, frame) : null;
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
    // Exit group when switching away from selection tool
    this.context.setEnteredGroupId?.(null);
  }

  /** Layers stay where the new scene has them: the move, resize or turn is only forgotten. */
  abandon(): void {
    this.forgetGesture();
    this.endChange();
  }

  private forgetGesture(): void {
    this.mode = 'idle';
    this.state.isDragging = false;
    this.startPoint = null;
    this.marqueeRect = null;
    this.gesture = null;
    this.publishSmartGuides([]);
  }
}
