/**
 * Base Tool for Quar Animator
 * Abstract base class for all drawing/editing tools
 */

import type {
  ToolType,
  CanvasPointerEvent,
  Node,
  Fill,
  Stroke,
  Vector2,
  SymbolDefinition,
  PathNode,
  PathPoint,
  Matrix3,
  Rect,
} from '@quar/types';
import { isEffectivelyLocked, type SceneGraph } from '../SceneGraph';
import type { Camera } from '../Camera';
import type { SmartGuide } from './smartGuides';
import { SelectionManager } from '../selection';
import { mat3, screenTolerance } from '../math';
import { PathHitTester, type PickedPoint } from '../path/PathHitTester';
import type { PathSkinPose } from '../path/pathEditing';
import { editablePoints } from '../path/vertexSource';

// ============================================================================
// Types
// ============================================================================

export type TransformType = 'move' | 'resize' | 'rotate' | 'vertex-move';

/**
 * Points added to or taken from a path, by flat index (all contours in
 * order), so its per-point keyframes can be kept on their points.
 */
/**
 * The id of a tool's preview, the shape it shows while drawing: one id for
 * all of them (one tool draws at a time), so the renderer keeps one
 * tessellation for it and the canvas frees it when the preview ends.
 */
export const TOOL_PREVIEW_ID = '__tool-preview__';

export type PathPointsChange =
  /** A point split into the segment that starts at segmentIndex, t along it */
  | { kind: 'insert'; segmentIndex: number; t: number }
  /** These points deleted (contours left empty go too) */
  | { kind: 'delete'; indices: number[] }
  /**
   * An open path continued from one end (its main contour): these points
   * added there (none, when it was only closed), and `closed` when it closed
   */
  | { kind: 'extend'; at: 'start' | 'end'; points: PathPoint[]; closed?: boolean }
  /**
   * A closed path opened before this point of its main contour, which starts
   * there now: its points turned round so point `at` is the first.
   */
  | { kind: 'open'; at: number };

/**
 * A layer the Eraser cut: still itself (`id`), a path with its outline
 * erased, and `copies` the further pieces it was cut into, copies of it.
 */
export interface ErasedLayer {
  id: string;
  copies: string[];
}

