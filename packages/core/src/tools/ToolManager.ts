/**
 * Tool Manager for Quar Animator
 * Manages tool instances and routes events to the active tool
 */

import type {
  ToolType,
  CanvasPointerEvent,
  Fill,
  Stroke,
  SymbolDefinition,
  PathNode,
  Vector2,
  Matrix3,
  Rect,
} from '@quar/types';
import {
  BaseTool,
  type ErasedLayer,
  type ToolContext,
  type TransformType,
  type PathPointsChange,
} from './BaseTool';
import { SelectionTool } from './SelectionTool';
import { DirectSelectionTool } from './DirectSelectionTool';
import { RectangleTool } from './RectangleTool';
import { EllipseTool } from './EllipseTool';
import { PolygonTool } from './PolygonTool';
import { PenTool } from './PenTool';
import { BrushTool } from './BrushTool';
import { EraserTool } from './EraserTool';
import { HandTool } from './HandTool';
import { TextTool } from './TextTool';
import { BoneTool } from './BoneTool';
import { WeightPaintTool } from './WeightPaintTool';
import { PointMagnetTool } from './PointMagnetTool';
import { ArtboardTool } from './ArtboardTool';
import { toolForKey } from './toolShortcuts';
import type { SceneGraph } from '../SceneGraph';
import type { Camera } from '../Camera';
import type { SmartGuide } from './smartGuides';
import type { PickedPoint } from '../path/PathHitTester';

// ============================================================================
// Types
// ============================================================================

export interface ToolManagerOptions {
  sceneGraph: SceneGraph;
  camera: Camera;
  getSelectedIds: () => Set<string>;
  setSelectedIds: (ids: string[]) => void;
  addToSelection: (id: string) => void;
  clearSelection: () => void;
  getDefaultFill: () => Fill;
  getDefaultStroke: () => Stroke;
  onToolChange?: (tool: ToolType) => void;
  onTransformStart?: () => void;
  onTransformComplete?: (nodeIds: Set<string>, type: TransformType) => void;
  onPathPointsChange?: (nodeId: string, before: PathNode, change: PathPointsChange) => void;
  onErase?: (cuts: ErasedLayer[]) => void;
  reexpressPlacement?: (nodeId: string, m: Matrix3) => void;
  removeLayers?: (ids: string[]) => void;
  /** See `ToolContext.duplicateLayers`. */
  duplicateLayers?: (ids: string[]) => string[];
  /** See `ToolContext.setHoveredLayer`. */
  setHoveredLayer?: (id: string | null) => void;
  strokeAt?: (point: Vector2) => Stroke;
  textFillAt?: (point: Vector2) => Fill;
  getSnapToGrid?: () => boolean;
  getGridSize?: () => number;
  getEnteredGroupId?: () => string | null;
  setEnteredGroupId?: (id: string | null) => void;
  onEnterTextEdit?: (nodeId: string, created?: boolean) => void;
  convertShapeToPath?: (nodeId: string) => string | null;
  /** Move a layer's pivot, keeping it in place (T7.4). */
  setPivot?: (nodeId: string, world: Vector2, placed: boolean) => boolean;
  getTessellatedVertices?: (nodeId: string) => Float32Array | null;
  /** A bound node's vertices as its bones pose them, in world space */
  getDeformedVertices?: (nodeId: string) => Float32Array | null;
  /** Layers not shown on the canvas for now (bones outside their Vitruvian group) */
  isHiddenOnCanvas?: (nodeId: string) => boolean;
  /** A bound node's per-vertex skinning, bind-space offset → world ([a, b, c, d] each) */
  getVertexSkinMatrices?: (nodeId: string) => Float32Array | null;
  /** See `ToolContext.posedBounds`. */
  posedBounds?: (nodeId: string) => Rect | null;
  /** See `ToolContext.getPickedPoints`. */
  getPickedPoints?: () => readonly PickedPoint[];
  setPickedPoints?: (points: PickedPoint[]) => void;
  getGuides?: () => { id: string; axis: 'x' | 'y'; position: number }[];
  getSnapToGuides?: () => boolean;
  getSymbolDefinitions?: () => SymbolDefinition[];
  onSmartGuidesChange?: (guides: SmartGuide[]) => void;
  /** See `ToolContext.moveNodeKeepingPlacement`. */
  moveNodeKeepingPlacement: (id: string, parentId: string | null, index?: number) => void;
  revertChange?: () => void;
}

