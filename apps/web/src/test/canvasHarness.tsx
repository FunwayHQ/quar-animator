/**
 * The canvas in a test, driven as a browser drives it (T2.0): render it with a
 * scene at a size and zoom, then press, move, release, click, wheel and type
 * at world points.
 *
 * Each pointer action sends what a browser sends, in its order: the pointer
 * event, then the compatibility mouse event (none while the pointerdown was
 * cancelled, as over a handle), then `click`. Pointer capture is kept as a
 * browser keeps it (pointerCapture.ts): a captured pointer's events go to the
 * element that holds it, and a release lets it go. A press focuses what it's
 * on (the canvas takes focus) unless its pointerdown was cancelled (a handle),
 * so keys go where a browser would send them. So
 * the canvas can be tested on today's mouse events and on Pointer Events alike.
 *
 *   const h = renderCanvasHarness({ zoom: 2, tool: 'rectangle' });
 *   h.drag({ x: 0, y: 0 }, { x: 100, y: -50 });
 *   h.press(corner, { on: h.handle('bottom-right') });
 *
 * Points are in world space (Y up); `on` names the element under the pointer
 * (the canvas by default; 'outside' for the page beside it).
 */

import { onTestFinished, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Camera } from '@quar/core';
import type { SceneGraph } from '@quar/core';
import type { ToolType, Vector2 } from '@quar/types';
import { act, render, screen } from './utils';
import { SceneGraphProvider, useSceneGraph } from '../contexts/SceneGraphContext';
import { Canvas } from '../components/layout/Canvas';
import { useEditorStore } from '../stores/editorStore';
import {
  pointerCaptureTarget,
  processPendingPointerCapture,
  releasePointerAfterUp,
} from './pointerCapture';

export interface CanvasHarnessOptions {
  /** The canvas's size in CSS pixels (800 by 600). */
  width?: number;
  height?: number;
  /** Where it sits in the window (240, 80: right of the Layers panel, below the bars). */
  left?: number;
  top?: number;
  /** The zoom (1) and the world point in the middle of the view (0, 0). */
  zoom?: number;
  center?: Vector2;
  /** The tool to start with. */
  tool?: ToolType;
  /** More of the editor, drawn beside the canvas on the same scene (a panel). */
  beside?: ReactNode;
}

export interface Modifiers {
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export interface PointerOptions extends Modifiers {
  /** The element under the pointer: the canvas, another element, or 'outside' it. */
  on?: Element | 'outside';
  /** 0 the main button (default), 1 the middle, 2 the right. */
  button?: number;
  pointerType?: 'mouse' | 'pen' | 'touch';
  /** For a pen or touch; a mouse presses at 0.5. */
  pressure?: number;
  /** The click count a press carries (2 for the second press of a double-click). */
  clickCount?: number;
  /**
   * A move's in-between samples, on the page: the browser's coalesced events
   * for a fast move (getCoalescedEvents), the move's own point last.
   */
  coalesced?: Vector2[];
}

export interface KeyOptions extends Modifiers {
  /** KeyboardEvent.code (worked out for letters, digits and Space). */
  code?: string;
  repeat?: boolean;
  /** Where the key goes: the focused element by default. */
  target?: Element | Window;
}

export interface WheelOptions extends Modifiers {
  deltaX?: number;
  deltaY?: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode?: number;
}

export interface CanvasHarness {
  sceneGraph: SceneGraph;
  canvas: HTMLCanvasElement;
  camera: Camera;
  /** World point → canvas pixels, and back. */
  toScreen(world: Vector2): Vector2;
  toWorld(screenPoint: Vector2): Vector2;
  /** World point → window coordinates (what a pointer event carries). */
  toClient(world: Vector2): { clientX: number; clientY: number };
  /** Look somewhere else: a zoom, and the world point in the middle. */
  view(zoom: number, center?: Vector2): void;

