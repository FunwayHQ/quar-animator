/**
 * Moving a layer's pivot (T7.4, S23; which layers can, in @quar/core's
 * selection/pivot.ts): its origin goes to the point, and what it draws
 * shifts back the other way, so nothing moves on screen and the layer then
 * turns and scales about the new point. As the server's set_pivot does:
 * its position moves to the point (its position keyframes by as much), and
 * - a group's children shift back, with their position keyframes and rest poses;
 * - a rectangle's or picture's anchor moves (refused while it's animated);
 * - a path's points shift back, with its point and Shape keyframes and a
 *   brush stroke's spine and erased parts.
 * An ellipse, polygon or star is a path by then (the store converts it).
 */

import { mat3, pivotKind } from '@quar/core';
import type { Node, PathPoint, PropertyTrack, Timeline, Vector2 } from '@quar/types';
import type { SceneGraphLike } from './editorStore';
import { shapeContours, withContours } from './vertexTracks';

type RestPoses = Record<string, Record<string, number>>;

const POSITION = /^transform\.position\.(x|y)$/;
const ANCHOR = /^transform\.anchor\.(x|y)$/;
const POINT_POSITION = /^(?:points\.\d+|subpaths\.\d+\.\d+)\.position\.(x|y)$/;

/** Whether the layer's pivot can be moved now: a kind that can, its anchor not animated. */
export function canMovePivot(sceneGraph: SceneGraphLike, timeline: Timeline, node: Node): boolean {
  const kind = pivotKind(node, sceneGraph);
  if (!kind) return false;
  if (kind !== 'anchor') return true;
  return !timeline.tracks.some(
    (track) => track.nodeId === node.id && ANCHOR.test(track.property) && track.keyframes.length > 0
  );
}

export interface MovedPivot {
  timeline: Timeline;
  /** The Animation Sequence's rest poses, the same object when none changed. */
  restPoses: RestPoses;
}

/**
 * Move the layer's pivot to `world` (in the scene graph, which this edits),
 * `placed` saying it was put there by hand (false: back to its middle).
 * Null when it can't move (see canMovePivot), or when it's scaled to nothing.
 */
export function movePivot(
  sceneGraph: SceneGraphLike,
  timeline: Timeline,
  restPoses: RestPoses,
  nodeId: string,
  world: Vector2,
  placed: boolean
): MovedPivot | null {
  const node = sceneGraph.getNode(nodeId);
  if (!node || !canMovePivot(sceneGraph, timeline, node)) return null;
  const kind = pivotKind(node, sceneGraph);
  if (kind === 'outline' || kind === null) return null;
  const inverse = mat3.invert(sceneGraph.getWorldTransform(nodeId));
  if (!inverse) return null;
  // The point in the layer's own space: how far its drawing shifts back
  const d = mat3.transformPoint(inverse, world);
  if (Math.abs(d.x) < 1e-9 && Math.abs(d.y) < 1e-9 && !!node.pivotPlaced === placed) {
    return { timeline, restPoses };
  }
  // …and in its parent's: where its origin goes
  const parentInverse = node.parent
    ? mat3.invert(sceneGraph.getWorldTransform(node.parent))
    : mat3.identity();
  if (!parentInverse) return null;
  const position = mat3.transformPoint(parentInverse, world);
  const shift = {
    x: position.x - node.transform.position.x,
    y: position.y - node.transform.position.y,
  };

  const changes: Partial<Node> = { transform: { ...node.transform, position } };
  if (placed) changes.pivotPlaced = true;
  let tracks = shiftTracks(timeline.tracks, new Set([nodeId]), POSITION, shift);
  let poses = shiftPoses(restPoses, [nodeId], shift);
  const back = { x: -d.x, y: -d.y };

  if (kind === 'group') {
    const children = node.children;
    for (const childId of children) {
      const child = sceneGraph.getNode(childId);
      if (!child) continue;
      sceneGraph.updateNode(childId, {
        transform: { ...child.transform, position: plus(child.transform.position, back) },
      });
    }
    tracks = shiftTracks(tracks, new Set(children), POSITION, back);
    poses = shiftPoses(poses, children, back);
  } else if (kind === 'anchor' && 'width' in node && 'height' in node) {
    const { width, height } = node as { width: number; height: number };
    if (!width || !height) return null;
    const anchor = node.transform.anchor;
    changes.transform = {
      ...node.transform,
      position,
      anchor: { x: anchor.x + d.x / width, y: anchor.y + d.y / height },
    };
  } else if (kind === 'points' && node.type === 'path') {
    const shifted = (points: PathPoint[]) => shiftPoints(points, back);
    Object.assign(changes, {
      points: shifted(node.points),
      ...(node.subpaths ? { subpaths: node.subpaths.map(shifted) } : {}),
      ...(node.brushData
        ? {
            brushData: {
              ...node.brushData,
              spine: shifted(node.brushData.spine),
              ...(node.brushData.erased
                ? {
                    erased: node.brushData.erased.map((polygon) =>
                      polygon.map((ring) => ring.map((p) => plus(p, back)))
                    ),
                  }
                : {}),
            },
          }
        : {}),
    });
    tracks = shiftTracks(tracks, new Set([nodeId]), POINT_POSITION, back);
    tracks = tracks.map((track) =>
      track.nodeId === nodeId && track.property === 'points' ? shiftShapeTrack(track, back) : track
    );
  } else {
    return null;
  }

  // Back to its middle: no longer a pivot placed by hand
  if (!placed && node.pivotPlaced) changes.pivotPlaced = undefined;
  sceneGraph.updateNode(nodeId, changes);
  return { timeline: { ...timeline, tracks }, restPoses: poses };
}

