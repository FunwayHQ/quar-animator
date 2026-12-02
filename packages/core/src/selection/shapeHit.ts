/**
 * Where a shape is drawn, for a click, the hover outline and the marquee
 * (T7.1, S16): inside its fill, by its fill rule, and within its strokes'
 * reach of its outline, with some grace at the edge (a few screen pixels,
 * given in world units). A fill that isn't drawn doesn't count, so an
 * unfilled frame is hit on its stroke; a shape with no paint at all is hit
 * inside it, or it couldn't be picked on the canvas. Open paths draw no
 * fill: they're hit along their line. `byArea` asks for the outline's inside
 * whatever the shape paints (a boolean group's layers, a mask), which the
 * group draws or uses instead.
 *
 * A shape's outline is tessellated in its own units once per geometry (the
 * same fields, by reference, as the Eraser keeps its outlines: updateNode
 * changes nodes in place) and a point is tested there, so a pointer move
 * costs a pass over a few outlines' points.
 */

import type {
  EllipseNode,
  Matrix3,
  Node,
  PathNode,
  PolygonNode,
  Rect,
  RectangleNode,
  Vector2,
} from '@quar/types';
import { mat3 } from '../math';
import {
  applyCornerRadius,
  createEllipsePath,
  createPolygonPath,
  createRectanglePath,
  createStarPath,
  tessellatePathToVertices,
} from '../path/pathUtils';
import { getNodeLocalBounds } from './localBounds';

/** The layers hit by their own outline (bound meshes keep their posed box). */
export type DrawnShape = RectangleNode | EllipseNode | PolygonNode | PathNode;

/**
 * The layer, when it's hit by its own outline rather than its box; else
 * null. (Not a type guard: a bound path isn't one, yet is still a path.)
 */
export function drawnShapeOf(node: Node): DrawnShape | null {
  switch (node.type) {
    case 'rectangle':
    case 'ellipse':
    case 'polygon':
    case 'path':
      // Bones bend a bound shape away from its outline: its posed box stays
      return node.skinData === undefined ? node : null;
    default:
      return null;
  }
}

/** One contour, flat x, y pairs in the shape's own units, not repeating its first point. */
export interface Contour {
  points: Float32Array;
  closed: boolean;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Outline {
  geometry: unknown[];
  contours: Contour[];
  /** Its points' box, in its own units. */
  box: Box;
}

const outlines = new WeakMap<Node, Outline>();

/** The fields a shape's outline is made from. */
function geometryOf(node: DrawnShape): unknown[] {
  switch (node.type) {
    case 'path':
      return [node.points, node.subpaths, node.closed];
    case 'rectangle':
      return [
        node.width,
        node.height,
        node.cornerRadius,
        node.transform.anchor.x,
        node.transform.anchor.y,
      ];
    case 'ellipse':
      return [node.radiusX, node.radiusY];
    case 'polygon':
      return [node.radius, node.sides, node.innerRadius, node.cornerRadius];
  }
}

/** A shape's contours in its own units, as the canvas draws them. */
export function shapeContours(node: DrawnShape): Contour[] {
  return outlineOf(node).contours;
}

function outlineOf(node: DrawnShape): Outline {
  const geometry = geometryOf(node);
  const known = outlines.get(node);
  if (known && known.geometry.every((value, i) => value === geometry[i])) return known;
  const contours = tessellate(node);
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { points } of contours) {
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i]!;
      const y = points[i + 1]!;
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (y < box.minY) box.minY = y;
      if (y > box.maxY) box.maxY = y;
    }
  }
  const outline = { geometry, contours, box };
  outlines.set(node, outline);
  return outline;
}

