/**
 * Cutting a shape without losing its curves (T7.3, D19).
 *
 * The clipper works on flattened outlines, so what it gives back is a
 * polyline. Here each contour is flattened on the page with the curve
 * parameter of every vertex kept (segment index + t), so a cut can be told
 * where on the curve it fell:
 * - a line (an open path, a shape drawn by its stroke alone) is cut where
 *   the eraser's trail covers it, and the pieces left are the curve itself,
 *   split exactly (de Casteljau) at the cuts;
 * - a filled shape's erased outline is mapped back onto the contours it was
 *   made from: each stretch that runs along one of them becomes that
 *   contour's own curves between the two parameters, and the cut edge the
 *   trail left is refitted as a few smooth curves.
 */

import type { Matrix3, PathPoint, Vector2 } from '@quar/types';
import type { MultiPolygon, Ring } from 'polygon-clipping';
import { mat3 } from '../math';
import { getAbsoluteControlPoints, reversePath, splitSegment } from './pathUtils';
import { simplifyContour, transformContour } from './pathEditing';

/** A contour flattened on the page, each vertex with the curve parameter it's at. */
export interface TrackedContour {
  /** The contour in its own space. */
  points: PathPoint[];
  closed: boolean;
  /** Its vertices on the page; a closed contour's first isn't repeated at the end. */
  ring: Ring;
  /** Each vertex's parameter: the segment it's on, plus t along it. */
  params: number[];
  /** How many segments the contour has (its parameter runs from 0 to this). */
  segments: number;
}

const EPS = 1e-9;
/** At most this many steps flatten one segment. */
const MAX_STEPS = 512;

/**
 * A contour flattened on the page (`matrix` takes its own space there), to
 * within `tolerance` there, keeping each vertex's curve parameter.
 */
export function trackContour(
  points: PathPoint[],
  closed: boolean,
  matrix: Matrix3,
  tolerance: number
): TrackedContour {
  const n = points.length;
  const segments = n < 2 ? 0 : closed ? n : n - 1;
  const ring: Ring = [];
  const params: number[] = [];
  const push = (p: Vector2, param: number) => {
    const last = ring[ring.length - 1];
    if (last && Math.abs(last[0] - p.x) < EPS && Math.abs(last[1] - p.y) < EPS) return;
    ring.push([p.x, p.y]);
    params.push(param);
  };
  const tol = Math.max(tolerance, 1e-6);
  if (n === 1) push(mat3.transformPoint(matrix, points[0]!.position), 0);
  for (let i = 0; i < segments; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const { cp1, cp2 } = getAbsoluteControlPoints(a, b);
    const p0 = mat3.transformPoint(matrix, a.position);
    const p1 = mat3.transformPoint(matrix, cp1);
    const p2 = mat3.transformPoint(matrix, cp2);
    const p3 = mat3.transformPoint(matrix, b.position);
    // Uniform steps fine enough for the curve's bend (|B''| ≤ 6·max second difference)
    const bend = Math.max(
      Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y),
      Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y)
    );
    const straight = !a.handleOut && !b.handleIn;
    const steps = straight
      ? 1
      : Math.min(MAX_STEPS, Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / tol))));
    if (i === 0) push(p0, 0);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      push(cubicAt(p0, p1, p2, p3, t), i + t);
    }
  }
  // A closed contour comes back to its start: that vertex isn't repeated
  if (closed && ring.length > 1) {
    const first = ring[0]!;
    const last = ring[ring.length - 1]!;
    if (Math.abs(first[0] - last[0]) < EPS && Math.abs(first[1] - last[1]) < EPS) {
      ring.pop();
      params.pop();
    }
  }
  return { points, closed, ring, params, segments };
}

/** The ring as the clipper takes it: closed, its first vertex repeated last. */
export function closedRing(contour: TrackedContour): Ring {
  const first = contour.ring[0];
  return first ? [...contour.ring, [first[0], first[1]]] : [];
}

function cubicAt(p0: Vector2, p1: Vector2, p2: Vector2, p3: Vector2, t: number): Vector2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/**
 * The stretch of a contour from parameter `from` to `to` (from < to; on a
 * closed contour `to` may go past its last segment, round to the start), as
 * an open contour: the curve itself, split exactly where it starts and ends.
 * An open contour's parameters stay within its segments.
 */
