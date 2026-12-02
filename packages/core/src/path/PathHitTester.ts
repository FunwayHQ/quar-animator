/**
 * What's under the pointer on a path (T3.4, P2, P10, P17): the one
 * hit-tester Direct Selection, the Pen and the Direct Selection overlay use.
 *
 * - The nearest target wins, each within its own reach (on screen, so the
 *   caller passes reaches in page units for the zoom). On a tie the first
 *   listed wins: layers are listed topmost first, and a layer's points come
 *   before the picked points' handles, so a point beats a handle.
 * - Points are where they're drawn: a layer's world matrix, or for a shape
 *   its bones bend, each point's own map (`pointFrameLookup`).
 * - A tester remembers each layer's world matrix, pose and point frames, so
 *   a bound shape is posed once however many points are tested: make one for
 *   each event (or gesture), as the scene can change between them.
 * - Its points come from `vertexSource`: a path's points, a picture's corners.
 */

import type { Matrix3, Node, PathPoint, Vector2 } from '@quar/types';
import type { SceneGraph } from '../SceneGraph';
import { mat3 } from '../math';
import { nearestPathSegment, pointFrameLookup, type PathSkinPose } from './pathEditing';
import { editablePoints, outlinePath } from './vertexSource';

/** Something to take hold of, where it is on the page and how far it reaches. */
export interface Reachable<T> {
  target: T;
  at: Vector2;
  reach: number;
}

