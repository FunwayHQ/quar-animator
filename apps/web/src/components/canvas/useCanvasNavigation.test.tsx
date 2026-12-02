/**
 * Moving the view about, in a hook of its own (T5.2, C21): pans, Space, the
 * wheel and trackpad, and the View menu's zoom, out of Canvas.tsx.
 * Canvas.gestures.test.tsx and Canvas.test.tsx still check them through the
 * canvas (a pan from a handle, across a ruler, Magic Mouse swipes, a pinch,
 * zoom steps).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { Camera, SceneGraph, createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { setCanvasTool } from '../../services/canvasTool';
import { CanvasGesture } from './canvasGesture';
import { useCanvasNavigation, type CanvasNavigation } from './useCanvasNavigation';

let camera: Camera;
let sceneGraph: SceneGraph;
let navigation: CanvasNavigation;
let toolMoves: number;

function Harness({ ready = true }: { ready?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef(
    new CanvasGesture({
      move: () => toolMoves++,
      up: () => {},
    })
  );
  navigation = useCanvasNavigation({
    canvasRef,
    containerRef,
    cameraRef: { current: camera },
    cameraReady: ready,
    sceneGraph,
    gestureRef,
    getToolCursor: () => 'crosshair',
  });
  return (
    <>
      <div ref={containerRef} onPointerDownCapture={navigation.onPanPress}>
        <canvas ref={canvasRef} data-testid="canvas" onMouseDown={navigation.onMouseDown} />
      </div>
      <input data-testid="field" />
    </>
  );
}

function mount(ready = true) {
  const view = render(<Harness ready={ready} />);
  const canvas = view.getByTestId('canvas') as HTMLCanvasElement;
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }) as DOMRect;
  Object.defineProperty(canvas, 'clientWidth', { value: 800 });
  Object.defineProperty(canvas, 'clientHeight', { value: 600 });
  return { ...view, canvas };
}

const pointer = (type: string, x: number, y: number, button: number, buttons: number) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button,
    buttons,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  });

/** Press with this button at (x, y), move to (x2, y2), release; true if the press was taken. */
function drag(on: Element, button: number, from: [number, number], to: [number, number]) {
  const bits = button === 1 ? 4 : 1;
  let taken = false;
  act(() => {
    taken = !on.dispatchEvent(pointer('pointerdown', from[0], from[1], button, bits));
  });
  act(() => {
    on.dispatchEvent(pointer('pointermove', to[0], to[1], -1, bits));
  });
  const midway = navigation.isPanning();
  act(() => {
    on.dispatchEvent(pointer('pointerup', to[0], to[1], button, 0));
  });
  return { taken, midway };
}

const key = (
  type: 'keydown' | 'keyup',
  target: EventTarget = window,
  init: KeyboardEventInit = {}
) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, ...init })
    );
  });

/** The pointer over the canvas, as Space wants it when focus is elsewhere. */
const hover = (canvas: Element) =>
  act(() => {
    canvas.dispatchEvent(pointer('pointermove', 400, 300, -1, 0));
  });

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  camera = new Camera();
  camera.setViewport(800, 600);
  toolMoves = 0;
});

afterEach(() => {
  (document.activeElement as HTMLElement | null)?.blur?.();
});

