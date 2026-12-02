/**
 * A layer's pivot, the point it turns and scales about (T7.4, S23): its
 * origin. Moving it (After Effects' anchor point, Animate's transform point)
 * moves the origin and shifts what the layer draws the other way, so the
 * layer stays where it is on screen and its animated turns and scaling then
 * go about the new point. How the drawing shifts depends on the layer:
 * - a group: its children;
 * - a rectangle, picture or video: its anchor;
 * - a path or brush stroke: its points;
 * - an ellipse, polygon or star: it becomes a path first, as when its points
 *   are edited (T6.20).
 * Text, symbol instances, artboards, bones and anything rigged keep theirs.
 */

import type { Node, Vector2 } from '@quar/types';
import { isEffectivelyLocked } from '../SceneGraph';
import type { SelectionFrame } from './selectionFrame';

/** How a layer's drawing shifts when its pivot moves, or null when it can't move. */
export type PivotKind = 'group' | 'anchor' | 'points' | 'outline';

export function pivotKind(
  node: Node,
  sceneGraph: { getNode(id: string): Node | undefined; getDescendants(id: string): Node[] }
): PivotKind | null {
  if (isEffectivelyLocked(sceneGraph, node)) return null;
  if (rigged(node)) return null;
  switch (node.type) {
    case 'group':
      // Its rig would move off its bones
      return sceneGraph.getDescendants(node.id).some(rigged) ? null : 'group';
    case 'rectangle':
    case 'image':
    case 'video':
      return 'anchor';
    case 'path':
      return 'points';
    case 'ellipse':
    case 'polygon':
      return 'outline';
    default:
      return null;
  }
}

/** A part of a rig: a bone, an IK target, a Vitruvian controller, or a layer bound to bones. */
function rigged(node: Node): boolean {
  return (
    node.type === 'bone' ||
    node.type === 'ik-target' ||
    node.type === 'vitruvian' ||
    ('skinData' in node && node.skinData !== undefined)
  );
}

/**
 * Where a pivot drag snaps (in the world): the corners, the middles of the
 * sides and the middle of a layer's frame, as Animate's transform point
 * does.
 */
export function pivotSnapPoints(frame: SelectionFrame): Vector2[] {
  const { rect: r } = frame.bounds;
  const xs = [r.x, r.x + r.width / 2, r.x + r.width];
  const ys = [r.y, r.y + r.height / 2, r.y + r.height];
  return ys.flatMap((y) => xs.map((x) => onFrame(frame, { x, y })));
}

/** The middle of a frame, on the page: its box's middle, turned with it. */
export function frameMiddle(frame: SelectionFrame): Vector2 {
  const { rect: r } = frame.bounds;
  return onFrame(frame, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
}

/** A point of a frame's box (before its turn) where the frame puts it: turned about `bounds.center`. */
function onFrame(frame: SelectionFrame, p: Vector2): Vector2 {
  const { center } = frame.bounds;
  const rad = frame.rotation * (Math.PI / 180);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return {
    x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad),
  };
}
