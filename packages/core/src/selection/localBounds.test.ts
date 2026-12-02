/**
 * One bounds function (T3.2, S26): a layer's box in its own space is the box
 * of what's drawn, and the Selection and Direct Selection tools hit that box.
 */

import { describe, expect, it } from 'vitest';
import type {
  ArtboardNode,
  BoneNode,
  EllipseNode,
  ImageNode,
  Node,
  PathNode,
  PathPoint,
  PolygonNode,
  RectangleNode,
  Rect,
  VideoNode,
} from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import {
  applyCornerRadius,
  createPolygonPath,
  createRectanglePath,
  createStarPath,
  createEllipsePath,
  tessellatePathToVertices,
} from '../path/pathUtils';
import { managerHarness } from '../test/toolHarness';
import { getNodeLocalBounds, imageCorners } from './localBounds';

const paint = {
  fills: [{ type: 'solid', color: { r: 100, g: 149, b: 237, a: 1 }, opacity: 1, visible: true }],
  strokes: [],
};

function base(id: string) {
  return {
    id,
    name: id,
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal' as const,
    ...paint,
  };
}

/** The box of an outline traced finely: what the renderer draws, to a hair. */
function boxOf(points: PathPoint[], closed: boolean): Rect {
  const v = tessellatePathToVertices(points, closed, 0.001);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < v.length; i += 2) {
    minX = Math.min(minX, v[i]!);
    maxX = Math.max(maxX, v[i]!);
    minY = Math.min(minY, v[i + 1]!);
    maxY = Math.max(maxY, v[i + 1]!);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function boxOfPoints(points: Array<{ x: number; y: number }>): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const corner = (x: number, y: number, cornerRadius?: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
  ...(cornerRadius ? { cornerRadius } : {}),
});

function rectangle(): RectangleNode {
  const node = { ...base('rect'), type: 'rectangle', width: 120, height: 60 } as RectangleNode;
  node.cornerRadius = [10, 0, 20, 5];
  node.transform.anchor = { x: 0.2, y: 0.7 };
  return node;
}
const ellipse = (): EllipseNode =>
  ({ ...base('ellipse'), type: 'ellipse', radiusX: 40, radiusY: 25 }) as EllipseNode;
const polygon = (extra: Partial<PolygonNode> = {}): PolygonNode =>
  ({ ...base('polygon'), type: 'polygon', radius: 50, sides: 5, ...extra }) as PolygonNode;
