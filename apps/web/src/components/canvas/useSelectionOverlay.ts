/**
 * What the selection overlay draws, on screen (T5.2, C21): the selection's
 * frame (T3.3: the one box the Selection tool takes hold of too, turned with
 * what's drawn, bound meshes where their bones pose them), its handles, a
 * faint box for what shows nothing now, the rotate pivot, and the marquee.
 * Out of Canvas.tsx, where each was a memo of its own.
 */

import { useMemo, useRef } from 'react';
import { TransformHandles, getSelectionFrame } from '@quar/core';
import type {
  Camera,
  SceneGraph,
  SelectionBounds,
  SelectionTool,
  TransformHandle,
} from '@quar/core';
import type { Rect, ToolType, Vector2 } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { selectionShowsNothing } from './canvasVideoFrames';
import type { PosedBox } from './useCanvasRenderer';

/** A box on the page, on screen (Y down): its corners the right way round whatever the camera. */
export function rectOnScreen(camera: Camera, rect: Rect): Rect {
  const a = camera.worldToScreen({ x: rect.x, y: rect.y });
  const b = camera.worldToScreen({ x: rect.x + rect.width, y: rect.y + rect.height });
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export interface SelectionOverlayInputs {
  sceneGraph: SceneGraph;
  selectedNodeIds: Set<string>;
  /** Counts the scene's changes: the frame is measured again. */
  sceneGraphVersion: number;
  /** Bound layers' boxes as their bones bend them (useCanvasRenderer), and their count. */
  posedBoxes: { readonly current: Map<string, PosedBox> };
  posedBoxesVersion: number;
  cameraRef: { readonly current: Camera | null };
  /** Counts the camera's moves: the camera pans and zooms in place. */
  cameraVersion: number;
  activeTool: ToolType;
  /** The marquee being dragged, on the page. */
  marqueeRect: Rect | null;
  /** The Selection tool, which knows where its rotate handle turns the selection. */
  getSelectionTool: () => SelectionTool | null | undefined;
}

export interface SelectionOverlayGeometry {
  /** The selection's box on screen, or none. */
  bounds: SelectionBounds | null;
  /** How far it's turned, in degrees. */
  rotation: number;
  /** Its resize and rotate handles on screen: only the rotate ones for bones. */
  handles: TransformHandle[];
  /** It shows nothing now (video layers outside their clips): drawn faintly. */
  unseen: boolean;
  /** Where the rotate handle turns it, on screen (the Selection tool's only). */
  pivot: Vector2 | null;
  /** The marquee on screen, while it has an area. */
  marquee: Rect | null;
}

export function useSelectionOverlay(inputs: SelectionOverlayInputs): SelectionOverlayGeometry {
  const {
    sceneGraph,
    selectedNodeIds,
    sceneGraphVersion,
    posedBoxes,
    posedBoxesVersion,
    cameraRef,
    cameraVersion,
    activeTool,
    marqueeRect,
  } = inputs;
  const handlesRef = useRef(new TransformHandles());
  const getSelectionToolRef = useRef(inputs.getSelectionTool);
  getSelectionToolRef.current = inputs.getSelectionTool;

  const frame = useMemo(() => {
    if (selectedNodeIds.size === 0) return null;
    return getSelectionFrame(selectedNodeIds, sceneGraph, {
      symbols: useEditorStore.getState().symbols,
      posed: (id) => posedBoxes.current.get(id) ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the versions say the scene or the posed boxes changed
  }, [selectedNodeIds, sceneGraph, sceneGraphVersion, posedBoxesVersion]);
  const worldBounds = frame?.bounds ?? null;

  const handles = useMemo(() => {
    const camera = cameraRef.current;
    if (!worldBounds || !camera) return [];
    const all = handlesRef.current.getHandles(worldBounds, camera);
    // Bones have no size to resize: only the rotation handles
    const onlyBones = [...selectedNodeIds].every((id) => sceneGraph.getNode(id)?.type === 'bone');
    return onlyBones ? all.filter((handle) => handle.position.startsWith('rotate')) : all;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [worldBounds, cameraVersion, selectedNodeIds, sceneGraph]);

  // A yes or no, so the canvas isn't redrawn for each frame the playhead passes
  const unseen = useEditorStore((state) =>
    selectionShowsNothing(sceneGraph, state.selectedNodeIds, {
      scope: state.timelineScope,
      frame: state.currentFrame,
      frameRate: state.frameRate,
    })
  );

  const bounds = useMemo(() => {
    const camera = cameraRef.current;
    if (!worldBounds || !camera) return null;
    return {
      rect: rectOnScreen(camera, worldBounds.rect),
      center: camera.worldToScreen(worldBounds.center),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [worldBounds, cameraVersion]);

  // The Selection tool's own answer, so the ring shows the point a drag really
  // turns about. A drag's end (gestureActive) moves it to the selection's new middle
  const gestureActive = useEditorStore((state) => state.gestureActive);
  const pivot = useMemo(() => {
    const camera = cameraRef.current;
    if (activeTool !== 'selection' || !worldBounds || !camera) return null;
    const turnsAbout = getSelectionToolRef.current()?.getRotationPivot();
    return turnsAbout ? camera.worldToScreen(turnsAbout) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place, the tool's drag state lives in the tool
  }, [activeTool, worldBounds, cameraVersion, gestureActive]);

  const marquee = useMemo(() => {
    const camera = cameraRef.current;
    if (!marqueeRect || !camera) return null;
    const rect = rectOnScreen(camera, marqueeRect);
    return rect.width > 0 && rect.height > 0 ? rect : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera pans and zooms in place: cameraVersion says when
  }, [marqueeRect, cameraVersion]);

  return { bounds, rotation: frame?.rotation ?? 0, handles, unseen, pivot, marquee };
}
