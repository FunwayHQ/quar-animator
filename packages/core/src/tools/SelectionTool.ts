/**
 * Selection Tool for Quar Animator
 * Selects, moves, and resizes shapes
 */

import type {
  CanvasPointerEvent,
  Node,
  Vector2,
  Rect,
  Matrix3,
  TextNode,
  TextResize,
  ImageNode,
} from '@quar/types';
import { BaseTool, artboardLabelAt, type ToolContext } from './BaseTool';
import { vec2, rect, mat3 } from '../math';
import { SelectionManager } from '../selection/SelectionManager';
import { TransformHandles } from '../selection/TransformHandles';
import type { HandlePosition, SelectionBounds } from '../selection/types';
import { getPolygonBounds, getPathBounds } from '../path/pathUtils';
import { getTextLocalBounds } from '../font/textPlacement';
import { getTextNodeBounds } from '../font/textMetrics';
import { getSymbolBounds } from '../symbols/symbolResolver';
import { isEffectivelyLocked } from '../SceneGraph';
import { pointInImage } from '../selection/localBounds';
import { calculateSmartGuideSnap, type SmartGuide, type SmartGuideTarget } from './smartGuides';

/**
 * Transform a local-space AABB through a world matrix and return the new AABB.
 */
/**
 * A scale resized by `factor`, keeping its sign: a flipped layer (scale −1)
 * stays flipped as it grows or shrinks, and never gets thinner than 0.01.
 */
function resizedScale(scale: number, factor: number): number {
  return (scale < 0 ? -1 : 1) * Math.max(0.01, Math.abs(scale * factor));
}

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