function tessellate(node: DrawnShape): Contour[] {
  // Fine enough for its size: a thousandth of its extent
  const local = getNodeLocalBounds(node);
  const extent = local ? Math.max(local.width, local.height) : 1;
  const tolerance = Math.min(0.5, Math.max(1e-3, extent / 1000));
  const contour = (points: Parameters<typeof tessellatePathToVertices>[0], closed: boolean) => ({
    points: tessellatePathToVertices(points, closed, tolerance),
    closed,
  });
  switch (node.type) {
    case 'rectangle':
      return [
        contour(
          createRectanglePath(
            -node.width * node.transform.anchor.x,
            -node.height * node.transform.anchor.y,
            node.width,
            node.height,
            node.cornerRadius
          ),
          true
        ),
      ];
    case 'ellipse':
      return [contour(createEllipsePath(0, 0, node.radiusX, node.radiusY), true)];
    case 'polygon':
      return [
        contour(
          node.innerRadius !== undefined
            ? createStarPath(
                0,
                0,
                node.radius,
                node.innerRadius,
                node.sides,
                Math.PI / 2,
                node.cornerRadius
              )
            : createPolygonPath(0, 0, node.radius, node.sides, Math.PI / 2, node.cornerRadius),
          true
        ),
      ];
    case 'path': {
      if (node.points.length === 0) return [];
      const contours = [contour(applyCornerRadius(node.points, node.closed), node.closed)];
      // The canvas draws a path's other contours only when it's closed
      if (node.closed) {
        for (const subpath of node.subpaths ?? []) {
          if (subpath.length >= 2) contours.push(contour(applyCornerRadius(subpath, true), true));
        }
      }
      return contours;
    }
  }
}

/** What a shape paints: whether a fill is drawn, and how far its widest stroke reaches from the outline. */
export interface ShapePaint {
  fills: boolean;
  reach: number;
}

/** As the canvas paints: a fill that's visible and something, a stroke that's visible and wide. */
export function paintOf(node: {
  type: Node['type'];
  closed?: boolean;
  fills?: { type: string; visible: boolean; opacity: number }[];
  strokes?: { visible: boolean; width: number; opacity: number; align?: string }[];
}): ShapePaint {
  const open = node.type === 'path' && node.closed === false;
  const fills =
    !open &&
    (node.fills ?? []).some((fill) => fill.visible && fill.type !== 'none' && fill.opacity > 0);
  let reach = 0;
  for (const stroke of node.strokes ?? []) {
    if (!stroke.visible || !(stroke.width > 0) || stroke.opacity <= 0) continue;
    // Centered on the outline, or wholly to one side of it
    const align = stroke.align ?? 'center';
    reach = Math.max(reach, align === 'center' ? stroke.width / 2 : stroke.width);
  }
  return { fills, reach };
}

/** Whether a shape's inside counts: its fill, its outline when it paints nothing, or asked for. */
function areaCounts(contours: Contour[], paint: ShapePaint, byArea: boolean): boolean {
  if (!contours.some((c) => c.closed)) return false;
  return byArea || paint.fills || paint.reach === 0;
}

/** How much a matrix scales lengths, on average (1 for one that flattens). */
export function matrixScale(m: Matrix3): number {
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  return scale > 1e-9 && Number.isFinite(scale) ? scale : 1;
}

/** How far a shape's drawing reaches out of its outline's box, in world units. */
export function shapeReach(node: DrawnShape, world: Matrix3, grace: number): number {
  return paintOf(node).reach * matrixScale(world) + grace;
}

/** Whether a fill rule fills a point inside these closed contours. */
export function fillsPoint(
  x: number,
  y: number,
  contours: Contour[],
  fillRule: 'nonzero' | 'evenodd'
): boolean {
  let winding = 0;
  for (const { points, closed } of contours) {
    if (!closed) continue;
    const n = points.length / 2;
    for (let i = 0; i < n; i++) {
      const ax = points[i * 2]!;
      const ay = points[i * 2 + 1]!;
      const j = (i + 1) % n;
      const bx = points[j * 2]!;
      const by = points[j * 2 + 1]!;
      const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
      if (ay <= y) {
        if (by > y && side > 0) winding++;
      } else if (by <= y && side < 0) {
        winding--;
      }
    }
  }
  return fillRule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
}

/** Whether a point is within `reach` of a contour's line. */
function nearContour(x: number, y: number, { points, closed }: Contour, reach: number): boolean {
  const n = points.length / 2;
  if (n === 0) return false;
  const reach2 = reach * reach;
  if (n === 1) return (points[0]! - x) ** 2 + (points[1]! - y) ** 2 <= reach2;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const ax = points[i * 2]!;
    const ay = points[i * 2 + 1]!;
    const j = (i + 1) % n;
    const bx = points[j * 2]!;
    const by = points[j * 2 + 1]!;
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
    if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= reach2) return true;
  }
  return false;
}

const fillRuleOf = (node: DrawnShape) =>
  node.type === 'path' ? (node.fillRule ?? 'nonzero') : 'nonzero';

