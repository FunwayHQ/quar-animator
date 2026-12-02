/**
 * The canvas's drawing (T5.2, C21): its WebGL renderer, camera, grid, shape
 * and onion-skin renderers, and the frame loop that draws them when something
 * shown changed (T4.6), with lost graphics, resizes and new pixel ratios.
 *
 * Each frame drawn: the document background and grid, onion-skin ghosts,
 * IK, physics and Smart Bones posed, the scene (symbols, Vitruvian bones,
 * the selection), the tool's preview and the weight-paint view; and the
 * selection's boxes as bones bend it, for the overlays.
 *
 * Its caches follow the scene: a removed layer's geometry and texture go,
 * and a replaced scene (another page, an undo) empties them.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Camera,
  WebGLRenderer,
  Grid,
  ShapeRenderer,
  OnionSkinRenderer,
  gridColorsFor,
  toGlColor,
  inTimelineScope,
  getFontManager,
} from '@quar/core';
import type {
  PointMagnetTool,
  SceneGraph,
  SceneGraphEvent,
  ToolManager,
  WeightPaintTool,
} from '@quar/core';
import { scopedTimeline } from '@quar/animation';
import type { Color, DynamicChainState, Node, SymbolDefinition, Timeline } from '@quar/types';
import {
  evaluateIKChains,
  evaluateSmartBones,
  morphOffsetsToDense,
  evaluateVitruvianControllers,
  evaluateDynamicChainsAtFrame,
  resetDynamicChainStates,
  type DynamicChainClock,
} from '@quar/rigging';
import { useEditorStore } from '../../stores/editorStore';
import { poseScene } from '../../stores/scenePosing';
import { releaseVideoFrames } from '../../services/videoFrames';
import { createSmartBoneMorphCache } from './smartBoneMorphs';
import { DeformedBoundsCache, selectedDeformedBounds } from './deformedBounds';
import { watchPixelRatio } from './pixelRatio';
import { GhostSceneCache, poseSceneAtFrame } from './onionSkinScenes';
import { createCanvasVideoFrames } from './canvasVideoFrames';
import { createDrawScheduler } from './drawOnDemand';
import type { CanvasProblem } from './CanvasUnavailable';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 32;
const ZOOM_SPEED = 0.001;
/** How long lost graphics may take to come back before the canvas says they haven't. */
const CONTEXT_RESTORE_WAIT_MS = 3000;

/** The scene, as the bone physics poses it. */
type ChainScene = Parameters<typeof evaluateDynamicChainsAtFrame>[2];

/** A layer's box on the page, as its bones bend it. */
export interface PosedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasRendererOptions {
  canvasRef: RefObject<HTMLCanvasElement>;
  containerRef: RefObject<HTMLDivElement>;
  sceneGraph: SceneGraph;
  /** What's selected: drawn as selected, and boxed as bones bend it. */
  selectedNodeIds: Set<string>;
  /** What a tool is drawing, drawn over the scene: asked as each frame is drawn. */
  getPreviewNode: () => Node | null;
  /** The canvas's tool manager once it has one, asked as each frame is drawn. */
  getToolManager: () => ToolManager | null;
}

export interface CanvasRenderer {
  cameraRef: RefObject<Camera | null>;
  shapeRendererRef: RefObject<ShapeRenderer | null>;
  /** The camera is made (the tools need it). */
  cameraReady: boolean;
  zoomPercent: number;
  /** Counts the camera's moves: what's drawn over the canvas follows them. */
  cameraVersion: number;
  viewportSize: { width: number; height: number };
  /** Why the canvas can't be drawn (no WebGL 2, lost graphics), said over it. */
  canvasProblem: CanvasProblem | null;
  /** The selected bound layers' boxes as their bones bend them, measured as frames are drawn. */
  deformedBoundsRef: { readonly current: Map<string, PosedBox> };
  /** Counts their changes. */
  deformedBoundsVersion: number;
  /** Something the canvas shows changed that it can't see itself (a new preview): draw. */
  invalidate: () => void;
}

