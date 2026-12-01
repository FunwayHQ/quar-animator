/**
 * The canvas harness drives the real canvas as a browser would (T2.0).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node, Vector2 } from '@quar/types';
import { renderCanvasHarness } from './canvasHarness';
import { useEditorStore } from '../stores/editorStore';

const rectangle = (id: string, x: number, y: number, width: number, height: number): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y }, anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width,
    height,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

const expectNear = (actual: Vector2, expected: Vector2) => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
};

const expectSize = (node: Node | undefined, width: number, height: number) => {
  expect(node?.type).toBe('rectangle');
  const box = node as Node & { width: number; height: number };
  expect(box.width).toBeCloseTo(width, 6);
  expect(box.height).toBeCloseTo(height, 6);
};

beforeEach(() => {
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    enteredGroupId: null,
    snapToGrid: false,
  });
});

describe('the canvas harness', () => {
  it('maps world points to the window as the canvas does, at its zoom', () => {
    const h = renderCanvasHarness({ zoom: 2, left: 240, top: 80 });

    // World (0, 0) in the middle of an 800 × 600 view; Y up
    expect(h.toScreen({ x: 0, y: 0 })).toEqual({ x: 400, y: 300 });
    expect(h.toScreen({ x: 100, y: 50 })).toEqual({ x: 600, y: 200 });
    expect(h.toClient({ x: 100, y: 50 })).toEqual({ clientX: 840, clientY: 280 });
    expectNear(h.toWorld({ x: 600, y: 200 }), { x: 100, y: 50 });
  });

  it.each([0.25, 1, 8])('draws a rectangle where a drag goes in the world, at %s×', (zoom) => {
    const h = renderCanvasHarness({ zoom, tool: 'rectangle' });
    h.drag({ x: 0, y: 0 }, { x: 40, y: -20 });

    const [drawn] = h.sceneGraph.getRootNodes();
    expectSize(drawn, 40, 20);
    expectNear(drawn!.transform.position, { x: 20, y: -10 });
  });

  it('moves the layer a drag starts on, and the drag ends when released outside the canvas', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));

    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 10 }, { on: 'outside' });
    h.release({ x: 30, y: 10 }, { on: 'outside' });
    h.move({ x: 90, y: 90 });

    expectNear(h.sceneGraph.getNode('r')!.transform.position, { x: 30, y: 10 });
    expect(h.pressed).toBe(false);
  });

  it('presses a handle on the handle, with no mouse events after its cancelled pointerdown', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.click({ x: 0, y: 0 });
    expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['r']));
    let mouseDowns = 0;
    document.addEventListener('mousedown', () => mouseDowns++);

    const corner = h.handle('bottom-right');
    h.press({ x: 50, y: -50 }, { on: corner });
    h.move({ x: 70, y: -70 }, { on: corner });
    h.release({ x: 70, y: -70 }, { on: corner });

    expect(mouseDowns).toBe(0);
    expectSize(h.sceneGraph.getNode('r'), 120, 120);
  });

  it('sends a captured pointer’s events to the element holding it, until the release', () => {
    const h = renderCanvasHarness();
    const seen: string[] = [];
    h.canvas.addEventListener('pointerdown', (e) => h.canvas.setPointerCapture(e.pointerId));
    for (const type of ['gotpointercapture', 'pointermove', 'lostpointercapture']) {
      h.canvas.addEventListener(type, () => seen.push(type));
    }

    h.press({ x: 0, y: 0 });
    h.move({ x: 500, y: 0 }, { on: 'outside' });
    expect(h.canvas.hasPointerCapture(1)).toBe(true);
    h.release({ x: 500, y: 0 }, { on: 'outside' });
    h.move({ x: 600, y: 0 }, { on: 'outside' });

    expect(seen).toEqual(['gotpointercapture', 'pointermove', 'lostpointercapture']);
    expect(h.canvas.hasPointerCapture(1)).toBe(false);
  });

  it('ends a press the browser takes away with pointercancel', () => {
    const h = renderCanvasHarness();
    const seen: string[] = [];
    for (const type of ['pointercancel', 'pointerup', 'mouseup']) {
      h.canvas.addEventListener(type, () => seen.push(type));
    }
    h.press({ x: 0, y: 0 }, { pointerType: 'pen', pressure: 0.8 });
    h.cancelPointer();

    expect(seen).toEqual(['pointercancel']);
    expect(h.pressed).toBe(false);
  });

  it('gives a pen its pressure and a mouse 0.5, and both 0 once released', () => {
    const h = renderCanvasHarness();
    const pressures: number[] = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      h.canvas.addEventListener(type, (e) => pressures.push((e as PointerEvent).pressure));
    }
    h.drag({ x: 0, y: 0 }, { x: 10, y: 0 }, { pointerType: 'pen', pressure: 0.25, steps: 1 });
    h.drag({ x: 0, y: 0 }, { x: 10, y: 0 }, { steps: 1 });

    expect(pressures).toEqual([0.25, 0.25, 0, 0.5, 0.5, 0]);
  });

  it('zooms with a pinch about the point under the pointer', () => {
    const h = renderCanvasHarness();
    const point = { x: 120, y: 80 };
    const before = h.toScreen(point);

    h.wheel(point, { deltaY: -50, ctrlKey: true });

    expect(h.camera.zoom).toBeGreaterThan(1);
    expect(h.toScreen(point).x).toBeCloseTo(before.x, 6);
    expect(h.toScreen(point).y).toBeCloseTo(before.y, 6);
  });

  it('focuses the canvas on a press, as a browser does, and the page on one outside', () => {
    const h = renderCanvasHarness();
    h.click({ x: 0, y: 0 });
    expect(document.activeElement).toBe(h.canvas);
    h.click({ x: 0, y: 0 }, { on: 'outside' });
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps focus where it is on a press whose pointerdown is cancelled (a handle)', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.click({ x: 0, y: 0 });
    h.click({ x: 50, y: -50 }, { on: h.handle('bottom-right') });
    expect(document.activeElement).toBe(h.canvas);
  });

  it('sends keys to the focused element: an arrow nudges the selection', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.click({ x: 0, y: 0 });

    h.key('ArrowRight');
    h.key('ArrowUp', { shiftKey: true });

    expectNear(h.sceneGraph.getNode('r')!.transform.position, { x: 1, y: 10 });
  });
});
