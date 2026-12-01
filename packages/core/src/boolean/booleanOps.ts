/**
 * Boolean Operations for Quar Animator
 * Union, Subtract (Difference), Intersect, Exclude (XOR) on shape nodes.
 * Uses polygon-clipping for robust polygon boolean operations.
 */

import polygonClipping from 'polygon-clipping';
import type { MultiPolygon, Polygon, Ring } from 'polygon-clipping';
import type {
  Node,
  PathNode,
  PathPoint,
  RectangleNode,
  EllipseNode,
  PolygonNode,
  GroupNode,
  Fill,
  Stroke,
  Matrix3,
  Vector2,
} from '@quar/types';
import { mat3 } from '../math';
import { contoursInteract } from '../rendering/contourTriangulation';
import {
  tessellatePathToVertices,
  createRectanglePath,
  createEllipsePath,
  createPolygonPath,
  createStarPath,
  applyCornerRadius,
} from '../path/pathUtils';

// ============================================================================
// Types
// ============================================================================

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

// ============================================================================
// Node → Polygon Conversion
// ============================================================================

/**
 * Convert any shape node to polygon-clipping MultiPolygon format.
 * Tessellates curves to straight segments and applies world transform.
 */
export function nodeToPolygon(
  node: Node,
  worldTransform: Matrix3,
  tolerance: number = 1.0
): MultiPolygon | null {
  const rings = nodeWorldRings(node, worldTransform, tolerance);
  return rings ? ringsToPolygon(rings, fillRuleOf(node)) : null;
}

/**
 * A shape's contours on the page, tessellated (each ring closed, its first
 * point repeated last), not yet resolved by its fill rule. Null for a node
 * with no closed outline.
 */
export function nodeWorldRings(
  node: Node,
  worldTransform: Matrix3,
  tolerance: number = 1.0
): Ring[] | null {
  const contours = nodeToContours(node, tolerance);
  if (!contours || contours.length === 0) return null;
  return contours.map((contour) =>
    contour.map((pt) => {
      const tp = mat3.transformPoint(worldTransform, pt);
      return [tp.x, tp.y] as [number, number];
    })
  );
}

/** The rule a node's contours fill by: a path's own (nonzero by default), else nonzero. */
export function fillRuleOf(node: Node): 'nonzero' | 'evenodd' {
  return node.type === 'path' ? (node.fillRule ?? 'nonzero') : 'nonzero';
}

/**
 * The area rings fill by a fill rule, as the canvas draws it, as outer rings
 * and holes. Contours that cross or touch go to the clipper, as the renderer
 * does; cleanly nested or apart ones are classified by their winding numbers.
 */
export function ringsToPolygon(rings: Ring[], fillRule: 'nonzero' | 'evenodd'): MultiPolygon {
  // Single contour → one Polygon (fast path).
  if (rings.length === 1) return [rings];
  if (contoursInteract(rings.map((ring) => new Float32Array(ring.flat())))) {
    const resolved = filledRegion(rings, fillRule);
    if (resolved) return resolved;
  }
  return classifyByWinding(rings, fillRule);
}

/**
 * Outer rings and holes of contours that neither cross nor touch. Each
 * contour separates the winding outside it (its containers') from the
 * winding inside (theirs and its own): it's an outer ring where that goes
 * from unfilled to filled, a hole where it goes back, and draws no edge at
 * all where both sides are filled (a contour inside one winding the same
 * way, under nonzero). DISJOINT contours are polygons of their own, never
 * holes of the first (F003).
 */
