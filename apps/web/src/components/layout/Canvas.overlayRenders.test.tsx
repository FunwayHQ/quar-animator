/**
 * What a tool shows over the canvas redraws only itself (T5.3, C22): a
 * marquee drag, the Pen's line to the pointer and a shape being drawn don't
 * draw the whole canvas again for each move. Before, the marquee, the Pen's
 * path, the preview and the cursor were the canvas's own state, and each move
 * redrew it and everything on it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ShapeRenderer } from '@quar/core';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { act, screen } from '../../test/utils';
import { useEditorStore } from '../../stores/editorStore';

const counts = vi.hoisted(() => ({ canvas: 0 }));

// Called once each time the canvas is drawn: counts its draws
vi.mock('../../hooks/useToolShortcuts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useToolShortcuts')>();
  return {
    ...actual,
    useToolShortcuts: (...args: Parameters<typeof actual.useToolShortcuts>) => {
      counts.canvas++;
      return actual.useToolShortcuts(...args);
    },
  };
});

let frames: FrameRequestCallback[];

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    snapToGrid: false,
  });
  counts.canvas = 0;
  frames = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
});

/** The canvas's next frame, drawn if something shown changed. */
function nextFrame() {
  const callback = frames[frames.length - 1];
  frames = [];
  act(() => callback?.(performance.now()));
}

const draws = (during: () => void) => {
  const before = counts.canvas;
  during();
  return counts.canvas - before;
};

describe('what a tool shows redraws only itself (T5.3)', () => {
  it('a marquee drag draws its box, not the canvas, for each move', () => {
    const h = renderCanvasHarness();
    h.press({ x: -100, y: 100 });
    h.move({ x: -90, y: 90 });
    const marquee = () => document.querySelector('svg rect[stroke-dasharray="4 4"]');
    expect(marquee()).not.toBeNull();
    const width = () => Number(marquee()?.getAttribute('width'));
    const was = width();

    expect(
      draws(() => {
        for (let i = 2; i <= 10; i++) h.move({ x: -100 + i * 10, y: 100 - i * 10 });
      })
    ).toBe(0);
    expect(width()).toBeGreaterThan(was);

    h.release();
    expect(marquee()).toBeNull();
  });

  it('the Pen’s line to the pointer follows it without the canvas drawn again', () => {
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.move({ x: 100, y: 50 });
    const band = () => screen.getByTestId('pen-rubber-band').getAttribute('d');
    const was = band();

    expect(
      draws(() => {
        for (let i = 1; i <= 10; i++) h.move({ x: 100, y: 50 + i * 5 });
      })
    ).toBe(0);
    expect(band()).not.toBe(was);
  });

  it('a rectangle being drawn is drawn on the canvas as it grows, without the canvas component drawn again', () => {
    const h = renderCanvasHarness({ tool: 'rectangle' });
    const renderNode = vi.spyOn(ShapeRenderer.prototype, 'renderNode');
    h.press({ x: 0, y: 0 });
    h.move({ x: 10, y: -10 });
    nextFrame();

    const before = counts.canvas;
    for (let i = 2; i <= 10; i++) {
      h.move({ x: i * 10, y: -i * 10 });
      // The preview, as it is now, on the next frame
      renderNode.mockClear();
      nextFrame();
      const drawn = renderNode.mock.calls.map(([node]) => node);
      expect(drawn).toHaveLength(1);
      expect(drawn[0]).toMatchObject({ type: 'rectangle' });
      expect((drawn[0] as unknown as { width: number }).width).toBeCloseTo(i * 10);
    }
    expect(counts.canvas - before).toBe(0);

    h.release();
    expect(h.sceneGraph.getRootNodes()).toHaveLength(1);
    renderNode.mockRestore();
  });

  it('the hover outline goes from layer to layer without the canvas drawn again (T6.3)', () => {
    const h = renderCanvasHarness({ tool: 'selection' });
    const square = (id: string, x: number) =>
      ({
        id,
        name: id,
        type: 'rectangle',
        parent: null,
        children: [],
        transform: {
          position: { x, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0.5, y: 0.5 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 40,
        height: 40,
        cornerRadius: [0, 0, 0, 0],
        fills: [],
        strokes: [],
      }) as never;
    act(() => {
      h.sceneGraph.addNode(square('a', 0));
      h.sceneGraph.addNode(square('b', 100));
    });
    h.move({ x: 300, y: 300 });
    const outlined = () => screen.queryByTestId('hover-outline')?.querySelector('rect');
    expect(
      draws(() => {
        h.move({ x: 0, y: 0 });
        expect(outlined()).toBeTruthy();
        const first = outlined()?.getAttribute('x');
        h.move({ x: 100, y: 0 });
        expect(outlined()?.getAttribute('x')).not.toBe(first);
        h.move({ x: 300, y: 300 });
        expect(outlined()).toBeFalsy();
      })
    ).toBe(0);
  });

  it('a cursor that changes over a handle is set on the canvas, which isn’t drawn again', () => {
    const h = renderCanvasHarness({ tool: 'selection' });
    h.sceneGraph.addNode({
      id: 'a',
      name: 'a',
      type: 'rectangle',
      parent: null,
      children: [],
      transform: {
        position: { x: 0, y: 0 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        anchor: { x: 0.5, y: 0.5 },
        skew: { x: 0, y: 0 },
      },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: 100,
      height: 100,
      cornerRadius: [0, 0, 0, 0],
      fills: [],
      strokes: [],
    } as never);
    h.click({ x: 0, y: 0 });
    h.move({ x: 200, y: 200 });
    const cursor = h.canvas.style.cursor;
    expect(
      draws(() => {
        // Onto the bottom-right corner's handle
        h.move({ x: 49, y: -49 });
        h.move({ x: 50, y: -50 });
      })
    ).toBe(0);
    expect(h.canvas.style.cursor).not.toBe(cursor);
  });
});
