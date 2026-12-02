import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { SelectionManager, outlinePath } from '@quar/core';
import type { SelectionTool } from '@quar/core';
import type { ArtboardNode, Vector2 } from '@quar/types';
import { useCanvasTools } from '../../hooks/useCanvasTools';
import { useToolShortcuts } from '../../hooks/useToolShortcuts';
import { useEditShortcuts } from '../../hooks/useEditShortcuts';
import { useEditorStore } from '../../stores/editorStore';
import { canvasToolBusy } from '../../services/canvasTool';
import { useToolOverlay, type ToolOverlay } from '../../stores/toolOverlay';
import { useSceneGraph } from '../../contexts/SceneGraphContext';
import { SelectionOverlay } from '../canvas/SelectionOverlay';
import { idsOfType, useListedNodes } from '../canvas/listedNodes';
import { GradientHandleOverlay } from '../canvas/GradientHandleOverlay';
import { CanvasRuler, RULER_SIZE } from '../canvas/CanvasRuler';
import { TextEditOverlay } from '../canvas/TextEditOverlay';
import { usePreviewRelease } from '../canvas/usePreviewRelease';
import { fitViewToArtwork, fitViewToSelection } from '../canvas/fitView';
import { EdgePan } from '../canvas/edgePan';
import { deleteKeyTarget } from '../canvas/deleteKeyTarget';
import { ArtboardOverlay } from '../canvas/ArtboardOverlay';
import { SequenceBadgesOverlay } from '../canvas/SequenceBadgesOverlay';
import { GuideOverlay } from '../canvas/GuideOverlay';
import {
  ToolMarquee,
  ToolPenPath,
  ToolPivotDrag,
  ToolPoints,
  ToolSmartGuides,
} from '../canvas/ToolOverlays';
import { HoverOutline } from '../canvas/HoverOutline';
import { useHoveredLayer } from '../../stores/hoveredLayer';
import { WeightPaintOverlay } from '../canvas/WeightPaintOverlay';
import { PointMagnetOverlay } from '../canvas/PointMagnetOverlay';
import { BrushCursorOverlay, EraserCursorOverlay } from '../canvas/EraserCursorOverlay';
import { pointerSamples } from '../canvas/pointerSamples';
import { CanvasUnavailable } from '../canvas/CanvasUnavailable';
import { ContextMenu } from '../common/ContextMenu';
import { buildCanvasMenu } from '../canvas/canvasMenu';
import { useCanvasImport } from '../canvas/useCanvasImport';
import { canvasCommand } from '../canvas/canvasKeys';
import { useCanvasRenderer } from '../canvas/useCanvasRenderer';
import { useSelectionOverlay } from '../canvas/useSelectionOverlay';
import { RigOverlay } from '../canvas/RigOverlay';
import { SymbolEditBanner } from '../canvas/SymbolEditBanner';
import { PointerPosition, type ShowPointerPosition } from '../canvas/PointerPosition';
import { useCanvasNavigation } from '../canvas/useCanvasNavigation';
import { useRiggingMenuCommands } from '../canvas/useRiggingMenuCommands';
import type { ContextMenuEntry } from '../common/ContextMenu';
import styles from './Canvas.module.css';
import { CanvasGesture, ClickCounter, type GesturePointer } from '../canvas/canvasGesture';

// ============================================================================
// Canvas Component
// ============================================================================