export interface ToolContext {
  sceneGraph: SceneGraph;
  camera: Camera;
  getSelectedIds: () => Set<string>;
  setSelectedIds: (ids: string[]) => void;
  addToSelection: (id: string) => void;
  clearSelection: () => void;
  defaultFill: Fill;
  defaultStroke: Stroke;
  /**
   * The stroke a new layer at `point` gets: the one chosen for new layers,
   * else the default in a color that shows against what's behind it
   */
  strokeAt?: (point: Vector2) => Stroke;
  /**
   * The fill new text at `point` gets (T6.11): the one chosen for new
   * layers, else black or near white, whichever shows against what's behind
   */
  textFillAt?: (point: Vector2) => Fill;
  generateId: () => string;
  setActiveTool: (tool: ToolType) => void;
  onTransformStart?: () => void;
  /**
   * Put back what the tool changed since its last onTransformStart, and drop
   * that undo step, with the redo history it cleared back: for a gesture
   * Escape cancels (T2.1, T2.2). The tool may have put the scene back itself
   * (a move); erased points with their keyframes and painted weights only the
   * app can.
   */
  revertChange?: () => void;
  onTransformComplete?: (nodeIds: Set<string>, type: TransformType) => void;
  /** A path gained or lost points; `before` is the path as it was. */
  onPathPointsChange?: (nodeId: string, before: PathNode, change: PathPointsChange) => void;
  /** The Eraser cut these layers: their keyframes are the app's to follow. */
  onErase?: (cuts: ErasedLayer[]) => void;
  /**
   * Move a layer's pivot to `world`, keeping the layer where it is on screen
   * (T7.4; see selection/pivot.ts): `placed` by hand, or (false) back to its
   * middle. The tool has begun the undo step. False when the app won't (its
   * anchor is animated, say).
   */
  setPivot?: (nodeId: string, world: Vector2, placed: boolean) => boolean;
  /**
   * A layer stayed where it is on screen while its parent's space moved under
   * it (an artboard resized by a side): its place in that space changes by
   * `m`. The app re-expresses its transform, keyframes, rest pose and binding.
   */
  reexpressPlacement?: (nodeId: string, m: Matrix3) => void;
  /**
   * Remove whole layers a tool took away (erased, or a path left with too few
   * points), with what depends on them: their keyframes, Animation Sequence
   * steps, rigging, and their place in the selection. The tool has recorded
   * the undo step. Without it, they're only taken off the scene graph.
   */
  removeLayers?: (ids: string[]) => void;
  /**
   * Copies of these layers where they are, each just above the one it
   * copies, keeping their animation and rigging as Duplicate does: an
   * Alt-drag moves them (S18). No undo step of its own (the drag's holds
   * it), and the clipboard is left as it was. Returns the copies' ids, in
   * the order of `ids`. Without it, an Alt-drag moves the layers themselves.
   */
  duplicateLayers?: (ids: string[]) => string[];
  /**
   * The layer a click would select now, as the pointer hovers (S19): the
   * app outlines it, and its Layers row. Null when there's none, or the
   * pointer is over a handle, or a button is down.
   */
  setHoveredLayer?: (id: string | null) => void;
  getSnapToGrid?: () => boolean;
  getGridSize?: () => number;
  getEnteredGroupId?: () => string | null;
  setEnteredGroupId?: (id: string | null) => void;
  /** Edit this text's words; `created`: the tool just made it (after an undo step). */
  onEnterTextEdit?: (nodeId: string, created?: boolean) => void;
  getTessellatedVertices?: (nodeId: string) => Float32Array | null;
  /** A bound node's vertices as its bones pose them, in world space */
  getDeformedVertices?: (nodeId: string) => Float32Array | null;
  /** Layers not shown on the canvas for now (bones outside their Vitruvian group) */
  isHiddenOnCanvas?: (nodeId: string) => boolean;
  /** A bound node's per-vertex skinning, bind-space offset → world ([a, b, c, d] each) */
  getVertexSkinMatrices?: (nodeId: string) => Float32Array | null;
  /**
   * A selected layer's box on the page as its bones pose it, when that's not
   * its own box (a bound mesh, a group round bound meshes): the box the
   * canvas draws its selection round (T3.3). Null for the rest.
   */
  posedBounds?: (nodeId: string) => Rect | null;
  /**
   * The points Direct Selection has picked, kept by the app (its store is
   * the only copy, T3.5): the tool reads them here each time and writes
   * them back here, so what the app shows is what the tool acts on. Without
   * them the tool keeps its own.
   */
  getPickedPoints?: () => readonly PickedPoint[];
  setPickedPoints?: (points: PickedPoint[]) => void;
  convertShapeToPath?: (nodeId: string) => string | null;
  getGuides?: () => { id: string; axis: 'x' | 'y'; position: number }[];
  getSnapToGuides?: () => boolean;
  getSymbolDefinitions?: () => SymbolDefinition[];
  onSmartGuidesChange?: (guides: SmartGuide[]) => void;
  /**
   * Move a node to another parent without it moving on screen (its transform
   * and keyframes are re-expressed in the new parent's space). Required: a
   * tool never reparents on its own, which would leave the keyframes behind.
   */
  moveNodeKeepingPlacement: (id: string, parentId: string | null, index?: number) => void;
}

export interface ToolState {
  /** A press is held: a drag, a stroke (isBusy, by default). */
  isDragging: boolean;
}

// ============================================================================
// BaseTool Abstract Class
// ============================================================================

export abstract class BaseTool {
  /** The tool type identifier */
  abstract readonly type: ToolType;

  /** CSS cursor to display when this tool is active */
  abstract readonly cursor: string;

  /** Tool context providing access to scene, camera, and selection */
  protected context: ToolContext;

  /** Current tool state */
  protected state: ToolState = { isDragging: false };

  constructor(context: ToolContext) {
    this.context = context;
  }

