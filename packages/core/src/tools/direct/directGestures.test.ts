/**
 * Direct Selection's drags (T2.6): each layer is written once per move,
 * however many of its points are picked (P17), and a drag left mid-way (the
 * tool switched away) goes back as Escape would have it.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Node, PathNode, PathPoint } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import { managerHarness } from '../../test/toolHarness';
import { mockDefaultStroke } from '../../test/setup';

/** An open zigzag path of `count` corner points, 10 apart, starting at x0. */
function zigzag(id: string, count: number, x0 = 0, y = 0): PathNode {
  const points: PathPoint[] = Array.from({ length: count }, (_, i) => ({
    position: { x: x0 + i * 10, y: y + (i % 2) * 10 },
    type: 'corner',
  }));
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
    points,
    closed: false,
    fills: [],
    strokes: [mockDefaultStroke],
  } as PathNode;
}

/** Direct Selection on these paths, all their points picked (Ctrl+A). */
function allPicked(...paths: PathNode[]) {
  const revertChange = vi.fn();
  const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
  for (const path of paths) {
    h.sceneGraph.addNode(path);
    h.selected.add(path.id);
  }
  h.manager.setActiveTool('direct-selection');
  h.key('a', { ctrlKey: true });
  return { h, revertChange };
}

/** How many times each node is written while `act` runs. */
function writesDuring(h: ReturnType<typeof allPicked>['h'], act: () => void): Map<string, number> {
  const writes = new Map<string, number>();
  const update = h.sceneGraph.updateNode.bind(h.sceneGraph);
  const spy = vi.spyOn(h.sceneGraph, 'updateNode').mockImplementation((id, changes) => {
    writes.set(id, (writes.get(id) ?? 0) + 1);
    return update(id, changes as Partial<Node>);
  });
  act();
  spy.mockRestore();
  return writes;
}

describe('a point drag writes each layer once per move (P17)', () => {
  it('moves 200 picked points with one write of their path', () => {
    const { h } = allPicked(zigzag('p', 200));
    h.press({ x: 0, y: 0 });
    h.move({ x: 5, y: 0 });

    const writes = writesDuring(h, () => h.move({ x: 20, y: 7 }));

    expect(writes).toEqual(new Map([['p', 1]]));
    const points = (h.sceneGraph.getNode('p') as PathNode).points;
    expect(points[0]!.position).toEqual({ x: 20, y: 7 });
    expect(points[199]!.position).toEqual({ x: 1990 + 20, y: 10 + 7 });
    h.release({ x: 20, y: 7 });
  });

  it('writes two paths once each', () => {
    const { h } = allPicked(zigzag('a', 100), zigzag('b', 100, 0, -500));
    h.press({ x: 0, y: 0 });
    const writes = writesDuring(h, () => h.move({ x: 0, y: 30 }));
    expect(writes).toEqual(
      new Map([
        ['a', 1],
        ['b', 1],
      ])
    );
    h.release({ x: 0, y: 30 });
  });
});

describe('a drag the tool is switched away from', () => {
  it('puts the points back, its undo step dropped', () => {
    const { h, revertChange } = allPicked(zigzag('p', 5));
    const before = structuredClone((h.sceneGraph.getNode('p') as PathNode).points);
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 30 });
    expect(h.manager.isBusy()).toBe(true);

    h.manager.setActiveTool('selection');

    expect((h.sceneGraph.getNode('p') as PathNode).points).toEqual(before);
    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(h.manager.getTool('direct-selection')?.isBusy()).toBe(false);
  });
});
