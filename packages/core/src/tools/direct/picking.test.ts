/**
 * Picking in Direct Selection as in Figma (T6.22, P15):
 * - a click on one of several picked points narrows the pick to it (a
 *   drag of it still moves them all);
 * - only the selected layers' points, handles and segments can be taken
 *   hold of (the others aren't drawn); a click on another layer selects it;
 * - what a press would take lights up: the point or handle under the
 *   pointer, else an unselected layer's outline.
 */

import { describe, it, expect, vi } from 'vitest';
import type { PathNode, PathPoint } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import { managerHarness } from '../../test/toolHarness';

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function path(id: string, y: number): PathNode {
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points: [corner(0, y), corner(100, y), corner(200, y)],
    closed: false,
    fills: [],
    strokes: [],
  } as PathNode;
}

function setup() {
  const setHoveredLayer = vi.fn();
  const h = managerHarness({ setHoveredLayer, onTransformStart: vi.fn() });
  h.sceneGraph.addNode(path('a', 0));
  h.sceneGraph.addNode(path('b', 200));
  h.selected.add('a');
  h.manager.setActiveTool('direct-selection');
  const tool = h.manager.getActiveTool() as unknown as {
    getSelectedPoints(): Array<{ nodeId: string; pointIndex: number }>;
    getHoverTarget(): { type: string; nodeId: string; pointIndex?: number } | null;
  };
  return { h, tool, setHoveredLayer };
}

const xs = (h: ReturnType<typeof managerHarness>, id: string) =>
  (h.sceneGraph.getNode(id) as PathNode).points.map((p) => p.position.x);

describe('Figma-like picking in Direct Selection (T6.22)', () => {
  it('a click on one of several picked points narrows the pick to it', () => {
    const { h, tool } = setup();
    h.key('a', { ctrlKey: true });
    expect(tool.getSelectedPoints()).toHaveLength(3);
    h.click({ x: 100, y: 0 });
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'a', pointIndex: 1 }]);
  });

  it('a drag of one of several picked points still moves them all, all still picked', () => {
    const { h, tool } = setup();
    h.key('a', { ctrlKey: true });
    h.drag({ x: 100, y: 0 }, { x: 130, y: 0 });
    expect(xs(h, 'a')).toEqual([30, 130, 230]);
    expect(tool.getSelectedPoints()).toHaveLength(3);
  });

  it('an unselected layer’s points can’t be taken hold of: a drag there draws a box, moving nothing', () => {
    const { h, tool } = setup();
    h.drag({ x: 100, y: 200 }, { x: 140, y: 230 });
    expect(xs(h, 'b')).toEqual([0, 100, 200]);
    expect((h.sceneGraph.getNode('b') as PathNode).points[1]!.position.y).toBe(200);
    // The box picks the points inside it, as any marquee does
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'b', pointIndex: 1 }]);
  });

  it('a click on an unselected layer selects it, so its points show', () => {
    const { h, tool } = setup();
    h.click({ x: 100, y: 200 });
    expect([...h.selected]).toEqual(['b']);
    expect(tool.getSelectedPoints()).toEqual([]);
    // Now its points can be picked
    h.click({ x: 100, y: 200 });
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'b', pointIndex: 1 }]);
  });

  it('lights up the point under the pointer, on selected layers only', () => {
    const { h, tool } = setup();
    h.move({ x: 102, y: 1 });
    expect(tool.getHoverTarget()).toEqual({ type: 'point', nodeId: 'a', pointIndex: 1 });
    h.move({ x: 100, y: 200 });
    expect(tool.getHoverTarget()).toBeNull();
    h.move({ x: 500, y: 500 });
    expect(tool.getHoverTarget()).toBeNull();
  });

  it('outlines the unselected layer a click would select, and nothing over a selected one', () => {
    const { h, setHoveredLayer } = setup();
    h.move({ x: 60, y: 200 });
    expect(setHoveredLayer).toHaveBeenLastCalledWith('b');
    h.move({ x: 60, y: 0 });
    expect(setHoveredLayer).toHaveBeenLastCalledWith(null);
    h.move({ x: 60, y: 200 });
    h.press({ x: 60, y: 200 });
    expect(setHoveredLayer).toHaveBeenLastCalledWith(null);
  });
});