export function subContour(points: PathPoint[], from: number, to: number): PathPoint[] {
  const n = points.length;
  const at = (i: number) => points[((i % n) + n) % n]!;
  let i0 = Math.floor(from);
  let t0 = from - i0;
  let i1 = Math.floor(to);
  let t1 = to - i1;
  if (t0 > 1 - EPS) {
    i0 += 1;
    t0 = 0;
  }
  if (t1 < EPS && i1 > i0) {
    i1 -= 1;
    t1 = 1;
  }
  const opened = (point: PathPoint, side: 'handleIn' | 'handleOut') => ({ ...point, [side]: null });

  if (i0 >= i1) {
    // Within one segment
    const a = at(i0);
    const b = at(i0 + 1);
    let start = a;
    let end = b;
    if (t0 > EPS) {
      const first = splitAt(a, b, t0);
      start = first.point;
      end = first.end;
    }
    const u = t0 > EPS ? (t1 - t0) / (1 - t0) : t1;
    if (u < 1 - EPS) {
      const second = splitAt(start, end, u);
      start = second.start;
      end = second.point;
    }
    return [opened(start, 'handleIn'), opened(end, 'handleOut')];
  }

  const out: PathPoint[] = [];
  // The first segment from t0 on; `carry` is the next point, its handle in as split
  let carry: PathPoint;
  if (t0 > EPS) {
    const first = splitAt(at(i0), at(i0 + 1), t0);
    out.push(opened(first.point, 'handleIn'));
    carry = first.end;
  } else {
    out.push(opened(at(i0), 'handleIn'));
    carry = at(i0 + 1);
  }
  // Whole segments between
  for (let i = i0 + 1; i < i1; i++) {
    out.push(carry);
    carry = at(i + 1);
  }
  // The last segment up to t1
  const last = at(i1 + 1);
  if (t1 < 1 - EPS) {
    const end = splitAt(carry, last, t1);
    out.push(end.start, opened(end.point, 'handleOut'));
  } else {
    out.push(carry, opened(last, 'handleOut'));
  }
  return out;
}

/**
 * A segment split at its parameter as trackContour counts it: a curve's
 * cubic t (as splitSegment takes it), a straight segment's share of its
 * length.
 */
function splitAt(
  a: PathPoint,
  b: PathPoint,
  t: number
): { start: PathPoint; point: PathPoint; end: PathPoint } {
  if (a.handleOut || b.handleIn) return splitSegment(a, b, t);
  const x = a.position.x + (b.position.x - a.position.x) * t;
  const y = a.position.y + (b.position.y - a.position.y) * t;
  return {
    start: a,
    point: { position: { x, y }, handleIn: null, handleOut: null, type: 'corner' },
    end: b,
  };
}

// ============================================================================
// Lines
// ============================================================================

/**
 * Where a line (a contour drawn by its stroke) stays once the trail is taken
 * out of it: the parameter ranges of it outside `trail` (by nonzero winding,
 * so a trail crossing itself covers where it crosses), each [from, to] as
 * subContour takes it. Null when the trail doesn't reach it; empty when it
 * covers it.
 */
export function rangesOutside(
  contour: TrackedContour,
  trail: MultiPolygon
): Array<[number, number]> | null {
  const { ring, params, closed, segments } = contour;
  const count = ring.length;
  if (count < 2 || segments === 0) return null;
  const edges = closed ? count : count - 1;
  const paramAt = (k: number) => (k === count ? segments : params[k]!);

  // Where its edges cross the trail's, as parameters along it
  const trailEdges: Array<[number, number, number, number]> = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const polygon of trail) {
    for (const r of polygon) {
      for (let i = 0; i < r.length; i++) {
        const [ax, ay] = r[i]!;
        const [bx, by] = r[(i + 1) % r.length]!;
        if (ax === bx && ay === by) continue;
        trailEdges.push([ax, ay, bx, by]);
        minX = Math.min(minX, ax);
        maxX = Math.max(maxX, ax);
        minY = Math.min(minY, ay);
        maxY = Math.max(maxY, ay);
      }
    }
  }
  if (trailEdges.length === 0) return null;
  const breaks: number[] = [0, segments];
  for (let k = 0; k < edges; k++) {
    const [ax, ay] = ring[k]!;
    const [bx, by] = ring[(k + 1) % count]!;
    if (
      Math.max(ax, bx) < minX ||
      Math.min(ax, bx) > maxX ||
      Math.max(ay, by) < minY ||
      Math.min(ay, by) > maxY
    ) {
      continue;
    }
    const pa = paramAt(k);
    const pb = paramAt(k + 1);
    for (const [cx, cy, dx, dy] of trailEdges) {
      const u = crossing(ax, ay, bx, by, cx, cy, dx, dy);
      if (u !== null) breaks.push(pa + u * (pb - pa));
    }
  }
  breaks.sort((a, b) => a - b);

  // Each stretch between crossings is wholly in the trail or out of it
  const outside: Array<[number, number]> = [];
  let touched = false;
  for (let j = 0; j < breaks.length - 1; j++) {
    const from = breaks[j]!;
    const to = breaks[j + 1]!;
    if (to - from < EPS) continue;
    const mid = pointAtParam(contour, (from + to) / 2);
    if (insideTrail(mid, trail)) {
      touched = true;
      continue;
    }
    const last = outside[outside.length - 1];
    if (last && Math.abs(last[1] - from) < EPS) last[1] = to;
    else outside.push([from, to]);
  }
  if (!touched) return null;
  // Round the start of a closed contour, the last stretch goes on into the first
  if (closed && outside.length > 1) {
    const first = outside[0]!;
    const last = outside[outside.length - 1]!;
    if (first[0] < EPS && last[1] > segments - EPS) {
      outside.shift();
      last[1] = segments + first[1];
    }
  }
  return outside;
}

