import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { SelectionManager, TransformHandles, getSelectionFrame } from '@quar/core';
import type { SelectionTool } from '@quar/core';
import type { ArtboardNode, BoneNode, IKTargetNode, Node, Vector2 } from '@quar/types';
import { evaluateVitruvianControllers } from '@quar/rigging';
import { useCanvasTools } from '../../hooks/useCanvasTools';
import { useToolShortcuts } from '../../hooks/useToolShortcuts';
import { useEditShortcuts } from '../../hooks/useEditShortcuts';
import { useEditorStore } from '../../stores/editorStore';
import { useSceneGraph } from '../../contexts/SceneGraphContext';
import { SelectionOverlay } from '../canvas/SelectionOverlay';
import { idsOfType, useListedNodes } from '../canvas/listedNodes';
import { PenToolOverlay } from '../canvas/PenToolOverlay';
import { DirectSelectionOverlay } from '../canvas/DirectSelectionOverlay';
import { GradientHandleOverlay } from '../canvas/GradientHandleOverlay';
import { CanvasRuler, RULER_SIZE } from '../canvas/CanvasRuler';
import { TextEditOverlay } from '../canvas/TextEditOverlay';
import { usePreviewRelease } from '../canvas/usePreviewRelease';
import { wheelPixels, wheelZoomFactor } from '../canvas/wheelZoom';
import { BoneOverlay } from '../canvas/BoneOverlay';
import { selectionShowsNothing } from '../canvas/canvasVideoFrames';
import { fitViewToArtwork } from '../canvas/fitView';
import { deleteKeyTarget } from '../canvas/deleteKeyTarget';
import { bindLayersToBones } from '../canvas/bindToBones';
import { ArtboardOverlay } from '../canvas/ArtboardOverlay';
import { SequenceBadgesOverlay } from '../canvas/SequenceBadgesOverlay';
import { GuideOverlay } from '../canvas/GuideOverlay';
import { SmartGuidesOverlay } from '../canvas/SmartGuidesOverlay';
import { WeightPaintOverlay } from '../canvas/WeightPaintOverlay';
import { PointMagnetOverlay } from '../canvas/PointMagnetOverlay';
import { EraserCursorOverlay } from '../canvas/EraserCursorOverlay';
import { CanvasUnavailable } from '../canvas/CanvasUnavailable';
import { ContextMenu } from '../common/ContextMenu';
import { buildCanvasMenu } from '../canvas/canvasMenu';
import { useCanvasImport } from '../canvas/useCanvasImport';
import { canvasCommand } from '../canvas/canvasKeys';
import { useCanvasRenderer } from '../canvas/useCanvasRenderer';
import type { ContextMenuEntry } from '../common/ContextMenu';
import styles from './Canvas.module.css';
import {
  CanvasGesture,
  ClickCounter,
  type GesturePointer,
  type GestureSink,
} from '../canvas/canvasGesture';
import { pointerOverCanvas, setPointerOverCanvas } from '../../services/canvasTool';
import { takesSpace } from '../../hooks/useTimelineShortcuts';

// ============================================================================
// Constants
// ============================================================================

/** Shows a world position in the status bar; set by the readout while it's mounted. */
type ShowPointerPosition = (worldPos: Vector2) => void;

/**
 * The status bar's pointer position, to a tenth of a unit. It keeps its own
 * state, so following the pointer redraws this label rather than the whole
 * canvas on every mouse move.
 */
