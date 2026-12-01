/**
 * A drag makes its undo step on its first real change, not on press (T2.2):
 * a click on a handle, the rotate zone or a point leaves the history alone,
 * and Escape after a change asks the app to drop the step it made.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Node, PathNode } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { managerHarness } from '../test/toolHarness';

function rectangle(id: string): Node {
  return {
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 100,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  } as Node;
}

/** A path whose first point has a handle going out to (40, 30). */
function curve(id: string): PathNode {
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0, y: 0 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points: [
      { position: { x: 0, y: 0 }, handleIn: null, handleOut: { x: 40, y: 30 }, type: 'corner' },
      { position: { x: 100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
    ],
    closed: false,
    fills: [],
    strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, width: 2, opacity: 1, visible: true } as never],
  };
}

function history() {
  const onTransformStart = vi.fn();
  const revertChange = vi.fn();
  const h = managerHarness({ onTransformStart, revertChange });
  return { h, onTransformStart, revertChange };
}

describe('the Selection tool', () => {
  const corner = { x: 50, y: -50 };
  const rotateZone = { x: 60, y: -60 };

  it.each([
    ['a resize handle', corner],
    ['the rotate zone', rotateZone],
  ])('makes no undo step for a click on %s', (_what, at) => {
    const { h, onTransformStart } = history();
    h.sceneGraph.addNode(rectangle('r'));
    h.selected.add('r');

    h.click(at);

    expect(onTransformStart).not.toHaveBeenCalled();
  });

  it.each([
    ['a resize', corner, { x: 80, y: -80 }],
    ['a turn', rotateZone, { x: 0, y: -90 }],
    ['a move', { x: 0, y: 0 }, { x: 30, y: 20 }],
  ])('makes one step for %s, and has it dropped when Escape cancels it', (_what, from, to) => {
    const { h, onTransformStart, revertChange } = history();
    h.sceneGraph.addNode(rectangle('r'));
    h.selected.add('r');
    const before = JSON.stringify(h.sceneGraph.getNode('r'));

    h.press(from);
    h.move({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    h.move(to);
    expect(onTransformStart).toHaveBeenCalledTimes(1);

    h.key('Escape');
    h.release();

    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.sceneGraph.getNode('r'))).toBe(before);
  });

  it('asks nothing of the history for a box select cancelled', () => {
    const { h, onTransformStart, revertChange } = history();
    h.sceneGraph.addNode(rectangle('r'));
    h.press({ x: -300, y: 300 });
    h.move({ x: 300, y: -300 });
    h.key('Escape');
    h.release();
    expect(onTransformStart).not.toHaveBeenCalled();
    expect(revertChange).not.toHaveBeenCalled();
  });
});

describe('Direct Selection', () => {
  it('makes no undo step for a click on a point, or on its handle', () => {
    const { h, onTransformStart } = history();
    h.sceneGraph.addNode(curve('c'));
    h.selected.add('c');
    h.manager.setActiveTool('direct-selection');

    h.click({ x: 0, y: 0 });
    h.click({ x: 40, y: 30 });

    expect(onTransformStart).not.toHaveBeenCalled();
  });

  it.each([
    ['a point', { x: 100, y: 0 }],
    ['a handle', { x: 40, y: 30 }],
  ])('makes one step for dragging %s, dropped when Escape cancels it', (_what, from) => {
    const { h, onTransformStart, revertChange } = history();
    h.sceneGraph.addNode(curve('c'));
    h.selected.add('c');
    h.manager.setActiveTool('direct-selection');
    // The handle shows once its point is picked
    h.click({ x: 0, y: 0 });
    const before = JSON.stringify(h.sceneGraph.getNode('c'));

    h.press(from);
    h.move({ x: from.x + 20, y: from.y + 20 });
    h.move({ x: from.x + 40, y: from.y + 30 });
    expect(onTransformStart).toHaveBeenCalledTimes(1);

    h.key('Escape');
    h.release();

    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.sceneGraph.getNode('c'))).toBe(before);
  });
});