function curvedPath(): PathNode {
  return {
    ...base('path'),
    type: 'path',
    closed: true,
    points: [
      { ...corner(0, 0), handleOut: { x: 30, y: 60 } },
      { ...corner(100, 0), handleIn: { x: -30, y: 60 } },
      corner(50, -40),
    ],
    subpaths: [[corner(-80, -10), corner(-60, -10), corner(-70, 30)]],
  } as PathNode;
}
function roundedPath(): PathNode {
  return {
    ...base('rounded-path'),
    type: 'path',
    closed: true,
    points: [corner(0, 0, 12), corner(100, 0, 12), corner(50, 80, 12)],
  } as PathNode;
}
function warpedImage(): ImageNode {
  const node = {
    ...base('picture'),
    type: 'image',
    width: 100,
    height: 80,
    src: 'data:,',
    naturalWidth: 100,
    naturalHeight: 80,
  } as unknown as ImageNode;
  node.vertexOffsets = [
    { x: 0, y: 0 },
    { x: 60, y: -30 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  return node;
}

describe('a layer’s own box is the box of what’s drawn', () => {
  const cases: Array<[string, Node, Rect]> = [
    [
      'a rectangle off its middle, its corners rounded',
      rectangle(),
      (() => {
        const r = rectangle();
        return boxOf(createRectanglePath(-24, -42, 120, 60, r.cornerRadius), true);
      })(),
    ],
    ['an ellipse', ellipse(), boxOf(createEllipsePath(0, 0, 40, 25), true)],
    ['a polygon', polygon(), boxOf(createPolygonPath(0, 0, 50, 5), true)],
    ['a star', polygon({ innerRadius: 20 }), boxOf(createStarPath(0, 0, 50, 20, 5), true)],
    [
      'a polygon with rounded corners',
      polygon({ cornerRadius: 20 }),
      boxOf(createPolygonPath(0, 0, 50, 5, undefined, 20), true),
    ],
    [
      'a star with rounded corners',
      polygon({ innerRadius: 20, cornerRadius: 8 }),
      boxOf(createStarPath(0, 0, 50, 20, 5, undefined, 8), true),
    ],
    [
      'a path with curves and a second contour',
      curvedPath(),
      (() => {
        const p = curvedPath();
        const a = boxOf(p.points, true);
        const b = boxOf(p.subpaths![0]!, true);
        return boxOfPoints([
          { x: a.x, y: a.y },
          { x: a.x + a.width, y: a.y + a.height },
          { x: b.x, y: b.y },
          { x: b.x + b.width, y: b.y + b.height },
        ]);
      })(),
    ],
    [
      'a path with rounded corners',
      roundedPath(),
      boxOf(applyCornerRadius(roundedPath().points, true), true),
    ],
    ['a picture pulled out of square', warpedImage(), boxOfPoints(imageCorners(warpedImage()))],
    [
      'a video',
      { ...base('video'), type: 'video', width: 160, height: 90 } as unknown as VideoNode,
      { x: -80, y: -45, width: 160, height: 90 },
    ],
    [
      'an artboard',
      { ...base('board'), type: 'artboard', width: 300, height: 200 } as unknown as ArtboardNode,
      { x: -150, y: -100, width: 300, height: 200 },
    ],
    [
      'a bone',
      { ...base('bone'), type: 'bone', length: 100 } as unknown as BoneNode,
      { x: 0, y: -15, width: 100, height: 30 },
    ],
  ];

  it.each(cases)('%s', (_name, node, drawn) => {
    const box = getNodeLocalBounds(node);
    expect(box).not.toBeNull();
    expect(box!.x).toBeCloseTo(drawn.x, 2);
    expect(box!.y).toBeCloseTo(drawn.y, 2);
    expect(box!.width).toBeCloseTo(drawn.width, 2);
    expect(box!.height).toBeCloseTo(drawn.height, 2);
  });
});

describe('the tools hit what’s drawn', () => {
  /**
   * Just under a rounded pentagon's top vertex: inside its corners' box,
   * 2.7 above what's drawn. Zoomed in 4×, since a click a few screen
   * pixels off a shape's drawing still hits it (T7.1).
   */
  const aboveRoundedTop = { x: 0, y: 48 };

  it('a click above a rounded polygon’s drawn top picks nothing (Selection)', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(polygon({ cornerRadius: 20 }));
    h.manager.setActiveTool('selection');
    h.view(4);
    h.click(aboveRoundedTop);
    expect([...h.selected]).toEqual([]);
    h.click({ x: 0, y: 30 });
    expect([...h.selected]).toEqual(['polygon']);
  });

  it('a click above a rounded polygon’s drawn top picks nothing (Direct Selection)', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(polygon({ cornerRadius: 20 }));
    h.manager.setActiveTool('direct-selection');
    h.view(4);
    h.click(aboveRoundedTop);
    expect([...h.selected]).toEqual([]);
    h.click({ x: 0, y: 30 });
    expect([...h.selected]).toEqual(['polygon']);
  });

  it('a box round a warped picture’s pulled-out corner picks it (Selection)', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(warpedImage());
    h.manager.setActiveTool('selection');
    // The bottom right corner is pulled from (50, -40) to (110, -70)
    h.drag({ x: 95, y: -75 }, { x: 115, y: -60 });
    expect([...h.selected]).toEqual(['picture']);
  });

  it('measures a layer in a group where the group puts it', () => {
    const h = managerHarness();
    const group = { ...base('group'), type: 'group' } as unknown as Node;
    group.transform.position = { x: 300, y: 0 };
    group.transform.scale = { x: 2, y: 2 };
    h.sceneGraph.addNode(group);
    h.sceneGraph.addNode(ellipse(), 'group');
    h.manager.setActiveTool('selection');
    // The ellipse's right edge is at 300 + 2 × 40
    h.drag({ x: 370, y: -10 }, { x: 390, y: 10 });
    expect([...h.selected]).toEqual(['group']);
  });

  it('Direct Selection still passes over artboards, videos and bones', () => {
    const h = managerHarness();
    h.sceneGraph.addNode({
      ...base('board'),
      type: 'artboard',
      width: 300,
      height: 200,
    } as unknown as Node);
    h.manager.setActiveTool('direct-selection');
    h.click({ x: 0, y: 0 });
    expect([...h.selected]).toEqual([]);
  });
});
