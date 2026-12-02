/**
 * Where a shape is drawn (T7.1): its paint, its outline kept per geometry,
 * a box touching it, and the scene round it (boolean groups, a clipping
 * artboard). The tools' clicks and marquee are tested in
 * tools/SelectionTool.shapeHit.test.ts.
 */

import { describe, it, expect } from 'vitest';
import type {
  ArtboardNode,
  Fill,
  GroupNode,
  PathNode,
  RectangleNode,
  Stroke,
  Vector2,
} from '@quar/types';
import { SceneGraph, createDefaultTransform } from '../SceneGraph';
import { mat3 } from '../math';
import { paintOf, shapeContours, shapeHitAt, shapeTouchesRect } from './shapeHit';
import { booleanGroupHitAt, clipsAllowRect } from './layerHit';

const solid: Fill = { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true };
const stroke = (width: number, extra: Partial<Stroke> = {}) =>
  ({ color: { r: 0, g: 0, b: 0, a: 1 }, width, opacity: 1, visible: true, ...extra }) as Stroke;

const base = (id: string) => ({
  id,
  name: id,
  parent: null,
  children: [],
  transform: createDefaultTransform(),
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal' as const,
});

const rect = (id: string, size: number, at: Vector2 = { x: 0, y: 0 }): RectangleNode => ({
  ...base(id),
  transform: { ...createDefaultTransform(), position: at },
  type: 'rectangle',
  width: size,
  height: size,
  cornerRadius: [0, 0, 0, 0],
  fills: [solid],
  strokes: [],
});

const corner = (x: number, y: number) => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner' as const,
});
const square = (half: number, clockwise = false) => {
  const ring = [corner(-half, -half), corner(half, -half), corner(half, half), corner(-half, half)];
  return clockwise ? ring.reverse() : ring;
};
const ring = (): PathNode => ({
  ...base('ring'),
  type: 'path',
  points: square(100),
  subpaths: [square(50, true)],
  closed: true,
  fills: [solid],
  strokes: [],
});

const I = mat3.identity();

describe('paintOf', () => {
  it('counts a fill only when it’s drawn, and a stroke by how far it reaches', () => {
    expect(paintOf(rect('r', 10))).toEqual({ fills: true, reach: 0 });
    expect(paintOf({ ...rect('r', 10), fills: [{ ...solid, type: 'none' }] }).fills).toBe(false);
    expect(paintOf({ ...rect('r', 10), fills: [{ ...solid, opacity: 0 }] }).fills).toBe(false);
    expect(paintOf({ ...rect('r', 10), strokes: [stroke(10)] }).reach).toBe(5);
    expect(paintOf({ ...rect('r', 10), strokes: [stroke(10, { align: 'outside' })] }).reach).toBe(
      10
    );
    expect(paintOf({ ...rect('r', 10), strokes: [stroke(10, { visible: false })] }).reach).toBe(0);
    // An open path draws no fill
    expect(paintOf({ ...ring(), closed: false }).fills).toBe(false);
  });
});

describe('shapeContours', () => {
  it('keeps a shape’s outline until its geometry changes', () => {
    const node = ring();
    const first = shapeContours(node);
    expect(shapeContours(node)).toBe(first);
    expect(first).toHaveLength(2);
    node.points = square(120);
    expect(shapeContours(node)).not.toBe(first);
  });
});

describe('shapeHitAt', () => {
  it('goes by the layer’s world transform, its grace in world units', () => {
    const node = rect('r', 100);
    const moved = mat3.compose({ x: 1000, y: 0 }, 0, { x: 2, y: 2 });
    expect(shapeHitAt(node, moved, { x: 1090, y: 0 }, 0)).toBe(true);
    expect(shapeHitAt(node, moved, { x: 1104, y: 0 }, 5)).toBe(true);
    expect(shapeHitAt(node, moved, { x: 1110, y: 0 }, 5)).toBe(false);
  });
});

describe('shapeTouchesRect', () => {
  const box = (x: number, y: number, size = 20) => ({ x, y, width: size, height: size });

  it('a box wholly in the fill touches it, wholly in a hole doesn’t, across the hole’s edge does', () => {
    expect(shapeTouchesRect(ring(), I, box(65, -10), 0)).toBe(true);
    expect(shapeTouchesRect(ring(), I, box(-10, -10), 0)).toBe(false);
    expect(shapeTouchesRect(ring(), I, box(40, -10), 0)).toBe(true);
    expect(shapeTouchesRect(ring(), I, box(200, 200), 0)).toBe(false);
  });

  it('an unfilled frame is touched along its stroke, not inside', () => {
    const frame = { ...rect('f', 100), fills: [], strokes: [stroke(2)] };
    expect(shapeTouchesRect(frame, I, box(-10, -10), 0)).toBe(false);
    expect(shapeTouchesRect(frame, I, box(45, -10), 0)).toBe(true);
  });
});

describe('the scene round a layer', () => {
  function booleanGroup(op: GroupNode['booleanOp']) {
    const sg = new SceneGraph();
    const group: GroupNode = { ...base('g'), type: 'group', booleanOp: op, fills: [solid] };
    sg.addNode(group);
    sg.addNode(rect('a', 100, { x: -30, y: 0 }), 'g');
    sg.addNode(rect('b', 100, { x: 30, y: 0 }), 'g');
    return { sg, group };
  }
  const onlyA = { x: -60, y: 0 };
  const both = { x: 0, y: 0 };

  it('an intersection is hit where both its layers are; an exclusion where one is', () => {
    const intersect = booleanGroup('intersect');
    expect(booleanGroupHitAt(intersect.sg, intersect.group, both, 0)).toBe(true);
    expect(booleanGroupHitAt(intersect.sg, intersect.group, onlyA, 0)).toBe(false);
    const exclude = booleanGroup('exclude');
    expect(booleanGroupHitAt(exclude.sg, exclude.group, both, 0)).toBe(false);
    expect(booleanGroupHitAt(exclude.sg, exclude.group, onlyA, 0)).toBe(true);
    const union = booleanGroup('union');
    expect(booleanGroupHitAt(union.sg, union.group, onlyA, 0)).toBe(true);
    expect(booleanGroupHitAt(union.sg, union.group, { x: 200, y: 0 }, 0)).toBe(false);
  });

  it('a clipping artboard cuts the marquee to its frame', () => {
    const sg = new SceneGraph();
    const board: ArtboardNode = {
      ...base('board'),
      type: 'artboard',
      width: 200,
      height: 200,
      fills: [],
      clipContent: true,
    };
    sg.addNode(board);
    const child = rect('child', 100, { x: 120, y: 0 });
    sg.addNode(child, 'board');
    expect(clipsAllowRect(sg, child, { x: 150, y: -10, width: 50, height: 20 })).toBeNull();
    expect(clipsAllowRect(sg, child, { x: 80, y: -10, width: 50, height: 20 })).toEqual({
      x: 80,
      y: -10,
      width: 20,
      height: 20,
    });
    sg.updateNode('board', { clipContent: false });
    expect(clipsAllowRect(sg, child, { x: 150, y: -10, width: 50, height: 20 })).not.toBeNull();
  });
});