/** The point at a parameter, on the flattened contour. */
function pointAtParam(contour: TrackedContour, param: number): [number, number] {
  const { ring, params, segments } = contour;
  const count = ring.length;
  const paramAt = (k: number) => (k === count ? segments : params[k]!);
  // The edge holding it (params ascend)
  let lo = 0;
  let hi = contour.closed ? count : count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (paramAt(mid) <= param) lo = mid;
    else hi = mid;
  }
  const a = ring[lo]!;
  const b = ring[hi % count]!;
  const pa = paramAt(lo);
  const pb = paramAt(hi);
  const u = pb - pa > EPS ? (param - pa) / (pb - pa) : 0;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

/** Where along AB (0–1) it crosses CD, or null. */
function crossing(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const qx = cx - ax;
  const qy = cy - ay;
  const u = (qx * sy - qy * sx) / denominator;
  const v = (qx * ry - qy * rx) / denominator;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? u : null;
}

/** Whether the trail's rings wind round a point (nonzero). */
function insideTrail(point: [number, number], polygons: MultiPolygon): boolean {
  const [x, y] = point;
  let winding = 0;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]!;
        const [xj, yj] = ring[j]!;
        const side = (xi - xj) * (y - yj) - (x - xj) * (yi - yj);
        if (yj <= y) {
          if (yi > y && side > 0) winding++;
        } else if (yi <= y && side < 0) {
          winding--;
        }
      }
    }
  }
  return winding !== 0;
}

// ============================================================================
// Filled shapes
// ============================================================================

/** What an erased outline was made from. */
export interface CutSource {
  contour: TrackedContour;
  /** From the contour's own space into the layer's; null when they're the same. */
  toLayer: Matrix3 | null;
  /**
   * Its stretches are refitted as smooth curves, to `tolerance` in its own
   * space: the trail's outline, a polyline on the page.
   */
  refit?: boolean;
}

/** Where a vertex of the result lies on a source: its place among the source's vertices. */
interface OnSource {
  source: number;
  /** Vertex index, plus how far along the edge to the next one. */
  place: number;
}

/**
 * The clipper's result rings as contours in the layer's space (`toLayer`
 * takes the page there), each stretch along a source as that source's own
 * curves. A stretch that runs along none of them stays straight, as the
 * clipper drew it.
 */
export function curvedContours(
  result: MultiPolygon,
  sources: CutSource[],
  toLayer: Matrix3,
  tolerance: number
): PathPoint[][] {
  const exact = new Map<string, OnSource[]>();
  sources.forEach(({ contour }, source) => {
    contour.ring.forEach(([x, y], place) => {
      const key = `${x},${y}`;
      const list = exact.get(key);
      if (list) list.push({ source, place });
      else exact.set(key, [{ source, place }]);
    });
  });
  const contours: PathPoint[][] = [];
  for (const polygon of result) {
    for (const raw of polygon) {
      const ring = openRing(raw);
      if (ring.length < 3) continue;
      let rebuilt: PathPoint[] | null = null;
      try {
        rebuilt = rebuildRing(ring, sources, exact, toLayer, tolerance);
      } catch {
        rebuilt = null;
      }
      contours.push(rebuilt && rebuilt.length >= 2 ? rebuilt : straightContour(ring, toLayer));
    }
  }
  return contours;
}