function PointerPosition({ showRef }: { showRef: { current: ShowPointerPosition | null } }) {
  const [pos, setPos] = useState<Vector2>({ x: 0, y: 0 });
  useEffect(() => {
    showRef.current = (worldPos) => {
      const x = Math.round(worldPos.x * 10) / 10;
      const y = Math.round(worldPos.y * 10) / 10;
      // The same reading again draws nothing
      setPos((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
    };
    return () => {
      showRef.current = null;
    };
  }, [showRef]);
  return (
    <span className={styles.coordinates}>
      X: {pos.x.toFixed(1)} Y: {pos.y.toFixed(1)}
    </span>
  );
}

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
  const transformHandlesRef = useRef<TransformHandles>(new TransformHandles());

  // Interaction state
  const isPanningRef = useRef(false);
  const isSpaceHeldRef = useRef(false);
  const lastMousePosRef = useRef<Vector2>({ x: 0, y: 0 });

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
  const bindMeshToBones = useEditorStore((state) => state.bindMeshToBones);
  const unbindMesh = useEditorStore((state) => state.unbindMesh);
  const createIKChain = useEditorStore((state) => state.createIKChain);
  const removeIKChain = useEditorStore((state) => state.removeIKChain);

  // Get shared SceneGraph from context
  const sceneGraph = useSceneGraph();

  // A press still followed is let go when the canvas goes
  useEffect(() => () => gestureRef.current?.dispose(), []);

  // What a tool is drawing, for the frame loop (set below, once the tools say)
  const previewNodeRef = useRef<Node | null>(null);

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
    getPreviewNode: () => previewNodeRef.current,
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
    previewNode,
    cursor: toolCursor,
    penToolPath,
    penRubberBand,
    isPenToolDrawing,
    penHover,
    isDirectSelectionActive,
    directSelectionPoints,
    directSelectionPathNodes,
    directSelectionImageNodes,
    deleteDirectSelectionPoints,
    marqueeRect,
    smartGuides,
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

  // The tool's preview, drawn on the next frame; its cached shape goes when it ends
  previewNodeRef.current = previewNode;
  useEffect(() => invalidate(), [previewNode, invalidate]);
  usePreviewRelease(previewNode?.id ?? null, shapeRendererRef);

  // Enable tool shortcuts
  useToolShortcuts();

  // The selection's frame (T3.3): the one box the Selection tool takes hold
  // of too — turned with what's drawn, bound meshes where their bones pose
  // them (measured in the render loop, after IK), several layers in one box
  const selectionDisplay = useMemo(() => {
    if (!sceneGraphRef.current || selectedNodeIds.size === 0) return null;
    return getSelectionFrame(selectedNodeIds, sceneGraphRef.current, {
      symbols: useEditorStore.getState().symbols,
      posed: (id) => deformedBoundsRef.current.get(id) ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sceneGraphVersion/deformedBoundsVersion trigger recalculation
  }, [selectedNodeIds, sceneGraphRef, sceneGraphVersion, deformedBoundsVersion]);

  const selectionBounds = selectionDisplay?.bounds ?? null;
  const selectionRotation = selectionDisplay?.rotation ?? 0;

  // The bones, IK targets and artboards the overlays draw: found again only
  // when the scene's structure changes, and the same lists while none of them
  // changed or moved, so a drag of another layer doesn't redraw their overlays
  // or walk the scene for each move (T4.1)
  const boneIds = useMemo(
    () => idsOfType(sceneGraph, 'bone'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- structureVersion says layers came, went or moved in the tree
    [sceneGraph, structureVersion]
  );
  const ikTargetIds = useMemo(
    () => idsOfType(sceneGraph, 'ik-target'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the bones'
    [sceneGraph, structureVersion]
  );
  const artboardIds = useMemo(
    () => idsOfType(sceneGraph, 'artboard'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the bones'
    [sceneGraph, structureVersion]
  );
  const boneNodes = useListedNodes<BoneNode>(sceneGraph, boneIds, sceneGraphVersion);
  const ikTargetNodes = useListedNodes<IKTargetNode>(sceneGraph, ikTargetIds, sceneGraphVersion);
  const artboardNodes = useListedNodes<ArtboardNode>(sceneGraph, artboardIds, sceneGraphVersion);

  const ikChains = useEditorStore((state) => state.ikChains);
  const vitruvianControllers = useEditorStore((state) => state.vitruvianControllers);
  const dynamicChains = useEditorStore((state) => state.dynamicChains);

  // Compute hidden bones from Vitruvian controllers
  const hiddenBoneIds = useMemo(() => {
    if (vitruvianControllers.length === 0) return undefined;
    return evaluateVitruvianControllers(vitruvianControllers);
  }, [vitruvianControllers]);

  // Compute dynamic chain bone IDs for overlay
  const dynamicChainBoneIds = useMemo(() => {
    if (dynamicChains.length === 0) return undefined;
    const ids = new Set<string>();
    for (const chain of dynamicChains) {
      if (chain.enabled) {
        for (const boneId of chain.boneIds) ids.add(boneId);
      }
    }
    return ids.size > 0 ? ids : undefined;
  }, [dynamicChains]);

  const transformHandles = useMemo(() => {
    if (!transformHandlesRef.current || !selectionBounds || !cameraRef.current) return [];
    const handles = transformHandlesRef.current.getHandles(selectionBounds, cameraRef.current);
    // Bones have no size to resize: only the rotation handles
    const onlyBones =
      selectedNodeIds.size > 0 &&
      [...selectedNodeIds].every((id) => sceneGraph.getNode(id)?.type === 'bone');
    return onlyBones ? handles.filter((handle) => handle.position.startsWith('rotate')) : handles;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [selectionBounds, cameraVersion, selectedNodeIds, sceneGraph]);

  // Video layers outside their clips show nothing: their box is drawn faintly (a
  // yes or no, so the canvas isn't redrawn for each frame the playhead passes)
  const selectionUnseen = useEditorStore((state) =>
    selectionShowsNothing(sceneGraph, state.selectedNodeIds, {
      scope: state.timelineScope,
      frame: state.currentFrame,
      frameRate: state.frameRate,
    })
  );

  // Convert selection bounds to screen coordinates for overlay
  const screenBounds = useMemo(() => {
    if (!selectionBounds || !cameraRef.current) return null;
    const camera = cameraRef.current;
    const { rect } = selectionBounds;

    // Convert world bounds to screen
    // Note: Y-axis is flipped between world (Y-up) and screen (Y-down) coordinates
    const p1: Vector2 = camera.worldToScreen({ x: rect.x, y: rect.y });
    const p2: Vector2 = camera.worldToScreen({
      x: rect.x + rect.width,
      y: rect.y + rect.height,
    });

    // Ensure positive dimensions by taking min/max
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- Vector2 type is properly typed
    const screenX = Math.min(p1.x, p2.x);
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- Vector2 type is properly typed
    const screenY = Math.min(p1.y, p2.y);
    const screenWidth = Math.abs(p2.x - p1.x);
    const screenHeight = Math.abs(p2.y - p1.y);

    return {
      rect: {
        x: screenX,
        y: screenY,
        width: screenWidth,
        height: screenHeight,
      },
      center: camera.worldToScreen(selectionBounds.center),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [selectionBounds, cameraVersion]);

  // Where the rotate handle turns the selection, on screen: the Selection
  // tool's own answer, so the ring shows the point a drag really turns about.
  // A drag's end (gestureActive) moves it to the selection's new middle
  const gestureActive = useEditorStore((state) => state.gestureActive);
  const screenRotationPivot = useMemo(() => {
    if (activeTool !== 'selection' || !selectionBounds || !cameraRef.current) return null;
    const pivot = _toolManagerRef.current?.getTool<SelectionTool>('selection')?.getRotationPivot();
    return pivot ? cameraRef.current.worldToScreen(pivot) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place, the tool's drag state lives in the tool
  }, [activeTool, selectionBounds, cameraVersion, gestureActive]);

  // Convert marquee rect (world coords) to screen coords for overlay
  const screenMarqueeRect = useMemo(() => {
    if (!marqueeRect || !cameraRef.current) return null;
    const camera = cameraRef.current;
    const p1 = camera.worldToScreen({ x: marqueeRect.x, y: marqueeRect.y });
    const p2 = camera.worldToScreen({
      x: marqueeRect.x + marqueeRect.width,
      y: marqueeRect.y + marqueeRect.height,
    });
    return {
      x: Math.min(p1.x, p2.x),
      y: Math.min(p1.y, p2.y),
      width: Math.abs(p2.x - p1.x),
      height: Math.abs(p2.y - p1.y),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [marqueeRect, cameraVersion]);

  // --------------------------------------------------------------------------
  // MenuBar View Event Listeners
  // --------------------------------------------------------------------------

  useEffect(() => {
    const camera = cameraRef.current;
    if (!camera) return;

    const handleZoomIn = () => camera.zoomTo(camera.zoom * 1.25);
    const handleZoomOut = () => camera.zoomTo(camera.zoom * 0.8);
    const handleZoom100 = () => camera.zoomTo(1);
    const handleFitToWindow = () =>
      fitViewToArtwork(camera, sceneGraph, useEditorStore.getState().symbols);

    window.addEventListener('menubar:zoom-in', handleZoomIn);
    window.addEventListener('menubar:zoom-out', handleZoomOut);
    window.addEventListener('menubar:zoom-100', handleZoom100);
    window.addEventListener('menubar:fit-to-window', handleFitToWindow);

    // Rigging commands from MenuBar
    const handleBindToBones = () => {
      const graph = sceneGraphRef.current;
      if (!graph) return;
      bindLayersToBones(
        graph,
        useEditorStore.getState().selectedNodeIds,
        (node) => shapeRendererRef.current?.getBindVertices(node),
        bindMeshToBones
      );
    };

    const handleUnbindMesh = () => {
      const graph = sceneGraphRef.current;
      if (!graph) return;
      const state = useEditorStore.getState();
      const selectedArr = Array.from(state.selectedNodeIds);
      for (const nodeId of selectedArr) {
        const node = graph.getNode(nodeId);
        if (!node) continue;
        if ((node as any).skinData) {
          unbindMesh(graph, nodeId);
        } else if (node.type === 'group') {
          const children = graph.getChildren(nodeId);
          for (const child of children) {
            if ((child as any).skinData) {
              unbindMesh(graph, child.id);
            }
          }
        }
      }
    };

    const handleCreateIKChain = () => {
      const graph = sceneGraphRef.current;
      if (!graph) return;
      const state = useEditorStore.getState();
      const selectedArr = Array.from(state.selectedNodeIds);
      for (const nodeId of selectedArr) {
        const node = graph.getNode(nodeId);
        if (node && node.type === 'bone') {
          createIKChain(graph, nodeId);
          break;
        }
      }
    };

    const handleRemoveIKChain = () => {
      const graph = sceneGraphRef.current;
      if (!graph) return;
      const state = useEditorStore.getState();
      const selectedArr = Array.from(state.selectedNodeIds);
      for (const nodeId of selectedArr) {
        const node = graph.getNode(nodeId);
        if (!node) continue;
        // If an IK target is selected, remove its chain
        if (node.type === 'ik-target') {
          removeIKChain(graph, (node as any).ikChainId);
          break;
        }
        // If a bone is selected, find its chain
        if (node.type === 'bone') {
          const chain = state.ikChains.find(
            (c) => c.rootBoneId === nodeId || c.endEffectorBoneId === nodeId
          );
          if (chain) {
            removeIKChain(graph, chain.id);
            break;
          }
        }
      }
    };

    window.addEventListener('menubar:bind-to-bones', handleBindToBones);
    window.addEventListener('menubar:unbind-mesh', handleUnbindMesh);
    window.addEventListener('menubar:create-ik-chain', handleCreateIKChain);
    window.addEventListener('menubar:remove-ik-chain', handleRemoveIKChain);

    return () => {
      window.removeEventListener('menubar:zoom-in', handleZoomIn);
      window.removeEventListener('menubar:zoom-out', handleZoomOut);
      window.removeEventListener('menubar:zoom-100', handleZoom100);
      window.removeEventListener('menubar:fit-to-window', handleFitToWindow);
      window.removeEventListener('menubar:bind-to-bones', handleBindToBones);
      window.removeEventListener('menubar:unbind-mesh', handleUnbindMesh);
      window.removeEventListener('menubar:create-ik-chain', handleCreateIKChain);
      window.removeEventListener('menubar:remove-ik-chain', handleRemoveIKChain);
    };
  }, [
    cameraReady,
    cameraRef,
    shapeRendererRef,
    sceneGraph,
    sceneGraphRef,
    bindMeshToBones,
    unbindMesh,
    createIKChain,
    removeIKChain,
  ]); // Re-attach when camera becomes ready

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
  if (!gestureRef.current) {
    gestureRef.current = new CanvasGesture({
      move: (e: PointerEvent) => {
        const positions = getCanvasPositions(e);
        if (positions) toolPointerMoveRef.current(positions.screenPos, positions.worldPos, e);
      },
      up: (e: GesturePointer) => {
        const positions = getCanvasPositions(e);
        if (positions) toolPointerUpRef.current(positions.screenPos, positions.worldPos, e);
      },
      activeChange: (active) => useEditorStore.getState().setGestureActive(active),
    });
  }

  /**
   * Follow a press the tool has had to its end: from the canvas, or from a
   * handle or point drawn over it. A press still held (another pointer) is
   * released first.
   */
  const followPress = useCallback((e: PointerEvent) => {
    const canvas = canvasRef.current;
    if (canvas) gestureRef.current?.begin(e, canvas);
  }, []);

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

  // A pan is a gesture of its own (T2.4): the canvas holds the pointer, so
  // crossing handles, guides and rulers, or leaving the canvas, doesn't end it
  const toolCursorRef = useRef(toolCursor);
  toolCursorRef.current = toolCursor;
  const panSink = useMemo<GestureSink>(
    () => ({
      move: (e: PointerEvent) => {
        const camera = cameraRef.current;
        if (!camera) return;
        camera.pan({
          x: e.clientX - lastMousePosRef.current.x,
          y: e.clientY - lastMousePosRef.current.y,
        });
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      },
      up: () => {
        isPanningRef.current = false;
        const canvas = canvasRef.current;
        if (canvas) canvas.style.cursor = isSpaceHeldRef.current ? 'grab' : toolCursorRef.current;
      },
      activeChange: (active) => useEditorStore.getState().setGestureActive(active),
    }),
    [cameraRef]
  );

  /**
   * A middle press, or a left one with Space held, pans, wherever it lands
   * on the canvas: on a selection handle, a point, a guide or a ruler too. It
   * gets there before them (the capture phase) and keeps focus where it is.
   */
  const handlePanPress = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (!(e.button === 1 || (e.button === 0 && isSpaceHeldRef.current))) return;
      e.preventDefault();
      e.stopPropagation();
      gestureRef.current?.finish();
      isPanningRef.current = true;
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
      gestureRef.current?.begin(e.nativeEvent, canvas, panSink);
    },
    [panSink]
  );

  // Space held for panning: on the canvas, or with the pointer over it
  // whatever has focus (C16), and never typed into a field. A window switch
  // forgets it: its release goes elsewhere (C10)
  useEffect(() => {
    const showSpace = () => {
      const canvas = canvasRef.current;
      if (canvas && !isPanningRef.current) {
        canvas.style.cursor = isSpaceHeldRef.current ? 'grab' : toolCursorRef.current;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isSpaceHeldRef.current) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || takesSpace(e.target)) return;
      const onCanvas = e.target === canvasRef.current;
      if (!onCanvas && !pointerOverCanvas()) return;
      isSpaceHeldRef.current = true;
      showSpace();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !isSpaceHeldRef.current) return;
      isSpaceHeldRef.current = false;
      showSpace();
    };
    const onBlur = () => {
      isSpaceHeldRef.current = false;
      showSpace();
    };
    // Where the pointer is, for Space: over the canvas and what's drawn on it
    const onPointerMove = (e: PointerEvent) => {
      const container = containerRef.current;
      setPointerOverCanvas(!!container && e.target instanceof Node && container.contains(e.target));
    };
    const onPointerOut = (e: PointerEvent) => {
      if (!e.relatedTarget) setPointerOverCanvas(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerout', onPointerOut);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerout', onPointerOut);
      setPointerOverCanvas(false);
    };
  }, []);

  // A middle press doesn't start the browser's autoscroll
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button === 1) e.preventDefault();
  }, []);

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
      if (isPanningRef.current) return;

      // Hovering: a held press's moves go to the tool through its gesture
      if (!gestureRef.current?.active) {
        toolPointerMove(positions.screenPos, positions.worldPos, e.nativeEvent);
      }

      // Update cursor based on state
      if (!isPanningRef.current && !isSpaceHeldRef.current) {
        canvas.style.cursor = toolCursor;
      }
    },
    [getCanvasPositions, toolPointerMove, toolCursor, cameraRef]
  );

  // --------------------------------------------------------------------------
  // Wheel Handler (Zoom)
  // --------------------------------------------------------------------------

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      const camera = cameraRef.current;
      const canvas = canvasRef.current;
      if (!camera || !canvas) return;

      const shouldPanHorizontally =
        !e.ctrlKey && !e.metaKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY));
      if (shouldPanHorizontally) {
        const panDelta = wheelPixels(
          e.deltaX !== 0 ? e.deltaX : e.deltaY,
          e.deltaMode,
          canvas.clientWidth
        );

        e.preventDefault();
        camera.pan({ x: -panDelta, y: 0 });
        return;
      }

      e.preventDefault();

      const rect = canvas.getBoundingClientRect();
      const screenPos: Vector2 = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };

      // Zoom toward the cursor, by a factor (lines and pages counted in pixels)
      camera.zoomBy(wheelZoomFactor(e, canvas.clientHeight), screenPos);
    },
    [cameraRef]
  );

  // Attach wheel listener as non-passive so preventDefault() blocks browser zoom (Ctrl+Scroll)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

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
        const target = deleteKeyTarget({
          penDrawing: isPenToolDrawing,
          directSelectionActive: isDirectSelectionActive,
          directSelectionPointCount: state.directSelectionPoints.length,
        });
        if (target === 'tool') toolKeyDown(e);
        else state.deleteSelection(sceneGraph);
        return;
      }
      e.preventDefault();
      switch (command) {
        case 'pan-key':
          // Held: see the Space effect
          return;
        case 'leave-symbol':
          // Escape gives up the tool's drag or half-drawn path first (C4)
          if (!cancelTool()) state.exitSymbolEdit(sceneGraph);
          return;
        case 'fit':
          if (camera) fitViewToArtwork(camera, sceneGraph, state.symbols);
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
          // Editing a path's points: all its points, not all layers
          const editingPath =
            isDirectSelectionActive &&
            [...state.selectedNodeIds].some((id) => sceneGraph.getNode(id)?.type === 'path');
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
    [toolKeyDown, cancelTool, sceneGraph, isPenToolDrawing, isDirectSelectionActive, cameraRef]
  );

  const handleKeyUp = useCallback(
    (e: React.KeyboardEvent | KeyboardEvent) => {
      if (e.code === 'Space') return;

      // Pass to tool system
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
      const pickedPoints = isDirectSelectionActive && state.directSelectionPoints.length > 0;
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
    [isDirectSelectionActive]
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
  // changes (not for each move of a drag: it walks the scene, T4.1)
  const contextMenuItems = useMemo(
    (): ContextMenuEntry[] =>
      contextMenu
        ? buildCanvasMenu(useEditorStore.getState(), sceneGraph, {
            directSelection: isDirectSelectionActive,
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
      directSelectionPoints,
      sceneGraph,
      isDirectSelectionActive,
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
      onPointerDownCapture={handlePanPress}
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
      {/* Symbol editing banner */}
      {(() => {
        const symId = useEditorStore.getState().editingSymbolId;
        if (!symId) return null;
        const symDef = useEditorStore
          .getState()
          .symbols.find((s: { id: string }) => s.id === symId);
        return (
          <div
            data-testid="symbol-editing-banner"
            style={{
              position: 'absolute',
              top: 0,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 1000,
              background: 'var(--color-primary)',
              color: '#fff',
              padding: '4px 16px',
              borderRadius: '0 0 6px 6px',
              fontSize: '12px',
              fontWeight: 600,
              pointerEvents: 'auto',
              cursor: 'pointer',
            }}
            role="button"
            tabIndex={0}
            onClick={() => useEditorStore.getState().exitSymbolEdit(sceneGraph)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                useEditorStore.getState().exitSymbolEdit(sceneGraph);
              }
            }}
          >
            Editing Symbol: {symDef?.name ?? 'Unknown'} — Click or press Escape to exit
          </div>
        );
      })()}
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        tabIndex={editingTextNodeId ? -1 : 0}
        aria-label="Drawing canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onMouseDown={handleMouseDown}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onContextMenu={handleContextMenu}
        style={{ cursor: toolCursor }}
      />
      {!editingTextNodeId &&
        (!isDirectSelectionActive ||
          (directSelectionPathNodes.length === 0 && directSelectionImageNodes.length === 0)) && (
          <SelectionOverlay
            bounds={screenBounds}
            // Path tools edit points: no resize/rotate handles in their way
            handles={isDirectSelectionActive || activeTool === 'pen' ? [] : transformHandles}
            rotation={selectionRotation}
            unseen={selectionUnseen}
            pivot={screenRotationPivot}
            onHandlePointerDown={
              isDirectSelectionActive || activeTool === 'pen' ? undefined : handleOverlayPointerDown
            }
          />
        )}
      {screenMarqueeRect && screenMarqueeRect.width > 0 && screenMarqueeRect.height > 0 && (
        <svg className={styles.marqueeOverlay}>
          <rect
            x={screenMarqueeRect.x}
            y={screenMarqueeRect.y}
            width={screenMarqueeRect.width}
            height={screenMarqueeRect.height}
            fill="rgba(59, 130, 246, 0.1)"
            stroke="#3b82f6"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        </svg>
      )}
      <SmartGuidesOverlay
        guides={smartGuides}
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
      {isDirectSelectionActive && (
        <DirectSelectionOverlay
          pathNodes={directSelectionPathNodes}
          imageNodes={directSelectionImageNodes}
          selectedPoints={directSelectionPoints}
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
      )}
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
      {(activeTool === 'bone' ||
        boneNodes.some((b) => selectedNodeIds.has(b.id)) ||
        ikTargetNodes.length > 0) &&
        (boneNodes.length > 0 || ikTargetNodes.length > 0) && (
          <BoneOverlay
            boneNodes={boneNodes}
            ikTargetNodes={ikTargetNodes}
            ikChains={ikChains}
            selectedNodeIds={selectedNodeIds}
            camera={cameraRef.current}
            cameraVersion={cameraVersion}
            sceneGraph={sceneGraph}
            hiddenBoneIds={hiddenBoneIds}
            dynamicChainBoneIds={dynamicChainBoneIds}
          />
        )}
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
      {activeTool === 'point-magnet' && cameraRef.current && (
        <PointMagnetOverlay
          camera={cameraRef.current}
          canvasWidth={viewportSize.width}
          canvasHeight={viewportSize.height}
          toolManager={_toolManagerRef.current}
        />
      )}
      {isPenToolDrawing && (
        <PenToolOverlay
          points={penToolPath}
          rubberBand={penRubberBand}
          camera={cameraRef.current}
          hover={penHover}
        />
      )}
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
        <PointerPosition showRef={showPointerPositionRef} />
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