function classifyByWinding(rings: Ring[], fillRule: 'nonzero' | 'evenodd'): MultiPolygon {
  const containers = rings.map((ring, i) => {
    const rep = ring[0];
    if (!rep) return [];
    const inside: number[] = [];
    for (let j = 0; j < rings.length; j++) {
      if (j !== i && pointInRing(rep, rings[j]!)) inside.push(j);
    }
    return inside;
  });
  const turns = rings.map((ring) => (ringSignedArea(ring) < 0 ? -1 : 1));
  const filled = (winding: number) => (fillRule === 'evenodd' ? winding % 2 !== 0 : winding !== 0);
  const kinds = rings.map((_ring, i) => {
    const around = containers[i]!;
    const outside = fillRule === 'evenodd' ? around.length : sumTurns(around, turns);
    const inside = fillRule === 'evenodd' ? outside + 1 : outside + turns[i]!;
    if (!filled(outside) && filled(inside)) return 'outer';
    if (filled(outside) && !filled(inside)) return 'hole';
    return 'none';
  });

  const polygons: MultiPolygon = [];
  const polygonOf = new Map<number, number>();
  rings.forEach((ring, i) => {
    if (kinds[i] !== 'outer') return;
    polygonOf.set(i, polygons.length);
    polygons.push([ring]);
  });
  // Each hole in the tightest outer ring round it
  rings.forEach((ring, i) => {
    if (kinds[i] !== 'hole') return;
    let parent = -1;
    for (const j of containers[i]!) {
      if (
        kinds[j] === 'outer' &&
        (parent < 0 || containers[j]!.length > containers[parent]!.length)
      ) {
        parent = j;
      }
    }
    const container = parent >= 0 ? polygons[polygonOf.get(parent) ?? -1] : undefined;
    if (container) container.push(ring);
  });
  return polygons;
}

function sumTurns(ids: number[], turns: number[]): number {
  let sum = 0;
  for (const id of ids) sum += turns[id]!;
  return sum;
}

/** The signed area of a ring (positive counter-clockwise, y up). */
function ringSignedArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/**
 * The region closed contours fill under a fill rule, resolved into simple
 * polygons with holes; null when the clipper fails.
 *
 * - nonzero: as the renderer resolves it (contourTriangulation's
 *   triangulateNonzeroResolved): polygon-clipping applies nonzero within one
 *   ring, so every contour is chained into one ring through a hub point. Each
 *   bridge is walked once each way and cancels, so every point keeps the
 *   winding the separate contours give it: overlaps winding the same way are
 *   filled, a contour winding against its container is a hole.
 * - evenodd: the xor of the contours, the points covered an odd number of times.
 */
function filledRegion(rings: Ring[], fillRule: 'nonzero' | 'evenodd'): MultiPolygon | null {
  const closedRings = rings.filter((ring) => ring.length >= 3);
  if (closedRings.length === 0) return null;
  try {
    if (fillRule === 'evenodd') {
      const [first, ...rest] = closedRings.map((ring): Polygon => [ring]);
      return first ? polygonClipping.xor(first, ...rest) : null;
    }
    const hub = closedRings[0]![0]!;
    const chained: Ring = [];
    for (const ring of closedRings) {
      for (const point of ring) chained.push(point);
      chained.push(ring[0]!, hub);
    }
    return polygonClipping.union([chained]);
  } catch {
    return null;
  }
}

/**
 * Even-odd ray-cast point-in-ring test. `ring` is a closed contour of [x, y].
 */
