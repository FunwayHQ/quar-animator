/**
 * What the canvas's tool shows, kept outside React (T5.3, C22): readers hear
 * of a change only when something did change, and a component reading one
 * part is drawn again only for it.
 */

import { describe, it, expect, vi } from 'vitest';
import { Profiler } from 'react';
import { act, render } from '@testing-library/react';
import { createToolOverlay, useToolOverlay, type ToolOverlay } from './toolOverlay';

describe('createToolOverlay', () => {
  it('starts showing nothing', () => {
    expect(createToolOverlay().get()).toMatchObject({
      preview: null,
      cursor: 'default',
      marquee: null,
      smartGuides: [],
      penDrawing: false,
      penPath: [],
      pointsTool: false,
    });
  });

  it('tells its readers of a change, and not of one that changes nothing', () => {
    const overlay = createToolOverlay();
    const heard = vi.fn();
    const off = overlay.subscribe(heard);
    const marquee = { x: 0, y: 0, width: 10, height: 10 };

    overlay.set({ marquee });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(overlay.get().marquee).toBe(marquee);
    // The same values again, and an empty change
    overlay.set({ marquee, cursor: 'default' });
    overlay.set({});
    expect(heard).toHaveBeenCalledTimes(1);
    // A new state each change, the parts not changed kept
    const was = overlay.get();
    overlay.set({ cursor: 'move' });
    expect(overlay.get()).not.toBe(was);
    expect(overlay.get().marquee).toBe(marquee);
    expect(heard).toHaveBeenCalledTimes(2);

    off();
    overlay.set({ cursor: 'crosshair' });
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('useToolOverlay', () => {
  function Reader({ overlay, onDraw }: { overlay: ToolOverlay; onDraw: () => void }) {
    const cursor = useToolOverlay(overlay, (state) => state.cursor);
    return (
      <Profiler id="reader" onRender={onDraw}>
        <span data-testid="cursor">{cursor}</span>
      </Profiler>
    );
  }

  it('draws a component again for the part it reads, not for the rest', () => {
    const overlay = createToolOverlay();
    const onDraw = vi.fn();
    const view = render(<Reader overlay={overlay} onDraw={onDraw} />);
    expect(view.getByTestId('cursor').textContent).toBe('default');
    const draws = onDraw.mock.calls.length;

    act(() => overlay.set({ marquee: { x: 0, y: 0, width: 5, height: 5 } }));
    act(() => overlay.set({ penDrawing: true }));
    expect(onDraw.mock.calls.length).toBe(draws);

    act(() => overlay.set({ cursor: 'move' }));
    expect(view.getByTestId('cursor').textContent).toBe('move');
    expect(onDraw.mock.calls.length).toBe(draws + 1);
  });
});
