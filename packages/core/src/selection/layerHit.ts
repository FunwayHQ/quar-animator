/**
 * What a layer's scene does to where it's hit (T7.1, S16): a mask's content
 * is hit only inside the mask, an artboard's content, when the artboard
 * clips it, only inside the frame, and a boolean group, while it's closed,
 * where its result is (its layers aren't drawn: the group draws their
 * result in its own paint). Open (entered, or around the one entered), a
 * boolean group's layers and a mask are hit by their outline's inside,
 * since that's what the group uses of them.
 *
 * The Selection and Direct Selection tools, the hover outline, a right-click
 * and the marquee all go by this, through `hitRole`, `drawnHitAt` /
 * `drawnTouchesRect` and `clipsAllowPoint` / `clipsAllowRect`.
 */

import type { BooleanOp, GroupNode, Node, Rect, Vector2 } from '@quar/types';
import type { SceneGraph } from '../SceneGraph';
import { rect as rects } from '../math';
import { getNodeLocalBounds, transformBoundsToWorld } from './localBounds';
import {
  drawnShapeOf,
  matrixScale,
  paintOf,
  shapeAreaAt,
  shapeHitAt,
  shapeLineNear,
  shapeLineTouchesRect,
  shapeTouchesRect,
} from './shapeHit';

/** How a layer is hit here: not at all, by its outline's inside, or as it's drawn. */
export type HitRole = 'skip' | 'area' | 'paint';

const MAX_DEPTH = 100;

/** Whether a group is open: the one entered, or one around it. */
function isOpen(sceneGraph: SceneGraph, groupId: string, enteredGroupId: string | null): boolean {
  let id = enteredGroupId;
  for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
    if (id === groupId) return true;
    id = sceneGraph.getNode(id)?.parent ?? null;
  }
  return false;
}

/**
 * How a layer is hit on the canvas, with this group entered: 'skip' for one
 * not drawn as itself (a closed boolean group's layer, a closed group's
 * mask, an open boolean group, whose layers are hit instead), 'area' for an
 * open boolean group's layer or an open group's mask, else 'paint'.
 */
export function hitRole(
  sceneGraph: SceneGraph,
  node: Node,
  enteredGroupId: string | null
): HitRole {
  if (node.type === 'group' && node.booleanOp && isOpen(sceneGraph, node.id, enteredGroupId)) {
    return 'skip';
  }
  let role: HitRole = 'paint';
  let child = node;
  for (let depth = 0; child.parent !== null && depth < MAX_DEPTH; depth++) {
    const parent = sceneGraph.getNode(child.parent);
    if (!parent) break;
    if (parent.type === 'group' && (parent.booleanOp || parent.maskNodeId === child.id)) {
      // Drawn as the group's result, or used as its mask: not drawn itself
      if (!isOpen(sceneGraph, parent.id, enteredGroupId)) return 'skip';
      role = 'area';
    }
    child = parent;
  }
  return role;
}

/** The part two rectangles share, or null when they don't meet. */
function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const top = Math.min(a.y + a.height, b.y + b.height);
  return right >= x && top >= y ? { x, y, width: right - x, height: top - y } : null;
}

/** A layer's world box (its own measure through its world transform). */
function worldBox(sceneGraph: SceneGraph, node: Node): Rect | null {
  const local = getNodeLocalBounds(node);
  return local ? transformBoundsToWorld(local, sceneGraph.getWorldTransform(node.id)) : null;
}

function visibleChildren(sceneGraph: SceneGraph, node: Node): Node[] {
  return node.children
    .map((id) => sceneGraph.getNode(id))
    .filter((child): child is Node => child !== undefined && child.visible);
}

/** Combine the insides of a boolean group's layers by its operation. */
function combine(op: BooleanOp, inside: boolean[]): boolean {
  if (inside.length === 0) return false;
  switch (op) {
    case 'union':
      return inside.some(Boolean);
    case 'subtract':
      return inside[0] === true && !inside.slice(1).some(Boolean);
    case 'intersect':
      return inside.every(Boolean);
    case 'exclude':
      return inside.filter(Boolean).length % 2 === 1;
  }
}

/** Whether a world point is inside a layer's outline, whatever it paints. */
function areaAt(sceneGraph: SceneGraph, node: Node, point: Vector2, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  const shape = drawnShapeOf(node);
  if (shape) return shapeAreaAt(shape, sceneGraph.getWorldTransform(node.id), point);
  if (node.type === 'group') {
    const children = visibleChildren(sceneGraph, node);
    if (node.booleanOp) {
      return combine(
        node.booleanOp,
        children.map((child) => areaAt(sceneGraph, child, point, depth + 1))
      );
    }
    return children.some((child) => areaAt(sceneGraph, child, point, depth + 1));
  }
  const box = worldBox(sceneGraph, node);
  return box !== null && rects.contains(box, point);
}

/** Whether a world point is within `reach` of a layer's line (a group: of its layers'). */
function lineNear(
  sceneGraph: SceneGraph,
  node: Node,
  point: Vector2,
  reach: number,
  depth = 0
): boolean {
  if (depth > MAX_DEPTH) return false;
  const shape = drawnShapeOf(node);
  if (shape) return shapeLineNear(shape, sceneGraph.getWorldTransform(node.id), point, reach);
  if (node.type === 'group') {
    return visibleChildren(sceneGraph, node).some((child) =>
      lineNear(sceneGraph, child, point, reach, depth + 1)
    );
  }
  return false;
}