/** A result ring without its repeated last vertex. */
function openRing(ring: Ring): Ring {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first && last && ring.length > 1 && first[0] === last[0] && first[1] === last[1]
    ? ring.slice(0, -1)
    : ring;
}

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function straightContour(ring: Ring, toLayer: Matrix3): PathPoint[] {
  return ring.map(([x, y]) => {
    const p = mat3.transformPoint(toLayer, { x, y });
    return corner(p.x, p.y);
  });
}

/** An edge of the result ring: along a source (which way), or straight. */
interface EdgeLabel {
  source: number;
  forward: boolean;
  from: OnSource;
  to: OnSource;
}

function rebuildRing(
  ring: Ring,
  sources: CutSource[],
  exact: Map<string, OnSource[]>,
  toLayer: Matrix3,
  tolerance: number
): PathPoint[] | null {
  const count = ring.length;
  const scale = ring.reduce((m, [x, y]) => Math.max(m, Math.abs(x), Math.abs(y)), 1);
  const near = 1e-7 * scale;
  const on = ring.map(([x, y]) => exact.get(`${x},${y}`) ?? onEdges(x, y, sources, near));

  // Each edge: along which source, which way
  const labels: Array<EdgeLabel | null> = [];
  for (let k = 0; k < count; k++) {
    labels.push(labelEdge(ring, k, on[k]!, on[(k + 1) % count]!, sources, near));
  }
  const sameRun = (a: EdgeLabel | null, b: EdgeLabel | null) =>
    a !== null && b !== null && a.source === b.source && a.forward === b.forward;

  // The whole ring along one source: that contour as it is
  const first = labels[0] ?? null;
  if (first && labels.every((label) => sameRun(label, first))) {
    const { contour, toLayer: own } = sources[first.source]!;
    if (contour.closed) {
      const whole = first.forward ? contour.points : reversePath(contour.points);
      return own ? transformContour(whole, own) : whole;
    }
  }

  // Start where a run starts, so none is split in two
  let start = 0;
  for (let k = 0; k < count; k++) {
    if (!sameRun(labels[(k - 1 + count) % count]!, labels[k]!)) {
      start = k;
      break;
    }
  }
  const pieces: Array<{ points: PathPoint[]; exactEnds: boolean }> = [];
  let k = 0;
  while (k < count) {
    const index = (start + k) % count;
    const label = labels[index]!;
    if (!label) {
      const [ax, ay] = ring[index]!;
      const [bx, by] = ring[(index + 1) % count]!;
      const a = mat3.transformPoint(toLayer, { x: ax, y: ay });
      const b = mat3.transformPoint(toLayer, { x: bx, y: by });
      pieces.push({ points: [corner(a.x, a.y), corner(b.x, b.y)], exactEnds: false });
      k++;
      continue;
    }
    let end = k;
    while (end + 1 < count && sameRun(labels[(start + end + 1) % count]!, label)) end++;
    const last = labels[(start + end) % count]!;
    pieces.push(runPiece(sources[label.source]!, label.from, last.to, label.forward, tolerance));
    k = end + 1;
  }
  return joinPieces(pieces);
}

/** Where a vertex the sources don't have lies on their edges (a crossing, or one the clipper moved). */
function onEdges(x: number, y: number, sources: CutSource[], near: number): OnSource[] {
  const found: OnSource[] = [];
  sources.forEach(({ contour }, source) => {
    const { ring, closed } = contour;
    const edges = closed ? ring.length : ring.length - 1;
    for (let k = 0; k < edges; k++) {
      const [ax, ay] = ring[k]!;
      const [bx, by] = ring[(k + 1) % ring.length]!;
      const dx = bx - ax;
      const dy = by - ay;
      const length2 = dx * dx + dy * dy;
      const u =
        length2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
      if (Math.hypot(ax + dx * u - x, ay + dy * u - y) <= near)
        found.push({ source, place: k + u });
    }
  });
  return found;
}

/**
 * Whether the edge from vertex k to the next runs along a source: both ends
 * on it, with nothing of it between them but vertices on the edge itself
 * (the clipper drops vertices in line with their neighbours).
 */