  press(at: Vector2, options?: PointerOptions): void;
  /** A move: dragging while pressed, hovering otherwise. */
  move(to: Vector2, options?: PointerOptions): void;
  /** Let go where the pointer is, or at a point. */
  release(at?: Vector2, options?: PointerOptions): void;
  /** The browser takes the pointer away (pointercancel): a pen lifted out of range, a touch scrolled. */
  cancelPointer(): void;
  /** Press, move there in steps (4), release. */
  drag(from: Vector2, to: Vector2, options?: PointerOptions & { steps?: number }): void;
  click(at: Vector2, options?: PointerOptions): void;
  doubleClick(at: Vector2, options?: PointerOptions): void;
  wheel(at: Vector2, options: WheelOptions): void;

  keyDown(key: string, options?: KeyOptions): void;
  keyUp(key: string, options?: KeyOptions): void;
  /** Down and up. */
  key(key: string, options?: KeyOptions): void;
  /** The window loses focus (another app, another window). */
  blur(): void;
  /** The button comes up where the page can't hear it (in another window). */
  letGoUnseen(): void;

  /** A transform handle of the selection frame, by its position ('bottom-right', 'rotate-top-left'…). */
  handle(position: string): Element;
  /** Whether a press is held. */
  readonly pressed: boolean;
}

const POINTER_ID = 1;

/** The canvas, its scene and a way to drive it. */
export function renderCanvasHarness(options: CanvasHarnessOptions = {}): CanvasHarness {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const left = options.left ?? 240;
  const top = options.top ?? 80;

  // The container reports its size, as a browser's ResizeObserver does
  const observer = global.ResizeObserver;
  global.ResizeObserver = vi.fn().mockImplementation((callback: ResizeObserverCallback) => ({
    observe: () =>
      callback([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
  }));
  // The canvas's camera, found as the canvas sizes it
  const cameras: Camera[] = [];
  const setViewport = Object.getOwnPropertyDescriptor(Camera.prototype, 'setViewport')?.value as (
    this: Camera,
    width: number,
    height: number
  ) => void;
  const sizing = vi.spyOn(Camera.prototype, 'setViewport');
  sizing.mockImplementation(function (this: Camera, w: number, h: number) {
    cameras.push(this);
    setViewport.call(this, w, h);
  });

  const scene: { graph?: SceneGraph } = {};
  function GrabScene() {
    scene.graph = useSceneGraph();
    return null;
  }
  if (options.tool) useEditorStore.setState({ activeTool: options.tool });
  try {
    render(
      <SceneGraphProvider>
        <GrabScene />
        <Canvas />
        {options.beside}
      </SceneGraphProvider>
    );
  } finally {
    global.ResizeObserver = observer;
    sizing.mockRestore();
  }

  const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Drawing canvas"]');
  const camera = cameras[cameras.length - 1];
  const sceneGraph = scene.graph;
  if (!canvas || !camera || !sceneGraph) throw new Error('the canvas did not start');

  // Where the canvas and its container sit in the window
  const rect = () => new DOMRect(left, top, width, height);
  vi.spyOn(canvas, 'getBoundingClientRect').mockImplementation(rect);
  const container = screen.getByTestId('canvas-drop-zone');
  vi.spyOn(container, 'getBoundingClientRect').mockImplementation(rect);

  const view = (zoom: number, center: Vector2 = { x: 0, y: 0 }) =>
    act(() => {
      camera.zoom = zoom;
      camera.position = center;
    });
  view(options.zoom ?? 1, options.center);

  const toScreen = (world: Vector2) => camera.worldToScreen(world);
  const toWorld = (screenPoint: Vector2) => camera.screenToWorld(screenPoint);
  const toClient = (world: Vector2) => {
    const s = toScreen(world);
    return { clientX: left + s.x, clientY: top + s.y };
  };

  // --------------------------------------------------------------------------
  // The pointer, as a browser keeps it
  // --------------------------------------------------------------------------

  let at: Vector2 = { x: 0, y: 0 };
  let pressed = false;
  let buttons = 0;
  let pointerType: 'mouse' | 'pen' | 'touch' = 'mouse';
  /** The pointerdown was cancelled: no compatibility mouse events until the release. */
  let mouseSuppressed = false;
  let downTarget: Element | null = null;

  const elementUnder = (on: PointerOptions['on']): Element =>
    on === 'outside' ? document.body : (on ?? canvas);

  const mods = (o: Modifiers = {}) => ({
    shiftKey: o.shiftKey ?? false,
    altKey: o.altKey ?? false,
    ctrlKey: o.ctrlKey ?? false,
    metaKey: o.metaKey ?? false,
  });

  /** Fire a pointer event and, unless suppressed, its mouse event; true if not cancelled. */
  const firePointer = (
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    target: Element,
    o: PointerOptions,
    button: number
  ): boolean => {
    const pressure =
      buttons === 0 ? 0 : pointerType === 'mouse' ? 0.5 : (o.pressure ?? (pressed ? 0.5 : 0));
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      ...toClient(at),
      ...mods(o),
      button,
      buttons,
    };
    const pointerEvent = (props: typeof init) =>
      new PointerEvent(type, {
        ...props,
        pointerId: POINTER_ID,
        pointerType,
        isPrimary: true,
        pressure,
        width: 1,
        height: 1,
      });
    const event = pointerEvent(init);
    if (o.coalesced) {
      const samples = [...o.coalesced, at].map((point) =>
        pointerEvent({ ...init, ...toClient(point) })
      );
      Object.defineProperty(event, 'getCoalescedEvents', { value: () => samples });
    }
    let notCancelled = true;
    act(() => {
      notCancelled = target.dispatchEvent(event);
    });
    if (type === 'pointerdown' && !notCancelled) mouseSuppressed = true;
    // Focus moves as mousedown's default: not when the press was cancelled
    // (its mouse events, and their focus change, don't happen), as in Chrome
    let focusAllowed = type === 'pointerdown' && notCancelled;
    if (!mouseSuppressed && pointerType === 'mouse') {
      const mouseType = type.replace('pointer', 'mouse');
      act(() => {
        const mouseEvent = new MouseEvent(mouseType, { ...init, detail: o.clickCount ?? 1 });
        target.dispatchEvent(mouseEvent);
        // A cancelled mousedown keeps focus where it was
        if (mouseType === 'mousedown' && mouseEvent.defaultPrevented) focusAllowed = false;
      });
    }
    // A press focuses what it's on, as a browser's does: the nearest element
    // that takes focus, else nothing (the page)
    if (focusAllowed) {
      act(() => {
        const focusable = target.closest<HTMLElement>(
          '[tabindex], button, input, select, textarea, a[href]'
        );
        if (focusable) focusable.focus();
        else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
    }
    return notCancelled;
  };

  /** Where a pointer event goes: the element holding the pointer, else the one under it. */
  const targetFor = (o: PointerOptions) => {
    processPendingPointerCapture(POINTER_ID);
    return pointerCaptureTarget(POINTER_ID) ?? elementUnder(o.on);
  };

  const press = (point: Vector2, o: PointerOptions = {}) => {
    if (pressed) throw new Error('already pressed: release first');
    at = point;
    pressed = true;
    pointerType = o.pointerType ?? 'mouse';
    const button = o.button ?? 0;
    buttons = button === 1 ? 4 : button === 2 ? 2 : 1;
    mouseSuppressed = false;
    downTarget = targetFor(o);
    firePointer('pointerdown', downTarget, o, button);
  };

  const move = (point: Vector2, o: PointerOptions = {}) => {
    at = point;
    firePointer('pointermove', targetFor(o), o, -1);
  };

  const release = (point?: Vector2, o: PointerOptions = {}) => {
    if (!pressed) throw new Error('not pressed');
    if (point) at = point;
    const target = targetFor(o);
    const button = o.button ?? (buttons === 4 ? 1 : buttons === 2 ? 2 : 0);
    buttons = 0;
    pressed = false;
    firePointer('pointerup', target, o, button);
    releasePointerAfterUp(POINTER_ID);
    // The click goes to the nearest element both the press and release were in
    let clickTarget: Element | null = target;
    while (clickTarget && downTarget && !clickTarget.contains(downTarget)) {
      clickTarget = clickTarget.parentElement;
    }
    const type = button === 0 ? 'click' : button === 2 ? 'contextmenu' : 'auxclick';
    if (clickTarget && type !== 'contextmenu') {
      act(() => {
        clickTarget?.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            ...toClient(at),
            ...mods(o),
            button,
            detail: o.clickCount ?? 1,
          })
        );
      });
    }
    mouseSuppressed = false;
    downTarget = null;
  };

  const cancelPointer = () => {
    if (!pressed) throw new Error('not pressed');
    const target = targetFor({});
    buttons = 0;
    pressed = false;
    act(() => {
      target.dispatchEvent(
        new PointerEvent('pointercancel', {
          bubbles: true,
          composed: true,
          ...toClient(at),
          pointerId: POINTER_ID,
          pointerType,
          isPrimary: true,
        })
      );
    });
    releasePointerAfterUp(POINTER_ID);
    mouseSuppressed = false;
    downTarget = null;
  };

  const drag = (from: Vector2, to: Vector2, o: PointerOptions & { steps?: number } = {}) => {
    const steps = Math.max(1, o.steps ?? 4);
    press(from, o);
    for (let i = 1; i <= steps; i++) {
      move(
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
        o
      );
    }
    release(to, o);
  };

  const click = (point: Vector2, o: PointerOptions = {}) => {
    press(point, o);
    release(point, o);
  };

  const doubleClick = (point: Vector2, o: PointerOptions = {}) => {
    click(point, { ...o, clickCount: 1 });
    click(point, { ...o, clickCount: 2 });
    act(() => {
      elementUnder(o.on).dispatchEvent(
        new MouseEvent('dblclick', {
          bubbles: true,
          cancelable: true,
          ...toClient(point),
          ...mods(o),
          detail: 2,
        })
      );
    });
  };

  const wheel = (point: Vector2, o: WheelOptions) => {
    at = point;
    act(() => {
      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          ...toClient(point),
          ...mods(o),
          deltaX: o.deltaX ?? 0,
          deltaY: o.deltaY ?? 0,
          deltaMode: o.deltaMode ?? 0,
        })
      );
    });
  };

  // --------------------------------------------------------------------------
  // Keys and focus
  // --------------------------------------------------------------------------

  const codeFor = (key: string) =>
    key === ' '
      ? 'Space'
      : /^[a-z]$/i.test(key)
        ? `Key${key.toUpperCase()}`
        : /^\d$/.test(key)
          ? `Digit${key}`
          : key;

  const fireKey = (type: 'keydown' | 'keyup', key: string, o: KeyOptions = {}) => {
    const target = o.target ?? document.activeElement ?? document.body;
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent(type, {
          bubbles: true,
          cancelable: true,
          key,
          code: o.code ?? codeFor(key),
          repeat: o.repeat ?? false,
          ...mods(o),
        })
      );
    });
  };

  const blur = () =>
    act(() => {
      window.dispatchEvent(new FocusEvent('blur'));
    });

  const letGoUnseen = () => {
    if (!pressed) throw new Error('not pressed');
    buttons = 0;
    pressed = false;
    mouseSuppressed = false;
    downTarget = null;
  };

  const harness: CanvasHarness = {
    sceneGraph,
    canvas,
    camera,
    toScreen,
    toWorld,
    toClient,
    view,
    press,
    move,
    release,
    cancelPointer,
    drag,
    click,
    doubleClick,
    wheel,
    keyDown: (key, o) => fireKey('keydown', key, o),
    keyUp: (key, o) => fireKey('keyup', key, o),
    key: (key, o) => {
      fireKey('keydown', key, o);
      fireKey('keyup', key, o);
    },
    blur,
    letGoUnseen,
    handle: (position) => screen.getByTestId(`handle-${position}`),
    get pressed() {
      return pressed;
    },
  };

  // A press left held isn't carried into the next test
  onTestFinished(() => {
    pressed = false;
    buttons = 0;
  });
  return harness;
}
