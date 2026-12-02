/**
 * The Eraser keeps curves and cuts lines (T7.3, D19): an open path, or a
 * shape drawn by its stroke alone, is cut as a line, its pieces open and on
 * the line it was; what's left of a filled shape keeps its own curves, and
 * a click's notch is round.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { EllipseNode, PathNode, PathPoint, RectangleNode, Vector2 } from '@quar/types';
import { EraserTool } from './EraserTool';
import type { ToolContext } from './BaseTool';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { createDefaultTransform } from '../SceneGraph';
import { getAbsoluteControlPoints } from '../path/pathUtils';
import { bezier } from '../path/bezier';

let context: ToolContext;
let tool: EraserTool;

beforeEach(() => {
  context = createMockToolContext();
  tool = new EraserTool(context);
  tool.setMode('stroke');
  tool.setSize(20);
});

const base = (id: string, name: string) => ({
  id,
  name,
  parent: null,
  children: [],
  transform: createDefaultTransform(),
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal' as const,
});

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function erase(from: Vector2, to: Vector2, steps = 6) {
  tool.onPointerDown(createMockPointerEvent({ worldPosition: { ...from }, button: 0 }));
  for (let i = 1; i <= steps; i++) {
    const at = {
      x: from.x + ((to.x - from.x) * i) / steps,
      y: from.y + ((to.y - from.y) * i) / steps,
    };
    tool.onPointerMove(createMockPointerEvent({ worldPosition: at }));
  }
  tool.onPointerUp(createMockPointerEvent({ worldPosition: { ...to }, button: 0 }));
}

function click(at: Vector2) {
  tool.onPointerDown(createMockPointerEvent({ worldPosition: { ...at }, button: 0 }));
  tool.onPointerUp(createMockPointerEvent({ worldPosition: { ...at }, button: 0 }));
}

const layers = () => context.sceneGraph.getRootNodes() as PathNode[];

/** Each segment of a contour, as its four control points. */
function segmentsOf(points: PathPoint[], closed: boolean) {
  const count = closed ? points.length : points.length - 1;
  return Array.from({ length: count }, (_, i) => {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const { cp1, cp2 } = getAbsoluteControlPoints(a, b);
    return {
      p0: a.position,
      p1: cp1,
      p2: cp2,
      p3: b.position,
      curved: !!(a.handleOut || b.handleIn),
    };
  });
}

/** Points along a segment. */
function along(s: ReturnType<typeof segmentsOf>[number], count = 12): Vector2[] {
  return Array.from({ length: count + 1 }, (_, k) =>
    bezier.cubicPoint(s.p0, s.p1, s.p2, s.p3, k / count)
  );
}

/** How far a point is from a curve. */
function offCurve(point: Vector2, curve: ReturnType<typeof segmentsOf>[number]): number {
  return bezier.nearestPoint(curve.p0, curve.p1, curve.p2, curve.p3, point).distance;
}