function labelEdge(
  ring: Ring,
  k: number,
  fromOn: OnSource[],
  toOn: OnSource[],
  sources: CutSource[],
  near: number
): EdgeLabel | null {
  const [ax, ay] = ring[k]!;
  const [bx, by] = ring[(k + 1) % ring.length]!;
  let best: (EdgeLabel & { span: number }) | null = null;
  for (const from of fromOn) {
    for (const to of toOn) {
      if (from.source !== to.source) continue;
      const { contour } = sources[from.source]!;
      for (const forward of [true, false]) {
        const span = spanBetween(contour, from.place, to.place, forward);
        if (span === null || span <= EPS) continue;
        if (best && best.span <= span) continue;
        if (!skippedOnEdge(contour, from.place, span, forward, ax, ay, bx, by, near)) continue;
        best = { source: from.source, forward, from, to, span };
      }
    }
  }
  return best;
}

/** How far it is from one place to another along a contour, going one way (null if it can't). */
function spanBetween(
  contour: TrackedContour,
  from: number,
  to: number,
  forward: boolean
): number | null {
  const count = contour.ring.length;
  const d = forward ? to - from : from - to;
  if (contour.closed) return ((d % count) + count) % count;
  return d >= 0 ? d : null;
}

/** Whether the contour's vertices passed going `span` from `from` all lie on segment AB. */
function skippedOnEdge(
  contour: TrackedContour,
  from: number,
  span: number,
  forward: boolean,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  near: number
): boolean {
  const count = contour.ring.length;
  const step = forward ? 1 : -1;
  // The first whole vertex past `from`, that way
  let place = forward ? Math.floor(from + EPS) + 1 : Math.ceil(from - EPS) - 1;
  let travelled = Math.abs(place - from);
  while (travelled < span - EPS) {
    const [x, y] = contour.ring[((place % count) + count) % count]!;
    if (distanceToSegment(x, y, ax, ay, bx, by) > near) return false;
    place += step;
    travelled += 1;
  }
  return true;
}

function distanceToSegment(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const u = length2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
  return Math.hypot(ax + dx * u - x, ay + dy * u - y);
}

/** A place among a contour's vertices as its curve parameter. */
function paramOf(contour: TrackedContour, place: number): number {
  const count = contour.ring.length;
  const k = Math.floor(place + EPS);
  const u = Math.max(0, place - k);
  const index = ((k % count) + count) % count;
  const pa = contour.params[index]!;
  if (u < EPS) return pa;
  const next = index + 1;
  const pb = next >= count ? contour.segments : contour.params[next]!;
  return pa + u * (pb - pa);
}

/** A run along a source: its curves between where it starts and ends, in the layer's space. */
function runPiece(
  source: CutSource,
  from: OnSource,
  to: OnSource,
  forward: boolean,
  tolerance: number
): { points: PathPoint[]; exactEnds: boolean } {
  const { contour } = source;
  let a = paramOf(contour, from.place);
  let b = paramOf(contour, to.place);
  let piece: PathPoint[];
  if (forward) {
    if (contour.closed && b <= a + EPS) b += contour.segments;
    piece = subContour(contour.points, a, b);
  } else {
    if (contour.closed && a <= b + EPS) a += contour.segments;
    piece = reversePath(subContour(contour.points, b, a));
  }
  // A polyline outline (the trail's): its stretch as a few smooth curves,
  // fitted in its own space (the page, where the tolerance is)
  const points = source.refit ? simplifyContour(piece, false, tolerance) : piece;
  return {
    points: source.toLayer ? transformContour(points, source.toLayer) : points,
    exactEnds: !source.refit,
  };
}

/**
 * Pieces end to end round the ring: where two meet, one point with the
 * handle in of the first and out of the second, at the end exactly on a
 * source's curve when either has one.
 */
function joinPieces(pieces: Array<{ points: PathPoint[]; exactEnds: boolean }>): PathPoint[] {
  const out: PathPoint[] = [];
  let lastExact = false;
  const meet = (end: PathPoint, start: PathPoint, endExact: boolean, startExact: boolean) => ({
    position: endExact || !startExact ? end.position : start.position,
    handleIn: end.handleIn,
    handleOut: start.handleOut,
    type: 'corner' as const,
  });
  for (const piece of pieces) {
    if (piece.points.length < 2) continue;
    const end = out.pop();
    if (end) {
      out.push(meet(end, piece.points[0]!, lastExact, piece.exactEnds), ...piece.points.slice(1));
    } else {
      out.push(...piece.points);
    }
    lastExact = piece.exactEnds;
  }
  // Round the ring: the last point is the first
  const end = out.length > 2 ? out.pop() : undefined;
  if (end) {
    const firstExact = pieces.find((piece) => piece.points.length >= 2)?.exactEnds ?? false;
    out[0] = meet(end, out[0]!, lastExact, firstExact);
  }
  return out;
}
