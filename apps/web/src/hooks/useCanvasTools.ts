/**
 * useCanvasTools Hook
 * Manages ToolManager lifecycle and bridges EditorStore with canvas tools
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import {
  ToolManager,
  SceneGraph,
  Camera,
  PenTool,
  DirectSelectionTool,
  SelectionTool,
  WeightPaintTool,
  PointMagnetTool,
  BrushTool,
  EraserTool,
  outlinePath,
} from '@quar/core';
import { compactMorphOffsets } from '@quar/rigging';
import type { MorphVertexOffset } from '@quar/types';
import type { CanvasPointerEvent, Node, PathNode, ImageNode, Rect, Vector2 } from '@quar/types';
import { useEditorStore } from '../stores/editorStore';
import { createToolHost, type ToolHost, type ToolHostCanvas } from '../stores/toolHost';
import { createToolOverlay, type ToolOverlay } from '../stores/toolOverlay';
import { setCanvasTool } from '../services/canvasTool';
import { toast } from '../components/common/Toast';

// ============================================================================
// Types
// ============================================================================

export interface UseCanvasToolsOptions {
  camera: Camera | null;
  sceneGraph: SceneGraph;
  getTessellatedVertices?: (nodeId: string) => Float32Array | null;
  getDeformedVertices?: (nodeId: string) => Float32Array | null;
  getVertexSkinMatrices?: (nodeId: string) => Float32Array | null;
  /** A selected layer's box as its bones pose it (bound meshes): see `ToolContext.posedBounds`. */
  getPosedBounds?: (nodeId: string) => Rect | null;
}

/** What a tool hears of a pointer event: a PointerEvent, or the gesture's stand-in release. */
export type ToolPointerInput = Pick<
  PointerEvent,
  'button' | 'buttons' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'pressure' | 'timeStamp'
> & {
  /** Mouse, pen or touch: only a pen's pressure is its own (the Brush, D20). */
  pointerType?: string;
};

