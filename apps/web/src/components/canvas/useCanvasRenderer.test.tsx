/**
 * The canvas's drawing in a hook of its own (T5.2, C21): WebGL, the camera,
 * the renderers and the frame loop that draws when something shown changed,
 * out of Canvas.tsx's 450-line mount effect. Canvas.webgl.test.tsx still
 * checks the messages over the canvas through the canvas itself.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  Camera,
  SceneGraph,
  ShapeRenderer,
  WebGLRenderer,
  createDefaultTransform,
} from '@quar/core';
import type { Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { useCanvasRenderer, type CanvasRendererOptions } from './useCanvasRenderer';

const rectangle = (id: string): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 10,
    height: 10,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  }) as unknown as Node;

let sceneGraph: SceneGraph;
let canvas: HTMLCanvasElement;
let container: HTMLDivElement;
let frames: FrameRequestCallback[];
let clock: number;
const spies: { mockRestore(): void }[] = [];
const realGetContext = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  container = document.createElement('div');
  canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  frames = [];
  clock = 0;
  spies.push(
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    }),
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  );
});

afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore());
  HTMLCanvasElement.prototype.getContext = realGetContext;
  container.remove();
  vi.useRealTimers();
});

function mount(extra: Partial<CanvasRendererOptions> = {}) {
  return renderHook(() =>
    useCanvasRenderer({
      canvasRef: { current: canvas },
      containerRef: { current: container },
      sceneGraph,
      selectedNodeIds: new Set(),
      getPreviewNode: () => null,
      getToolManager: () => null,
      ...extra,
    })
  );
}

/** The next animation frame, a few ms after the last (inside the 1 s backstop). */
function nextFrame() {
  clock += 16;
  const callback = frames[frames.length - 1];
  act(() => callback?.(clock));
}

function spyOn<T extends object, K extends keyof T>(target: T, method: K) {
  const spy = vi.spyOn(target, method as never);
  spies.push(spy);
  return spy;
}