function pointInRing(pt: [number, number], ring: Ring): boolean {
  const x = pt[0];
  const y = pt[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Get contours (outer + holes) from a node as arrays of Vector2.
 * Returns null for unsupported node types.
 */
function nodeToContours(node: Node, tolerance: number): Vector2[][] | null {
  switch (node.type) {
    case 'rectangle':
      return [rectangleToPoints(node)];
    case 'ellipse':
      return [ellipseToPoints(node, tolerance)];
    case 'polygon':
      return [polygonNodeToPoints(node, tolerance)];
    case 'path':
      return pathToContours(node, tolerance);
    default:
      return null;
  }
}

function rectangleToPoints(node: RectangleNode): Vector2[] {
  const pathPoints = createRectanglePath(
    -node.width * node.transform.anchor.x,
    -node.height * node.transform.anchor.y,
    node.width,
    node.height,
    node.cornerRadius
  );
  return tessellateToVector2(pathPoints, true, 1.0);
}

function ellipseToPoints(node: EllipseNode, tolerance: number): Vector2[] {
  const pathPoints = createEllipsePath(0, 0, node.radiusX, node.radiusY);
  return tessellateToVector2(pathPoints, true, tolerance);
}

function polygonNodeToPoints(node: PolygonNode, tolerance: number): Vector2[] {
  const pathPoints =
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
      : createPolygonPath(0, 0, node.radius, node.sides, Math.PI / 2, node.cornerRadius);
  return tessellateToVector2(pathPoints, true, tolerance);
}

function pathToContours(node: PathNode, tolerance: number): Vector2[][] | null {
  if (node.points.length < 2 || !node.closed) return null;

  const contours: Vector2[][] = [];

  // Primary contour
  const processed = applyCornerRadius(node.points, node.closed);
  contours.push(tessellateToVector2(processed, true, tolerance));

  // Additional subpath contours
  if (node.subpaths) {
    for (const sp of node.subpaths) {
      if (sp.length >= 2) {
        const processedSp = applyCornerRadius(sp, true);
        contours.push(tessellateToVector2(processedSp, true, tolerance));
      }
    }
  }

  return contours;
}

function tessellateToVector2(points: PathPoint[], closed: boolean, tolerance: number): Vector2[] {
  const flat = tessellatePathToVertices(points, closed, tolerance);
  const result: Vector2[] = [];
  for (let i = 0; i < flat.length; i += 2) {
    result.push({ x: flat[i]!, y: flat[i + 1]! });
  }
  // polygon-clipping expects closed rings (first == last point).
  // tessellatePathToVertices removes the duplicate closing vertex (earcut needs it removed),
  // so re-add it here for polygon-clipping input.
  if (closed && result.length >= 3) {
    const first = result[0]!;
    const last = result[result.length - 1]!;
    if (Math.abs(first.x - last.x) > 1e-10 || Math.abs(first.y - last.y) > 1e-10) {
      result.push({ x: first.x, y: first.y });
    }
  }
  return result;
}

// ============================================================================
// Boolean Operation Execution
// ============================================================================

/**
 * Execute a boolean operation on two polygon-clipping MultiPolygon inputs.
 */
export function performBoolean(
  polyA: MultiPolygon,
  polyB: MultiPolygon,
  op: BooleanOp
): MultiPolygon {
  // Pass polyB as a single geometry operand (not spread). Spreading a
  // multi-part MultiPolygon turns each piece into a separate operand, which is
  // wrong for intersect: intersection(A, ...[B1,B2]) computes A ∩ B1 ∩ B2
  // instead of A ∩ (B1 ∪ B2). The unspread form is correct for every op.
  switch (op) {
    case 'union':
      return polygonClipping.union(polyA, polyB);
    case 'subtract':
      return polygonClipping.difference(polyA, polyB);
    case 'intersect':
      return polygonClipping.intersection(polyA, polyB);
    case 'exclude':
      return polygonClipping.xor(polyA, polyB);
  }
}

// ============================================================================
// Result → Node Conversion
// ============================================================================

/**
 * Convert a polygon-clipping MultiPolygon result to PathPoint contours.
 * Each ring becomes a contour of corner PathPoints.
 */
export function polygonToContours(result: MultiPolygon): PathPoint[][] {
  const contours: PathPoint[][] = [];

  for (const polygon of result) {
    for (const ring of polygon) {
      if (ring.length < 3) continue;
      const points: PathPoint[] = ring.map(([x, y]) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      }));
      // polygon-clipping returns rings with first==last; remove duplicate closing point
      if (
        points.length > 1 &&
        points[0]!.position.x === points[points.length - 1]!.position.x &&
        points[0]!.position.y === points[points.length - 1]!.position.y
      ) {
        points.pop();
      }
      if (points.length >= 3) {
        contours.push(points);
      }
    }
  }

  return contours;
}

/**
 * Create a centered PathNode from boolean result contours.
 * First contour → `points`, rest → `subpaths`.
 */