export function Canvas({
  onProjectFileDrop,
}: {
  onProjectFileDrop?: (file: File) => void | Promise<void>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Selection infrastructure (initialized immediately, doesn't depend on WebGL)
  const selectionManagerRef = useRef<SelectionManager>(new SelectionManager());

  // The press held on the canvas, followed to one end (T2.3), and the clicks
  // counted as mousedown's detail would (a pointerdown's is 0)
  const gestureRef = useRef<CanvasGesture | null>(null);
  const clickCounterRef = useRef(new ClickCounter());

  // UI state (for display)
  const showPointerPositionRef = useRef<ShowPointerPosition | null>(null);
  const [sceneGraphVersion, setSceneGraphVersion] = useState(0);
  // Layers added, removed or moved in the tree (the lists of bones, IK targets, artboards)
  const [structureVersion, setStructureVersion] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [guideDragPreview, setGuideDragPreview] = useState<{
    axis: 'x' | 'y';
    worldPosition: number;
  } | null>(null);

  // Get selection state from store
  const selectedNodeIds = useEditorStore((state) => state.selectedNodeIds);
  const showSequenceBadges = useEditorStore(
    (state) => state.sequenceWindowOpen && state.editingSymbolId === null
  );
  const sequenceSteps = useEditorStore((state) => state.animationSequence.steps);
  const editingGradient = useEditorStore((state) => state.editingGradient);
  const showRulers = useEditorStore((state) => state.showRulers);
  const guides = useEditorStore((state) => state.guides);
  const showGuides = useEditorStore((state) => state.showGuides);
  const addGuide = useEditorStore((state) => state.addGuide);
  const removeGuide = useEditorStore((state) => state.removeGuide);
  const updateGuidePosition = useEditorStore((state) => state.updateGuidePosition);
  const editingTextNodeId = useEditorStore((state) => state.editingTextNodeId);
  const activeTool = useEditorStore((state) => state.activeTool);

  // Get shared SceneGraph from context
  const sceneGraph = useSceneGraph();

  // A press still followed is let go when the canvas goes
  useEffect(() => () => gestureRef.current?.dispose(), []);

  // What the tool shows, for the frame loop (set below, once the tools are made)
  const toolOverlayRef = useRef<ToolOverlay | null>(null);

  // WebGL, the camera and the frame loop: drawn when something shown changed
  const {
    cameraRef,
    shapeRendererRef,
    cameraReady,
    zoomPercent,
    cameraVersion,
    viewportSize,
    canvasProblem,
    deformedBoundsRef,
    deformedBoundsVersion,
    invalidate,
  } = useCanvasRenderer({
    canvasRef,
    containerRef,
    sceneGraph,
    selectedNodeIds,
    getPreviewNode: () => toolOverlayRef.current?.get().preview ?? null,
    // The tools come next (they need the camera); asked only as frames are drawn
    getToolManager: () => _toolManagerRef.current,
  });

  // Initialize tools hook
  const {
    toolManagerRef: _toolManagerRef,
    sceneGraphRef,
    handlePointerDown: toolPointerDown,
    handlePointerMove: toolPointerMove,
    handlePointerUp: toolPointerUp,
    cancelTool,
    handleKeyDown: toolKeyDown,
    handleKeyUp: toolKeyUp,
    overlay: toolOverlay,
    deleteDirectSelectionPoints,
  } = useCanvasTools({
    camera: cameraReady ? cameraRef.current : null,
    sceneGraph,
    getTessellatedVertices: (nodeId: string) =>
      shapeRendererRef.current?.getTessellatedVertices(nodeId) ?? null,
    getDeformedVertices: (nodeId: string) => {
      const node = sceneGraph.getNode(nodeId);
      return node
        ? (shapeRendererRef.current?.getDeformedVertices(node, sceneGraph) ?? null)
        : null;
    },
    getVertexSkinMatrices: (nodeId: string) => {
      const node = sceneGraph.getNode(nodeId);
      return node
        ? (shapeRendererRef.current?.getVertexSkinMatrices(node, sceneGraph) ?? null)
        : null;
    },
    // The boxes the overlay frames bound meshes by, so the tool takes hold
    // of the handles drawn (T3.3)
    getPosedBounds: (nodeId: string) => deformedBoundsRef.current.get(nodeId) ?? null,
  });

  // Subscribe to scene graph changes to update selection bounds
  useEffect(() => {
    if (!sceneGraphRef.current) return;
    const sceneGraph = sceneGraphRef.current;

    const incrementVersion = () => setSceneGraphVersion((v) => v + 1);

    // (The renderer's caches follow the scene on their own: useCanvasRenderer)
    const handleNodeRemoved = () => {
      incrementVersion();
    };

    // The whole node set was replaced (project/page switch, undo, symbol edit)
    const handleGraphReplaced = () => {
      // A press on the old scene isn't followed on the new one (T2.3): the
      // tool forgets it (useCanvasTools) and hears no release
      gestureRef.current?.abort();
      incrementVersion();
    };

    // Subscribe to all scene graph events that affect selection bounds
    const unsubscribeChanged = sceneGraph.on('nodeChanged', incrementVersion);
    const unsubscribeAdded = sceneGraph.on('nodeAdded', incrementVersion);
    const unsubscribeRemoved = sceneGraph.on('nodeRemoved', handleNodeRemoved);
    const unsubscribeReplaced = sceneGraph.on('graphReplaced', handleGraphReplaced);
    const restructured = () => setStructureVersion((v) => v + 1);
    const unsubscribeStructure = (
      ['nodeAdded', 'nodeRemoved', 'nodeMoved', 'graphReplaced'] as const
    ).map((type) => sceneGraph.on(type, restructured));

    return () => {
      unsubscribeChanged();
      unsubscribeAdded();
      unsubscribeRemoved();
      unsubscribeReplaced();
      unsubscribeStructure.forEach((unsubscribe) => unsubscribe());
    };
  }, [sceneGraphRef]);

  // What the tool shows over the canvas, read by the overlays that draw each
  // part (ToolOverlays): its changes don't draw the canvas again (T5.3). The
  // canvas reads only whether Direct Selection shows points
  toolOverlayRef.current = toolOverlay;
  const pointsTool = useToolOverlay(toolOverlay, (state) => state.pointsTool);
  // Whether a pivot is being dragged: only its start and end redraw the canvas
  const pivotDragging = useToolOverlay(toolOverlay, (state) => state.pivotDrag !== null);
  const pointsShown = useToolOverlay(
    toolOverlay,
    (state) => state.pointsTool && (state.pointPaths.length > 0 || state.pointImages.length > 0)
  );

  // The tool's preview, drawn on the next frame; its cached shape goes when it ends
  useEffect(() => {
    let shown = toolOverlay.get().preview;
    return toolOverlay.subscribe(() => {
      const preview = toolOverlay.get().preview;
      if (preview === shown) return;
      shown = preview;
      invalidate();
    });
  }, [toolOverlay, invalidate]);
  usePreviewRelease(
    useToolOverlay(toolOverlay, (state) => state.preview?.id ?? null),
    shapeRendererRef
  );

  // Enable tool shortcuts
  useToolShortcuts();

  // The selection's box, handles and pivot, and the marquee, on screen
  const selectionOverlay = useSelectionOverlay({
    sceneGraph,
    selectedNodeIds,
    sceneGraphVersion,
    posedBoxes: deformedBoundsRef,
    posedBoxesVersion: deformedBoundsVersion,
    cameraRef,
    cameraVersion,
    activeTool,
    getSelectionTool: () => _toolManagerRef.current?.getTool<SelectionTool>('selection'),
  });

  // The artboards the overlay draws: found again only when the scene's
  // structure changes, the same list while none of them changed (T4.1)
  const artboardIds = useMemo(
    () => idsOfType(sceneGraph, 'artboard'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- structureVersion says layers came, went or moved in the tree
    [sceneGraph, structureVersion]
  );
  const artboardNodes = useListedNodes<ArtboardNode>(sceneGraph, artboardIds, sceneGraphVersion);
  // What the right-click menu reads, so it's rebuilt when chains come or go
  const ikChains = useEditorStore((state) => state.ikChains);

  // The Rigging menu's Bind, Unbind and IK chain commands, on the selection
  useRiggingMenuCommands(sceneGraph, (node) => shapeRendererRef.current?.getBindVertices(node));

  // --------------------------------------------------------------------------
  // Mouse Handlers
  // --------------------------------------------------------------------------

  const getCanvasPositions = useCallback(
    (e: { clientX: number; clientY: number }): { screenPos: Vector2; worldPos: Vector2 } | null => {
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!camera || !canvas) return null;

      const rect = canvas.getBoundingClientRect();
      const screenPos: Vector2 = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      const worldPos = camera.screenToWorld(screenPos);

      return { screenPos, worldPos };
    },
    [cameraRef]
  );

  // The gesture tells the tool of the press's moves and its one release,
  // wherever the pointer goes (it holds it on the canvas)
  const toolPointerMoveRef = useRef(toolPointerMove);
  toolPointerMoveRef.current = toolPointerMove;
  const toolPointerUpRef = useRef(toolPointerUp);
  toolPointerUpRef.current = toolPointerUp;
  // A drag near the edge scrolls the view, the tool told of the pointer's
  // new place over the scene each frame (T6.24); not the Hand's, which pans
  const lastMoveRef = useRef<PointerEvent | null>(null);
  const edgePanRef = useRef<EdgePan | null>(null);
  if (!edgePanRef.current) {
    edgePanRef.current = new EdgePan({
      size: () => {
        const rect = canvasRef.current?.getBoundingClientRect();
        return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
      },
      dragging: () =>
        useEditorStore.getState().activeTool !== 'hand' &&
        (_toolManagerRef.current?.isBusy() ?? false),
      pan: (delta) => cameraRef.current?.pan(delta),
      moved: () => {
        const last = lastMoveRef.current;
        const positions = last && getCanvasPositions(last);
        if (last && positions) {
          toolPointerMoveRef.current(positions.screenPos, positions.worldPos, last);
        }
      },
    });
  }
  useEffect(() => () => edgePanRef.current?.end(), []);
  if (!gestureRef.current) {
    gestureRef.current = new CanvasGesture({
      move: (e: PointerEvent) => {
        // The Brush and the Eraser take each sample of a fast move (D20)
        const tool = useEditorStore.getState().activeTool;
        const samples = tool === 'brush' || tool === 'eraser' ? pointerSamples(e) : [e];
        for (const sample of samples) {
          const positions = getCanvasPositions(sample);
          if (positions) {
            toolPointerMoveRef.current(positions.screenPos, positions.worldPos, sample);
          }
        }
        lastMoveRef.current = e;
        const positions = getCanvasPositions(e);
        if (positions) edgePanRef.current?.follow(positions.screenPos);
      },
      up: (e: GesturePointer) => {
        edgePanRef.current?.end();
        const positions = getCanvasPositions(e);
        if (positions) toolPointerUpRef.current(positions.screenPos, positions.worldPos, e);
      },
      activeChange: (active) => {
        if (!active) {
          edgePanRef.current?.end();
          lastMoveRef.current = null;
        }
        useEditorStore.getState().setGestureActive(active);
      },
    });
  }

  /**
   * Follow a press the tool has had to its end: from the canvas, or from a
   * handle or point drawn over it. A press still held (another pointer) is
   * released first.
   */
  const followPress = useCallback(
    (e: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      gestureRef.current?.begin(e, canvas);
      const positions = getCanvasPositions(e);
      if (positions) edgePanRef.current?.begin(positions.screenPos);
    },
    [getCanvasPositions]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const clickCount = clickCounterRef.current.press(e);

      // Don't pass clicks to tool system while text editing overlay is active
      if (useEditorStore.getState().editingTextNodeId) return;

      // Pass to tool system, with the pen's pressure from the first sample (C13)
      if (e.button === 0) {
        const positions = getCanvasPositions(e);
        if (positions) {
          gestureRef.current?.finish();
          toolPointerDown(positions.screenPos, positions.worldPos, e.nativeEvent, clickCount);
          followPress(e.nativeEvent);
        }
      }
    },
    [getCanvasPositions, toolPointerDown, followPress]
  );

  // Panning (a middle press, Space held), the wheel and the View menu's zoom
  const navigation = useCanvasNavigation({
    canvasRef,
    containerRef,
    cameraRef,
    cameraReady,
    sceneGraph,
    gestureRef,
    getToolCursor: () => toolOverlay.get().cursor,
    // The tool's drag goes back, as with Escape, and hears no release (T7.2)
    giveUpPress: () => {
      gestureRef.current?.abort();
      edgePanRef.current?.end();
      _toolManagerRef.current?.cancel();
    },
  });

  // The tool's cursor on the canvas as it changes (over a handle, say), unless
  // a pan's hand shows: set on the element, so the canvas isn't drawn again
  const { isPanning, isSpaceHeld } = navigation;
  useEffect(() => {
    const show = () => {
      const canvas = canvasRef.current;
      if (canvas && !isSpaceHeld() && !isPanning()) canvas.style.cursor = toolOverlay.get().cursor;
    };
    show();
    return toolOverlay.subscribe(show);
  }, [toolOverlay, isPanning, isSpaceHeld]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!camera || !canvas) return;

      const positions = getCanvasPositions(e);
      if (!positions) return;

      // Update world position display
      showPointerPositionRef.current?.(positions.worldPos);

      // A pan's moves go to it through its gesture
      if (navigation.isPanning()) return;

      // Hovering: a held press's moves go to the tool through its gesture
      if (!gestureRef.current?.active) {
        toolPointerMove(positions.screenPos, positions.worldPos, e.nativeEvent);
      }
    },
    [getCanvasPositions, toolPointerMove, cameraRef, navigation]
  );

  // Pasted and dropped onto the canvas: layers, SVGs, pictures, videos, sounds, projects
  const {
    pasteFromMenus,
    isFileDragOver,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
  } = useCanvasImport({ sceneGraph, cameraRef, canvasRef, onProjectFileDrop });

  // --------------------------------------------------------------------------
  // Keyboard Handlers
  // --------------------------------------------------------------------------

  // Keys pressed on the canvas, and its keys pressed elsewhere (useEditShortcuts),
  // which do the same here: the keymap's command (canvasKeys), else the tool's
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent | KeyboardEvent) => {
      const state = useEditorStore.getState();
      const camera = cameraRef.current;
      const command = canvasCommand(e, state.editingSymbolId !== null);
      if (command === null) {
        toolKeyDown(e);
        return;
      }
      // Cut, copy and paste: the browser's events do them, with what's on its clipboard
      if (command === 'browser') return;
      if (command === 'delete') {
        // Unless the tool has something of its own to remove (a Pen point, picked points)
        const shown = toolOverlay.get();
        const target = deleteKeyTarget({
          penDrawing: shown.penDrawing,
          directSelectionActive: shown.pointsTool,
          directSelectionPointCount: state.directSelectionPoints.length,
        });
        if (target === 'tool') toolKeyDown(e);
        else state.deleteSelection(sceneGraph);
        return;
      }
      e.preventDefault();
      switch (command) {
        case 'pan-key':
          // Held: see the Space effect. Mid-drawing it's the tool's (D14)
          if (canvasToolBusy()) toolKeyDown(e);
          return;
        case 'leave-symbol':
          // Escape gives up the tool's drag or half-drawn path first (C4)
          if (!cancelTool()) state.exitSymbolEdit(sceneGraph);
          return;
        case 'fit':
          if (camera) fitViewToArtwork(camera, sceneGraph, state.symbols);
          return;
        case 'zoom-to-selection':
          if (camera) fitViewToSelection(camera, sceneGraph, state.selectedNodeIds, state.symbols);
          return;
        case 'zoom-100':
          camera?.zoomTo(1);
          return;
        case 'zoom-in':
          if (camera) camera.zoomTo(camera.zoom * 1.25);
          return;
        case 'zoom-out':
          if (camera) camera.zoomTo(camera.zoom * 0.8);
          return;
        case 'select-all': {
          // Editing points: all the selected paths' points, not all layers
          // (a shape's too, shown as the path it would become, T6.20)
          const editingPath =
            toolOverlay.get().pointsTool &&
            [...state.selectedNodeIds].some((id) => outlinePath(sceneGraph.getNode(id)) !== null);
          if (editingPath) toolKeyDown(e);
          else state.selectAll(sceneGraph);
          return;
        }
        case 'bring-to-front':
          return state.bringToFront(sceneGraph);
        case 'bring-forward':
          return state.bringForward(sceneGraph);
        case 'send-backward':
          return state.sendBackward(sceneGraph);
        case 'send-to-back':
          return state.sendToBack(sceneGraph);
        case 'group':
          return state.groupSelection(sceneGraph);
        case 'ungroup':
          return state.ungroupSelection(sceneGraph);
        case 'join':
          return state.joinSelectedPaths(sceneGraph);
        case 'duplicate':
          return state.duplicateSelection(sceneGraph);
        case 'union':
          return state.booleanUnion(sceneGraph);
        case 'subtract':
          return state.booleanSubtract(sceneGraph);
        case 'intersect':
          return state.booleanIntersect(sceneGraph);
        case 'exclude':
          return state.booleanExclude(sceneGraph);
        case 'convert-to-path':
          return state.convertSelectionToPaths(sceneGraph);
        case 'outline-stroke':
          return state.outlineStroke(sceneGraph);
        case 'create-symbol':
          state.createSymbol(sceneGraph);
          return;
      }
    },
    [toolKeyDown, cancelTool, sceneGraph, toolOverlay, cameraRef]
  );

  const handleKeyUp = useCallback(
    (e: React.KeyboardEvent | KeyboardEvent) => {
      // Space too: a tool moving its shape with it lets go (D14)
      toolKeyUp(e);
    },
    [toolKeyUp]
  );

  // The keys that act on the selection, the arrows and the brush keys work with
  // the focus anywhere (after a click in the Layers panel, say), not only here:
  // the one window listener for them, which asks the keymap (canvasTakesKey)
  useEditShortcuts({ canvasRef, onKeyDown: handleKeyDown, onKeyUp: handleKeyUp });

  // --------------------------------------------------------------------------
  // Context Menu
  // --------------------------------------------------------------------------

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      // The menu acts on what's under the pointer: a layer that isn't selected
      // is selected first, by a click's rules (not mid-draw, nor over picked points)
      const state = useEditorStore.getState();
      const canvas = canvasRef.current;
      const camera = cameraRef.current;
      const pickedPoints = toolOverlay.get().pointsTool && state.directSelectionPoints.length > 0;
      if (canvas && camera && !state.gestureActive && !pickedPoints) {
        const box = canvas.getBoundingClientRect();
        const screen = { x: e.clientX - box.left, y: e.clientY - box.top };
        const selection = _toolManagerRef.current?.getTool<SelectionTool>('selection');
        const world = camera.screenToWorld(screen);
        const hit = selection?.layerAt(world, screen);
        // On a selected layer (even beneath another), the menu is for the selection
        if (hit && !state.selectedNodeIds.has(hit.id) && !selection?.selectionAt(world)) {
          if (hit.leavesGroup) state.exitGroup();
          state.setSelection([hit.id]);
        }
      }
      setContextMenu({ x: e.clientX, y: e.clientY });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tool manager is a ref
    [toolOverlay]
  );

  // A guide dragged out of a ruler (kept the same, so the rulers aren't redrawn for each move, T4.1)
  const handleGuideDrag = useCallback(
    (axis: 'x' | 'y', worldPosition: number) => setGuideDragPreview({ axis, worldPosition }),
    []
  );
  const handleGuideDragEnd = useCallback(
    (axis: 'x' | 'y', worldPosition: number) => {
      setGuideDragPreview(null);
      if (!isNaN(worldPosition)) addGuide(axis, worldPosition);
    },
    [addGuide]
  );

  // Built as the menu opens, and again while it's open if what it acts on
  // changes (not for each move of a drag: it walks the scene, T4.1). The
  // picked points only while it's open: a box picking points draws nothing again
  const pickedForMenu = useEditorStore((state) =>
    contextMenu ? state.directSelectionPoints : null
  );
  const contextMenuItems = useMemo(
    (): ContextMenuEntry[] =>
      contextMenu
        ? buildCanvasMenu(useEditorStore.getState(), sceneGraph, {
            directSelection: pointsTool,
            deletePickedPoints: deleteDirectSelectionPoints,
            paste: pasteFromMenus,
            bindVertices: (node) => shapeRendererRef.current?.getBindVertices(node),
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what the menu reads of the editor's state, so it says what it would do now
    [
      contextMenu,
      sceneGraphVersion,
      selectedNodeIds,
      ikChains,
      pickedForMenu,
      sceneGraph,
      pointsTool,
      deleteDirectSelectionPoints,
      pasteFromMenus,
    ]
  );

  // --------------------------------------------------------------------------
  // Handle Overlay Interactions
  // --------------------------------------------------------------------------

  const handleOverlayPointerDown = useCallback(
    (_handle: { position: string; screenPosition: Vector2 }, e: React.PointerEvent) => {
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!camera || !canvas) return;

      e.stopPropagation();
      e.preventDefault();

      // Use actual mouse position (not handle.screenPosition which is un-rotated).
      // The overlay applies visual rotation via SVG transform, so the mouse event
      // position reflects the rotated handle location. The tool's hit test expects
      // the actual click position so it can inverse-rotate correctly.
      const canvasRect = canvas.getBoundingClientRect();
      const screenPos: Vector2 = {
        x: e.clientX - canvasRect.left,
        y: e.clientY - canvasRect.top,
      };
      const worldPos = camera.screenToWorld(screenPos);

      // Pass to tool system, and follow the press to its end
      gestureRef.current?.finish();
      toolPointerDown(screenPos, worldPos, e.nativeEvent, clickCounterRef.current.press(e));
      followPress(e.nativeEvent);
    },
    [toolPointerDown, followPress, cameraRef]
  );

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------

  return (
    <div
      className={styles.canvasContainer}
      ref={containerRef}
      onPointerDownCapture={navigation.onPanPress}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-testid="canvas-drop-zone"
    >
      {isFileDragOver && (
        <div className={styles.fileDropOverlay} role="status" aria-live="polite">
          Drop an image, SVG, video, sound, or project file to import
        </div>
      )}
      <SymbolEditBanner sceneGraph={sceneGraph} />
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        tabIndex={editingTextNodeId ? -1 : 0}
        aria-label="Drawing canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        // Off the canvas, or onto a handle over it: nothing a click here would select
        onPointerLeave={() => useHoveredLayer.getState().set(null)}
        onMouseDown={navigation.onMouseDown}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onContextMenu={handleContextMenu}
      />
      <HoverOutline
        sceneGraph={sceneGraph}
        camera={cameraRef.current}
        posed={(id) => deformedBoundsRef.current.get(id) ?? null}
      />
      {!editingTextNodeId && !pointsShown && (
        <SelectionOverlay
          bounds={selectionOverlay.bounds}
          // Path tools edit points: no resize/rotate handles in their way
          handles={pointsTool || activeTool === 'pen' ? [] : selectionOverlay.handles}
          rotation={selectionOverlay.rotation}
          unseen={selectionOverlay.unseen}
          // A pivot being dragged is drawn by ToolPivotDrag, as it moves
          pivot={pivotDragging ? null : selectionOverlay.pivot}
          onHandlePointerDown={
            pointsTool || activeTool === 'pen' ? undefined : handleOverlayPointerDown
          }
        />
      )}
      <ToolMarquee
        overlay={toolOverlay}
        camera={cameraRef.current}
        className={styles.marqueeOverlay}
      />
      <ToolPivotDrag
        overlay={toolOverlay}
        camera={cameraRef.current}
        className={styles.marqueeOverlay}
      />
      <ToolSmartGuides
        overlay={toolOverlay}
        camera={cameraRef.current}
        viewportWidth={viewportSize.width}
        viewportHeight={viewportSize.height}
      />
      {editingGradient &&
        (() => {
          const editingNode = sceneGraph.getNode(editingGradient.nodeId);
          return editingNode ? (
            <GradientHandleOverlay
              node={editingNode}
              fillIndex={editingGradient.fillIndex}
              source={editingGradient.source}
              camera={cameraRef.current}
              sceneGraph={sceneGraph}
            />
          ) : null;
        })()}
      <ToolPoints
        overlay={toolOverlay}
        camera={cameraRef.current}
        sceneGraph={sceneGraph}
        getSkinPose={(nodeId) => {
          const renderer = shapeRendererRef.current;
          const node = sceneGraph.getNode(nodeId);
          if (!renderer || !node) return null;
          const vertices = renderer.getTessellatedVertices(nodeId);
          const deformed = renderer.getDeformedVertices(node, sceneGraph);
          const linear = renderer.getVertexSkinMatrices(node, sceneGraph);
          return vertices && deformed && linear ? { vertices, deformed, linear } : null;
        }}
      />
      {artboardNodes.length > 0 && (
        <ArtboardOverlay
          artboardNodes={artboardNodes}
          selectedNodeIds={selectedNodeIds}
          camera={cameraRef.current}
          sceneGraph={sceneGraph}
          cameraVersion={cameraVersion}
        />
      )}
      {showSequenceBadges && (
        <SequenceBadgesOverlay
          steps={sequenceSteps}
          camera={cameraRef.current}
          getNodeBounds={(nodeId) =>
            selectionManagerRef.current.getSelectionBounds(new Set([nodeId]), sceneGraph)?.rect ??
            null
          }
          onBadgeClick={(stepId) => useEditorStore.getState().revealSequenceStep(stepId)}
        />
      )}
      <RigOverlay
        sceneGraph={sceneGraph}
        structureVersion={structureVersion}
        sceneGraphVersion={sceneGraphVersion}
        selectedNodeIds={selectedNodeIds}
        camera={cameraRef.current}
        cameraVersion={cameraVersion}
      />
      {activeTool === 'weight-paint' && cameraRef.current && (
        <WeightPaintOverlay
          camera={cameraRef.current}
          canvasWidth={viewportSize.width}
          canvasHeight={viewportSize.height}
        />
      )}
      {activeTool === 'eraser' && (
        <EraserCursorOverlay canvasWidth={viewportSize.width} canvasHeight={viewportSize.height} />
      )}
      {activeTool === 'brush' && cameraRef.current && (
        <BrushCursorOverlay
          camera={cameraRef.current}
          canvasWidth={viewportSize.width}
          canvasHeight={viewportSize.height}
        />
      )}
      {activeTool === 'point-magnet' && cameraRef.current && (
        <PointMagnetOverlay
          camera={cameraRef.current}
          canvasWidth={viewportSize.width}
          canvasHeight={viewportSize.height}
          toolManager={_toolManagerRef.current}
        />
      )}
      <ToolPenPath overlay={toolOverlay} camera={cameraRef.current} />
      {showGuides && (
        <GuideOverlay
          guides={guides}
          camera={cameraRef.current}
          viewportWidth={viewportSize.width}
          viewportHeight={viewportSize.height}
          cameraVersion={cameraVersion}
          dragPreview={guideDragPreview}
          canvasRef={canvasRef}
          rulerSize={showRulers ? RULER_SIZE : 0}
          onRemoveGuide={removeGuide}
          onUpdateGuidePosition={updateGuidePosition}
        />
      )}
      {showRulers && (
        <CanvasRuler
          camera={cameraRef.current}
          viewportWidth={viewportSize.width}
          viewportHeight={viewportSize.height}
          cameraVersion={cameraVersion}
          canvasRef={canvasRef}
          onGuideDrag={handleGuideDrag}
          onGuideDragEnd={handleGuideDragEnd}
        />
      )}
      {editingTextNodeId &&
        cameraRef.current &&
        (() => {
          const textNode = sceneGraph.getNode(editingTextNodeId);
          if (!textNode || textNode.type !== 'text') return null;
          return (
            <TextEditOverlay
              node={textNode}
              camera={cameraRef.current}
              worldTransform={sceneGraph.getWorldTransform(editingTextNodeId)}
              onCommit={(content: string) => {
                useEditorStore.getState().commitTextEdit(sceneGraph, content);
                useEditorStore.getState().setActiveTool('selection');
              }}
            />
          );
        })()}
      {canvasProblem && <CanvasUnavailable problem={canvasProblem} />}
      <div className={styles.statusBar}>
        <PointerPosition showRef={showPointerPositionRef} className={styles.coordinates} />
        <span className={styles.zoom}>{zoomPercent}%</span>
      </div>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

export default Canvas;