/**
 * Whether a world point hits a shape as the canvas draws it (`world`: its
 * world transform; `grace`: in world units). With `byArea`, its outline's
 * inside, whatever it paints, and near its line.
 */
export function shapeHitAt(
  node: DrawnShape,
  world: Matrix3,
  point: Vector2,
  grace: number,
  byArea = false
): boolean {
  const inverse = mat3.invert(world);
  if (!inverse) return false;
  const local = mat3.transformPoint(inverse, point);
  const { contours, box } = outlineOf(node);
  const paint = paintOf(node);
  if (
    areaCounts(contours, paint, byArea) &&
    fillsPoint(local.x, local.y, contours, fillRuleOf(node))
  ) {
    return true;
  }
  const reach = (byArea ? 0 : paint.reach) + grace / matrixScale(world);
  if (
    local.x < box.minX - reach ||
    local.x > box.maxX + reach ||
    local.y < box.minY - reach ||
    local.y > box.maxY + reach
  ) {
    return false;
  }
  return contours.some((contour) => nearContour(local.x, local.y, contour, reach));
}

/** Whether segment AB meets a box (Liang–Barsky). */
function segmentMeetsBox(ax: number, ay: number, bx: number, by: number, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const edges: Array<[number, number]> = [
    [-dx, ax - box.minX],
    [dx, box.maxX - ax],
    [-dy, ay - box.minY],
    [dy, box.maxY - ay],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return true;
}

/**
 * Whether a shape's line comes within `reach` (world units) of a world
 * rectangle: crosses it or lies in it.
 */
export function shapeLineTouchesRect(
  node: DrawnShape,
  world: Matrix3,
  rect: Rect,
  reach: number
): boolean {
  const box: Box = {
    minX: rect.x - reach,
    minY: rect.y - reach,
    maxX: rect.x + rect.width + reach,
    maxY: rect.y + rect.height + reach,
  };
  for (const { points, closed } of shapeContours(node)) {
    const n = points.length / 2;
    let previous: Vector2 | null = null;
    let first: Vector2 | null = null;
    for (let i = 0; i < n; i++) {
      const p = mat3.transformPoint(world, { x: points[i * 2]!, y: points[i * 2 + 1]! });
      if (previous) {
        if (segmentMeetsBox(previous.x, previous.y, p.x, p.y, box)) return true;
      } else if (p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY) {
        return true;
      }
      first ??= p;
      previous = p;
    }
    if (
      closed &&
      previous &&
      first &&
      segmentMeetsBox(previous.x, previous.y, first.x, first.y, box)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a world rectangle touches a shape as the canvas draws it: its line
 * (with its strokes' reach and the grace) crosses or lies in the box, or the
 * box lies in its fill.
 */
export function shapeTouchesRect(
  node: DrawnShape,
  world: Matrix3,
  rect: Rect,
  grace: number,
  byArea = false
): boolean {
  const contours = shapeContours(node);
  const paint = paintOf(node);
  const reach = (byArea ? 0 : paint.reach) * matrixScale(world) + grace;
  if (shapeLineTouchesRect(node, world, rect, reach)) return true;
  // No line meets it: the box is wholly in the fill, or out of it
  if (!areaCounts(contours, paint, byArea)) return false;
  const inverse = mat3.invert(world);
  if (!inverse) return false;
  const middle = mat3.transformPoint(inverse, {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  });
  return fillsPoint(middle.x, middle.y, contours, fillRuleOf(node));
}

/** Whether a world point lies inside a shape's outline, whatever it paints (a mask, a boolean group's layer). */
export function shapeAreaAt(node: DrawnShape, world: Matrix3, point: Vector2): boolean {
  const inverse = mat3.invert(world);
  if (!inverse) return false;
  const local = mat3.transformPoint(inverse, point);
  return fillsPoint(local.x, local.y, shapeContours(node), fillRuleOf(node));
}

/** Whether a world point is within `reach` (world units) of a shape's line. */
export function shapeLineNear(
  node: DrawnShape,
  world: Matrix3,
  point: Vector2,
  reach: number
): boolean {
  const inverse = mat3.invert(world);
  if (!inverse) return false;
  const local = mat3.transformPoint(inverse, point);
  const r = reach / matrixScale(world);
  return shapeContours(node).some((contour) => nearContour(local.x, local.y, contour, r));
}