export function createBooleanResultNode(
  contours: PathPoint[][],
  fills: Fill[],
  strokes: Stroke[],
  name: string,
  generateId: () => string
): PathNode | null {
  if (contours.length === 0) return null;

  // Compute bounding box center across all contours
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const contour of contours) {
    for (const pt of contour) {
      if (pt.position.x < minX) minX = pt.position.x;
      if (pt.position.x > maxX) maxX = pt.position.x;
      if (pt.position.y < minY) minY = pt.position.y;
      if (pt.position.y > maxY) maxY = pt.position.y;
    }
  }
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };

  // Center all contours
  const centeredContours = contours.map((contour) =>
    contour.map((pt) => ({
      ...pt,
      position: { x: pt.position.x - center.x, y: pt.position.y - center.y },
    }))
  );

  const primaryContour = centeredContours[0]!;
  const subpaths = centeredContours.length > 1 ? centeredContours.slice(1) : undefined;

  return {
    id: generateId(),
    name,
    type: 'path',
    parent: null,
    children: [],
    transform: {
      position: center,
      rotation: 0,
      scale: { x: 1, y: 1 },
      anchor: { x: 0.5, y: 0.5 },
      skew: { x: 0, y: 0 },
    },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points: primaryContour,
    subpaths,
    closed: true,
    fillRule: subpaths ? 'evenodd' : undefined,
    fills: fills.length > 0 ? fills : [],
    strokes: strokes.length > 0 ? strokes : [],
  };
}

// ============================================================================
// Erased Brush Strokes
// ============================================================================

/**
 * A brush stroke redrawn (its Width or Profile changed) as `outline`, with
 * what the Eraser took out of it (brushData.erased) taken out again. Only
 * the parts over the stroke as it is now are kept, so a piece the Eraser cut
 * off stays that piece. With nothing erased, the outline as it is; with
 * nothing left, the stroke as it was.
 */
export function reshapedBrushStroke(
  outline: PathPoint[],
  stroke: PathNode
): Pick<PathNode, 'points' | 'subpaths' | 'fillRule'> {
  const erased = stroke.brushData?.erased;
  if (!erased || erased.length === 0) {
    return { points: outline, subpaths: undefined, fillRule: stroke.fillRule };
  }
  const unchanged = { points: stroke.points, subpaths: stroke.subpaths, fillRule: stroke.fillRule };
  const identity = mat3.identity();
  const redrawn = nodeToPolygon(
    { ...stroke, points: outline, subpaths: undefined, closed: true },
    identity
  );
  const now = nodeToPolygon(stroke, identity);
  if (!redrawn) return unchanged;
  const taken: MultiPolygon = erased.map((polygon) =>
    polygon.map((ring) => ring.map((p): [number, number] => [p.x, p.y]))
  );

  let kept: MultiPolygon;
  try {
    const left = performBoolean(redrawn, taken, 'subtract');
    kept = now
      ? left.filter((polygon) => performBoolean([polygon], now, 'intersect').length > 0)
      : left;
  } catch {
    return unchanged; // polygon-clipping can throw on degenerate input
  }
  const contours = polygonToContours(kept);
  const [points, ...subpaths] = contours;
  if (!points) return unchanged;
  return subpaths.length > 0
    ? { points, subpaths, fillRule: 'evenodd' }
    : { points, subpaths: undefined, fillRule: stroke.fillRule };
}

// ============================================================================
// Boolean Group Computation (non-destructive)
// ============================================================================

const MAX_BOOLEAN_GROUP_DEPTH = 10;

/**
 * Compute the boolean result of a boolean group's children.
 * Each child is converted to a polygon using its local transform (relative to the group).
 * Nested boolean groups are recursively computed.
 * Returns tessellated contours as PathPoint[][] ready for rendering, or null if empty.
 */
export function computeBooleanGroupResult(
  children: Node[],
  childLocalTransforms: Matrix3[],
  op: BooleanOp,
  depth: number = 0
): PathPoint[][] | null {
  if (children.length < 2 || depth > MAX_BOOLEAN_GROUP_DEPTH) return null;

  // Convert first child to polygon
  let accum = childToPolygon(children[0]!, childLocalTransforms[0]!, depth);
  if (!accum) return null;

  // Iteratively apply the operation
  for (let i = 1; i < children.length; i++) {
    const poly = childToPolygon(children[i]!, childLocalTransforms[i]!, depth);
    if (!poly) continue;
    accum = performBoolean(accum, poly, op);
  }

  if (!accum || accum.length === 0) return null;

  const contours = polygonToContours(accum);
  return contours.length > 0 ? contours : null;
}