// ============================================================================
// ToolManager Class
// ============================================================================

export class ToolManager {
  private tools: Map<ToolType, BaseTool> = new Map();
  private activeTool: BaseTool | null = null;
  private activeToolType: ToolType = 'selection';
  private options: ToolManagerOptions;
  private idCounter: number = 0;

  constructor(options: ToolManagerOptions) {
    this.options = options;

    // Create tool context
    const context = this.createToolContext();

    // Initialize tools
    this.tools.set('selection', new SelectionTool(context));
    this.tools.set('direct-selection', new DirectSelectionTool(context));
    this.tools.set('rectangle', new RectangleTool(context));
    this.tools.set('ellipse', new EllipseTool(context));
    this.tools.set('polygon', new PolygonTool(context));

    // The Star tool is a PolygonTool drawing stars
    this.tools.set('star', new PolygonTool(context, true));

    this.tools.set('hand', new HandTool(context));
    this.tools.set('pen', new PenTool(context));
    this.tools.set('brush', new BrushTool(context));
    this.tools.set('eraser', new EraserTool(context));
    this.tools.set('text', new TextTool(context));
    this.tools.set('bone', new BoneTool(context));
    this.tools.set('weight-paint', new WeightPaintTool(context));
    this.tools.set('point-magnet', new PointMagnetTool(context));
    this.tools.set('artboard', new ArtboardTool(context));

    // Set default tool
    this.setActiveTool('selection');
  }

  // --------------------------------------------------------------------------
  // Tool Management
  // --------------------------------------------------------------------------

  /**
   * Set the active tool by type
   */
  setActiveTool(type: ToolType): void {
    if (type === this.activeToolType && this.activeTool !== null) return;

    const tool = this.tools.get(type);
    if (!tool) {
      console.warn(`Tool "${type}" not found`);
      return;
    }

    // Deactivate current tool
    if (this.activeTool) {
      this.activeTool.onDeactivate?.();
    }

    // Activate new tool
    this.activeTool = tool;
    this.activeToolType = type;
    this.activeTool.onActivate?.();
    // A tool with nothing to work on hands over to another as it activates;
    // that switch already told the listener, and it's the tool now active
    if (this.activeToolType !== type) return;

    // Notify listener (e.g., to sync EditorStore)
    this.options.onToolChange?.(type);
  }

  /**
   * Get the currently active tool type
   */
  getActiveToolType(): ToolType {
    return this.activeToolType;
  }

  /**
   * Get the currently active tool instance
   */
  getActiveTool(): BaseTool | null {
    return this.activeTool;
  }

  /**
   * Get a specific tool by type
   */
  getTool<T extends BaseTool>(type: ToolType): T | undefined {
    return this.tools.get(type) as T | undefined;
  }

  /**
   * Get the cursor for the current tool
   * Calls the tool's getCursor() method if available for dynamic cursors
   */
  getCursor(): string {
    if (this.activeTool) {
      // Check for dynamic getCursor method (e.g., SelectionTool)
      const tool = this.activeTool as BaseTool & { getCursor?: () => string };
      if (typeof tool.getCursor === 'function') {
        return tool.getCursor();
      }
      return this.activeTool.cursor;
    }
    return 'default';
  }

  // --------------------------------------------------------------------------
  // Event Routing
  // --------------------------------------------------------------------------

  /**
   * Route pointer down event to active tool
   */
  handlePointerDown(event: CanvasPointerEvent): void {
    this.activeTool?.onPointerDown(event);
  }

  /**
   * Route pointer move event to active tool
   */
  handlePointerMove(event: CanvasPointerEvent): void {
    this.activeTool?.onPointerMove(event);
  }

  /**
   * Route pointer up event to active tool
   */
  handlePointerUp(event: CanvasPointerEvent): void {
    this.activeTool?.onPointerUp(event);
  }

  /** Whether the active tool's gesture is live (T2.1). */
  isBusy(): boolean {
    return this.activeTool?.isBusy() ?? false;
  }

  /** Escape: the active tool gives up what it's doing; true if it had something (T2.1). */
  cancel(): boolean {
    return this.activeTool?.cancel() ?? false;
  }