  // --------------------------------------------------------------------------
  // Abstract Methods - Must be implemented by subclasses
  // --------------------------------------------------------------------------

  /**
   * Called when the user presses the mouse button
   */
  abstract onPointerDown(event: CanvasPointerEvent): void;

  /**
   * Called when the user moves the mouse
   */
  abstract onPointerMove(event: CanvasPointerEvent): void;

  /**
   * Called when the user releases the mouse button
   */
  abstract onPointerUp(event: CanvasPointerEvent): void;

  // --------------------------------------------------------------------------
  // Optional Methods - Can be overridden by subclasses
  // --------------------------------------------------------------------------

  /**
   * Called when a key is pressed while this tool is active
   */
  onKeyDown?(event: KeyboardEvent): void;

  /**
   * Called when a key is released while this tool is active
   */
  onKeyUp?(event: KeyboardEvent): void;

  /**
   * Whether this tool uses the key itself while active. A tool shortcut on
   * the same key (F, say) then steps aside and the key goes to the tool.
   */
  consumesKey?(event: KeyboardEvent): boolean;

  /**
   * Called when this tool becomes active
   */
  onActivate?(): void;

  /**
   * Called when this tool becomes inactive
   */
  onDeactivate?(): void;

  /**
   * Get preview node(s) to render while dragging
   * Returns null when not showing preview
   */
  getPreviewNode?(): Node | null;

  // --------------------------------------------------------------------------
  // Lifecycle (T2.1)
  // --------------------------------------------------------------------------

  /**
   * Whether a gesture is live (a drag, a stroke): a tool key then switches
   * nothing, and undo doesn't change the scene under it.
   */
  isBusy(): boolean {
    return this.state.isDragging;
  }

  /**
   * Escape: give up the live gesture, or the work in progress, with the scene
   * as it was before it. True when there was something to cancel; Escape then
   * does nothing else.
   */
  cancel(): boolean {
    return false;
  }

  /**
   * Undo while drawing: take back the tool's own last step (the Pen's last
   * point). True when it took one; otherwise undo is the app's.
   */
  undoStep(): boolean {
    return false;
  }

  /**
   * The scene under the gesture was replaced (a project reopened in place, an
   * update from elsewhere, a symbol entered or left): forget the gesture
   * without writing to the scene, which isn't the one it began on (T2.3).
   * By default as cancel(), whose tools write nothing back to the scene; the
   * tools whose cancel puts layers back forget instead.
   */
  abandon(): void {
    this.cancel();
    this.endChange();
  }

  /** Whether this gesture changed the scene yet (its undo step is made). */
  private changeBegun = false;

  /**
   * The gesture's first real change, before it's made: the app takes its undo
   * step, once a gesture (T2.2). A press or click that changes nothing takes
   * none, so it leaves undo and redo alone.
   */
  protected beginChange(): void {
    if (this.changeBegun) return;
    this.changeBegun = true;
    this.context.onTransformStart?.();
  }

  /** The gesture is over, or a new one starts: its change, if any, stays. */
  protected endChange(): void {
    this.changeBegun = false;
  }

  /**
   * Escape after the gesture changed the scene: the app puts it back as the
   * step found it and drops the step, giving back the redo it cleared.
   */
  protected revertBegunChange(): void {
    if (!this.changeBegun) return;
    this.changeBegun = false;
    this.context.revertChange?.();
  }

  // --------------------------------------------------------------------------
  // Helper Methods
  // --------------------------------------------------------------------------

  /** `px` pixels on screen, in world units at the camera's zoom. */
  protected screenPx(px: number): number {
    return screenTolerance(px, this.context.camera.zoom);
  }