describe('useCanvasNavigation', () => {
  it('pans with a middle press, the tool hearing none of it', () => {
    const { canvas } = mount();
    const view = { ...camera.position };
    const { taken, midway } = drag(canvas, 1, [100, 100], [160, 100]);
    expect(taken).toBe(true);
    expect(midway).toBe(true);
    expect(navigation.isPanning()).toBe(false);
    expect(camera.position).not.toEqual(view);
    expect(toolMoves).toBe(0);
    // Back to the tool's cursor
    expect(canvas.style.cursor).toBe('crosshair');
  });

  it('leaves a left press to the tool, unless Space is held over the canvas', () => {
    const { canvas } = mount();
    const view = { ...camera.position };
    expect(drag(canvas, 0, [100, 100], [160, 100]).taken).toBe(false);
    expect(camera.position).toEqual(view);

    hover(canvas);
    key('keydown');
    expect(navigation.isSpaceHeld()).toBe(true);
    expect(canvas.style.cursor).toBe('grab');
    expect(drag(canvas, 0, [100, 100], [160, 100]).taken).toBe(true);
    expect(camera.position).not.toEqual(view);
    // Still held after the pan: still a hand
    expect(canvas.style.cursor).toBe('grab');

    key('keyup');
    expect(navigation.isSpaceHeld()).toBe(false);
    expect(canvas.style.cursor).toBe('crosshair');
  });

  it('leaves Space to the tool while it draws: no pan key, no hand (D14)', () => {
    const { canvas } = mount();
    hover(canvas);
    setCanvasTool({ isBusy: () => true, undoStep: () => false });
    try {
      key('keydown');
      expect(navigation.isSpaceHeld()).toBe(false);
      expect(canvas.style.cursor).not.toBe('grab');
    } finally {
      key('keyup');
      setCanvasTool(null);
    }
  });

  it('doesn’t hold Space typed into a field, with modifiers, or with the pointer away', () => {
    const { getByTestId, canvas } = mount();
    const field = getByTestId('field');
    field.focus();
    hover(canvas);
    key('keydown', field);
    expect(navigation.isSpaceHeld()).toBe(false);

    key('keydown', window, { shiftKey: true });
    expect(navigation.isSpaceHeld()).toBe(false);

    // The pointer leaves the window
    act(() => {
      document.dispatchEvent(new PointerEvent('pointerout', { relatedTarget: null }));
    });
    key('keydown');
    expect(navigation.isSpaceHeld()).toBe(false);
  });

  it('forgets Space when the window loses focus', () => {
    const { canvas } = mount();
    hover(canvas);
    key('keydown');
    expect(navigation.isSpaceHeld()).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(navigation.isSpaceHeld()).toBe(false);
  });

  it('keeps a middle press from starting the browser’s autoscroll', () => {
    const { canvas } = mount();
    const middle = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true });
    const left = new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });
    canvas.dispatchEvent(middle);
    canvas.dispatchEvent(left);
    expect(middle.defaultPrevented).toBe(true);
    expect(left.defaultPrevented).toBe(false);
  });

  it('zooms toward the pointer on a pinch or Ctrl/Cmd+scroll, and pans on a scroll (T6.23)', () => {
    const { canvas } = mount();
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
      act(() => {
        canvas.dispatchEvent(event);
      });
      return event;
    };

    const under = camera.screenToWorld({ x: 200, y: 150 });
    const zoomed = wheel({ deltaY: -100, clientX: 200, clientY: 150, ctrlKey: true });
    expect(zoomed.defaultPrevented).toBe(true);
    expect(camera.zoom).toBeGreaterThan(1);
    // The point under the pointer stays under it
    const still = camera.screenToWorld({ x: 200, y: 150 });
    expect(still.x).toBeCloseTo(under.x);
    expect(still.y).toBeCloseTo(under.y);

    const zoom = camera.zoom;
    const x = camera.position.x;
    const y0 = camera.position.y;
    wheel({ deltaX: 80, deltaY: 5 });
    expect(camera.zoom).toBe(zoom);
    expect(camera.position.x).not.toBe(x);
    // Both ways, as two fingers move
    expect(camera.position.y).not.toBe(y0);
    const y = camera.position.y;
    const x2 = camera.position.x;
    wheel({ deltaY: 40, shiftKey: true });
    expect(camera.position.x).not.toBe(x2);
    expect(camera.position.y).toBe(y);
    expect(camera.zoom).toBe(zoom);
  });

  it('carries out the View menu’s zoom and fit once the camera is ready', () => {
    const { rerender } = mount(false);
    const send = (type: string) =>
      act(() => {
        window.dispatchEvent(new CustomEvent(type));
      });
    send('menubar:zoom-in');
    expect(camera.zoom).toBe(1);

    rerender(<Harness ready />);
    send('menubar:zoom-in');
    expect(camera.zoom).toBeCloseTo(1.25);
    send('menubar:zoom-out');
    send('menubar:zoom-out');
    expect(camera.zoom).toBeCloseTo(0.8);
    send('menubar:zoom-100');
    expect(camera.zoom).toBe(1);

    sceneGraph.addNode({
      id: 'far',
      name: 'Far',
      type: 'rectangle',
      parent: null,
      children: [],
      transform: { ...createDefaultTransform(), position: { x: 3000, y: 0 } },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: 100,
      height: 100,
      cornerRadius: [0, 0, 0, 0],
      fills: [],
      strokes: [],
    } as unknown as Node);
    send('menubar:fit-to-window');
    expect(camera.position.x).toBeCloseTo(3000, -1);

    // Zoom to Selection (T6.24): the selected layer alone
    sceneGraph.addNode({
      ...(sceneGraph.getNode('far') as Node),
      id: 'near',
      transform: { ...createDefaultTransform(), position: { x: -500, y: 200 } },
    } as Node);
    act(() => useEditorStore.setState({ selectedNodeIds: new Set(['near']) }));
    send('menubar:zoom-to-selection');
    expect(camera.position.x).toBeCloseTo(-500);
    expect(camera.position.y).toBeCloseTo(200);
  });

  it('stops listening when the canvas goes', () => {
    const { unmount } = mount();
    unmount();
    act(() => {
      window.dispatchEvent(new CustomEvent('menubar:zoom-in'));
    });
    expect(camera.zoom).toBe(1);
  });
});