  /** The scene under the gesture was replaced: the active tool forgets it, writing nothing (T2.3). */
  abandon(): void {
    this.activeTool?.abandon();
  }

  /** Undo while drawing: the active tool takes back its own last step; true if it had one (T2.1). */
  undoStep(): boolean {
    return this.activeTool?.undoStep() ?? false;
  }

  /**
   * Route key down event to active tool
   */
  handleKeyDown(event: KeyboardEvent): void {
    // Escape cancels the tool's gesture first; only with nothing to cancel
    // does it go on to the tool (to leave a group, say)
    if (event.key === 'Escape' && this.cancel()) return;

    // A key the active tool uses itself goes to it, even when it's a tool
    // shortcut (the Point Magnet's F would otherwise switch to the Artboard tool)
    if (this.activeTool?.consumesKey?.(event)) {
      this.activeTool.onKeyDown?.(event);
      return;
    }

    // Check for tool shortcuts first (skip when Shift is held — Shift+letter is reserved for other shortcuts)
    if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      const newTool = toolForKey(event.key);
      if (newTool) {
        // Not mid-drag: the switch would drop the stroke, or the move's keyframes
        if (!this.isBusy()) this.setActiveTool(newTool);
        return;
      }
    }

    // Pass to active tool
    this.activeTool?.onKeyDown?.(event);
  }

  /**
   * Route key up event to active tool
   */
  handleKeyUp(event: KeyboardEvent): void {
    this.activeTool?.onKeyUp?.(event);
  }

  // --------------------------------------------------------------------------
  // Preview
  // --------------------------------------------------------------------------

  /**
   * Get preview node from active tool (if any)
   */
  getPreviewNode() {
    return this.activeTool?.getPreviewNode?.() ?? null;
  }

  // --------------------------------------------------------------------------
  // Private Methods
  // --------------------------------------------------------------------------

  private createToolContext(): ToolContext {
    const options = this.options;
    return {
      sceneGraph: options.sceneGraph,
      camera: options.camera,
      getSelectedIds: options.getSelectedIds,
      setSelectedIds: options.setSelectedIds,
      addToSelection: options.addToSelection,
      clearSelection: options.clearSelection,
      get defaultFill() {
        return options.getDefaultFill();
      },
      get defaultStroke() {
        return options.getDefaultStroke();
      },
      generateId: this.generateId.bind(this),
      setActiveTool: (tool: ToolType) => this.setActiveTool(tool),
      onTransformStart: options.onTransformStart,
      onTransformComplete: options.onTransformComplete,
      onPathPointsChange: options.onPathPointsChange,
      onErase: options.onErase,
      reexpressPlacement: options.reexpressPlacement,
      removeLayers: options.removeLayers,
      duplicateLayers: options.duplicateLayers,
      setHoveredLayer: options.setHoveredLayer,
      strokeAt: options.strokeAt,
      textFillAt: options.textFillAt,
      getSnapToGrid: options.getSnapToGrid,
      getGridSize: options.getGridSize,
      getEnteredGroupId: options.getEnteredGroupId,
      setEnteredGroupId: options.setEnteredGroupId,
      onEnterTextEdit: options.onEnterTextEdit,
      convertShapeToPath: options.convertShapeToPath,
      setPivot: options.setPivot,
      getTessellatedVertices: options.getTessellatedVertices,
      getDeformedVertices: options.getDeformedVertices,
      isHiddenOnCanvas: options.isHiddenOnCanvas,
      getVertexSkinMatrices: options.getVertexSkinMatrices,
      posedBounds: options.posedBounds,
      getPickedPoints: options.getPickedPoints,
      setPickedPoints: options.setPickedPoints,
      getGuides: options.getGuides,
      getSnapToGuides: options.getSnapToGuides,
      getSymbolDefinitions: options.getSymbolDefinitions,
      onSmartGuidesChange: options.onSmartGuidesChange,
      moveNodeKeepingPlacement: options.moveNodeKeepingPlacement,
      revertChange: options.revertChange,
    };
  }

  private generateId(): string {
    return `node_${Date.now()}_${this.idCounter++}`;
  }

  // --------------------------------------------------------------------------
  // Cleanup
  // --------------------------------------------------------------------------

  dispose(): void {
    if (this.activeTool) {
      this.activeTool.onDeactivate?.();
    }
    this.tools.clear();
    this.activeTool = null;
  }
}