function translateRect(bounds: Rect, offset: Vector2): Rect {
  return { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y };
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

interface ResizeState {
  handle: HandlePosition;
  initialBounds: SelectionBounds;
  initialNodeStates: Map<string, NodeResizeState>;
  /** Display rotation (degrees) of a single rotated node, so the drag delta can
   * be mapped into the node's own axes. 0 for multi-selection / unrotated. */
  rotation: number;
  /**
   * Each resized artboard's world transform as the drag began, with its
   * direct layers' positions then: they're placed from its middle, which
   * moves, so they're shifted back to stay where they are.
   */
  artboards: Map<string, { world: Matrix3; children: Map<string, Vector2> }>;
}

interface RotationState {
  /** The point the selection turns about, in world space (getRotationPivot). */
  pivot: Vector2;
  initialAngle: number; // Angle from the pivot to the start point (radians)
  /** Degrees turned so far, counted past ±180° (a turn and a half is 540°). */
  turned: number;
  /** Each turning node as it was when the drag began. */
  nodes: Map<string, RotatingNode>;
}

interface RotatingNode {
  rotation: number;
  /** Its position, in its parent's space */
  position: Vector2;
  /** Its origin on the page */
  worldOrigin: Vector2;
  /** Page → its parent's space (null at the top level) */
  parentInverse: Matrix3 | null;
  /** −1 inside a flipped parent, where a turn on the page is the other way round in its own space */
  sign: 1 | -1;
}

interface NodeResizeState {
  position: Vector2;
  worldPosition: Vector2; // World-space position for proportional mapping
  parentWorldTransform?: Matrix3; // Parent's world transform (for local↔world conversion)
  width?: number;
  height?: number;
  radiusX?: number;
  radiusY?: number;
  radius?: number; // For polygon nodes
  scale?: Vector2; // For polygon non-uniform scaling
  textBox?: { width: number; height: number }; // Text box size, in the text's own units
  /** A picture's corner warp as the drag began: it scales with the picture (S15). */
  vertexOffsets?: ImageNode['vertexOffsets'];
  /** How text sized as the drag began, put back by Escape (S11). */
  textSizing?: Pick<TextNode, 'textResize' | 'boxWidth' | 'boxHeight'>;
}

/** A picture's corner warp, stretched with it. */
function scaleOffsets(
  offsets: NonNullable<ImageNode['vertexOffsets']>,
  sx: number,
  sy: number
): NonNullable<ImageNode['vertexOffsets']> {
  const scale = (o: Vector2): Vector2 => ({ x: o.x * sx, y: o.y * sy });
  return [scale(offsets[0]), scale(offsets[1]), scale(offsets[2]), scale(offsets[3])];
}

/**
 * How text sizes after a handle drag, as in Figma: a side handle gives auto
 * width text a width to wrap at (auto height); any handle that changes the
 * height makes it a fixed size box.
 */
export function textResizeAfterHandle(
  current: TextResize | undefined,
  handle: HandlePosition
): TextResize {
  if (handle === 'left' || handle === 'right') {
    return current === 'fixed' ? 'fixed' : 'auto-height';
  }
  return 'fixed';
}

// ============================================================================
// SelectionTool Class
// ============================================================================

export class SelectionTool extends BaseTool {
  readonly type = 'selection' as const;
  readonly cursor = 'default';

  private mode: SelectionMode = 'idle';
  private startPoint: Vector2 | null = null;
  private marqueeRect: Rect | null = null;
  private moveStartPositions: Map<string, Vector2> = new Map();
  private moveStartBounds: Rect | null = null;
  private moveGuideTargets: SmartGuideTarget[] = [];
  private activeSmartGuides: SmartGuide[] = [];

  // Resize/rotation infrastructure
  private selectionManager: SelectionManager;
  private transformHandles: TransformHandles;
  private resizeState: ResizeState | null = null;
  private rotationState: RotationState | null = null;
  private currentCursor: string = 'default';
  private nudgeUndoPushed: boolean = false;
  private moveUndoPushed: boolean = false;
  /** True once a resize/rotate gesture has actually moved the pointer (not just a click). */
  private dragMoved: boolean = false;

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
          // Prevent rotation on artboard nodes
          const allArtboards = [...selectedIds].every((id) => {
            const n = this.context.sceneGraph.getNode(id);
            return n?.type === 'artboard';
          });
          if (allArtboards) {
            // Skip rotation — artboards cannot be rotated
            return;
          }
          // Start rotation operation
          this.context.onTransformStart?.();
          this.mode = 'rotating';
          this.state.isDragging = true;
          this.dragMoved = false;

          // The movable selected nodes turn about one point, and the angle
          // is measured round it
          const ids = this.movableSelectionIds(selectedIds);
          const pivot = this.selectionManager.getRotationPivot(
            ids,
            this.context.sceneGraph,
            displayResult
          );
          const initialAngle = Math.atan2(worldPos.y - pivot.y, worldPos.x - pivot.x);
          this.rotationState = {
            pivot,
            initialAngle,
            nodes: this.captureRotatingNodes(ids),
            turned: 0,
          };
          return;
        } else if (hitHandle && !this.onlyBones(selectedIds)) {
          // Start resize operation (bones have no size to resize)
          this.context.onTransformStart?.();
          this.mode = 'resizing';
          this.state.isDragging = true;
          this.dragMoved = false;
          const resized = new Set(this.movableSelectionIds(selectedIds));
          this.resizeState = {
            handle: hitHandle,
            initialBounds: bounds,
            initialNodeStates: this.captureNodeStates(resized),
            rotation,
            artboards: this.captureArtboardContent(resized),
          };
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

      // Start move mode (undo snapshot deferred to first actual move)
      this.moveUndoPushed = false;
      this.mode = 'moving';
      this.state.isDragging = true;

      // Store initial positions of the movable selected nodes (skip locked
      // nodes and descendants of other selected nodes).
      this.moveStartPositions.clear();
      const movingIds = this.movableSelectionIds(selectedIds);
      for (const id of movingIds) {
        const node = this.context.sceneGraph.getNode(id);
        if (node) {
          this.moveStartPositions.set(id, { ...node.transform.position });
        }
      }
      this.prepareSmartGuideTargets(movingIds);
      this.publishSmartGuides([]);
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

    if (this.mode === 'resizing' && this.resizeState) {
      this.dragMoved = true;
      this.performResize(worldPos, event.shiftKey, event.altKey);
      return;
    }

    if (this.mode === 'rotating' && this.rotationState) {
      this.dragMoved = true;
      this.performRotation(worldPos, event.shiftKey);
      return;
    }

    if (this.mode === 'moving') {
      // Push undo on first actual move, not on click
      if (!this.moveUndoPushed) {
        this.context.onTransformStart?.();
        this.moveUndoPushed = true;
      }
      // Move selected nodes. Convert the world delta into each node's parent
      // frame so children of scaled/rotated groups track the cursor correctly.
      const pointerDelta = vec2.subtract(worldPos, this.startPoint);
      const guideEnabled = this.context.getSnapToGuides?.() ?? false;
      const smartSnap =
        guideEnabled && this.moveStartBounds
          ? calculateSmartGuideSnap(
              translateRect(this.moveStartBounds, pointerDelta),
              this.moveGuideTargets,
              6 / this.context.camera.zoom
            )
          : { offset: { x: 0, y: 0 }, guides: [] };
      this.publishSmartGuides(smartSnap.guides);
      const worldDelta = vec2.add(pointerDelta, smartSnap.offset);

      for (const [id, startPos] of this.moveStartPositions) {
        const node = this.context.sceneGraph.getNode(id);
        if (node) {
          const localDelta = this.worldDeltaToLocal(node, worldDelta);
          const rawPos = vec2.add(startPos, localDelta);
          const newPos = this.snapNodePosition(node, rawPos);
          this.context.sceneGraph.updateNode(id, {
            transform: {
              ...node.transform,
              position: newPos,
            },
          });
        }
      }
    } else if (this.mode === 'marquee') {
      // Update marquee rectangle
      this.marqueeRect = rect.fromPoints(this.startPoint, worldPos);
    }
  }

  onPointerUp(event: CanvasPointerEvent): void {
    if (this.mode === 'moving' && this.moveUndoPushed) {
      // Only reached when the pointer actually moved (moveUndoPushed is set on the
      // first real move), so a zero-movement click never reparents or keyframes.
      // Move completed - notify for auto-keyframe; keyed where it was moved,
      // before a change of parent re-expresses the keys in the new parent's space.
      // Only the layers moved: not locked ones, a moved group's content or a
      // mesh its bones carried (S9)
      const moved = new Set(this.moveStartPositions.keys());
      this.context.onTransformComplete?.(moved, 'move');
      // Auto-reparent: check if moved nodes should be placed in/out of artboards
      this.autoReparentAfterMove(moved);
    } else if (this.mode === 'resizing') {
      // Resize completed - only fire completion if an actual drag occurred
      if (this.dragMoved) {
        this.finishArtboardContent();
        const resized = new Set(this.resizeState?.initialNodeStates.keys() ?? []);
        this.context.onTransformComplete?.(resized, 'resize');
      }
      this.resizeState = null;
    } else if (this.mode === 'rotating') {
      // Rotation completed - only fire completion if an actual drag occurred.
      // Layers that turned about a point other than their origin moved too
      if (this.dragMoved && this.rotationState) {
        const sg = this.context.sceneGraph;
        const turned = new Set(this.rotationState.nodes.keys());
        const moved = new Set(
          [...this.rotationState.nodes]
            .filter(([id, start]) => {
              const now = sg.getNode(id)?.transform.position;
              return now && (now.x !== start.position.x || now.y !== start.position.y);
            })
            .map(([id]) => id)
        );
        this.context.onTransformComplete?.(turned, 'rotate');
        if (moved.size > 0) this.context.onTransformComplete?.(moved, 'move');
      }
      this.rotationState = null;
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
    this.mode = 'idle';
    this.startPoint = null;
    this.marqueeRect = null;
    this.moveStartPositions.clear();
    this.moveStartBounds = null;
    this.moveGuideTargets = [];
    this.publishSmartGuides([]);
    this.dragMoved = false;
    this.state.isDragging = false;
    this.currentCursor = 'default';
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    const selectedIds = this.context.getSelectedIds();

    switch (event.key) {
      case 'Delete':
      case 'Backspace':
        // Delete selected nodes (never delete locked nodes from the canvas)
        if (selectedIds.size > 0) {
          const deletable = [...selectedIds].filter((id) => !this.isLocked(id));
          if (deletable.length > 0) {
            this.context.onTransformStart?.();
            for (const id of deletable) {
              this.context.sceneGraph.removeNode(id);
            }
            this.context.clearSelection();
          }
        }
        break;

      case 'Escape':
        // Cancel current operation or clear selection
        if (this.mode === 'moving' && this.state.isDragging) {
          // Revert move
          for (const [id, startPos] of this.moveStartPositions) {
            const node = this.context.sceneGraph.getNode(id);
            if (node) {
              this.context.sceneGraph.updateNode(id, {
                transform: {
                  ...node.transform,
                  position: startPos,
                },
              });
            }
          }
          this.mode = 'idle';
          this.state.isDragging = false;
          this.moveStartPositions.clear();
          this.moveStartBounds = null;
          this.moveGuideTargets = [];
          this.publishSmartGuides([]);
        } else if (this.mode === 'resizing' && this.resizeState) {
          // Revert resize to initial node states
          for (const [id, initialState] of this.resizeState.initialNodeStates) {
            const node = this.context.sceneGraph.getNode(id);
            if (!node) continue;

            const updates: Record<string, unknown> = {
              transform: {
                ...node.transform,
                position: initialState.position,
                ...(initialState.scale ? { scale: initialState.scale } : {}),
              },
            };
            if (initialState.width !== undefined) updates.width = initialState.width;
            if (initialState.height !== undefined) updates.height = initialState.height;
            if (initialState.radiusX !== undefined) updates.radiusX = initialState.radiusX;
            if (initialState.radiusY !== undefined) updates.radiusY = initialState.radiusY;
            if (initialState.radius !== undefined) updates.radius = initialState.radius;
            // A text box's size and sizing (a side handle makes auto width text wrap)
            if (initialState.textSizing) Object.assign(updates, initialState.textSizing);
            if (initialState.vertexOffsets) updates.vertexOffsets = initialState.vertexOffsets;

            this.context.sceneGraph.updateNode(id, updates as Partial<Node>);
          }
          // And what's on a resized artboard
          for (const { children } of this.resizeState.artboards.values()) {
            this.placeLayers(children, null);
          }
          this.resizeState = null;
          this.mode = 'idle';
          this.state.isDragging = false;
        } else if (this.mode === 'rotating' && this.rotationState) {
          // Put each node's rotation and position back
          for (const [id, start] of this.rotationState.nodes) {
            const node = this.context.sceneGraph.getNode(id);
            if (node) {
              this.context.sceneGraph.updateNode(id, {
                transform: {
                  ...node.transform,
                  rotation: start.rotation,
                  position: { ...start.position },
                },
              });
            }
          }
          this.rotationState = null;
          this.mode = 'idle';
          this.state.isDragging = false;
        } else if (this.mode === 'marquee') {
          // Cancel marquee selection
          this.marqueeRect = null;
          this.startPoint = null;
          this.mode = 'idle';
          this.state.isDragging = false;
        } else {
          // Inside a group: go up one level, to the group around it if there's
          // one (as in Figma), and select the group left
          const groupId = this.context.getEnteredGroupId?.() ?? null;
          if (groupId) {
            this.context.setEnteredGroupId?.(this.scopeAround(groupId));
            this.context.setSelectedIds([groupId]);
          } else {
            this.context.clearSelection();
          }
        }
        break;

      case 'a':
        if (event.ctrlKey || event.metaKey) {
          // Select all
          event.preventDefault();
          const allIds: string[] = [];
          this.context.sceneGraph.traverse((node) => {
            allIds.push(node.id);
          });
          this.context.setSelectedIds(allIds);
        }
        break;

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
        const delta = this.getArrowDelta(event.key, nudgeAmount);

        for (const id of this.movableSelectionIds(selectedIds)) {
          const node = this.context.sceneGraph.getNode(id);
          if (node) {
            const localDelta = this.worldDeltaToLocal(node, delta);
            const rawPos = vec2.add(node.transform.position, localDelta);
            const newPos = snapOn ? this.snapNodePosition(node, rawPos) : rawPos;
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

  /** True if the node exists and is locked (protected from canvas edits). */
  private isLocked(id: string): boolean {
    const node = this.context.sceneGraph.getNode(id);
    return node !== undefined && isEffectivelyLocked(this.context.sceneGraph, node);
  }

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
  private worldDeltaToLocal(node: Node, worldDelta: Vector2): Vector2 {
    if (!node.parent) return worldDelta;
    const pw = this.context.sceneGraph.getWorldTransform(node.parent);
    const linear = { a: pw.a, b: pw.b, c: pw.c, d: pw.d, tx: 0, ty: 0 };
    const inv = mat3.invert(linear);
    return inv ? mat3.transformPoint(inv, worldDelta) : worldDelta;
  }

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

  private prepareSmartGuideTargets(movingIds: string[]): void {
    const sceneGraph = this.context.sceneGraph;
    const movingSet = new Set(movingIds);
    this.moveStartBounds =
      this.selectionManager.getSelectionBounds(movingSet, sceneGraph)?.rect ?? null;
    this.moveGuideTargets = [];

    if (movingSet.size === 0) return;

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
      if (bounds) this.moveGuideTargets.push({ id: node.id, bounds });
    });
  }

  private snapValue(value: number): number {
    if (!this.context.getSnapToGrid?.()) return value;
    const grid = this.context.getGridSize?.() ?? 20;
    return Math.round(value / grid) * grid;
  }

  private snapPosition(pos: Vector2): Vector2 {
    if (!this.context.getSnapToGrid?.()) return pos;
    return { x: this.snapValue(pos.x), y: this.snapValue(pos.y) };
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
   * Snap a node's position so that its visual edges align with grid lines or guides.
   * Guide snap takes priority when closer than grid snap.
   */
  private snapNodePosition(node: Node, centerPos: Vector2): Vector2 {
    const gridEnabled = this.context.getSnapToGrid?.() ?? false;
    const guideEnabled = this.context.getSnapToGuides?.() ?? false;
    if (!gridEnabled && !guideEnabled) return centerPos;

    const size = this.getNodeBoundsSize(node);
    if (size.width === 0 && size.height === 0) {
      if (gridEnabled) return this.snapPosition(centerPos);
      // Guide snap for point-like nodes: snap center
      const gx = this.snapToGuide([centerPos.x], 'x');
      const gy = this.snapToGuide([centerPos.y], 'y');
      return {
        x: gx != null ? centerPos.x + gx : centerPos.x,
        y: gy != null ? centerPos.y + gy : centerPos.y,
      };
    }

    const anchor = node.transform.anchor ?? { x: 0.5, y: 0.5 };

    // Compute edges in world space (Y-up)
    const left = centerPos.x - size.width * anchor.x;
    const right = left + size.width;
    const bottom = centerPos.y - size.height * anchor.y;
    const top = bottom + size.height;

    let dx = 0;
    let dy = 0;

    // Try guide snap first (checks all edges)
    const guideSnapX = guideEnabled ? this.snapToGuide([left, right, centerPos.x], 'x') : null;
    const guideSnapY = guideEnabled ? this.snapToGuide([top, bottom, centerPos.y], 'y') : null;

    if (guideSnapX != null) {
      dx = guideSnapX;
    } else if (gridEnabled) {
      // Fall back to grid snap on visual top-left
      const visualTopLeft = { x: left, y: top };
      const snappedTL = this.snapPosition(visualTopLeft);
      dx = snappedTL.x - left;
    }

    if (guideSnapY != null) {
      dy = guideSnapY;
    } else if (gridEnabled) {
      const visualTopLeft = { x: left, y: top };
      const snappedTL = this.snapPosition(visualTopLeft);
      dy = snappedTL.y - top;
    }

    return { x: centerPos.x + dx, y: centerPos.y + dy };
  }

  /** Get bounding box dimensions for a node (used for snap offset). */
  private getNodeBoundsSize(node: Node): { width: number; height: number } {
    switch (node.type) {
      case 'rectangle':
        return {
          width: (node as { width: number }).width,
          height: (node as { height: number }).height,
        };
      case 'ellipse':
        return {
          width: (node as { radiusX: number }).radiusX * 2,
          height: (node as { radiusY: number }).radiusY * 2,
        };
      case 'polygon': {
        const p = node as { radius: number; transform: { scale?: Vector2 } };
        const sx = p.transform.scale?.x ?? 1;
        const sy = p.transform.scale?.y ?? 1;
        return { width: p.radius * 2 * sx, height: p.radius * 2 * sy };
      }
      case 'path': {
        const pathNode = node as {
          points: import('@quar/types').PathPoint[];
          closed: boolean;
          subpaths?: import('@quar/types').PathPoint[][];
          transform: { scale?: Vector2 };
        };
        const bounds = getPathBounds(pathNode.points, pathNode.closed);
        if (!bounds) return { width: 0, height: 0 };
        // Include subpaths in bounds
        let w = bounds.width;
        let h = bounds.height;
        if (pathNode.subpaths) {
          let minX = bounds.x,
            maxX = bounds.x + bounds.width;
          let minY = bounds.y,
            maxY = bounds.y + bounds.height;
          for (const sp of pathNode.subpaths) {
            const spB = getPathBounds(sp, true);
            if (spB) {
              minX = Math.min(minX, spB.x);
              maxX = Math.max(maxX, spB.x + spB.width);
              minY = Math.min(minY, spB.y);
              maxY = Math.max(maxY, spB.y + spB.height);
            }
          }
          w = maxX - minX;
          h = maxY - minY;
        }
        const sx = pathNode.transform.scale?.x ?? 1;
        const sy = pathNode.transform.scale?.y ?? 1;
        return { width: w * sx, height: h * sy };
      }
      case 'image':
      case 'video':
        return {
          width: node.width,
          height: node.height,
        };
      default:
        return { width: 0, height: 0 };
    }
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

  // --------------------------------------------------------------------------
  // Resize Helpers
  // --------------------------------------------------------------------------

  /**
   * Capture initial state of nodes for resize operation
   */
  private captureNodeStates(selectedIds: Set<string>): Map<string, NodeResizeState> {
    const states = new Map<string, NodeResizeState>();

    for (const id of selectedIds) {
      const node = this.context.sceneGraph.getNode(id);
      if (!node) continue;

      // Compute world position for proportional mapping (bounds are in world coords)
      let worldPosition: Vector2;
      let parentWorldTransform: Matrix3 | undefined;
      if (node.parent) {
        parentWorldTransform = this.context.sceneGraph.getWorldTransform(node.parent);
        worldPosition = mat3.transformPoint(parentWorldTransform, node.transform.position);
      } else {
        worldPosition = { ...node.transform.position };
      }

      const state: NodeResizeState = {
        position: { ...node.transform.position },
        worldPosition,
        parentWorldTransform,
      };

      if (node.type === 'rectangle') {
        state.width = node.width;
        state.height = node.height;
      } else if (node.type === 'ellipse') {
        state.radiusX = node.radiusX;
        state.radiusY = node.radiusY;
      } else if (node.type === 'polygon') {
        state.radius = node.radius;
        state.scale = { ...node.transform.scale };
      } else if (node.type === 'path') {
        state.scale = { ...node.transform.scale };
      } else if (node.type === 'text') {
        const box = getTextNodeBounds(node);
        state.textBox = { width: box.width, height: box.height };
        state.textSizing = {
          textResize: node.textResize,
          boxWidth: node.boxWidth,
          boxHeight: node.boxHeight,
        };
      } else if (node.type === 'image' || node.type === 'video') {
        state.width = node.width;
        state.height = node.height;
        if (node.type === 'image' && node.vertexOffsets) {
          state.vertexOffsets = structuredClone(node.vertexOffsets);
        }
      } else if (node.type === 'group' || node.type === 'symbol-instance') {
        state.scale = { ...node.transform.scale };
      } else if (node.type === 'artboard') {
        state.width = node.width;
        state.height = node.height;
      }

      states.set(id, state);
    }

    return states;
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
   * Perform resize operation based on current drag position
   */
  private performResize(
    worldPos: Vector2,
    constrained: boolean,
    fromCenter: boolean = false
  ): void {
    if (!this.resizeState || !this.startPoint) return;

    const { handle, initialBounds, initialNodeStates, rotation } = this.resizeState;
    const rad = (rotation * Math.PI) / 180;
    const worldDelta = vec2.subtract(worldPos, this.startPoint);
    // For a single rotated node, map the drag into the bounds' un-rotated frame
    // so a handle resizes along the node's own axes (F054).
    const delta = rad ? vec2.rotate(worldDelta, -rad) : worldDelta;

    // Calculate new bounds based on handle position
    const newBounds = this.calculateNewBounds(
      initialBounds.rect,
      handle,
      delta,
      constrained,
      fromCenter
    );

    // Calculate scale factors
    const scaleX = initialBounds.rect.width > 0 ? newBounds.width / initialBounds.rect.width : 1;
    const scaleY = initialBounds.rect.height > 0 ? newBounds.height / initialBounds.rect.height : 1;

    // Apply to each selected node
    for (const [id, initialState] of initialNodeStates) {
      const node = this.context.sceneGraph.getNode(id);
      if (!node) continue;

      // Use world position for proportional mapping (bounds are in world coords)
      const relX =
        initialBounds.rect.width > 0
          ? (initialState.worldPosition.x - initialBounds.rect.x) / initialBounds.rect.width
          : 0;
      const relY =
        initialBounds.rect.height > 0
          ? (initialState.worldPosition.y - initialBounds.rect.y) / initialBounds.rect.height
          : 0;

      // Compute new position in the (un-rotated) bounds frame.
      const newWorldPosition = {
        x: newBounds.x + relX * newBounds.width,
        y: newBounds.y + relY * newBounds.height,
      };

      // Rotate the position back around the original center so the fixed anchor
      // corner stays put in world space for a rotated node (F054).
      let rotatedWorldPosition = newWorldPosition;
      if (rad) {
        const c = initialBounds.center;
        const dx = newWorldPosition.x - c.x;
        const dy = newWorldPosition.y - c.y;
        rotatedWorldPosition = {
          x: c.x + Math.cos(rad) * dx - Math.sin(rad) * dy,
          y: c.y + Math.sin(rad) * dx + Math.cos(rad) * dy,
        };
      }

      // Convert back to local coordinates if node has a parent
      let newPosition: Vector2;
      if (initialState.parentWorldTransform) {
        const inv = mat3.invert(initialState.parentWorldTransform);
        newPosition = inv ? mat3.transformPoint(inv, rotatedWorldPosition) : rotatedWorldPosition;
      } else {
        newPosition = rotatedWorldPosition;
      }

      if (
        node.type === 'rectangle' &&
        initialState.width !== undefined &&
        initialState.height !== undefined
      ) {
        const newWidth = Math.max(1, initialState.width * scaleX);
        const newHeight = Math.max(1, initialState.height * scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: { ...node.transform, position: newPosition },
          width: newWidth,
          height: newHeight,
        });
      } else if (
        node.type === 'ellipse' &&
        initialState.radiusX !== undefined &&
        initialState.radiusY !== undefined
      ) {
        const newRadiusX = Math.max(1, initialState.radiusX * scaleX);
        const newRadiusY = Math.max(1, initialState.radiusY * scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: { ...node.transform, position: newPosition },
          radiusX: newRadiusX,
          radiusY: newRadiusY,
        });
      } else if (
        node.type === 'polygon' &&
        initialState.radius !== undefined &&
        initialState.scale !== undefined
      ) {
        // For polygons, apply non-uniform scaling via transform scale
        // This allows stretching/squishing the polygon
        const newScaleX = resizedScale(initialState.scale.x, scaleX);
        const newScaleY = resizedScale(initialState.scale.y, scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: {
            ...node.transform,
            position: newPosition,
            scale: { x: newScaleX, y: newScaleY },
          },
        });
      } else if (node.type === 'text' && initialState.textBox !== undefined) {
        // Live text resizes its box and rewraps; its glyphs never stretch
        this.context.sceneGraph.updateNode(
          id,
          resizeTextBox(node, initialState.textBox, scaleX, scaleY, handle, newPosition)
        );
      } else if (node.type === 'path' && initialState.scale !== undefined) {
        // For paths, apply non-uniform scaling via transform scale
        const newScaleX = resizedScale(initialState.scale.x, scaleX);
        const newScaleY = resizedScale(initialState.scale.y, scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: {
            ...node.transform,
            position: newPosition,
            scale: { x: newScaleX, y: newScaleY },
          },
        });
      } else if (
        (node.type === 'image' || node.type === 'video') &&
        initialState.width !== undefined &&
        initialState.height !== undefined
      ) {
        const newWidth = Math.max(1, initialState.width * scaleX);
        const newHeight = Math.max(1, initialState.height * scaleY);
        // A corner warp stretches with the picture, so it keeps its shape
        const warp = initialState.vertexOffsets;
        const sx = newWidth / Math.max(initialState.width, 1e-9);
        const sy = newHeight / Math.max(initialState.height, 1e-9);

        this.context.sceneGraph.updateNode(id, {
          transform: { ...node.transform, position: newPosition },
          width: newWidth,
          height: newHeight,
          ...(warp ? { vertexOffsets: scaleOffsets(warp, sx, sy) } : {}),
        } as Partial<Node>);
      } else if (
        (node.type === 'group' || node.type === 'symbol-instance') &&
        initialState.scale !== undefined
      ) {
        // Groups and symbol instances (whose content lives in the symbol)
        // resize by their transform scale
        const newScaleX = resizedScale(initialState.scale.x, scaleX);
        const newScaleY = resizedScale(initialState.scale.y, scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: {
            ...node.transform,
            position: newPosition,
            scale: { x: newScaleX, y: newScaleY },
          },
        });
      } else if (
        node.type === 'artboard' &&
        initialState.width !== undefined &&
        initialState.height !== undefined
      ) {
        const newWidth = Math.max(1, initialState.width * scaleX);
        const newHeight = Math.max(1, initialState.height * scaleY);

        this.context.sceneGraph.updateNode(id, {
          transform: { ...node.transform, position: newPosition },
          width: newWidth,
          height: newHeight,
        });
      }
    }

    // What's on a resized artboard stays where it is
    for (const [id, { world, children }] of this.resizeState.artboards) {
      this.placeLayers(children, this.artboardShift(id, world));
    }
  }

  /** The direct layers of the artboards among `ids`, where they are now. */
  private captureArtboardContent(
    ids: Set<string>
  ): Map<string, { world: Matrix3; children: Map<string, Vector2> }> {
    const sg = this.context.sceneGraph;
    const artboards = new Map<string, { world: Matrix3; children: Map<string, Vector2> }>();
    for (const id of ids) {
      const node = sg.getNode(id);
      if (node?.type !== 'artboard' || node.children.length === 0) continue;
      const children = new Map<string, Vector2>();
      for (const childId of node.children) {
        const child = sg.getNode(childId);
        if (child) children.set(childId, { ...child.transform.position });
      }
      artboards.set(id, { world: sg.getWorldTransform(id), children });
    }
    return artboards;
  }

  /**
   * Old artboard space → new, for an artboard whose world transform was
   * `world`: a layer at p stays put at m·p. Null when it hasn't moved.
   */
  private artboardShift(id: string, world: Matrix3): Matrix3 | null {
    const toNew = mat3.invert(this.context.sceneGraph.getWorldTransform(id));
    if (!toNew) return null;
    const m = mat3.multiply(toNew, world);
    const moved =
      Math.abs(m.a - 1) > 1e-12 ||
      Math.abs(m.b) > 1e-12 ||
      Math.abs(m.c) > 1e-12 ||
      Math.abs(m.d - 1) > 1e-12 ||
      Math.abs(m.tx) > 1e-9 ||
      Math.abs(m.ty) > 1e-9;
    return moved ? m : null;
  }

  /** Layers at their `start` positions, moved by `m` (none: as they were). */
  private placeLayers(start: Map<string, Vector2>, m: Matrix3 | null): void {
    const sg = this.context.sceneGraph;
    for (const [id, position] of start) {
      const node = sg.getNode(id);
      if (!node) continue;
      const placed = m ? mat3.transformPoint(m, position) : position;
      if (placed.x === node.transform.position.x && placed.y === node.transform.position.y)
        continue;
      sg.updateNode(id, { transform: { ...node.transform, position: { ...placed } } });
    }
  }

  /**
   * At the end of a resize, an artboard's layers' shift goes to the app,
   * which re-expresses their animation too (without it, the shifted
   * positions stay as they are).
   */
  private finishArtboardContent(): void {
    const reexpress = this.context.reexpressPlacement;
    if (!this.resizeState || !reexpress) return;
    for (const [id, { world, children }] of this.resizeState.artboards) {
      const m = this.artboardShift(id, world);
      if (!m) continue;
      this.placeLayers(children, null);
      for (const childId of children.keys()) reexpress(childId, m);
    }
  }

  /**
   * Perform rotation operation based on current drag position
   */
  private performRotation(worldPos: Vector2, constrained: boolean): void {
    if (!this.rotationState) return;

    const { pivot, initialAngle, nodes } = this.rotationState;

    // Calculate current angle from the pivot to the pointer
    const currentAngle = Math.atan2(worldPos.y - pivot.y, worldPos.x - pivot.x);

    // Calculate rotation delta (radians to degrees), kept continuous with the
    // last move: atan2 jumps by 360° at the ±180° seam, and a keyframed
    // rotation tweens by its degrees, so a jump would spin the wrong way
    const raw = (currentAngle - initialAngle) * (180 / Math.PI);
    const turned = raw + 360 * Math.round((this.rotationState.turned - raw) / 360);
    this.rotationState.turned = turned;
    let delta = turned;

    // Shift: one layer lands on 15° angles (0, 15, 30…); several turn by 15° steps
    if (constrained) {
      const only = nodes.size === 1 ? [...nodes.values()][0] : undefined;
      if (only) {
        const target = Math.round((only.rotation + only.sign * delta) / 15) * 15;
        delta = (target - only.rotation) * only.sign;
      } else {
        delta = Math.round(delta / 15) * 15;
      }
    }

    // Each node turns by the same angle on the page, and its origin swings
    // round the pivot with it
    const rad = delta * (Math.PI / 180);
    for (const [id, start] of nodes) {
      const node = this.context.sceneGraph.getNode(id);
      if (!node) continue;

      let position = start.position;
      const offset = vec2.subtract(start.worldOrigin, pivot);
      if (Math.abs(offset.x) > 1e-9 || Math.abs(offset.y) > 1e-9) {
        const world = vec2.add(pivot, vec2.rotate(offset, rad));
        position = start.parentInverse ? mat3.transformPoint(start.parentInverse, world) : world;
      }

      this.context.sceneGraph.updateNode(id, {
        transform: {
          ...node.transform,
          rotation: start.rotation + start.sign * delta,
          position: { ...position },
        },
      });
    }
  }

  /**
   * The point a rotate drag turns the selection about, in world space: the
   * running drag's, else the one the next drag would use. Null when nothing
   * can turn (no selection, or artboards alone).
   */
  getRotationPivot(): Vector2 | null {
    if (this.mode === 'rotating' && this.rotationState) return { ...this.rotationState.pivot };
    const selectedIds = this.context.getSelectedIds();
    if (selectedIds.size === 0) return null;
    const sg = this.context.sceneGraph;
    if ([...selectedIds].every((id) => sg.getNode(id)?.type === 'artboard')) return null;
    this.selectionManager.setSymbolDefinitions(this.context.getSymbolDefinitions?.() ?? []);
    const frame = this.selectionManager.getSelectionBoundsForDisplay(selectedIds, sg);
    if (!frame) return null;
    return this.selectionManager.getRotationPivot(this.movableSelectionIds(selectedIds), sg, frame);
  }

  /** The nodes a rotate drag turns, as they are when it begins. */
  private captureRotatingNodes(ids: string[]): Map<string, RotatingNode> {
    const sg = this.context.sceneGraph;
    const nodes = new Map<string, RotatingNode>();
    for (const id of ids) {
      const node = sg.getNode(id);
      if (!node) continue;
      const world = sg.getWorldTransform(id);
      const parent = node.parent ? sg.getWorldTransform(node.parent) : null;
      nodes.set(id, {
        rotation: node.transform.rotation,
        position: { ...node.transform.position },
        worldOrigin: { x: world.tx, y: world.ty },
        parentInverse: parent ? mat3.invert(parent) : null,
        sign: parent && parent.a * parent.d - parent.b * parent.c < 0 ? -1 : 1,
      });
    }
    return nodes;
  }

  /**
   * Calculate new bounds based on handle drag
   */
  private calculateNewBounds(
    initial: Rect,
    handle: HandlePosition,
    delta: Vector2,
    constrained: boolean,
    fromCenter: boolean = false
  ): Rect {
    let { x, y, width, height } = initial;

    // Apply delta based on which handle is being dragged
    switch (handle) {
      case 'top-left':
        x += delta.x;
        y += delta.y;
        width -= delta.x;
        height -= delta.y;
        break;
      case 'top':
        y += delta.y;
        height -= delta.y;
        break;
      case 'top-right':
        y += delta.y;
        width += delta.x;
        height -= delta.y;
        break;
      case 'right':
        width += delta.x;
        break;
      case 'bottom-right':
        width += delta.x;
        height += delta.y;
        break;
      case 'bottom':
        height += delta.y;
        break;
      case 'bottom-left':
        x += delta.x;
        width -= delta.x;
        height += delta.y;
        break;
      case 'left':
        x += delta.x;
        width -= delta.x;
        break;
    }

    // Apply constraint (maintain aspect ratio)
    if (constrained) {
      if (initial.height === 0 || initial.width === 0) return { x, y, width, height };
      const initialAspect = initial.width / initial.height;
      const currentAspect = width / height;

      if (currentAspect > initialAspect) {
        // Width is larger proportionally, adjust height
        const newHeight = width / initialAspect;
        if (handle.includes('top')) {
          y -= newHeight - height;
        }
        height = newHeight;
      } else {
        // Height is larger proportionally, adjust width
        const newWidth = height * initialAspect;
        if (handle.includes('left')) {
          x -= newWidth - width;
        }
        width = newWidth;
      }
    }

    // Alt key: resize from center (double the delta symmetrically)
    if (fromCenter) {
      const centerX = initial.x + initial.width / 2;
      const centerY = initial.y + initial.height / 2;
      const dw = width - initial.width;
      const dh = height - initial.height;
      width = initial.width + dw * 2;
      height = initial.height + dh * 2;
      x = centerX - width / 2;
      y = centerY - height / 2;
    }

    // Ensure minimum size
    const minSize = 1;
    if (width < minSize) {
      if (fromCenter) {
        const centerX = initial.x + initial.width / 2;
        x = centerX - minSize / 2;
      } else if (handle.includes('left')) {
        x = initial.x + initial.width - minSize;
      }
      width = minSize;
    }
    if (height < minSize) {
      if (fromCenter) {
        const centerY = initial.y + initial.height / 2;
        y = centerY - minSize / 2;
      } else if (handle.includes('top')) {
        y = initial.y + initial.height - minSize;
      }
      height = minSize;
    }

    return { x, y, width, height };
  }

  /**
   * Find the deepest artboard containing a world-space point.
   */
  private findArtboardAtPoint(worldPoint: Vector2): Node | null {
    const sg = this.context.sceneGraph;
    let deepest: Node | null = null;
    let deepestDepth = -1;

    const visit = (nodeId: string, depth: number): void => {
      const node = sg.getNode(nodeId);
      if (!node || !node.visible || node.type !== 'artboard') return;
      const wt = sg.getWorldTransform(nodeId);
      const hw = node.width / 2;
      const hh = node.height / 2;
      // Check if point is inside artboard bounds (inverse transform)
      const inv = mat3.invert(wt);
      if (!inv) return;
      const local = mat3.transformPoint(inv, worldPoint);
      if (local.x >= -hw && local.x <= hw && local.y >= -hh && local.y <= hh) {
        if (depth > deepestDepth) {
          deepest = node;
          deepestDepth = depth;
        }
        // Check nested artboards
        for (const childId of node.children) {
          visit(childId, depth + 1);
        }
      }
    };

    for (const rootNode of sg.getRootNodes()) {
      visit(rootNode.id, 0);
    }
    return deepest;
  }

  /**
   * Auto-reparent moved nodes into/out of artboards based on position.
   */
  private autoReparentAfterMove(selectedIds: Set<string>): void {
    const sg = this.context.sceneGraph;

    for (const id of selectedIds) {
      const node = sg.getNode(id);
      if (!node) continue;
      // Don't reparent artboards themselves
      if (node.type === 'artboard') continue;

      // Compute world center of node
      const wt = sg.getWorldTransform(id);
      const center = mat3.transformPoint(wt, { x: 0, y: 0 });

      const targetArtboard = this.findArtboardAtPoint(center);
      const currentParent = node.parent;

      // Only auto-reparent nodes that are free (root) or already inside an artboard.
      // Group children, bone children and symbol-instance children must keep their
      // parent — reparenting them to root/an artboard would destroy the hierarchy.
      if (currentParent !== null) {
        const p = sg.getNode(currentParent);
        if (!p || p.type !== 'artboard') continue;
      }

      // Determine target parent ID (null = root)
      const targetParentId = targetArtboard?.id ?? null;

      // Skip if already in the correct parent, or if the target is the node itself
      if (targetParentId === currentParent) continue;
      if (targetParentId === id) continue;

      // Don't reparent into a node that's also being moved
      if (targetParentId && selectedIds.has(targetParentId)) continue;

      // The editor re-expresses the whole placement in the new parent's space —
      // rotation, scale, keyframes and binding with it, not just the position
      if (this.context.moveNodeKeepingPlacement) {
        this.context.moveNodeKeepingPlacement(id, targetParentId);
        continue;
      }

      // Convert world position to new parent's local coords
      const worldPos = node.transform.position;
      let localPos = worldPos;

      if (node.parent) {
        // Current position is local — convert to world first
        const parentWorld = sg.getWorldTransform(node.parent);
        const wp = mat3.transformPoint(parentWorld, worldPos);
        if (targetParentId) {
          const newParentWorld = sg.getWorldTransform(targetParentId);
          const inv = mat3.invert(newParentWorld);
          localPos = inv ? mat3.transformPoint(inv, wp) : wp;
        } else {
          localPos = wp;
        }
      } else {
        // Currently at root — worldPos is already world
        if (targetParentId) {
          const newParentWorld = sg.getWorldTransform(targetParentId);
          const inv = mat3.invert(newParentWorld);
          localPos = inv ? mat3.transformPoint(inv, worldPos) : worldPos;
        }
      }

      // A bound mesh's binding remembers its local transform: re-express that in
      // the new parent's space too, or the change of parent reads as movement
      const skin = (node as { skinData?: { meshBindLocal?: number[] } }).skinData;
      let skinData: object | undefined;
      if (skin?.meshBindLocal) {
        const from = currentParent ? sg.getWorldTransform(currentParent) : mat3.identity();
        const to = targetParentId ? sg.getWorldTransform(targetParentId) : mat3.identity();
        const toInverse = mat3.invert(to);
        if (toInverse) {
          const [a, b, c, d, tx, ty] = skin.meshBindLocal as [
            number,
            number,
            number,
            number,
            number,
            number,
          ];
          const m = mat3.multiply(mat3.multiply(toInverse, from), { a, b, c, d, tx, ty });
          skinData = { ...skin, meshBindLocal: [m.a, m.b, m.c, m.d, m.tx, m.ty] };
        }
      }

      sg.moveNode(id, targetParentId);
      sg.updateNode(id, {
        transform: { ...node.transform, position: localPos },
        ...(skinData ? ({ skinData } as Partial<Node>) : {}),
      });
    }
  }

  /**
   * Reset all transient state when tool is deactivated
   */
  onDeactivate(): void {
    this.mode = 'idle';
    this.startPoint = null;
    this.marqueeRect = null;
    this.moveStartPositions.clear();
    this.moveStartBounds = null;
    this.moveGuideTargets = [];
    this.publishSmartGuides([]);
    this.resizeState = null;
    this.rotationState = null;
    this.currentCursor = 'default';
    // Exit group when switching away from selection tool
    this.context.setEnteredGroupId?.(null);
  }
}

/**
 * The update that gives a text node a box resized by a handle drag, placed at
 * `position` (the proportionally mapped box center). Auto height text is as
 * tall as its lines, so it's moved to keep the top of its box where it was.
 */
function resizeTextBox(
  node: TextNode,
  initialBox: { width: number; height: number },
  scaleX: number,
  scaleY: number,
  handle: HandlePosition,
  position: Vector2
): Partial<TextNode> {
  const textResize = textResizeAfterHandle(node.textResize, handle);
  const boxWidth = Math.max(1, initialBox.width * scaleX);
  const boxHeight = Math.max(1, initialBox.height * scaleY);
  const update: Partial<TextNode> = {
    textResize,
    boxWidth,
    boxHeight: textResize === 'fixed' ? boxHeight : undefined,
    transform: { ...node.transform, position },
  };
  if (textResize === 'auto-height') {
    const height = getTextNodeBounds({ ...node, ...update } as TextNode).height;
    const { rotation, scale, anchor } = node.transform;
    // Y-up: an anchored box's top is (1 - anchor.y) of its height above the
    // position; unanchored text hangs from its first line, whatever its height
    const anchored = anchor.x !== 0 || anchor.y !== 0;
    const shift = mat3.transformPoint(mat3.compose({ x: 0, y: 0 }, rotation, scale), {
      x: 0,
      y: anchored ? (boxHeight - height) * (1 - anchor.y) : 0,
    });
    update.transform = {
      ...node.transform,
      position: { x: position.x + shift.x, y: position.y + shift.y },
    };
  }
  return update;
}
