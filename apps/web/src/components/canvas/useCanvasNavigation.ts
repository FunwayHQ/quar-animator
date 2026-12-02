/**
 * Moving the view about (T5.2, C21): panning with a middle press or a left
 * one with Space held (a gesture of its own, T2.4), Space itself, the wheel
 * (zoom toward the pointer, a sideways swipe or Shift pans), and the View
 * menu's zoom and fit. The canvas's own keys (Ctrl/Cmd+0/1/=/−) are its
 * keymap's (canvasKeys); from elsewhere, useViewShortcuts'.
 */

import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { Camera, SceneGraph } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';
import { canvasToolBusy, pointerOverCanvas, setPointerOverCanvas } from '../../services/canvasTool';
import { takesSpace } from '../../hooks/useTimelineShortcuts';
import type { CanvasGesture, GestureSink } from './canvasGesture';
import { fitViewToArtwork } from './fitView';
import { wheelPixels, wheelZoomFactor } from './wheelZoom';

/** How far the View menu's Zoom In and Zoom Out go. */
const ZOOM_STEP = 1.25;

export interface CanvasNavigationOptions {
  canvasRef: RefObject<HTMLCanvasElement>;
  /** The canvas and what's drawn over it: Space pans with the pointer anywhere on it. */
  containerRef: RefObject<HTMLDivElement>;
  cameraRef: { readonly current: Camera | null };
  /** The camera is made: the View menu's commands wait for it. */
  cameraReady: boolean;
  sceneGraph: SceneGraph;
  /** The press held on the canvas: a pan ends one, and is followed as one. */
  gestureRef: { readonly current: CanvasGesture | null };
  /** The active tool's cursor, shown again when a pan or Space ends. */
  getToolCursor: () => string;
}

export interface CanvasNavigation {
  /** A press on the canvas or anything over it, in the capture phase: pans when it should. */
  onPanPress: (e: React.PointerEvent) => void;
  /** A middle press doesn't start the browser's autoscroll. */
  onMouseDown: (e: React.MouseEvent) => void;
  /** A pan is under way: the pointer's moves are its, not the tool's. */
  isPanning: () => boolean;
  /** Space is held: a left press pans, and the cursor is a hand. */
  isSpaceHeld: () => boolean;
}

export function useCanvasNavigation(options: CanvasNavigationOptions): CanvasNavigation {
  const { canvasRef, containerRef, cameraRef, cameraReady, sceneGraph, gestureRef } = options;
  const isPanningRef = useRef(false);
  const isSpaceHeldRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const getToolCursorRef = useRef(options.getToolCursor);
  getToolCursorRef.current = options.getToolCursor;

  // A pan is a gesture of its own (T2.4): the canvas holds the pointer, so
  // crossing handles, guides and rulers, or leaving the canvas, doesn't end it
  const panSink = useMemo<GestureSink>(
    () => ({
      move: (e: PointerEvent) => {
        const camera = cameraRef.current;
        if (!camera) return;
        camera.pan({
          x: e.clientX - lastPointerRef.current.x,
          y: e.clientY - lastPointerRef.current.y,
        });
        lastPointerRef.current = { x: e.clientX, y: e.clientY };
      },
      up: () => {
        isPanningRef.current = false;
        const canvas = canvasRef.current;
        if (canvas)
          canvas.style.cursor = isSpaceHeldRef.current ? 'grab' : getToolCursorRef.current();
      },
      activeChange: (active) => useEditorStore.getState().setGestureActive(active),
    }),
    [cameraRef, canvasRef]
  );

  /**
   * A middle press, or a left one with Space held, pans, wherever it lands
   * on the canvas: on a selection handle, a point, a guide or a ruler too. It
   * gets there before them (the capture phase) and keeps focus where it is.
   */
  const onPanPress = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (!(e.button === 1 || (e.button === 0 && isSpaceHeldRef.current))) return;
      e.preventDefault();
      e.stopPropagation();
      gestureRef.current?.finish();
      isPanningRef.current = true;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
      gestureRef.current?.begin(e.nativeEvent, canvas, panSink);
    },
    [canvasRef, gestureRef, panSink]
  );

  // Space held for panning: on the canvas, or with the pointer over it
  // whatever has focus (C16), and never typed into a field. A window switch
  // forgets it: its release goes elsewhere (C10)
  useEffect(() => {
    const showSpace = () => {
      const canvas = canvasRef.current;
      if (canvas && !isPanningRef.current) {
        canvas.style.cursor = isSpaceHeldRef.current ? 'grab' : getToolCursorRef.current();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isSpaceHeldRef.current) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || takesSpace(e.target)) return;
      // Mid-drawing, Space is the tool's (it moves the shape, D14), not the pan key
      if (canvasToolBusy()) return;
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
  }, [canvasRef, containerRef]);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button === 1) e.preventDefault();
  }, []);

  // The wheel zooms toward the pointer; a sideways swipe, or Shift, pans. Its
  // listener isn't passive, so Ctrl+wheel doesn't zoom the page instead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      const camera = cameraRef.current;
      if (!camera) return;
      e.preventDefault();
      const sideways =
        !e.ctrlKey && !e.metaKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY));
      if (sideways) {
        const delta = e.deltaX !== 0 ? e.deltaX : e.deltaY;
        camera.pan({ x: -wheelPixels(delta, e.deltaMode, canvas.clientWidth), y: 0 });
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      // By a factor (lines and pages counted in pixels)
      camera.zoomBy(wheelZoomFactor(e, canvas.clientHeight), at);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canvasRef, cameraRef]);

  // The View menu's Zoom In, Zoom Out, Actual Size and Fit to Window
  useEffect(() => {
    const camera = cameraRef.current;
    if (!cameraReady || !camera) return;
    const commands: Record<string, () => void> = {
      'menubar:zoom-in': () => camera.zoomTo(camera.zoom * ZOOM_STEP),
      'menubar:zoom-out': () => camera.zoomTo(camera.zoom / ZOOM_STEP),
      'menubar:zoom-100': () => camera.zoomTo(1),
      'menubar:fit-to-window': () =>
        fitViewToArtwork(camera, sceneGraph, useEditorStore.getState().symbols),
    };
    const entries = Object.entries(commands);
    for (const [type, run] of entries) window.addEventListener(type, run);
    return () => {
      for (const [type, run] of entries) window.removeEventListener(type, run);
    };
  }, [cameraReady, cameraRef, sceneGraph]);

  const isPanning = useCallback(() => isPanningRef.current, []);
  const isSpaceHeld = useCallback(() => isSpaceHeldRef.current, []);
  return { onPanPress, onMouseDown, isPanning, isSpaceHeld };
}
