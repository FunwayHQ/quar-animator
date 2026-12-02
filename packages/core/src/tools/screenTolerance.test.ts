/**
 * Tolerances in screen pixels (T3.1, D3, D27, P7): what a tool lets go of,
 * or keeps, is measured on the screen, so a gesture does the same at any zoom.
 */

import { describe, expect, it } from 'vitest';
import type { EllipseNode, Node, PathNode, PathPoint, Vector2 } from '@quar/types';
import { bezier } from '../path/bezier';
import { getAbsoluteControlPoints } from '../path/pathUtils';
import { createDefaultTransform } from '../SceneGraph';
import { screenTolerance } from '../math';
import { managerHarness } from '../test/toolHarness';
import type { EraserTool } from './EraserTool';

function onlyPath(nodes: Node[]): PathNode {
  const paths = nodes.filter((n): n is PathNode => n.type === 'path');
  expect(paths).toHaveLength(1);
  return paths[0]!;
}

describe('screenTolerance', () => {
  it('is that many pixels on screen, in world units', () => {
    expect(screenTolerance(3, 1)).toBe(3);
    expect(screenTolerance(3, 8)).toBe(0.375);
    expect(screenTolerance(3, 0.25)).toBe(12);
  });

  it('takes a zoom that is no zoom as 100%', () => {
    expect(screenTolerance(3, 0)).toBe(3);
    expect(screenTolerance(3, Number.NaN)).toBe(3);
  });
});

describe('the Brush keeps what is drawn on screen (D3)', () => {
  /** A zigzag 24 px tall and 320 px across on screen: eight teeth. */
  function wiggle(zoom: number): PathNode {
    const h = managerHarness();
    h.view(zoom);
    h.manager.setActiveTool('brush');
    const at = (x: number, y: number) => h.toWorld({ x: 300 + x, y: 300 + y });
    h.press(at(0, 0));
    for (let i = 1; i <= 64; i++) {
      const phase = i % 8;
      h.move(at(i * 5, (phase < 4 ? phase : 8 - phase) * 6));
    }
    h.release(at(320, 0));
    return onlyPath(h.sceneGraph.getRootNodes());
  }

  it('keeps the same points at 800% as at 100%', () => {
    const near = wiggle(1).points.length;
    expect(near).toBeGreaterThan(8);
    expect(wiggle(8).points.length).toBe(near);
  });

  it('and at 25%', () => {
    expect(wiggle(0.25).points.length).toBe(wiggle(1).points.length);
  });
});

describe('the Pen tells a click from a drag on screen (P7)', () => {
  /** A point pressed and dragged `px` screen pixels, then a second point, then Enter. */
  function firstPoint(zoom: number, px: number) {
    const h = managerHarness();
    h.view(zoom);
    h.manager.setActiveTool('pen');
    h.press(h.toWorld({ x: 400, y: 300 }));
    h.move(h.toWorld({ x: 400 + px, y: 300 }));
    h.release();
    h.click(h.toWorld({ x: 500, y: 340 }));
    h.key('Enter');
    return onlyPath(h.sceneGraph.getRootNodes()).points[0]!;
  }

  it('makes a corner from 2 px of jitter at 25%', () => {
    const point = firstPoint(0.25, 2);
    expect(point.type).toBe('corner');
    expect(point.handleOut ?? null).toBeNull();
  });

  it('makes a corner from 2 px of jitter at 100%', () => {
    expect(firstPoint(1, 2).type).toBe('corner');
  });

  it('makes a smooth point from a drag at 800%', () => {
    const point = firstPoint(8, 12);
    expect(point.type).toBe('smooth');
    expect(point.handleOut?.x).toBeCloseTo(1.5);
  });
});

describe('the Eraser cuts as finely as the screen shows (D27)', () => {
  function circle(radius: number): EllipseNode {
    return {
      id: 'disc',
      name: 'Disc',
      type: 'ellipse',
      parent: null,
      children: [],
      transform: createDefaultTransform(),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      radiusX: radius,
      radiusY: radius,
      fills: [
        { type: 'solid', color: { r: 100, g: 149, b: 237, a: 1 }, opacity: 1, visible: true },
      ],
      strokes: [],
    } as EllipseNode;
  }

  /**
   * How far the cut outline strays from the circle between its points on
   * it: along each segment as it's drawn (a curve since T7.3 keeps them, a
   * chord before).
   */
  function sag(points: PathPoint[], radius: number): number {
    let most = 0;
    const onCircle = (p: Vector2) => Math.abs(Math.hypot(p.x, p.y) - radius) < 1e-3;
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      if (!onCircle(a.position) || !onCircle(b.position)) continue;
      const { cp1, cp2 } = getAbsoluteControlPoints(a, b);
      for (let k = 1; k < 16; k++) {
        const p = bezier.cubicPoint(a.position, cp1, cp2, b.position, k / 16);
        most = Math.max(most, Math.abs(radius - Math.hypot(p.x, p.y)));
      }
    }
    return most;
  }

  /** Erase a notch at the disc's right edge, along a trail `size` px across, and measure the cut on the page. */
  function cutSag(options: { radius: number; scale: number; zoom: number; size: number }): number {
    const { radius, scale, zoom, size } = options;
    const h = managerHarness();
    const disc = circle(radius);
    disc.transform.scale = { x: scale, y: scale };
    h.sceneGraph.addNode(disc);
    h.view(zoom, { x: 0, y: 0 });
    h.manager.setActiveTool('eraser');
    const eraser = h.manager.getTool('eraser') as EraserTool;
    eraser.setMode('stroke');
    eraser.setSize(size);
    const edge = radius * scale;
    h.drag({ x: edge, y: -edge * 0.3 }, { x: edge, y: edge * 0.3 }, { steps: 12 });

    const cut = h.sceneGraph.getNode('disc');
    expect(cut?.type).toBe('path');
    // Its outline in its own units, measured on the page
    return sag((cut as PathNode).points, radius) * scale;
  }

  it('keeps a small disc round when zoomed in to 800%', () => {
    expect(cutSag({ radius: 1, scale: 1, zoom: 8, size: 2 })).toBeLessThan(screenTolerance(0.5, 8));
  });

  it('keeps a scaled-up disc round: its outline is cut finely on the page, not in its own units', () => {
    expect(cutSag({ radius: 1, scale: 10, zoom: 1, size: 4 })).toBeLessThan(
      screenTolerance(0.5, 1)
    );
  });

  it('cuts no coarser than a unit, zoomed out', () => {
    expect(cutSag({ radius: 40, scale: 1, zoom: 0.25, size: 4 })).toBeLessThan(0.5);
  });
});