/** The nearest target within its own reach of `pointer`; on a tie, the first listed. */
export function nearestTarget<T>(candidates: Iterable<Reachable<T>>, pointer: Vector2): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const { target, at, reach } of candidates) {
    const distance = Math.hypot(at.x - pointer.x, at.y - pointer.y);
    if (distance < reach && distance < bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  return best;
}

export interface PointTarget {
  type: 'point';
  nodeId: string;
  pointIndex: number;
}

export interface HandleTarget {
  type: 'handle-in' | 'handle-out';
  nodeId: string;
  pointIndex: number;
}

export interface SegmentTarget {
  type: 'segment';
  nodeId: string;
  /** Its first point's flat index. */
  segmentIndex: number;
  /** Where along it (0–1). */
  t: number;
}

export type PathTarget = PointTarget | HandleTarget | SegmentTarget;

/** A point picked for editing, by its layer and flat index. */
export interface PickedPoint {
  nodeId: string;
  pointIndex: number;
}

/** How far each kind of target reaches, in page units. */
export interface PathReach {
  point: number;
  handle: number;
  segment: number;
}

/** A bound layer's skinning now, or null (not bound, or not drawn yet). */
export type SkinPoseOf = (node: Node) => PathSkinPose | null;

export class PathHitTester {
  private readonly worlds = new Map<string, Matrix3>();
  private readonly poses = new Map<string, PathSkinPose | null>();
  private readonly frameMaps = new Map<string, (index: number) => Matrix3>();

  constructor(
    private readonly sceneGraph: SceneGraph,
    private readonly skinPoseOf: SkinPoseOf = () => null
  ) {}

  /** A layer's world matrix. */
  world(node: Node): Matrix3 {
    let world = this.worlds.get(node.id);
    if (!world) {
      world = this.sceneGraph.getWorldTransform(node.id);
      this.worlds.set(node.id, world);
    }
    return world;
  }

  /** A path's or picture's skinning now, when its bones bend it. */
  pose(node: Node): PathSkinPose | null {
    if (!editablePoints(node) || !('skinData' in node) || !node.skinData) return null;
    if (!this.poses.has(node.id)) this.poses.set(node.id, this.skinPoseOf(node));
    return this.poses.get(node.id) ?? null;
  }

  /** Where each of a layer's points (flat index) is drawn from: its own space → the page. */
  frames(node: Node): (index: number) => Matrix3 {
    let frames = this.frameMaps.get(node.id);
    if (!frames) {
      const world = this.world(node);
      const points = editablePoints(node);
      frames = points ? pointFrameLookup(points, world, this.pose(node)) : () => world;
      this.frameMaps.set(node.id, frames);
    }
    return frames;
  }

  /** A point of a layer where it's drawn on the page. */
  pointOnPage(node: Node, index: number): Vector2 | null {
    const point = editablePoints(node)?.[index];
    return point ? mat3.transformPoint(this.frames(node)(index), point.position) : null;
  }

  /** A path point's handle ends where they're drawn on the page (null for none). */
  handlesOnPage(node: Node, index: number): { in: Vector2 | null; out: Vector2 | null } {
    // (A picture's corners have none)
    const point = node.type === 'image' ? undefined : editablePoints(node)?.[index];
    if (!point) return { in: null, out: null };
    const frame = this.frames(node)(index);
    const end = (handle: Vector2 | null) =>
      handle
        ? mat3.transformPoint(frame, {
            x: point.position.x + handle.x,
            y: point.position.y + handle.y,
          })
        : null;
    return { in: end(point.handleIn), out: end(point.handleOut) };
  }

  /** The points of these layers (topmost first) as targets. */
  *pointCandidates(layers: Iterable<Node>, reach: number): Generator<Reachable<PointTarget>> {
    for (const node of layers) {
      const points: PathPoint[] = editablePoints(node) ?? [];
      const frames = this.frames(node);
      for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
        yield {
          target: { type: 'point', nodeId: node.id, pointIndex },
          at: mat3.transformPoint(frames(pointIndex), points[pointIndex]!.position),
          reach,
        };
      }
    }
  }

  /** The handles of these picked points (on paths) as targets. */
  *handleCandidates(
    picked: Iterable<PickedPoint>,
    reach: number
  ): Generator<Reachable<HandleTarget>> {
    for (const { nodeId, pointIndex } of picked) {
      const node = this.sceneGraph.getNode(nodeId);
      if (!node) continue;
      const ends = this.handlesOnPage(node, pointIndex);
      if (ends.in) yield { target: { type: 'handle-in', nodeId, pointIndex }, at: ends.in, reach };
      if (ends.out) {
        yield { target: { type: 'handle-out', nodeId, pointIndex }, at: ends.out, reach };
      }
    }
  }

  /** The nearest point of these layers (topmost first), within reach. */
  pointAt(at: Vector2, layers: Iterable<Node>, reach: number): PointTarget | null {
    return nearestTarget(this.pointCandidates(layers, reach), at);
  }

  /**
   * The nearest point of these layers, or handle of these picked points,
   * within reach: a point before a handle at the same distance.
   */
  pointOrHandleAt(
    at: Vector2,
    layers: Iterable<Node>,
    picked: Iterable<PickedPoint>,
    reach: Pick<PathReach, 'point' | 'handle'>
  ): PointTarget | HandleTarget | null {
    const candidates = function* (tester: PathHitTester) {
      yield* tester.pointCandidates(layers, reach.point);
      yield* tester.handleCandidates(picked, reach.handle);
    };
    return nearestTarget<PointTarget | HandleTarget>(candidates(this), at);
  }

  /** The nearest segment of these paths, within reach, measured along its curve as it's drawn. */
  segmentAt(at: Vector2, layers: Iterable<Node>, reach: number): SegmentTarget | null {
    let best: (SegmentTarget & { distance: number }) | null = null;
    for (const node of layers) {
      // A shape's, as the path it would become
      const path = outlinePath(node);
      if (!path) continue;
      const nearest = nearestPathSegment(path, this.world(node), at, reach, this.pose(node));
      if (nearest && (!best || nearest.distance < best.distance)) {
        best = { type: 'segment', nodeId: node.id, ...nearest };
      }
    }
    if (!best) return null;
    const { distance: _distance, ...target } = best;
    return target;
  }

  /** What a press here takes hold of: the nearest point or handle, else a segment. */
  targetAt(
    at: Vector2,
    layers: readonly Node[],
    picked: Iterable<PickedPoint>,
    reach: PathReach
  ): PathTarget | null {
    return (
      this.pointOrHandleAt(at, layers, picked, reach) ?? this.segmentAt(at, layers, reach.segment)
    );
  }
}