/** Whether a layer's line comes within `reach` of a world rectangle. */
function lineTouches(
  sceneGraph: SceneGraph,
  node: Node,
  box: Rect,
  reach: number,
  depth = 0
): boolean {
  if (depth > MAX_DEPTH) return false;
  const shape = drawnShapeOf(node);
  if (shape) return shapeLineTouchesRect(shape, sceneGraph.getWorldTransform(node.id), box, reach);
  if (node.type === 'group') {
    return visibleChildren(sceneGraph, node).some((child) =>
      lineTouches(sceneGraph, child, box, reach, depth + 1)
    );
  }
  return false;
}

/** Whether a world rectangle touches a layer's outline or inside, whatever it paints. */
function areaTouches(sceneGraph: SceneGraph, node: Node, box: Rect): boolean {
  const shape = drawnShapeOf(node);
  if (shape) return shapeTouchesRect(shape, sceneGraph.getWorldTransform(node.id), box, 0, true);
  if (node.type === 'group') {
    return (
      lineTouches(sceneGraph, node, box, 0) ||
      areaAt(sceneGraph, node, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    );
  }
  const own = worldBox(sceneGraph, node);
  return own !== null && rects.intersects(own, box);
}

/** A boolean group's own paint, and how far its stroke reaches on the page. */
function groupPaint(sceneGraph: SceneGraph, group: GroupNode) {
  const paint = paintOf({ type: 'group', fills: group.fills, strokes: group.strokes });
  const scale = matrixScale(sceneGraph.getWorldTransform(group.id));
  return { area: paint.fills || paint.reach === 0, reach: paint.reach * scale };
}

/**
 * Whether a world point hits a closed boolean group where its result is
 * drawn: inside it (when its fill is drawn, or it paints nothing), or near
 * its layers' lines, within its stroke's reach and the grace. (The lines
 * near which it's hit are all its layers', a little more than its result's
 * outline.)
 */
export function booleanGroupHitAt(
  sceneGraph: SceneGraph,
  group: GroupNode,
  point: Vector2,
  grace: number
): boolean {
  const { area, reach } = groupPaint(sceneGraph, group);
  if (area && areaAt(sceneGraph, group, point)) return true;
  return lineNear(sceneGraph, group, point, reach + grace);
}

/** Whether a world rectangle touches a closed boolean group's result, by the same measure. */
export function booleanGroupTouchesRect(
  sceneGraph: SceneGraph,
  group: GroupNode,
  box: Rect,
  grace: number
): boolean {
  const { area, reach } = groupPaint(sceneGraph, group);
  if (lineTouches(sceneGraph, group, box, reach + grace)) return true;
  return area && areaAt(sceneGraph, group, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/**
 * Whether a world point hits a layer as it's drawn (`grace` in world units),
 * or null when the layer has no outline of its own to go by (text, a
 * picture, a symbol, a bound mesh: the caller measures it by its box).
 */
export function drawnHitAt(
  sceneGraph: SceneGraph,
  node: Node,
  point: Vector2,
  grace: number,
  role: HitRole
): boolean | null {
  if (role === 'skip') return false;
  if (node.type === 'group' && node.booleanOp) {
    return booleanGroupHitAt(sceneGraph, node, point, grace);
  }
  const shape = drawnShapeOf(node);
  if (!shape) return null;
  return shapeHitAt(shape, sceneGraph.getWorldTransform(node.id), point, grace, role === 'area');
}

/** Whether a world rectangle touches a layer as it's drawn, or null as for `drawnHitAt`. */
export function drawnTouchesRect(
  sceneGraph: SceneGraph,
  node: Node,
  box: Rect,
  grace: number,
  role: HitRole
): boolean | null {
  if (role === 'skip') return false;
  if (node.type === 'group' && node.booleanOp) {
    return booleanGroupTouchesRect(sceneGraph, node, box, grace);
  }
  const shape = drawnShapeOf(node);
  if (!shape) return null;
  return shapeTouchesRect(
    shape,
    sceneGraph.getWorldTransform(node.id),
    box,
    grace,
    role === 'area'
  );
}

/**
 * Whether a layer's groups and artboards let a world point through to it:
 * inside each mask that masks it, and each artboard around it that clips
 * its contents.
 */
export function clipsAllowPoint(sceneGraph: SceneGraph, node: Node, point: Vector2): boolean {
  let child = node;
  for (let depth = 0; child.parent !== null && depth < MAX_DEPTH; depth++) {
    const parent = sceneGraph.getNode(child.parent);
    if (!parent) break;
    if (parent.type === 'artboard' && parent.clipContent) {
      const frame = worldBox(sceneGraph, parent);
      if (frame && !rects.contains(frame, point)) return false;
    }
    if (parent.type === 'group' && parent.maskNodeId && parent.maskNodeId !== child.id) {
      const mask = sceneGraph.getNode(parent.maskNodeId);
      if (mask && !areaAt(sceneGraph, mask, point)) return false;
    }
    child = parent;
  }
  return true;
}

/**
 * The part of a world rectangle that reaches a layer through its groups and
 * artboards (cut to each clipping artboard's frame), or null when none does
 * (or a mask that masks it isn't touched).
 */
export function clipsAllowRect(sceneGraph: SceneGraph, node: Node, box: Rect): Rect | null {
  let reaching = box;
  let child = node;
  for (let depth = 0; child.parent !== null && depth < MAX_DEPTH; depth++) {
    const parent = sceneGraph.getNode(child.parent);
    if (!parent) break;
    if (parent.type === 'artboard' && parent.clipContent) {
      const frame = worldBox(sceneGraph, parent);
      if (frame) {
        const cut = overlap(reaching, frame);
        if (!cut) return null;
        reaching = cut;
      }
    }
    if (parent.type === 'group' && parent.maskNodeId && parent.maskNodeId !== child.id) {
      const mask = sceneGraph.getNode(parent.maskNodeId);
      if (mask && !areaTouches(sceneGraph, mask, reaching)) return null;
    }
    child = parent;
  }
  return reaching;
}