function plus(a: Vector2, b: Vector2): Vector2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

/** Points moved by `by` (their handles are their own: they go with them). */
function shiftPoints(points: PathPoint[], by: Vector2): PathPoint[] {
  return points.map((point) => ({ ...point, position: plus(point.position, by) }));
}

/** The keyframes of the nodes' properties matching `property` (…x or …y), moved by `by`. */
function shiftTracks(
  tracks: PropertyTrack[],
  nodeIds: Set<string>,
  property: RegExp,
  by: Vector2
): PropertyTrack[] {
  return tracks.map((track) => {
    if (!nodeIds.has(track.nodeId)) return track;
    const axis = property.exec(track.property)?.[1] as 'x' | 'y' | undefined;
    if (!axis || by[axis] === 0) return track;
    return {
      ...track,
      keyframes: track.keyframes.map((keyframe) =>
        typeof keyframe.value === 'number'
          ? { ...keyframe, value: keyframe.value + by[axis] }
          : keyframe
      ),
    };
  });
}

/** A Shape track's keyframes, each contour moved by `by`. */
function shiftShapeTrack(track: PropertyTrack, by: Vector2): PropertyTrack {
  return {
    ...track,
    keyframes: track.keyframes.map((keyframe) => {
      const contours = shapeContours(keyframe.value);
      if (!contours) return keyframe;
      const value = keyframe.value as Parameters<typeof withContours>[0];
      return {
        ...keyframe,
        value: withContours(
          value,
          contours.map((points) => shiftPoints(points, by))
        ),
      };
    }),
  };
}

/** The rest poses of these nodes with their positions moved by `by` (the same object if none has one). */
function shiftPoses(poses: RestPoses, nodeIds: readonly string[], by: Vector2): RestPoses {
  let next = poses;
  for (const id of nodeIds) {
    const pose = poses[id];
    if (!pose) continue;
    const moved = { ...pose };
    for (const axis of ['x', 'y'] as const) {
      const property = `transform.position.${axis}`;
      if (moved[property] !== undefined) moved[property] += by[axis];
    }
    if (next === poses) next = { ...poses };
    next[id] = moved;
  }
  return next;
}