export interface UseCanvasToolsReturn {
  /** Reference to the ToolManager instance */
  toolManagerRef: React.RefObject<ToolManager | null>;
  /** Reference to the SceneGraph instance */
  sceneGraphRef: React.RefObject<SceneGraph>;
  /** Handle pointer down event on canvas */
  handlePointerDown: (
    screenPos: Vector2,
    worldPos: Vector2,
    event: ToolPointerInput,
    clickCount?: number
  ) => void;
  /** Handle pointer move event on canvas */
  handlePointerMove: (screenPos: Vector2, worldPos: Vector2, event: ToolPointerInput) => void;
  /** Handle pointer up event on canvas */
  handlePointerUp: (screenPos: Vector2, worldPos: Vector2, event: ToolPointerInput) => void;
  /**
   * Escape's first say: the tool gives up its gesture or work in progress.
   * True if it had something to give up (then Escape does nothing else).
   */
  cancelTool: () => boolean;
  /** Handle key down event on canvas (or a key pressed elsewhere meant for it) */
  handleKeyDown: (event: React.KeyboardEvent | KeyboardEvent) => void;
  /** Handle key up event on canvas (or a key let go elsewhere meant for it) */
  handleKeyUp: (event: React.KeyboardEvent | KeyboardEvent) => void;
  /**
   * What the tool shows over the canvas (its preview, cursor, marquee, the
   * Pen's path, smart guides, the layers it shows points on), read by the
   * overlays that draw each (`useToolOverlay`) so the canvas isn't drawn again.
   */
  overlay: ToolOverlay;
  /** Delete selected points in DirectSelectionTool */
  deleteDirectSelectionPoints: () => void;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Convert React pointer event to CanvasPointerEvent
 */
function createCanvasPointerEvent(
  screenPos: Vector2,
  worldPos: Vector2,
  event: ToolPointerInput,
  clickCount?: number
): CanvasPointerEvent {
  return {
    screenPosition: screenPos,
    worldPosition: worldPos,
    button: event.button,
    buttons: event.buttons,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    pressure: event.pressure,
    timestamp: event.timeStamp,
    clickCount,
    pointerType: event.pointerType,
  };
}

/** Whether a layer is drawn: it and every group it's in visible. */
function isShown(sceneGraph: SceneGraph, node: Node): boolean {
  for (
    let at: Node | undefined = node;
    at;
    at = at.parent ? sceneGraph.getNode(at.parent) : undefined
  ) {
    if (!at.visible) return false;
  }
  return true;
}

/** Whether two lists hold the same nodes, in the same order. */
function sameNodes(a: readonly Node[], b: readonly Node[]): boolean {
  return a.length === b.length && a.every((node, i) => node === b[i]);
}

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Hook that manages the ToolManager lifecycle and bridges it with EditorStore
 *
 * @param options Configuration options including camera reference
 * @returns Tool management handlers and state
 */
/** The panel's weight paint bone (if the layers are bound to it), brush and mode, on the tool. */
function applyWeightPaintSettings(tool: WeightPaintTool): void {
  const state = useEditorStore.getState();
  const boneId = state.weightPaintBoneId;
  if (boneId && tool.getPaintableBoneIds().includes(boneId)) tool.setActiveBoneId(boneId);
  tool.setBrushRadius(state.weightPaintBrushSize);
  tool.setBrushStrength(state.weightPaintBrushStrength);
  tool.setPaintMode(state.weightPaintMode);
}

/** The tool's bone, brush and mode, shown in the panel. */
function reportWeightPaintSettings(tool: WeightPaintTool): void {
  const state = useEditorStore.getState();
  if (tool.getActiveBoneId() !== state.weightPaintBoneId) {
    state.setWeightPaintBoneId(tool.getActiveBoneId());
  }
  if (tool.getBrushRadius() !== state.weightPaintBrushSize) {
    state.setWeightPaintBrushSize(tool.getBrushRadius());
  }
  if (tool.getBrushStrength() !== state.weightPaintBrushStrength) {
    state.setWeightPaintBrushStrength(tool.getBrushStrength());
  }
  if (tool.getPaintMode() !== state.weightPaintMode) state.setWeightPaintMode(tool.getPaintMode());
}

/** The panel's Brush size and smoothing, and Eraser size and mode, on their tools. */
function applyBrushAndEraserSettings(manager: ToolManager): void {
  const state = useEditorStore.getState();
  const brush = manager.getTool<BrushTool>('brush');
  brush?.setSize(state.brushSize);
  brush?.setSmoothing(state.brushSmoothing);
  const eraser = manager.getTool<EraserTool>('eraser');
  eraser?.setSize(state.eraserSize);
  eraser?.setMode(state.eraserMode);
}

/** The Eraser's size, as its keys ([ ]) left it, shown in the panel. */
function reportEraserSettings(tool: EraserTool): void {
  const state = useEditorStore.getState();
  const { size } = tool.getOptions();
  if (size !== state.eraserSize) state.setEraserSize(size);
}

/** The Brush's size, as its keys ([ ]) left it, shown in the panel (D20). */
function reportBrushSettings(tool: BrushTool): void {
  const state = useEditorStore.getState();
  const { size } = tool.getOptions();
  if (size !== state.brushSize) state.setBrushSize(size);
}

export function useCanvasTools(options: UseCanvasToolsOptions): UseCanvasToolsReturn {
  const {
    camera,
    sceneGraph,
    getTessellatedVertices,
    getDeformedVertices,
    getVertexSkinMatrices,
    getPosedBounds,
  } = options;

  // Use the externally-provided SceneGraph
  const sceneGraphRef = useRef<SceneGraph>(sceneGraph);
  sceneGraphRef.current = sceneGraph;
  const toolManagerRef = useRef<ToolManager | null>(null);

  // What the tool shows over the canvas, outside React state: only the
  // overlays reading a part of it are drawn again as it changes (T5.3)
  const [overlay] = useState(createToolOverlay);

  // The tool picked in the toolbar (or by a key): the manager follows it
  const activeTool = useEditorStore((state) => state.activeTool);

  // The canvas's measures, as they are when a tool asks for them
  const measuresRef = useRef<ToolHostCanvas>({});
  measuresRef.current = {
    getTessellatedVertices,
    getDeformedVertices,
    getVertexSkinMatrices,
    getPosedBounds,
  };
  // The store as the tools see it, read when they ask (T5.3)
  const hostRef = useRef<ToolHost | null>(null);

  // Initialize ToolManager when camera is available
  useEffect(() => {
    if (!camera) return;
    // The tool to start with, read first: making the manager reports Selection, its default
    const startingTool = useEditorStore.getState().activeTool;
    const host = createToolHost({
      sceneGraph: sceneGraphRef.current,
      camera,
      getCanvas: () => measuresRef.current,
      onToolChange: () => overlay.set({ cursor: toolManagerRef.current?.getCursor() ?? 'default' }),
      onSmartGuidesChange: (smartGuides) => overlay.set({ smartGuides }),
    });
    const manager = new ToolManager(host.options);

    manager.setActiveTool(startingTool);
    applyBrushAndEraserSettings(manager);

    hostRef.current = host;
    toolManagerRef.current = manager;
    overlay.set({ cursor: manager.getCursor() });

    return () => {
      manager.dispose();
      toolManagerRef.current = null;
      hostRef.current = null;
    };
    // The host reads the store and the canvas when asked: only a new camera makes a new manager
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  // The marquee being dragged, if the tool drags one, and a pivot (T7.4)
  const syncMarqueeState = useCallback(() => {
    const tool = toolManagerRef.current?.getActiveTool();
    let marquee: Rect | null = null;
    let pivotDrag: Readonly<Vector2> | null = null;
    if (tool?.type === 'selection') {
      marquee = (tool as SelectionTool).getMarqueeRect();
      pivotDrag = (tool as SelectionTool).getPivotDrag();
    } else if (tool?.type === 'direct-selection') {
      marquee = (tool as DirectSelectionTool).getMarqueeRect();
    }
    overlay.set({ marquee, pivotDrag });
  }, [overlay]);

  // The Pen's path, its line to the pointer, and what a press would take hold of
  const syncPenToolState = useCallback(() => {
    if (!toolManagerRef.current) return;
    const tool = toolManagerRef.current.getActiveTool();
    if (tool?.type === 'pen') {
      const penTool = tool as PenTool;
      // A new hover only when it changes, so a hover doesn't redraw the overlay
      const hover = penTool.getHoverTarget();
      const was = overlay.get().penHover;
      overlay.set({
        penPath: penTool.getCurrentPath(),
        penDrawing: penTool.isCurrentlyDrawing(),
        penRubberBand: penTool.getRubberBand(),
        penHover: was?.kind === hover?.kind && was?.index === hover?.index ? was : hover,
      });
    } else {
      overlay.set({ penDrawing: false, penRubberBand: null, penHover: null });
      if (overlay.get().penPath.length > 0) overlay.set({ penPath: [] });
    }
  }, [overlay]);

  // Direct Selection's layers to show points on
  const syncDirectSelectionState = useCallback(() => {
    const tool = toolManagerRef.current?.getActiveTool();
    if (tool?.type === 'direct-selection') {
      // The selected paths and pictures that are shown, for the overlay (the
      // selection as it is now: a ref could be a render behind). Found from
      // the selection, not a walk of the scene, and kept the same while they
      // are, so a hover draws nothing again (T4.3): a drag still redraws the
      // overlay, as the canvas follows the scene
      const graph = sceneGraphRef.current;
      const paths: PathNode[] = [];
      const images: ImageNode[] = [];
      for (const id of useEditorStore.getState().selectedNodeIds) {
        const node = graph.getNode(id);
        if (!node || !isShown(graph, node)) continue;
        // A shape's points show as the path it would become (T6.20)
        const path = outlinePath(node);
        if (path) paths.push(path);
        else if (node.type === 'image') images.push(node);
      }
      const shown = overlay.get();
      // What a press would take, lit: the same object while it's the same
      // target, so a hover over it draws nothing again
      const hover = tool instanceof DirectSelectionTool ? tool.getHoverTarget() : null;
      const was = shown.pointsHover;
      const sameHover =
        was?.type === hover?.type &&
        was?.nodeId === hover?.nodeId &&
        was?.pointIndex === hover?.pointIndex;
      overlay.set({
        pointsTool: true,
        pointPaths: sameNodes(shown.pointPaths, paths) ? shown.pointPaths : paths,
        pointImages: sameNodes(shown.pointImages, images) ? shown.pointImages : images,
        pointsHover: sameHover ? was : hover,
      });
    } else {
      overlay.set({ pointsTool: false, pointsHover: null });
      const shown = overlay.get();
      if (shown.pointPaths.length > 0 || shown.pointImages.length > 0) {
        overlay.set({ pointPaths: [], pointImages: [] });
      }
      // Panels showing the points needn't redraw either
      const store = useEditorStore.getState();
      if (store.directSelectionPoints.length > 0) store.setDirectSelectionPoints([]);
    }
  }, [overlay]);

  // Sync active tool with ToolManager when it changes
  useEffect(() => {
    if (toolManagerRef.current) {
      toolManagerRef.current.setActiveTool(activeTool);
      // The last tool's preview goes with it (D10)
      overlay.set({
        cursor: toolManagerRef.current.getCursor(),
        preview: toolManagerRef.current.getPreviewNode(),
      });
      syncMarqueeState();
      syncDirectSelectionState();

      // Leaving the Point Magnet finishes a Smart Bone recording
      const recording = useEditorStore.getState();
      if (recording.smartBoneRecordingActionId && activeTool !== 'point-magnet') {
        recording.stopSmartBoneRecording(sceneGraphRef.current, { nextTool: activeTool });
      }

      // Weight paint starts with the panel's bone, brush and mode
      if (activeTool === 'weight-paint') {
        const wpTool = toolManagerRef.current.getActiveTool();
        if (useEditorStore.getState().activeTool !== 'weight-paint') {
          toast.info('Select a layer bound to bones to weight paint it');
        } else if (wpTool && wpTool.type === 'weight-paint') {
          applyWeightPaintSettings(wpTool as WeightPaintTool);
          reportWeightPaintSettings(wpTool as WeightPaintTool);
        }
      } else {
        // Clear weight paint bone when leaving weight paint mode
        if (useEditorStore.getState().weightPaintBoneId) {
          useEditorStore.getState().setWeightPaintBoneId(null);
        }
      }
    }
  }, [activeTool, overlay, syncDirectSelectionState, syncMarqueeState]);

  // Bridge Smart Bone recording: load existing offsets on start, save on stop
  useEffect(() => {
    // Track previous recording state to detect transitions
    let prevActionId: string | null = null;
    let prevTargetId: string | null = null;

    const unsubscribe = useEditorStore.subscribe((state) => {
      const { smartBoneRecordingActionId, smartBoneRecordingTargetId } = state;

      // Transition: null → value (recording started)
      if (smartBoneRecordingActionId && !prevActionId) {
        const pmTool = toolManagerRef.current?.getTool<PointMagnetTool>('point-magnet');
        if (pmTool) {
          // Load existing target offsets into the tool
          const action = state.smartBoneActions.find((a) => a.id === smartBoneRecordingActionId);
          const target = action?.targets.find((t) => t.id === smartBoneRecordingTargetId);
          if (target && target.offsets && Object.keys(target.offsets).length > 0) {
            const existingOffsets = new Map<string, MorphVertexOffset[]>();
            for (const [nodeId, nodeOffsets] of Object.entries(target.offsets)) {
              existingOffsets.set(nodeId, nodeOffsets);
            }
            pmTool.setWorkingOffsets(existingOffsets);
          } else {
            pmTool.setWorkingOffsets(new Map());
          }
        }
      }

      // Transition: value → null (recording stopped)
      // Capture and clear prev IDs BEFORE calling saveMorphTargetOffsets to
      // prevent re-entrant infinite recursion (set() triggers subscribe again)
      if (!smartBoneRecordingActionId && prevActionId && prevTargetId) {
        const savedActionId = prevActionId;
        const savedTargetId = prevTargetId;
        prevActionId = null;
        prevTargetId = null;

        const pmTool = toolManagerRef.current?.getTool<PointMagnetTool>('point-magnet');
        // Saved unless cancelled, or its target is gone (removed, another project)
        const kept =
          !state.smartBoneRecordingDiscard &&
          state.smartBoneActions.some(
            (a) => a.id === savedActionId && a.targets.some((t) => t.id === savedTargetId)
          );
        if (pmTool) {
          // Extract, compact, and save working offsets
          const workingOffsets = pmTool.getWorkingOffsets();
          const compacted: Record<string, MorphVertexOffset[]> = {};
          for (const [nodeId, offsets] of workingOffsets) {
            const clean = compactMorphOffsets(offsets);
            if (clean.length > 0) {
              compacted[nodeId] = clean;
            }
          }
          if (kept) {
            useEditorStore
              .getState()
              .saveMorphTargetOffsets(savedActionId, savedTargetId, compacted);
          }

          // Clear the tool's working offsets
          pmTool.setWorkingOffsets(new Map());
        }
        return;
      }

      prevActionId = smartBoneRecordingActionId;
      prevTargetId = smartBoneRecordingTargetId;
    });

    return unsubscribe;
  }, []);

  // Event handlers
  const handlePointerDown = useCallback(
    (screenPos: Vector2, worldPos: Vector2, event: ToolPointerInput, clickCount?: number) => {
      if (!toolManagerRef.current) return;

      const canvasEvent = createCanvasPointerEvent(screenPos, worldPos, event, clickCount);
      toolManagerRef.current?.handlePointerDown(canvasEvent);
      overlay.set({ preview: toolManagerRef.current.getPreviewNode() });
      syncPenToolState();
      syncDirectSelectionState();
      syncMarqueeState();
    },
    [overlay, syncPenToolState, syncDirectSelectionState, syncMarqueeState]
  );

  const handlePointerMove = useCallback(
    (screenPos: Vector2, worldPos: Vector2, event: ToolPointerInput) => {
      if (!toolManagerRef.current) return;

      const canvasEvent = createCanvasPointerEvent(screenPos, worldPos, event);
      toolManagerRef.current?.handlePointerMove(canvasEvent);
      // Its preview, and its cursor (over a resize handle, say)
      overlay.set({
        preview: toolManagerRef.current.getPreviewNode(),
        cursor: toolManagerRef.current.getCursor(),
      });
      syncPenToolState();
      syncDirectSelectionState();
      syncMarqueeState();
    },
    [overlay, syncPenToolState, syncDirectSelectionState, syncMarqueeState]
  );

  const handlePointerUp = useCallback(
    (screenPos: Vector2, worldPos: Vector2, event: ToolPointerInput) => {
      if (!toolManagerRef.current) return;

      const canvasEvent = createCanvasPointerEvent(screenPos, worldPos, event);
      toolManagerRef.current?.handlePointerUp(canvasEvent);
      overlay.set({ preview: null });
      syncPenToolState();
      syncDirectSelectionState();
      syncMarqueeState();
    },
    [overlay, syncPenToolState, syncDirectSelectionState, syncMarqueeState]
  );

  // The picked points need no handing over: Direct Selection reads and
  // writes the store's, its only copy (T3.5), and the overlay redraws as
  // they change. The layers it shows points on follow the selection, made
  // anywhere (the Layers panel, an undo)
  useEffect(
    () =>
      useEditorStore.subscribe((state, prev) => {
        if (state.selectedNodeIds === prev.selectedNodeIds) return;
        if (toolManagerRef.current?.getActiveTool()?.type !== 'direct-selection') return;
        syncDirectSelectionState();
      }),
    [syncDirectSelectionState]
  );

  // Weight paint follows the panel: its bone, brush, mode, and the layers selected
  useEffect(
    () =>
      useEditorStore.subscribe((state, prev) => {
        if (state.activeTool !== 'weight-paint') return;
        const tool = toolManagerRef.current?.getActiveTool();
        if (tool?.type !== 'weight-paint') return;
        const wpTool = tool as WeightPaintTool;
        if (state.selectedNodeIds !== prev.selectedNodeIds) {
          wpTool.onActivate();
          if (useEditorStore.getState().activeTool !== 'weight-paint') return;
        } else if (
          state.weightPaintBoneId === prev.weightPaintBoneId &&
          state.weightPaintBrushSize === prev.weightPaintBrushSize &&
          state.weightPaintBrushStrength === prev.weightPaintBrushStrength &&
          state.weightPaintMode === prev.weightPaintMode
        ) {
          return;
        }
        applyWeightPaintSettings(wpTool);
        reportWeightPaintSettings(wpTool);
      }),
    []
  );

  // The Brush and Eraser follow the panel: their size, smoothing and mode
  useEffect(
    () =>
      useEditorStore.subscribe((state, prev) => {
        if (
          state.brushSize === prev.brushSize &&
          state.brushSmoothing === prev.brushSmoothing &&
          state.eraserSize === prev.eraserSize &&
          state.eraserMode === prev.eraserMode
        ) {
          return;
        }
        if (toolManagerRef.current) applyBrushAndEraserSettings(toolManagerRef.current);
      }),
    []
  );

  // What the tool shows, after a key or an undo step changed it without a
  // pointer move: its preview, cursor, points and box (D10)
  const refreshToolState = useCallback(() => {
    const manager = toolManagerRef.current;
    if (!manager) return;
    overlay.set({ preview: manager.getPreviewNode(), cursor: manager.getCursor() });
    syncPenToolState();
    syncDirectSelectionState();
    syncMarqueeState();
  }, [overlay, syncPenToolState, syncDirectSelectionState, syncMarqueeState]);

  // Keys handled outside the canvas (tool keys, undo) reach its tool (T2.1)
  useEffect(() => {
    setCanvasTool({
      isBusy: () => toolManagerRef.current?.isBusy() ?? false,
      undoStep: () => {
        if (!toolManagerRef.current?.undoStep()) return false;
        refreshToolState();
        return true;
      },
    });
    return () => setCanvasTool(null);
  }, [refreshToolState]);

  // A page or project opened: nothing of the last graph stays picked, and a
  // drag on it is forgotten, writing nothing to the new one (T2.3): not even
  // the undo step it began with is put back over it
  useEffect(
    () =>
      sceneGraph.on('graphReplaced', () => {
        hostRef.current?.forgetChange();
        const manager = toolManagerRef.current;
        if (manager?.isBusy()) {
          manager.abandon();
          refreshToolState();
        }
        const store = useEditorStore.getState();
        if (store.directSelectionPoints.length > 0) store.setDirectSelectionPoints([]);
      }),
    [sceneGraph, refreshToolState]
  );

  const cancelTool = useCallback(() => {
    const manager = toolManagerRef.current;
    if (!manager?.cancel()) return false;
    refreshToolState();
    return true;
  }, [refreshToolState]);

  // The canvas's key events, or keys pressed elsewhere meant for it (useEditShortcuts)
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent | KeyboardEvent) => {
      if (!toolManagerRef.current) return;
      const keyDown = 'nativeEvent' in event ? event.nativeEvent : event;
      toolManagerRef.current?.handleKeyDown(keyDown);
      // Brush keys ([ ] X) change the tool's brush, [ ] the Eraser's and Brush's size: show it in the panel
      const tool = toolManagerRef.current.getActiveTool();
      if (tool?.type === 'weight-paint') reportWeightPaintSettings(tool as WeightPaintTool);
      if (tool?.type === 'eraser') reportEraserSettings(tool as EraserTool);
      if (tool?.type === 'brush') reportBrushSettings(tool as BrushTool);
      refreshToolState();
    },
    [refreshToolState]
  );

  const handleKeyUp = useCallback(
    (event: React.KeyboardEvent | KeyboardEvent) => {
      if (!toolManagerRef.current) return;
      const keyUp = 'nativeEvent' in event ? event.nativeEvent : event;
      toolManagerRef.current?.handleKeyUp(keyUp);
      refreshToolState();
    },
    [refreshToolState]
  );

  // Delete selected points in DirectSelectionTool (for context menu)
  const deleteDirectSelectionPoints = useCallback(() => {
    if (!toolManagerRef.current) return;
    const activeTool = toolManagerRef.current.getActiveTool();
    if (activeTool?.type === 'direct-selection') {
      // Dispatch a synthetic Delete key event to the tool
      toolManagerRef.current?.handleKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }));
      syncDirectSelectionState();
    }
  }, [syncDirectSelectionState]);

  return {
    toolManagerRef,
    sceneGraphRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    cancelTool,
    handleKeyDown,
    handleKeyUp,
    overlay,
    deleteDirectSelectionPoints,
  };
}