export function useCanvasRenderer(options: CanvasRendererOptions): CanvasRenderer {
  const { canvasRef, containerRef, sceneGraph, selectedNodeIds } = options;

  // Renderer refs (not state to avoid re-renders)
  const rendererRef = useRef<WebGLRenderer | null>(null);
  const gridRef = useRef<Grid | null>(null);
  const cameraRef = useRef<Camera | null>(null);
  const shapeRendererRef = useRef<ShapeRenderer | null>(null);
  const onionSkinRendererRef = useRef<OnionSkinRenderer | null>(null);
  // Onion-skin ghosts: posed copies of the scene, kept while it doesn't change
  const ghostScenesRef = useRef(new GhostSceneCache());
  const sceneVersionRef = useRef(0);
  // The timeline in view on its own, for the ghosts (other artboards aren't at these frames)
  const ghostTimelineRef = useRef<{ inputs: unknown[]; timeline: Timeline } | null>(null);
  const animationFrameRef = useRef<number>(0);
  // Frames are drawn when something shown changed, not every frame (T4.6)
  const drawSchedulerRef = useRef(
    createDrawScheduler({ generation: () => getFontManager().generation })
  );
  // While a frame is drawn: the changes it makes (IK posing its bones) are its own
  const drawingRef = useRef(false);

  // Dynamic chain physics state (transient, not persisted)
  const dynamicChainStatesRef = useRef<Map<string, DynamicChainState>>(new Map());
  const dynamicChainClockRef = useRef<DynamicChainClock>({ lastFrame: null });

  // Deformed bounds cache — updated in RAF render loop after IK evaluation
  const deformedBoundsRef = useRef<Map<string, PosedBox>>(new Map());
  const deformedBoundsVersionRef = useRef(0);

  const [zoomPercent, setZoomPercent] = useState(100);
  const [cameraReady, setCameraReady] = useState(false);
  const [canvasProblem, setCanvasProblem] = useState<CanvasProblem | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [cameraVersion, setCameraVersion] = useState(0);
  const [deformedBoundsVersion, setDeformedBoundsVersion] = useState(0);

  // What the frame loop reads as it draws (it's made once, on mount)
  const sceneGraphRef = useRef(sceneGraph);
  sceneGraphRef.current = sceneGraph;
  const selectedNodeIdsRef = useRef(selectedNodeIds);
  selectedNodeIdsRef.current = selectedNodeIds;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const toolManagerOf = () => optionsRef.current.getToolManager();
  const invalidate = useCallback(() => drawSchedulerRef.current.invalidate(), []);

  // Drawn on the next frame: a change to the scene (not one a frame makes as it's
  // drawn, IK's), or any change to the editor's state
  useEffect(() => {
    const changed = () => {
      sceneVersionRef.current++;
      if (!drawingRef.current) drawSchedulerRef.current.invalidate();
    };
    const off = (
      ['nodeAdded', 'nodeRemoved', 'nodeChanged', 'nodeMoved', 'graphReplaced'] as const
    ).map((type) => sceneGraph.on(type, changed));
    return () => off.forEach((unsubscribe) => unsubscribe());
  }, [sceneGraph]);
  useEffect(() => useEditorStore.subscribe(invalidate), [invalidate]);

  // The renderer's caches follow the scene
  useEffect(() => {
    // Evict the removed node's cached geometry (all node types) and free its
    // texture if it was an image or a video, so the renderer's per-node caches
    // don't grow unbounded as nodes are deleted.
    const handleNodeRemoved = (event: SceneGraphEvent) => {
      const renderer = shapeRendererRef.current;
      if (!renderer) return;
      if (event.nodeId) renderer.invalidateCache(event.nodeId);
      const removed = event.node;
      if (removed?.type === 'video') {
        renderer.disposeVideoTexture(removed.id);
        // Its decoding goes too, when no other layer here shows that video
        let stillShown = false;
        sceneGraph.traverse((n) => {
          if (n.type === 'video' && n.videoId === removed.videoId) stillShown = true;
        });
        if (!stillShown) releaseVideoFrames(removed.videoId);
      }
      if (removed?.type === 'image') {
        // The node is already out of the graph here (removeNode emits after
        // deleting), so only free the shared GPU texture when no OTHER image node
        // still references this src — data URLs are commonly shared by duplicates.
        const { src } = removed;
        let stillUsed = false;
        sceneGraph.traverse((n) => {
          if (n.type === 'image' && n.src === src) stillUsed = true;
        });
        if (!stillUsed) renderer.disposeTexture(src);
      }
    };

    // The whole node set was replaced (project/page switch, undo, symbol edit).
    // No per-node nodeRemoved events fire, so purge the renderer's caches wholesale
    // to release every prior scene's geometry and textures.
    const handleGraphReplaced = () => {
      const renderer = shapeRendererRef.current;
      if (!renderer) return;
      renderer.clearCache();
      renderer.clearTextures();
    };

    const offRemoved = sceneGraph.on('nodeRemoved', handleNodeRemoved);
    const offReplaced = sceneGraph.on('graphReplaced', handleGraphReplaced);
    return () => {
      offRemoved();
      offReplaced();
    };
  }, [sceneGraph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    // Initialize WebGL renderer
    try {
      const renderer = new WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
      });
      rendererRef.current = renderer;

      // Initialize camera
      const camera = new Camera({
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        zoomSensitivity: ZOOM_SPEED,
      });
      cameraRef.current = camera;
      setCameraReady(true);

      // Initialize grid (let: rebuilt on WebGL context restore)
      let grid = new Grid(renderer, {
        majorSpacing: 100,
        minorDivisions: 5,
      });
      gridRef.current = grid;
      // The background the grid's colors were last matched to
      let gridBackground: Color | null = null;
      // Smart Bone morphs, kept while their driver bones don't move
      const smartBoneMorphs = createSmartBoneMorphCache();
      // The selection's bounds as bones bend it, kept while nothing changes
      const deformedBoundsCache = new DeformedBoundsCache();

      // Video layers show the picture of their clip at the playhead (or their first)
      const videoFrames = createCanvasVideoFrames(
        () => sceneGraphRef.current,
        () => {
          const { timelineScope, currentFrame, frameRate, isPlaying } = useEditorStore.getState();
          return { scope: timelineScope, frame: currentFrame, frameRate, playing: isPlaying };
        }
      );

      // Initialize shape renderer (let: rebuilt on WebGL context restore)
      let shapeRenderer = new ShapeRenderer(renderer);
      shapeRenderer.setVideoFrames(videoFrames);
      shapeRendererRef.current = shapeRenderer;

      // Initialize onion skin renderer (let: rebuilt on WebGL context restore)
      let onionSkinRenderer = new OnionSkinRenderer(shapeRenderer);
      onionSkinRendererRef.current = onionSkinRenderer;

      // Listen to camera changes
      const scheduler = drawSchedulerRef.current;
      const unsubscribe = camera.on('change', () => {
        invalidate();
        setZoomPercent(Math.round(camera.zoom * 100));
        setCameraVersion((v) => v + 1);
      });

      // Set up resize observer (track last size to re-apply on context restore)
      let lastWidth = 0;
      let lastHeight = 0;
      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const width = Math.round(entry.contentRect.width);
          const height = Math.round(entry.contentRect.height);
          if (width > 0 && height > 0) {
            lastWidth = width;
            lastHeight = height;
            renderer.setViewport(width, height);
            camera.setViewport(width, height);
            setViewportSize({ width, height });
            invalidate();
          }
        }
      });

      resizeObserver.observe(container);
      // Moved to a screen with another pixel ratio: size the backing store
      // for it, so the drawing stays sharp (C20)
      const stopWatchingRatio = watchPixelRatio(() => {
        if (lastWidth > 0 && lastHeight > 0) renderer.setViewport(lastWidth, lastHeight);
        invalidate();
      });
      // A press, a move or a key: tools draw what they hold (the Point
      // Magnet's working offsets, a weight-paint brush) without saying so
      const inputEvents = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel'];
      for (const type of inputEvents) {
        container.addEventListener(type, invalidate, { capture: true, passive: true });
      }
      window.addEventListener('keydown', invalidate, true);
      window.addEventListener('keyup', invalidate, true);

      // Start render loop
      const drawFrame = () => {
        if (renderer.isContextLost()) return;

        // The document background, with a grid that reads on it
        const { documentBackground } = useEditorStore.getState();
        if (documentBackground !== gridBackground) {
          grid.setConfig(gridColorsFor(documentBackground));
          gridBackground = documentBackground;
        }
        renderer.clear(toGlColor(documentBackground));

        const viewProjectionMatrix = camera.getViewProjectionMatrix();
        const visibleBounds = camera.getVisibleBounds();

        // Render grid
        grid.render(viewProjectionMatrix, visibleBounds, camera.zoom);

        // Render onion skin ghost frames (before current frame shapes; the
        // shape renderer lays them again over each artboard's background)
        if (sceneGraphRef.current && onionSkinRenderer) {
          const {
            onionSkin,
            isPlaying: playing,
            timeline: pageTimeline,
            timelineScope: ghostScope,
            currentFrame: frame,
            timelineDuration: tlDuration,
          } = useEditorStore.getState();
          if (onionSkin.enabled && (!playing || onionSkin.showDuringPlayback)) {
            const sg = sceneGraphRef.current;
            // Ghosts of the timeline in view: the other artboards stay as they are
            const ghostInputs = [pageTimeline, ghostScope, sceneVersionRef.current];
            const known = ghostTimelineRef.current;
            const tl =
              known && known.inputs.every((v, i) => v === ghostInputs[i])
                ? known.timeline
                : scopedTimeline(pageTimeline, ghostScope, inTimelineScope(sg, ghostScope));
            ghostTimelineRef.current = { inputs: ghostInputs, timeline: tl };
            const { ikChains: ghostIK, vitruvianControllers: ghostVit } = useEditorStore.getState();
            // Ghosts show bones as the canvas does
            shapeRenderer.setHiddenBones(
              ghostVit.length > 0 ? evaluateVitruvianControllers(ghostVit) : null
            );
            const inputs = [sceneVersionRef.current, tl, ghostIK];
            const shown = new Set<number>();
            onionSkinRenderer.render(
              onionSkin,
              frame,
              (f) => {
                // Only frames with something animated: else the ghost is the scene itself
                if (tl.tracks.length === 0) return null;
                shown.add(f);
                return ghostScenesRef.current.get(inputs, f, () =>
                  poseSceneAtFrame(sg, tl, f, ghostIK)
                );
              },
              viewProjectionMatrix,
              tlDuration
            );
            ghostScenesRef.current.keepOnly(shown);
          }
        }

        // Evaluate IK chains for interactive posing (when NOT playing)
        if (sceneGraphRef.current) {
          const { ikChains, isPlaying: ikPlaying } = useEditorStore.getState();
          if (ikChains.length > 0 && !ikPlaying) {
            const sg = sceneGraphRef.current;
            // The bones IK poses aren't edits (moving the target is)
            poseScene(() => evaluateIKChains(ikChains, sg));
          }
        }

        // Evaluate Dynamic Bone Chains (physics, after IK, before Smart Bones)
        if (sceneGraphRef.current) {
          const {
            dynamicChains,
            globalWind,
            isPlaying: dcPlaying,
            currentFrame: dcFrame,
            frameRate: dcFrameRate,
          } = useEditorStore.getState();
          const sg = sceneGraphRef.current;
          if (dynamicChains.length > 0 && dcPlaying) {
            // One fixed step per timeline frame, as exports simulate it; physics isn't an edit
            poseScene(() =>
              evaluateDynamicChainsAtFrame(
                dynamicChains,
                dynamicChainStatesRef.current,
                sg as unknown as ChainScene,
                dcFrame,
                dcFrameRate,
                globalWind,
                dynamicChainClockRef.current
              )
            );
          } else if (!dcPlaying) {
            // Stopped: the bones get their own rotations back, and the next play starts afresh
            if (dynamicChainStatesRef.current.size > 0) {
              poseScene(() =>
                resetDynamicChainStates(dynamicChainStatesRef.current, sg as unknown as ChainScene)
              );
            }
            dynamicChainClockRef.current.lastFrame = null;
          }
        }

        // Evaluate Smart Bones (corrective morph targets after FK+IK+Physics)
        let morphOffsetsMap: Map<string, Float32Array> | undefined;
        if (sceneGraphRef.current && shapeRenderer) {
          const { smartBoneActions, smartBoneRecordingActionId } = useEditorStore.getState();

          // Build vertex count map (needed for Smart Bones evaluation AND recording preview)
          const needVertexCounts =
            smartBoneActions.length > 0 || smartBoneRecordingActionId != null;
          const nodeVertexCounts = new Map<string, number>();
          if (needVertexCounts) {
            sceneGraphRef.current.traverse((n: Node) => {
              if ('skinData' in n && n.skinData) {
                const verts = shapeRenderer.getTessellatedVertices(n.id);
                if (verts) nodeVertexCounts.set(n.id, verts.length / 2);
              }
            });
          }

          if (smartBoneActions.length > 0) {
            const result = smartBoneRecordingActionId
              ? // The action being recorded shows as the Point Magnet's working
                // offsets, added into a fresh map below (the kept one is shared)
                evaluateSmartBones(
                  smartBoneActions.filter((a) => a.id !== smartBoneRecordingActionId),
                  sceneGraphRef.current,
                  nodeVertexCounts
                )
              : smartBoneMorphs(smartBoneActions, sceneGraphRef.current, nodeVertexCounts);
            if (result.size > 0) morphOffsetsMap = result;
          }

          // During recording, merge PointMagnetTool working offsets for live preview
          if (smartBoneRecordingActionId) {
            const pmTool = toolManagerOf()?.getTool<PointMagnetTool>('point-magnet');
            if (pmTool) {
              const workingOffsets = pmTool.getWorkingOffsets();
              if (workingOffsets.size > 0) {
                if (!morphOffsetsMap) morphOffsetsMap = new Map();
                for (const [nodeId, sparseOffsets] of workingOffsets) {
                  const vertCount = nodeVertexCounts.get(nodeId) ?? 0;
                  if (vertCount === 0) continue;
                  const dense = morphOffsetsToDense(sparseOffsets, vertCount);
                  const existing = morphOffsetsMap.get(nodeId);
                  if (existing) {
                    // Merge additively
                    for (let i = 0; i < Math.min(dense.length, existing.length); i++) {
                      existing[i] = existing[i]! + dense[i]!;
                    }
                  } else {
                    morphOffsetsMap.set(nodeId, dense);
                  }
                }
              }
            }
          }
        }

        // Render shapes from scene graph
        if (sceneGraphRef.current && shapeRenderer) {
          // Pass symbol definitions to renderer
          const syms = useEditorStore.getState().symbols;
          if (syms.length > 0) {
            const symMap = new Map<string, SymbolDefinition>();
            for (const s of syms) symMap.set(s.id, s);
            shapeRenderer.setSymbolDefinitions(symMap);
          }

          // Bones outside their Vitruvian controller's active group aren't drawn
          const { vitruvianControllers: vitControllers } = useEditorStore.getState();
          shapeRenderer.setHiddenBones(
            vitControllers.length > 0 ? evaluateVitruvianControllers(vitControllers) : null
          );

          shapeRenderer.render(
            sceneGraphRef.current,
            viewProjectionMatrix,
            selectedNodeIdsRef.current,
            useEditorStore.getState().editingTextNodeId,
            morphOffsetsMap
          );

          // Update deformed bounds for selected skinned nodes (post IK + render),
          // measured again only when the scene or the selection changed
          const selIds = selectedNodeIdsRef.current;
          if (selIds.size > 0) {
            const sg = sceneGraphRef.current;
            const newBounds = deformedBoundsCache.get(sceneVersionRef.current, selIds, () =>
              selectedDeformedBounds(selIds, sg, (node) =>
                shapeRenderer.getDeformedBounds(node, sg)
              )
            );
            // Only bump version if bounds actually changed
            if (newBounds.size > 0) {
              const prev = deformedBoundsRef.current;
              let changed = newBounds.size !== prev.size;
              if (!changed) {
                for (const [k, v] of newBounds) {
                  const pv = prev.get(k);
                  if (
                    !pv ||
                    pv.x !== v.x ||
                    pv.y !== v.y ||
                    pv.width !== v.width ||
                    pv.height !== v.height
                  ) {
                    changed = true;
                    break;
                  }
                }
              }
              if (changed) {
                deformedBoundsRef.current = newBounds;
                deformedBoundsVersionRef.current++;
                setDeformedBoundsVersion(deformedBoundsVersionRef.current);
              }
            } else if (deformedBoundsRef.current.size > 0) {
              deformedBoundsRef.current = newBounds;
              deformedBoundsVersionRef.current++;
              setDeformedBoundsVersion(deformedBoundsVersionRef.current);
            }
          }
        }

        // Render preview node (if drawing)
        const preview = optionsRef.current.getPreviewNode();
        if (preview && shapeRenderer) {
          shapeRenderer.renderNode(preview, viewProjectionMatrix);
        }

        // Render weight paint visualization overlay
        const edState = useEditorStore.getState();
        if (
          edState.activeTool === 'weight-paint' &&
          edState.weightPaintBoneId &&
          sceneGraphRef.current &&
          shapeRenderer
        ) {
          // The layers being painted (groups' bound layers included)
          const wpTool = toolManagerOf()?.getActiveTool();
          const nodeIds: string[] =
            wpTool?.type === 'weight-paint'
              ? (wpTool as WeightPaintTool).getBoundNodeIds()
              : [...edState.selectedNodeIds];
          for (const nodeId of nodeIds) {
            const node = sceneGraphRef.current.getNode(nodeId);
            if (node) {
              shapeRenderer.renderWeightVisualization(
                node,
                edState.weightPaintBoneId,
                viewProjectionMatrix,
                sceneGraphRef.current
              );
            }
          }
        }
      };

      // The next frame is asked for whatever this one does, and drawn when
      // something it shows changed (T4.6): a frame that fails (a damaged
      // file's node) is reported once, and tried again on the next
      let lastFailure = '';
      const render = (now: number) => {
        animationFrameRef.current = requestAnimationFrame(render);
        if (!scheduler.shouldDraw(now)) return;
        let failed = false;
        drawingRef.current = true;
        try {
          drawFrame();
          lastFailure = '';
        } catch (error) {
          failed = true;
          const said = error instanceof Error ? error.message : String(error);
          if (said !== lastFailure) console.error('A canvas frame failed to draw:', error);
          lastFailure = said;
        } finally {
          drawingRef.current = false;
        }
        // A picture still loading or a video: the next frame shows more
        scheduler.drew(now, shapeRenderer.takeIncomplete() || failed);
      };

      animationFrameRef.current = requestAnimationFrame(render);

      // Rebuild GPU-dependent renderers when the WebGL context is restored.
      // WebGLRenderer has already dropped its stale program/buffer wrappers;
      // recreate the renderers so their programs/VAOs/buffers are re-made on the
      // fresh context, reassign the closure vars (the render loop reads them) and
      // the refs, and re-apply the last known viewport. (The timer says the
      // graphics are lost when they don't come back: see below.)
      let lostTimer: ReturnType<typeof setTimeout> | undefined;
      renderer.setContextRestoredHandler(() => {
        clearTimeout(lostTimer);
        try {
          grid = new Grid(renderer, { majorSpacing: 100, minorDivisions: 5 });
          gridRef.current = grid;
          gridBackground = null;
          shapeRenderer = new ShapeRenderer(renderer);
          shapeRenderer.setVideoFrames(videoFrames);
          shapeRendererRef.current = shapeRenderer;
          onionSkinRenderer = new OnionSkinRenderer(shapeRenderer);
          onionSkinRendererRef.current = onionSkinRenderer;
          if (lastWidth > 0 && lastHeight > 0) {
            renderer.setViewport(lastWidth, lastHeight);
          }
          invalidate();
          setCanvasProblem(null);
        } catch (error) {
          console.error('Failed to restore WebGL:', error);
          setCanvasProblem('context-lost');
        }
      });
      // Lost graphics usually come back at once; when they don't, say so
      renderer.setContextLostHandler(() => {
        clearTimeout(lostTimer);
        lostTimer = setTimeout(() => setCanvasProblem('context-lost'), CONTEXT_RESTORE_WAIT_MS);
      });

      // Cleanup
      return () => {
        cancelAnimationFrame(animationFrameRef.current);
        clearTimeout(lostTimer);
        for (const type of inputEvents) container.removeEventListener(type, invalidate, true);
        window.removeEventListener('keydown', invalidate, true);
        window.removeEventListener('keyup', invalidate, true);
        resizeObserver.disconnect();
        stopWatchingRatio();
        unsubscribe();
        grid.dispose();
        shapeRenderer.dispose();
        renderer.dispose();
        setCameraReady(false);
      };
    } catch (error) {
      console.error('Failed to initialize WebGL:', error);
      setCanvasProblem('no-webgl2');
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialization should only run once on mount
  }, []);

  return {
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
  };
}