describe('lines are cut as lines (D19)', () => {
  it('an open line is cut in two where the trail crosses it', () => {
    const line: PathNode = {
      ...base('line', 'Line'),
      type: 'path',
      points: [corner(-100, 0), corner(100, 0)],
      closed: false,
      fills: [],
      strokes: [context.defaultStroke],
    };
    context.sceneGraph.addNode(line);
    erase({ x: 0, y: -60 }, { x: 0, y: 60 });

    expect(layers()).toHaveLength(2);
    expect(layers()[0]!.id).toBe('line');
    expect(layers()[1]!.name).toBe('Line 2');
    for (const piece of layers()) expect(piece.closed).toBe(false);
    const ends = layers()
      .map((piece) => piece.points.map((p) => p.position.x).sort((a, b) => a - b))
      .sort((a, b) => a[0]! - b[0]!);
    expect(ends[0]![0]).toBeCloseTo(-100);
    expect(ends[0]![1]).toBeCloseTo(-20, 1);
    expect(ends[1]![0]).toBeCloseTo(20, 1);
    expect(ends[1]![1]).toBeCloseTo(100);
  });

  it('an open curve’s pieces are the curve itself, one cubic each', () => {
    const arch: PathNode = {
      ...base('arch', 'Arch'),
      type: 'path',
      points: [
        { position: { x: -100, y: 0 }, handleIn: null, handleOut: { x: 0, y: 80 }, type: 'corner' },
        { position: { x: 100, y: 0 }, handleIn: { x: 0, y: 80 }, handleOut: null, type: 'corner' },
      ],
      closed: false,
      fills: [],
      strokes: [context.defaultStroke],
    };
    const [original] = segmentsOf(structuredClone(arch.points), false);
    context.sceneGraph.addNode(arch);
    erase({ x: 0, y: 0 }, { x: 0, y: 120 });

    expect(layers()).toHaveLength(2);
    for (const piece of layers()) {
      expect(piece.closed).toBe(false);
      expect(piece.points).toHaveLength(2);
      for (const segment of segmentsOf(piece.points, false)) {
        expect(segment.curved).toBe(true);
        for (const point of along(segment)) expect(offCurve(point, original!)).toBeLessThan(0.01);
      }
    }
  });

  it('a rectangle drawn by its stroke alone is cut along its border, not across its inside', () => {
    const frame: RectangleNode = {
      ...base('frame', 'Frame'),
      type: 'rectangle',
      width: 200,
      height: 200,
      cornerRadius: [0, 0, 0, 0],
      fills: [],
      strokes: [context.defaultStroke],
    };
    context.sceneGraph.addNode(frame);
    erase({ x: 0, y: -150 }, { x: 0, y: 150 });

    expect(layers()).toHaveLength(2);
    for (const piece of layers()) {
      expect(piece.type).toBe('path');
      expect(piece.closed).toBe(false);
      for (const segment of segmentsOf(piece.points, false)) {
        for (const p of along(segment)) {
          expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeCloseTo(100, 2);
        }
      }
    }
  });

  it('a stroked circle with its fill hidden opens where a click erases it, and stays one layer', () => {
    const ring: EllipseNode = {
      ...base('ring', 'Ring'),
      type: 'ellipse',
      radiusX: 100,
      radiusY: 100,
      fills: [{ ...context.defaultFill, visible: false }],
      strokes: [context.defaultStroke],
    };
    context.sceneGraph.addNode(ring);
    click({ x: 100, y: 0 });

    expect(layers()).toHaveLength(1);
    const [piece] = layers();
    expect(piece!.id).toBe('ring');
    expect(piece!.closed).toBe(false);
    // Its ends are at the gap the click left, 20 from where it clicked
    const first = piece!.points[0]!.position;
    const last = piece!.points[piece!.points.length - 1]!.position;
    expect(Math.hypot(first.x - 100, first.y)).toBeCloseTo(20, 0);
    expect(Math.hypot(last.x - 100, last.y)).toBeCloseTo(20, 0);
    // The rest of the circle as it was: its three other points, on the circle
    expect(piece!.points).toHaveLength(5);
    for (const segment of segmentsOf(piece!.points, false)) {
      for (const p of along(segment)) expect(Math.hypot(p.x, p.y)).toBeCloseTo(100, 0);
    }
  });

  it('an open path the trail misses is left alone; one it covers goes', () => {
    const near: PathNode = {
      ...base('near', 'Near'),
      type: 'path',
      points: [corner(-100, 50), corner(100, 50)],
      closed: false,
      fills: [],
      strokes: [context.defaultStroke],
    };
    const under: PathNode = {
      ...base('under', 'Under'),
      type: 'path',
      points: [corner(-5, -100), corner(5, -100)],
      closed: false,
      fills: [],
      strokes: [context.defaultStroke],
    };
    context.sceneGraph.addNode(near);
    context.sceneGraph.addNode(under);
    const before = structuredClone(near.points);
    erase({ x: 0, y: -130 }, { x: 0, y: 0 });
    expect(context.sceneGraph.getNode('under')).toBeUndefined();
    expect((context.sceneGraph.getNode('near') as PathNode).points).toEqual(before);
  });
});

describe('what’s left keeps its curves (D19)', () => {
  /** A filled circle cut down its middle: each half's points, and how true its arcs are. */
  function halves(radius: number, trailHalfLength: number) {
    const disc: EllipseNode = {
      ...base('disc', 'Disc'),
      type: 'ellipse',
      radiusX: radius,
      radiusY: radius,
      fills: [context.defaultFill],
      strokes: [],
    };
    context.sceneGraph.addNode(disc);
    erase({ x: 0, y: -trailHalfLength }, { x: 0, y: trailHalfLength });
    return layers();
  }

  it('a filled circle cut in two: each half is its arcs and the cut, a few points', () => {
    const pieces = halves(100, 150);
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(piece.closed).toBe(true);
      expect(piece.points.length).toBeLessThanOrEqual(6);
      for (const segment of segmentsOf(piece.points, true)) {
        for (const p of along(segment)) {
          // On the circle, or on the cut 20 from the middle
          const onCircle = Math.abs(Math.hypot(p.x, p.y) - 100) < 0.1;
          const onCut = Math.abs(Math.abs(p.x) - 20) < 0.1;
          expect(onCircle || onCut).toBe(true);
        }
      }
    }
  });

  it('zoomed in 10×, a small circle cut in two stays as true (D19: 23 corners, 9 px off)', () => {
    context.camera.zoom = 10;
    const pieces = halves(10, 15);
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(piece.points.length).toBeLessThanOrEqual(6);
      for (const segment of segmentsOf(piece.points, true)) {
        for (const p of along(segment)) {
          const onCircle = Math.abs(Math.hypot(p.x, p.y) - 10) < 0.01;
          const onCut = Math.abs(Math.abs(p.x) - 2) < 0.01;
          expect(onCircle || onCut).toBe(true);
        }
      }
    }
  });

  it('a click bites a round notch out of a filled shape', () => {
    const block: RectangleNode = {
      ...base('block', 'Block'),
      type: 'rectangle',
      width: 200,
      height: 200,
      cornerRadius: [0, 0, 0, 0],
      fills: [context.defaultFill],
      strokes: [],
    };
    context.sceneGraph.addNode(block);
    click({ x: 100, y: 0 });

    expect(layers()).toHaveLength(1);
    const [piece] = layers();
    // Four corners, and the notch: where it starts and ends, and its arc
    expect(piece!.points.length).toBeLessThanOrEqual(8);
    for (const segment of segmentsOf(piece!.points, true)) {
      for (const p of along(segment)) {
        const onBorder = Math.abs(Math.max(Math.abs(p.x), Math.abs(p.y)) - 100) < 0.01;
        const onNotch = Math.abs(Math.hypot(p.x - 100, p.y) - 20) < 0.05;
        expect(onBorder || onNotch).toBe(true);
      }
    }
  });
});