describe('useCanvasRenderer', () => {
  it('makes the camera and the renderers on mount', () => {
    const { result } = mount();
    expect(result.current.cameraReady).toBe(true);
    expect(result.current.cameraRef.current).toBeInstanceOf(Camera);
    expect(result.current.shapeRendererRef.current).toBeInstanceOf(ShapeRenderer);
    expect(result.current.zoomPercent).toBe(100);
    expect(result.current.canvasProblem).toBeNull();
    expect(frames).toHaveLength(1);
  });

  it('draws when something shown changes, not on every frame', () => {
    sceneGraph.addNode(rectangle('a'));
    const { result } = mount();
    const render = spyOn(result.current.shapeRendererRef.current!, 'render');

    nextFrame();
    expect(render).toHaveBeenCalledTimes(1);
    // Nothing changed: the next frames are asked for, not drawn
    nextFrame();
    nextFrame();
    expect(render).toHaveBeenCalledTimes(1);
    expect(frames.length).toBeGreaterThan(3);

    // The scene, the editor's state and the camera each draw the next frame
    act(() => sceneGraph.updateNode('a', { opacity: 0.5 }));
    nextFrame();
    expect(render).toHaveBeenCalledTimes(2);
    act(() => useEditorStore.getState().setSelection(['a']));
    nextFrame();
    expect(render).toHaveBeenCalledTimes(3);
    act(() => (result.current.cameraRef.current!.zoom = 2));
    nextFrame();
    expect(render).toHaveBeenCalledTimes(4);
    // And whatever the canvas says changed (a new preview)
    act(() => result.current.invalidate());
    nextFrame();
    expect(render).toHaveBeenCalledTimes(5);
  });

  it('counts the camera’s moves and says its zoom', () => {
    const { result } = mount();
    const before = result.current.cameraVersion;
    act(() => {
      result.current.cameraRef.current!.zoom = 2.5;
    });
    expect(result.current.zoomPercent).toBe(250);
    expect(result.current.cameraVersion).toBeGreaterThan(before);
  });

  it('draws the tool’s preview over the scene, asked as each frame is drawn', () => {
    let preview: Node | null = null;
    const { result } = mount({ getPreviewNode: () => preview });
    const renderNode = spyOn(result.current.shapeRendererRef.current!, 'renderNode');
    nextFrame();
    expect(renderNode).not.toHaveBeenCalled();

    preview = rectangle('preview');
    act(() => result.current.invalidate());
    nextFrame();
    expect(renderNode).toHaveBeenCalledWith(preview, expect.anything());
  });

  it('draws the selection it was last given as selected', () => {
    sceneGraph.addNode(rectangle('a'));
    const { result, rerender } = renderHook(
      ({ selected }: { selected: Set<string> }) =>
        useCanvasRenderer({
          canvasRef: { current: canvas },
          containerRef: { current: container },
          sceneGraph,
          selectedNodeIds: selected,
          getPreviewNode: () => null,
          getToolManager: () => null,
        }),
      { initialProps: { selected: new Set<string>() } }
    );
    const render = spyOn(result.current.shapeRendererRef.current!, 'render');
    const picked = new Set(['a']);
    rerender({ selected: picked });
    act(() => result.current.invalidate());
    nextFrame();
    expect(render).toHaveBeenLastCalledWith(sceneGraph, expect.anything(), picked, null, undefined);
  });

  it('frees a removed layer’s geometry, and empties its caches when the scene is replaced', () => {
    sceneGraph.addNode(rectangle('a'));
    const { result } = mount();
    const shapes = result.current.shapeRendererRef.current!;
    const invalidateCache = spyOn(shapes, 'invalidateCache');
    const clearCache = spyOn(shapes, 'clearCache');
    const clearTextures = spyOn(shapes, 'clearTextures');

    act(() => sceneGraph.removeNode('a'));
    expect(invalidateCache).toHaveBeenCalledWith('a');

    act(() => sceneGraph.fromJSON({ nodes: [rectangle('b')], rootNodeIds: ['b'] }));
    expect(clearCache).toHaveBeenCalled();
    expect(clearTextures).toHaveBeenCalled();
  });

  it('frees a picture’s texture only when no other layer shows it', () => {
    const picture = (id: string) =>
      ({ ...rectangle(id), type: 'image', src: 'data:image/png;base64,AA' }) as unknown as Node;
    sceneGraph.addNode(picture('one'));
    sceneGraph.addNode(picture('two'));
    const { result } = mount();
    const disposeTexture = spyOn(result.current.shapeRendererRef.current!, 'disposeTexture');

    act(() => sceneGraph.removeNode('one'));
    expect(disposeTexture).not.toHaveBeenCalled();
    act(() => sceneGraph.removeNode('two'));
    expect(disposeTexture).toHaveBeenCalledWith('data:image/png;base64,AA');
  });

  it('says so when the browser has no WebGL 2', () => {
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (type === 'webgl2') return null;
      return (realGetContext as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
    const logged = spyOn(console, 'error').mockImplementation(() => {});

    const { result } = mount();
    expect(result.current.canvasProblem).toBe('no-webgl2');
    expect(result.current.cameraReady).toBe(false);
    expect(frames).toHaveLength(0);
    logged.mockRestore();
  });

  it('rebuilds its renderers when lost graphics come back, and says so when they don’t', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { result } = mount();
    const first = result.current.shapeRendererRef.current;

    act(() => {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    act(() => {
      canvas.dispatchEvent(new Event('webglcontextrestored'));
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.canvasProblem).toBeNull();
    expect(result.current.shapeRendererRef.current).toBeInstanceOf(ShapeRenderer);
    expect(result.current.shapeRendererRef.current).not.toBe(first);

    act(() => {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.canvasProblem).toBe('context-lost');
  });

  it('asks the tool manager only as frames are drawn (the tools come after it)', () => {
    const getToolManager = vi.fn(() => null);
    useEditorStore.setState({ activeTool: 'weight-paint', weightPaintBoneId: 'bone' });
    mount({ getToolManager });
    expect(getToolManager).not.toHaveBeenCalled();
    nextFrame();
    expect(getToolManager).toHaveBeenCalled();
  });

  it('stops drawing and lets go of WebGL when the canvas goes', () => {
    const dispose = spyOn(WebGLRenderer.prototype, 'dispose');
    const { unmount } = mount();
    unmount();
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
  });
});
