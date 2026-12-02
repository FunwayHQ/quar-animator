/**
 * Direct Selection's Shift and Alt drags (T6.21, P14), as in Illustrator
 * and Figma: Shift holds a dragged point to the nearest 45° line from where
 * it was, and a dragged handle to 45° steps round its point; Alt-dragging
 * a point pulls out a pair of handles from it (a corner made smooth), while
 * an Alt-click still switches the point between corner and smooth.
 */

import { describe, it, expect, vi } from 'vitest';
import type { PathNode, PathPoint, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import { managerHarness } from '../../test/toolHarness';

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

/** An open path of three corners, (0,0) (100,0) (200,0), scaled 2× and moved: the drags work on the page. */
function setup(points: PathPoint[] = [corner(0, 0), corner(100, 0), corner(200, 0)]) {
  const revertChange = vi.fn();
  const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
  h.sceneGraph.addNode({
    id: 'p',
    name: 'p',
    type: 'path',
    parent: null,
    children: [],
    transform: {
      ...createDefaultTransform(),
      position: { x: 50, y: 20 },
      scale: { x: 2, y: 2 },
      anchor: { x: 0, y: 0 },
    },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points,
    closed: false,
    fills: [],
    strokes: [],
  } as PathNode);
  h.selected.add('p');
  h.manager.setActiveTool('direct-selection');
  return { h, revertChange };
}

const pathOf = (h: ReturnType<typeof managerHarness>) => h.sceneGraph.getNode('p') as PathNode;
/** Point i of the path on the page (scaled 2×, moved by (50, 20)). */
const onPage = (h: ReturnType<typeof managerHarness>, i: number): Vector2 => {
  const p = pathOf(h).points[i]!.position;
  return { x: 50 + 2 * p.x, y: 20 + 2 * p.y };
};

describe('Shift and Alt drags in Direct Selection (T6.21)', () => {
  it('Shift holds a dragged point to the nearest 45° line from where it was', () => {
    const { h } = setup();
    const from = onPage(h, 1);
    h.drag(from, { x: from.x + 60, y: from.y + 7 }, { shiftKey: true });
    expect(onPage(h, 1)).toEqual({ x: from.x + 60, y: from.y });

    h.drag(onPage(h, 1), { x: onPage(h, 1).x + 41, y: onPage(h, 1).y + 39 }, { shiftKey: true });
    const moved = pathOf(h).points[1]!.position;
    // A diagonal: as far across as up
    expect(moved.x - 130).toBeCloseTo(moved.y - 0, 6);
  });

  it('Shift holds a dragged handle to 45° steps round its point', () => {
    const { h } = setup([
      corner(0, 0),
      {
        position: { x: 100, y: 0 },
        handleIn: { x: -20, y: 0 },
        handleOut: { x: 20, y: 0 },
        type: 'smooth',
      },
      corner(200, 0),
    ]);
    const point = onPage(h, 1);
    h.click(point); // picks it: its handles can be dragged
    const end = { x: point.x + 40, y: point.y };
    h.drag(end, { x: point.x + 50, y: point.y + 44 }, { shiftKey: true });
    const out = pathOf(h).points[1]!.handleOut!;
    expect(out.x).toBeCloseTo(out.y, 6);
    expect(out.x).toBeGreaterThan(0);
  });

  it('Alt-dragging a corner pulls out handles from it, the point staying where it is', () => {
    const { h } = setup();
    const point = onPage(h, 1);
    h.drag(point, { x: point.x + 40, y: point.y + 20 }, { altKey: true });
    const dragged = pathOf(h).points[1]!;
    expect(dragged.position).toEqual({ x: 100, y: 0 });
    // The page offset in the path's own (2×) space, the other handle opposite
    expect(dragged.handleOut).toEqual({ x: 20, y: 10 });
    expect(dragged.handleIn).toEqual({ x: -20, y: -10 });
    expect(dragged.type).toBe('smooth');
  });

  it('Alt with Shift pulls them out at 45° steps', () => {
    const { h } = setup();
    const point = onPage(h, 1);
    h.drag(point, { x: point.x + 40, y: point.y + 6 }, { altKey: true, shiftKey: true });
    expect(pathOf(h).points[1]!.handleOut).toEqual({ x: 20, y: 0 });
  });

  it('an Alt-click, without a drag, still makes a corner smooth', () => {
    const { h } = setup();
    h.click(onPage(h, 1), { altKey: true });
    const clicked = pathOf(h).points[1]!;
    expect(clicked.type).toBe('smooth');
    expect(clicked.handleOut).not.toBeNull();
  });

  it('Escape mid Alt-drag puts the corner back', () => {
    const { h } = setup();
    const point = onPage(h, 1);
    h.press(point, { altKey: true });
    h.move({ x: point.x + 40, y: point.y + 20 }, { altKey: true });
    h.key('Escape');
    h.release();
    const back = pathOf(h).points[1]!;
    expect(back.type).toBe('corner');
    expect(back.handleOut).toBeNull();
  });
});
