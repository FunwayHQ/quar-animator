/**
 * Cutting curves without losing them (T7.3): a contour flattened with its
 * curve parameters, its stretches split exactly, where a line leaves a
 * trail, and clipper rings mapped back onto the curves they came from. The
 * Eraser's own cases are in tools/EraserTool.curves.test.ts.
 */

import { describe, it, expect } from 'vitest';
import type { PathPoint, Vector2 } from '@quar/types';
import type { MultiPolygon } from 'polygon-clipping';
import { mat3 } from '../math';
import { bezier } from './bezier';
import { createEllipsePath, getAbsoluteControlPoints } from './pathUtils';
import { closedRing, curvedContours, rangesOutside, subContour, trackContour } from './curveCut';

const I = mat3.identity();
const circle = (r: number) => createEllipsePath(0, 0, r, r);
const square = (half: number): MultiPolygon => [
  [
    [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
      [-half, -half],
    ],
  ],
];
const box = (x0: number, y0: number, x1: number, y1: number): MultiPolygon => [
  [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ],
];

/** Points along each segment of an open contour. */
function along(points: PathPoint[]): Vector2[] {
  const out: Vector2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const { cp1, cp2 } = getAbsoluteControlPoints(a, b);
    for (let k = 0; k <= 8; k++)
      out.push(bezier.cubicPoint(a.position, cp1, cp2, b.position, k / 8));
  }
  return out;
}

describe('trackContour', () => {
  it('flattens a curve within its tolerance, each vertex with its parameter', () => {
    const tracked = trackContour(circle(100), true, I, 0.5);
    expect(tracked.segments).toBe(4);
    expect(tracked.params[0]).toBe(0);
    for (let i = 1; i < tracked.params.length; i++) {
      expect(tracked.params[i]!).toBeGreaterThan(tracked.params[i - 1]!);
    }
    // A closed contour's start isn't repeated; the clipper's ring is closed
    expect(tracked.ring[0]).not.toEqual(tracked.ring[tracked.ring.length - 1]);
    expect(closedRing(tracked)[0]).toEqual(closedRing(tracked).at(-1));
    // Chords stay within half a unit of the circle: their middles are the furthest
    for (let i = 0; i < tracked.ring.length; i++) {
      const [ax, ay] = tracked.ring[i]!;
      const [bx, by] = tracked.ring[(i + 1) % tracked.ring.length]!;
      expect(100 - Math.hypot((ax + bx) / 2, (ay + by) / 2)).toBeLessThan(0.5);
    }
  });

  it('counts on the page, through the matrix', () => {
    const scaled = trackContour(
      circle(10),
      true,
      mat3.compose({ x: 0, y: 0 }, 0, { x: 10, y: 10 }),
      0.5
    );
    const plain = trackContour(circle(100), true, I, 0.5);
    expect(scaled.ring.length).toBe(plain.ring.length);
  });
});

describe('subContour', () => {
  const ring = circle(100);

  it('is the curve itself between two parameters', () => {
    const piece = subContour(ring, 0.5, 2.5);
    // Half of segment 0, segment 1, half of segment 2: four points
    expect(piece).toHaveLength(4);
    expect(piece[0]!.handleIn).toBeNull();
    expect(piece[3]!.handleOut).toBeNull();
    for (const p of along(piece)) expect(Math.hypot(p.x, p.y)).toBeCloseTo(100, 1);
  });

  it('goes round the start of a closed contour', () => {
    const piece = subContour(ring, 3.5, 4.5);
    expect(piece).toHaveLength(3);
    // Through the contour's first point
    expect(piece[1]!.position.x).toBeCloseTo(ring[0]!.position.x);
    expect(piece[1]!.position.y).toBeCloseTo(ring[0]!.position.y);
  });

  it('splits a straight segment by its share of the length', () => {
    const line: PathPoint[] = [
      { position: { x: 0, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
      { position: { x: 100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
    ];
    const piece = subContour(line, 0.25, 0.6);
    expect(piece[0]!.position.x).toBeCloseTo(25);
    expect(piece[1]!.position.x).toBeCloseTo(60);
  });
});

describe('rangesOutside', () => {
  const line: PathPoint[] = [
    { position: { x: -100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
    { position: { x: 100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
  ];

  it('null when the trail misses; empty when it covers; the stretches outside otherwise', () => {
    const tracked = trackContour(line, false, I, 0.5);
    expect(rangesOutside(tracked, box(-10, 10, 10, 30))).toBeNull();
    expect(rangesOutside(tracked, square(200))).toEqual([]);
    const ranges = rangesOutside(tracked, box(-20, -10, 20, 10));
    expect(ranges).toHaveLength(2);
    expect(ranges![0]![0]).toBeCloseTo(0);
    expect(ranges![0]![1]).toBeCloseTo(0.4);
    expect(ranges![1]![0]).toBeCloseTo(0.6);
    expect(ranges![1]![1]).toBeCloseTo(1);
  });

  it('round a closed contour, one gap leaves one stretch, through its start', () => {
    const tracked = trackContour(circle(100), true, I, 0.5);
    // Where the circle is at the top (its second point, parameter 1)
    const top = circle(100)[1]!.position;
    const ranges = rangesOutside(tracked, box(top.x - 10, top.y - 10, top.x + 10, top.y + 10));
    expect(ranges).toHaveLength(1);
    const [from, to] = ranges![0]!;
    expect(from).toBeGreaterThan(1);
    expect(to).toBeGreaterThan(4);
    expect(to).toBeLessThan(5);
  });
});

describe('curvedContours', () => {
  it('a ring that runs along a source becomes its curves; one along nothing stays straight', () => {
    const source = trackContour(circle(100), true, I, 0.5);
    const kept = curvedContours(
      [[closedRing(source)]],
      [{ contour: source, toLayer: null }],
      I,
      0.5
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]).toEqual(circle(100));
    const stray = curvedContours(square(10), [{ contour: source, toLayer: null }], I, 0.5);
    expect(stray[0]!.map((p) => [p.position.x, p.position.y])).toEqual([
      [-10, -10],
      [10, -10],
      [10, 10],
      [-10, 10],
    ]);
    expect(stray[0]!.every((p) => !p.handleIn && !p.handleOut)).toBe(true);
  });
});
