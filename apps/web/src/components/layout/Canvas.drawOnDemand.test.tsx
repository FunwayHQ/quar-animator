/**
 * The canvas draws on demand (T4.6, C24): a still scene isn't drawn again on
 * every animation frame, and it is drawn once something it shows changes —
 * the scene, the camera, the store, a press — or while a frame couldn't show
 * everything yet (a picture loading).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ShapeRenderer, createDefaultTransform } from '@quar/core';
import type { IKChain, Node } from '@quar/types';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { act } from '../../test/utils';
import { useEditorStore } from '../../stores/editorStore';

const rectangle = (id: string, x: number): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y: 0 }, anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 40,
    height: 40,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

const bone = (id: string, parent: string | null, x: number): Node =>
  ({
    ...rectangle(id, x),
    type: 'bone',
    parent,
    length: 50,
    boneColor: '#ff0000',
  }) as unknown as Node;

let frames: FrameRequestCallback[] = [];
let clock = 0;
let frameRequests: { mockRestore(): void } | null = null;

beforeEach(() => {
  frames = [];
  clock = 0;
  frameRequests = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  useEditorStore.getState().resetProject();
});

afterEach(() => {
  // Only this file's own: the test setup's mocks (WebGL) stay
  frameRequests?.mockRestore();
});

/** Run `n` animation frames, 16 ms apart; how many times the scene was drawn. */
function runFrames(n: number): number {
  const render = vi.spyOn(ShapeRenderer.prototype, 'render');
  for (let i = 0; i < n; i++) {
    const next = frames[frames.length - 1];
    if (!next) break;
    clock += 16;
    act(() => next(clock));
  }
  const drawn = render.mock.calls.length;
  render.mockRestore();
  return drawn;
}

function stillCanvas() {
  const h = renderCanvasHarness();
  act(() => {
    h.sceneGraph.addNode(rectangle('a', 0));
    h.sceneGraph.addNode(rectangle('b', 100));
  });
  // Settle: the first frames draw what's there
  runFrames(5);
  return h;
}

describe('Canvas draws on demand (T4.6)', () => {
  it('doesn’t draw a still scene again on every frame', () => {
    stillCanvas();
    expect(runFrames(20)).toBe(0);
  });

  it('draws once when the scene changes, then rests', () => {
    const h = stillCanvas();
    act(() => h.sceneGraph.updateNode('a', { opacity: 0.5 }));
    expect(runFrames(10)).toBe(1);
  });

  it('draws when the camera moves', () => {
    const h = stillCanvas();
    h.view(2, { x: 30, y: 0 });
    expect(runFrames(10)).toBe(1);
  });

  it('draws when the store changes (a selection)', () => {
    stillCanvas();
    act(() => useEditorStore.getState().setSelection(['b']));
    expect(runFrames(10)).toBe(1);
  });

  it('draws for a press on the canvas (tools draw what they hold)', () => {
    const h = stillCanvas();
    h.move({ x: 300, y: 300 });
    expect(runFrames(10)).toBeGreaterThanOrEqual(1);
    expect(runFrames(10)).toBe(0);
  });

  it('keeps drawing while a picture is still loading', () => {
    const h = stillCanvas();
    act(() =>
      h.sceneGraph.addNode({
        ...rectangle('picture', 200),
        type: 'image',
        // Never loads here: no image decoding in the test's DOM
        src: 'data:image/png;base64,iVBORw0KGgo=',
        width: 40,
        height: 40,
      } as unknown as Node)
    );
    expect(runFrames(10)).toBe(10);
  });

  it('doesn’t draw on every frame with an IK chain, though IK poses the bones in each frame drawn', () => {
    const h = renderCanvasHarness();
    act(() => {
      h.sceneGraph.addNode(bone('root', null, 0));
      h.sceneGraph.addNode(bone('tip', 'root', 50), 'root');
      h.sceneGraph.addNode({ ...rectangle('target', 120), type: 'ik-target' } as unknown as Node);
      const chain: IKChain = {
        id: 'chain',
        name: 'Arm',
        rootBoneId: 'root',
        endEffectorBoneId: 'tip',
        targetNodeId: 'target',
        maxIterations: 10,
        tolerance: 0.01,
        enabled: true,
      };
      useEditorStore.setState({ ikChains: [chain] });
    });
    runFrames(5);
    expect(runFrames(20)).toBe(0);
  });
});