  /**
   * A point placed or dragged to `target` (world), snapped: onto the nearest
   * of `points` within 6 px on screen (always), else onto guides and the grid
   * when those snap settings are on, a guide winning on its axis within 5 px.
   * Direct Selection's point drags and the Pen's points (P12) snap alike.
   */
  protected snapPoint(target: Vector2, points: Iterable<Vector2>): Vector2 {
    let nearest: Vector2 | null = null;
    let nearestDistance = this.screenPx(6);
    for (const point of points) {
      const distance = Math.hypot(point.x - target.x, point.y - target.y);
      if (distance < nearestDistance) {
        nearest = point;
        nearestDistance = distance;
      }
    }
    if (nearest) return { ...nearest };

    const grid = this.context.getSnapToGrid?.() ? (this.context.getGridSize?.() ?? 20) : null;
    const guides = this.context.getSnapToGuides?.() ? (this.context.getGuides?.() ?? []) : [];
    const snapAxis = (value: number, axis: 'x' | 'y'): number => {
      let best: number | null = null;
      let bestDistance = this.screenPx(5);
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
    return { x: snapAxis(target.x, 'x'), y: snapAxis(target.y, 'y') };
  }

  /** A bound path's or picture's skinning now, as the renderer has it (null when it isn't bound). */
  protected skinPoseOf(node: Node): PathSkinPose | null {
    if (!editablePoints(node) || !('skinData' in node) || !node.skinData) return null;
    const vertices = this.context.getTessellatedVertices?.(node.id);
    const deformed = this.context.getDeformedVertices?.(node.id);
    const linear = this.context.getVertexSkinMatrices?.(node.id);
    return vertices && deformed && linear ? { vertices, deformed, linear } : null;
  }

  /**
   * A hit-tester for the paths on the scene now (T3.4), bound shapes where
   * their bones draw them. It remembers what it measured: one an event.
   */
  protected pathHitTester(): PathHitTester {
    return new PathHitTester(this.context.sceneGraph, (node) => this.skinPoseOf(node));
  }

  /**
   * Check if shift key is held for constrained drawing
   */
  protected isConstrained(event: CanvasPointerEvent): boolean {
    return event.shiftKey;
  }

  /**
   * Check if alt key is held for center-origin drawing
   */
  protected isFromCenter(event: CanvasPointerEvent): boolean {
    return event.altKey;
  }

  /**
   * Check if ctrl/cmd key is held for adding to selection
   */
  protected isAdditive(event: CanvasPointerEvent): boolean {
    return event.ctrlKey || event.metaKey;
  }

  /** Whether a click adds to the selection (or takes out of it): Shift, Ctrl or Cmd. */
  protected addsToSelection(event: CanvasPointerEvent): boolean {
    return event.shiftKey || this.isAdditive(event);
  }

  /**
   * Calculate constrained dimensions (square/circle)
   */
  protected constrainToSquare(width: number, height: number): { width: number; height: number } {
    const size = Math.max(Math.abs(width), Math.abs(height));
    return {
      width: Math.sign(width) * size || size,
      height: Math.sign(height) * size || size,
    };
  }

  /**
   * Calculate rectangle from two corner points
   */
  protected getRectFromPoints(
    start: Vector2,
    end: Vector2,
    constrained: boolean,
    fromCenter: boolean
  ): { x: number; y: number; width: number; height: number } {
    let width = end.x - start.x;
    let height = end.y - start.y;

    if (constrained) {
      const constrained = this.constrainToSquare(width, height);
      width = constrained.width;
      height = constrained.height;
    }

    if (fromCenter) {
      // Normalize to positive extents so up/left drags still produce a valid
      // rect (the geometric center stays at `start`).
      const aw = Math.abs(width);
      const ah = Math.abs(height);
      return {
        x: start.x - aw,
        y: start.y - ah,
        width: aw * 2,
        height: ah * 2,
      };
    }

    // Normalize to positive width/height
    let x = start.x;
    let y = start.y;

    if (width < 0) {
      x = start.x + width;
      width = -width;
    }
    if (height < 0) {
      y = start.y + height;
      height = -height;
    }

    return { x, y, width, height };
  }

  /**
   * Add a layer the tool drew: into the topmost artboard it's drawn on (its
   * position on the artboard), keeping its place on screen, as a layer drawn
   * on a frame goes into it — else on the page, on top.
   */
  protected addDrawnNode(node: Node): void {
    const sceneGraph = this.context.sceneGraph;
    sceneGraph.addNode(node);
    // Artboards stay on the page
    if (node.type === 'artboard') return;
    // Into the group you've entered, on top, where it was drawn (D18), as
    // Illustrator's isolation mode and Animate's edit in place do
    const group = this.drawingGroup();
    if (group) {
      this.context.moveNodeKeepingPlacement(node.id, group.id);
      return;
    }
    const artboard = artboardAt(sceneGraph, node.transform.position);
    if (artboard) this.context.moveNodeKeepingPlacement(node.id, artboard.id);
  }

  /**
   * The entered group new layers are drawn into: a group (a boolean or mask
   * group too) that's seen and unlocked. Not a symbol instance, whose layers
   * are its symbol's, nor an artboard, which takes what's drawn on it.
   */
  private drawingGroup(): Node | undefined {
    const sceneGraph = this.context.sceneGraph;
    const id = this.context.getEnteredGroupId?.();
    const group = id ? sceneGraph.getNode(id) : undefined;
    if (group?.type !== 'group') return undefined;
    for (
      let at: Node | undefined = group;
      at;
      at = at.parent ? sceneGraph.getNode(at.parent) : undefined
    ) {
      if (!at.visible || at.locked) return undefined;
    }
    return group;
  }

  /** Remove whole layers through the app (see `ToolContext.removeLayers`). */
  protected removeLayers(ids: string[]): void {
    if (ids.length === 0) return;
    if (this.context.removeLayers) this.context.removeLayers(ids);
    else for (const id of ids) this.context.sceneGraph.removeNode(id);
  }

  protected resetState(): void {
    this.state = { isDragging: false };
  }
}

/** The topmost visible artboard at `point` (on the page, in world space), if any. */
export function artboardAt(sceneGraph: SceneGraph, point: Vector2): Node | undefined {
  const bounds = new SelectionManager();
  return [...sceneGraph.getRootNodes()].reverse().find((node) => {
    if (node.type !== 'artboard' || !node.visible) return false;
    const rect = bounds.getSelectionBounds(new Set([node.id]), sceneGraph)?.rect;
    return (
      rect !== undefined &&
      point.x >= rect.x &&
      point.y >= rect.y &&
      point.x <= rect.x + rect.width &&
      point.y <= rect.y + rect.height
    );
  });
}

/**
 * The artboard whose name label (drawn above its top-left corner) is at a
 * screen point, nearest first. Artboards are picked by their label, like
 * frames in Figma, so a click inside one picks what's on it.
 */
export function artboardLabelAt(
  sceneGraph: SceneGraph,
  camera: Camera,
  screenPoint: Vector2
): Node | null {
  const candidates: Array<{ node: Node; distance: number }> = [];

  sceneGraph.traverseVisible((node) => {
    if (node.type !== 'artboard' || isEffectivelyLocked(sceneGraph, node)) return;

    const worldTransform = sceneGraph.getWorldTransform(node.id);
    const localTopLeft = {
      x: -node.width * node.transform.anchor.x,
      y: node.height * (1 - node.transform.anchor.y),
    };
    const worldTopLeft = mat3.transformPoint(worldTransform, localTopLeft);
    const screenTopLeft = camera.worldToScreen(worldTopLeft);
    const distance = Math.hypot(screenPoint.x - screenTopLeft.x, screenPoint.y - screenTopLeft.y);
    const dimensionsLabel = `${Math.round(node.width)} x ${Math.round(node.height)}`;
    // Match the visible artboard title above the frame, keeping its hit area
    // screen-sized just like the overlay text at every canvas zoom level.
    const labelWidth = Math.max(32, node.name.length * 6.5 + dimensionsLabel.length * 5.5 + 6);
    const isInCornerLabel =
      screenPoint.x >= screenTopLeft.x - 6 &&
      screenPoint.x <= screenTopLeft.x + labelWidth &&
      screenPoint.y >= screenTopLeft.y - 20 &&
      screenPoint.y <= screenTopLeft.y + 4;

    if (isInCornerLabel) candidates.push({ node, distance });
  });

  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0]?.node ?? null;
}