/**
 * Convert a child node to a MultiPolygon, handling nested boolean groups recursively.
 */
function childToPolygon(node: Node, worldTransform: Matrix3, depth: number): MultiPolygon | null {
  // If this child is itself a boolean group, recursively compute its result
  if (node.type === 'group' && node.booleanOp) {
    return computeNestedBooleanGroup(node, worldTransform, depth);
  }
  return nodeToPolygon(node, worldTransform);
}

/**
 * Recursively compute a nested boolean group's polygon result.
 * Builds a temporary PathNode-like structure from the recursive result,
 * then passes it through nodeToPolygon.
 */
function computeNestedBooleanGroup(
  group: GroupNode,
  groupWorldTransform: Matrix3,
  depth: number
): MultiPolygon | null {
  // For nested groups, we need the children's transforms to be in the group's local space.
  // Since we don't have the SceneGraph here, we just return null for nested boolean groups
  // without children data. The ShapeRenderer will handle this at render time.
  // This function is called from the ShapeRenderer where children are available.
  // For now, return null — the ShapeRenderer supplies children explicitly.
  void group;
  void groupWorldTransform;
  void depth;
  return null;
}

// ============================================================================
// High-Level Boolean Operation
// ============================================================================

/**
 * Perform a boolean operation across multiple nodes.
 * Nodes are processed in order: result = A op B op C op ...
 * Returns the resulting PathNode, or null if the result is empty.
 */
/** Supplies a boolean group's children and their world transforms so nested
 *  boolean groups can be flattened recursively. */
export type ResolveGroupChildren = (
  group: GroupNode
) => { children: Node[]; worldTransforms: Matrix3[] } | null;

export function booleanOperation(
  nodes: Node[],
  worldTransforms: Matrix3[],
  op: BooleanOp,
  generateId: () => string,
  resolveGroupChildren?: ResolveGroupChildren
): PathNode | null {
  if (nodes.length < 2) return null;

  // Convert a node to a MultiPolygon. If it is itself a boolean group and a
  // resolver is supplied, recursively fold its children with its own op — so a
  // nested boolean group's geometry is preserved rather than dropped (which
  // previously lost that artwork when the group was flattened).
  const toPolygon = (node: Node, transform: Matrix3, depth: number): MultiPolygon | null => {
    if (
      node.type === 'group' &&
      node.booleanOp &&
      resolveGroupChildren &&
      depth < MAX_BOOLEAN_GROUP_DEPTH
    ) {
      const resolved = resolveGroupChildren(node);
      if (!resolved || resolved.children.length < 2) return null;
      let acc: MultiPolygon | null = null;
      for (let i = 0; i < resolved.children.length; i++) {
        const poly = toPolygon(resolved.children[i]!, resolved.worldTransforms[i]!, depth + 1);
        if (!poly) continue;
        acc = acc ? performBoolean(acc, poly, node.booleanOp) : poly;
      }
      return acc && acc.length > 0 ? acc : null;
    }
    return nodeToPolygon(node, transform);
  };

  // Convert first node to polygon
  let accum = toPolygon(nodes[0]!, worldTransforms[0]!, 0);
  if (!accum) return null;

  // Iteratively apply the operation with each subsequent node
  for (let i = 1; i < nodes.length; i++) {
    const poly = toPolygon(nodes[i]!, worldTransforms[i]!, 0);
    if (!poly) continue;
    accum = performBoolean(accum, poly, op);
  }

  if (!accum || accum.length === 0) return null;

  // Convert result to contours
  const contours = polygonToContours(accum);
  if (contours.length === 0) return null;

  // Use fills/strokes from the first node
  const firstNode = nodes[0]!;
  const fills: Fill[] = 'fills' in firstNode ? (firstNode as { fills: Fill[] }).fills : [];
  const strokes: Stroke[] =
    'strokes' in firstNode ? (firstNode as { strokes: Stroke[] }).strokes : [];

  const opNames: Record<BooleanOp, string> = {
    union: 'Union',
    subtract: 'Subtract',
    intersect: 'Intersect',
    exclude: 'Exclude',
  };

  return createBooleanResultNode(contours, fills, strokes, opNames[op], generateId);
}
