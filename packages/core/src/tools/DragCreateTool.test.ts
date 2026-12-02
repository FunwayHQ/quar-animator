/**
 * Drawing a shape by dragging it out (T2.7): how small a drag draws nothing
 * is counted in screen pixels (D9), so a pointer's jitter at 25% draws no
 * shape, and a shape under one unit can be drawn at 800%.
 */

import { describe, it, expect } from 'vitest';
import type { ToolType } from '@quar/types';
import { managerHarness } from '../test/toolHarness';

const shapeTools: ToolType[] = ['rectangle', 'ellipse', 'polygon', 'star', 'artboard'];

/** The shape tool `tool`, at a zoom, dragged `px` screen pixels each way. */
function dragOnScreen(tool: ToolType, zoom: number, px: number) {
  const h = managerHarness();
  h.view(zoom);
  h.manager.setActiveTool(tool);
  const from = h.toWorld({ x: 400, y: 300 });
  const to = h.toWorld({ x: 400 + px, y: 300 + px });
  h.drag(from, to);
  return h;
}

describe('the smallest drag that draws, on screen (D9)', () => {
  it.each(shapeTools)('%s: 2 px of jitter at 25%% draws nothing, and the tool stays', (tool) => {
    const h = dragOnScreen(tool, 0.25, 2);
    expect(h.sceneGraph.getRootNodes()).toEqual([]);
    expect(h.manager.getActiveToolType()).toBe(tool);
  });

  it.each(shapeTools)('%s: 6 px at 800%% draws a shape under one unit', (tool) => {
    const h = dragOnScreen(tool, 8, 6);
    const drawn = h.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    expect(h.manager.getActiveToolType()).toBe('selection');
  });

  it.each(shapeTools)('%s: 3 px at 100%% draws', (tool) => {
    expect(dragOnScreen(tool, 1, 3).sceneGraph.getRootNodes()).toHaveLength(1);
  });
});

describe('the Star tool', () => {
  it('says it is the Star tool, and draws stars', () => {
    const h = managerHarness();
    expect(h.manager.getTool('star')?.type).toBe('star');
    expect(h.manager.getTool('polygon')?.type).toBe('polygon');
    h.manager.setActiveTool('star');
    h.drag({ x: 0, y: 0 }, { x: 100, y: 100 });
    const [star] = h.sceneGraph.getRootNodes();
    expect(star).toMatchObject({ type: 'polygon', name: 'Star' });
    expect((star as { innerRadius?: number }).innerRadius).toBeGreaterThan(0);
  });
});

describe('Shift and Alt act as they go down or up, the pointer still (D15)', () => {
  const preview = (h: ReturnType<typeof managerHarness>) =>
    h.manager.getPreviewNode() as {
      width: number;
      height: number;
      transform: { position: { x: number; y: number } };
    };

  it('makes the box a square while Shift is down, and lets it go again', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    expect(preview(h)).toMatchObject({ width: 100, height: 50 });
    h.keyDown('Shift', { shiftKey: true });
    expect(preview(h).width).toBe(preview(h).height);
    h.keyUp('Shift');
    expect(preview(h)).toMatchObject({ width: 100, height: 50 });
  });

  it('draws from the middle while Alt is down', () => {
    const h = managerHarness();
    h.manager.setActiveTool('ellipse');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    expect(preview(h).transform.position).toEqual({ x: 50, y: 25 });
    h.keyDown('Alt', { altKey: true });
    expect(preview(h).transform.position).toEqual({ x: 0, y: 0 });
    h.keyUp('Alt');
    expect(preview(h).transform.position).toEqual({ x: 50, y: 25 });
  });

  it('draws what the keys say at the release', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    h.keyDown('Shift', { shiftKey: true });
    h.release(undefined, { shiftKey: true });
    const [drawn] = h.sceneGraph.getRootNodes() as unknown as { width: number; height: number }[];
    expect(drawn!.width).toBe(drawn!.height);
  });
});
