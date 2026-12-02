/**
 * Zoom to the selection and auto-pan, on the canvas (T6.24, C18): Shift+2
 * frames the selection from wherever the focus is (not while typing), and a
 * drag near the canvas's edge scrolls the view, the dragged layer staying
 * under the pointer, until the drag comes away, ends or is given up.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node, Vector2 } from '@quar/types';
import { act } from '../../test/utils';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { useEditorStore } from '../../stores/editorStore';

const rectangle = (id: string, at: Vector2): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: at, anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 100,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

let frames: FrameRequestCallback[] = [];
let clock = 1000;
let frameRequests: { mockRestore(): void } | null = null;

beforeEach(() => {
  frames = [];
  clock = 1000;
  frameRequests = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    snapToGrid: false,
    snapToGuides: false,
  });
});

afterEach(() => {
  frameRequests?.mockRestore();
});

/** Run the frames asked for, `n` times, 50 ms apart. */
function runFrames(n: number) {
  for (let i = 0; i < n; i++) {
    const next = frames.splice(0);
    clock += 50;
    act(() => {
      for (const callback of next) callback(clock);
    });
  }
}

function withRectangle(at: Vector2 = { x: 0, y: 0 }) {
  const h = renderCanvasHarness();
  act(() => {
    h.sceneGraph.addNode(rectangle('r', at));
    useEditorStore.setState({ selectedNodeIds: new Set(['r']) });
  });
  return h;
}

describe('Shift+2 zooms to the selection (T6.24)', () => {
  it('frames the selected layer, on the canvas or with the focus elsewhere', () => {
    const h = withRectangle({ x: 900, y: -700 });
    h.canvas.focus();
    h.key('@', { code: 'Digit2', shiftKey: true });
    expect(h.camera.position.x).toBeCloseTo(900);
    expect(h.camera.position.y).toBeCloseTo(-700);
    // 600 − 2·48 = 504 high for 100 units
    expect(h.camera.zoom).toBeCloseTo(5.04);

    h.view(1, { x: 0, y: 0 });
    const row = document.createElement('div');
    row.tabIndex = 0;
    document.body.append(row);
    row.focus();
    h.key('@', { code: 'Digit2', shiftKey: true });
    expect(h.camera.position.x).toBeCloseTo(900);
    row.remove();
  });

  it('types an @ in a text field, and does nothing with nothing selected', () => {
    const h = withRectangle({ x: 900, y: -700 });
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    h.key('@', { code: 'Digit2', shiftKey: true });
    expect(h.camera.position.x).toBeCloseTo(0);
    input.remove();

    act(() => useEditorStore.setState({ selectedNodeIds: new Set() }));
    h.canvas.focus();
    h.key('@', { code: 'Digit2', shiftKey: true });
    expect(h.camera.position.x).toBeCloseTo(0);
    expect(h.camera.zoom).toBe(1);
  });
});

describe('a drag near the edge scrolls the view (T6.24)', () => {
  /** World point at canvas pixels. */
  const at = (h: ReturnType<typeof renderCanvasHarness>, x: number, y: number) =>
    h.toWorld({ x, y });

  it('moving a layer to the right edge scrolls right, the layer kept under the pointer', () => {
    const h = withRectangle();
    // Off its middle, where its pivot is (T7.4): a press there drags the pivot
    h.press({ x: 20, y: 0 });
    h.move(at(h, 600, 300));
    h.move(at(h, 795, 300));
    runFrames(4);

    // The view went right; the pointer's world point with it, and the layer
    expect(h.camera.position.x).toBeGreaterThan(20);
    expect(h.camera.position.y).toBeCloseTo(0);
    const under = at(h, 795, 300);
    const moved = h.sceneGraph.getNode('r')!.transform.position;
    expect(moved.x).toBeCloseTo(under.x - 20, 0);
    expect(moved.y).toBeCloseTo(0, 0);

    // Released: no more scrolling
    h.release();
    const x = h.camera.position.x;
    runFrames(3);
    expect(h.camera.position.x).toBe(x);
  });

  it('past the edge, it scrolls faster', () => {
    const h = withRectangle();
    h.press({ x: 20, y: 0 });
    h.move(at(h, 790, 300));
    runFrames(3);
    const near = h.camera.position.x;
    h.move(at(h, 860, 300), { on: 'outside' });
    runFrames(3);
    expect(h.camera.position.x - near).toBeGreaterThan(near * 2);
    h.release();
  });

  it('stops when the drag is given up with Escape, the button still down', () => {
    const h = withRectangle();
    h.press({ x: 20, y: 0 });
    h.move(at(h, 795, 300));
    runFrames(2);
    h.key('Escape');
    const x = h.camera.position.x;
    runFrames(3);
    expect(h.camera.position.x).toBe(x);
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBe(0);
    h.release();
  });

  it('a press near the edge dragged inward scrolls nothing', () => {
    const h = withRectangle();
    const start = at(h, 785, 300);
    act(() => {
      const { transform } = h.sceneGraph.getNode('r')!;
      h.sceneGraph.updateNode('r', { transform: { ...transform, position: start } });
    });
    h.press(start);
    h.move(at(h, 700, 300));
    runFrames(3);
    expect(h.camera.position.x).toBe(0);
    h.release();
  });
});
