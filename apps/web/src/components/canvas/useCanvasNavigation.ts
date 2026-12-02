/**
 * Moving the view about (T5.2, C21): panning with a middle press or a left
 * one with Space held (a gesture of its own, T2.4), Space itself, the wheel
 * and the trackpad (a scroll pans, a pinch or Ctrl/Cmd+scroll zooms toward
 * the pointer, T6.23), two fingers on a touch screen (they pan and pinch,
 * T7.2: touchNavigation), and the View menu's zoom and fit. The canvas's
 * own keys (Ctrl/Cmd+0/1/=/−) are its keymap's (canvasKeys); from
 * elsewhere, useViewShortcuts'.
 */

import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { Camera, SceneGraph } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';
import { canvasToolBusy, pointerOverCanvas, setPointerOverCanvas } from '../../services/canvasTool';
import { takesSpace } from '../../hooks/useTimelineShortcuts';
import type { CanvasGesture, GestureSink } from './canvasGesture';
import { fitViewToArtwork, fitViewToSelection } from './fitView';
import { TouchNavigation } from './touchNavigation';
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
  /** A second finger came down: give up what the first was doing (the tool's drag, as Escape). */
  giveUpPress?: () => void;
}

export interface CanvasNavigation {
  /** A press on the canvas or anything over it, in the capture phase: pans when it should. */
  onPanPress: (e: React.PointerEvent) => void;
  /** A middle press doesn't start the browser's autoscroll. */
  onMouseDown: (e: React.MouseEvent) => void;
  /** A pan is under way (or fingers move the view): the pointer's moves are its, not the tool's. */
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
  const giveUpPressRef = useRef(options.giveUpPress);
  giveUpPressRef.current = options.giveUpPress;

  // Two fingers pan and pinch; a hand under the pen is left out (T7.2)
  const touchRef = useRef<TouchNavigation | null>(null);
  touchRef.current ??= new TouchNavigation({
    origin: () => {
      const box = canvasRef.current?.getBoundingClientRect();
      return { left: box?.left ?? 0, top: box?.top ?? 0 };
    },
    pan: (delta) => cameraRef.current?.pan(delta),
    zoomBy: (factor, at) => cameraRef.current?.zoomBy(factor, at),
    giveUpPress: () => giveUpPressRef.current?.(),
    activeChange: (active) => useEditorStore.getState().setGestureActive(active),
  });
  useEffect(() => () => touchRef.current?.dispose(), []);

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
      // A second finger, or a hand under the pen: not the tools'
      if (touchRef.current?.press(e.nativeEvent)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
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

  // A scroll pans, both ways, as two fingers on a trackpad move (Shift turns
  // a mouse wheel's sideways); a pinch or Ctrl/Cmd+scroll zooms toward the
  // pointer (Q1, T6.23). Safari sends a trackpad pinch as gesture events of
  // its own. The listeners aren't passive, so the page doesn't scroll or
  // zoom instead.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const at = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    // Safari's pinch: its scale counts from the gesture's start
    let gestureScale: number | null = null;
    const onWheel = (e: WheelEvent) => {
      const camera = cameraRef.current;
      if (!camera) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        // Zoomed by Safari's gesture events while they come
        if (gestureScale === null) camera.zoomBy(wheelZoomFactor(e, canvas.clientHeight), at(e));
        return;
      }
      let dx = wheelPixels(e.deltaX, e.deltaMode, canvas.clientWidth);
      let dy = wheelPixels(e.deltaY, e.deltaMode, canvas.clientHeight);
      if (e.shiftKey && dx === 0) [dx, dy] = [dy, 0];
      camera.pan({ x: -dx, y: -dy });
    };
    const onGesture = (e: Event) => {
      e.preventDefault();
      const camera = cameraRef.current;
      const { scale, clientX, clientY } = e as Event & {
        scale?: number;
        clientX?: number;
        clientY?: number;
      };
      if (e.type === 'gestureend') {
        gestureScale = null;
        return;
      }
      if (typeof scale !== 'number' || !(scale > 0)) return;
      if (e.type === 'gesturechange' && camera && gestureScale !== null) {
        camera.zoomBy(scale / gestureScale, at({ clientX: clientX ?? 0, clientY: clientY ?? 0 }));
      }
      gestureScale = scale;
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const gestures = ['gesturestart', 'gesturechange', 'gestureend'];
    for (const type of gestures) canvas.addEventListener(type, onGesture);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      for (const type of gestures) canvas.removeEventListener(type, onGesture);
    };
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
      'menubar:zoom-to-selection': () => {
        const { selectedNodeIds, symbols } = useEditorStore.getState();
        fitViewToSelection(camera, sceneGraph, selectedNodeIds, symbols);
      },
    };
    const entries = Object.entries(commands);
    for (const [type, run] of entries) window.addEventListener(type, run);
    return () => {
      for (const [type, run] of entries) window.removeEventListener(type, run);
    };
  }, [cameraReady, cameraRef, sceneGraph]);

  const isPanning = useCallback(
    () => isPanningRef.current || (touchRef.current?.active ?? false),
    []
  );
  const isSpaceHeld = useCallback(() => isSpaceHeldRef.current, []);
  return { onPanPress, onMouseDown, isPanning, isSpaceHeld };
}
