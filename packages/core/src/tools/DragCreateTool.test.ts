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
