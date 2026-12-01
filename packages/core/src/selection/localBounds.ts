/**
 * Local Bounds for Quar Animator
 * The box a node's own geometry covers in its own space, and that box carried
 * through a transform. Shared by selection bounds and symbol bounds, so both
 * measure a shape the same way.
 */

import type { ImageNode, Node, PathPoint, Rect, Matrix3, Vector2 } from '@quar/types';
import { rect, mat3 } from '../math';
import {
  applyCornerRadius,
  createPolygonPath,
  createStarPath,
  getPathBounds,
  getPolygonBounds,
} from '../path/pathUtils';
import { getTextLocalBounds } from '../font/textPlacement';

/**
 * A picture's corners in its own space, [BL, BR, TL, TR], where a corner warp
 * (`vertexOffsets`) moved them: the quad it's drawn in.
 */
export function imageCorners(node: ImageNode): [Vector2, Vector2, Vector2, Vector2] {
  const x0 = -node.width * node.transform.anchor.x;
  const y0 = -node.height * node.transform.anchor.y;
  const x1 = x0 + node.width;
  const y1 = y0 + node.height;
  const offset = (i: number): Vector2 => node.vertexOffsets?.[i] ?? { x: 0, y: 0 };
  const at = (x: number, y: number, i: number): Vector2 => ({
    x: x + offset(i).x,
    y: y + offset(i).y,
  });
  return [at(x0, y0, 0), at(x1, y0, 1), at(x0, y1, 2), at(x1, y1, 3)];
}

/** Whether a point in a picture's own space is inside the quad it's drawn in. */
export function pointInImage(node: ImageNode, local: Vector2): boolean {
  const [bl, br, tl, tr] = imageCorners(node);
  // Round the outline (BL, BR, TR, TL), counting crossings: a warp that
  // crosses itself still has an inside
  const ring = [bl, br, tr, tl];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > local.y !== b.y > local.y) {
      const x = a.x + ((local.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (local.x < x) inside = !inside;
    }
  }
  return inside;
}

/**
 * Transform a local-space AABB through a world matrix and return the new AABB.
 * Transforms all 4 corners, then computes the axis-aligned bounding box.
 */
export function transformBoundsToWorld(localBounds: Rect, worldMatrix: Matrix3): Rect {
  const { x, y, width, height } = localBounds;
  const corners = [
    mat3.transformPoint(worldMatrix, { x, y }),
    mat3.transformPoint(worldMatrix, { x: x + width, y }),
    mat3.transformPoint(worldMatrix, { x: x + width, y: y + height }),
    mat3.transformPoint(worldMatrix, { x, y: y + height }),
  ];

  let minX = corners[0]!.x;
  let minY = corners[0]!.y;
  let maxX = corners[0]!.x;
  let maxY = corners[0]!.y;
  for (let i = 1; i < 4; i++) {
    if (corners[i]!.x < minX) minX = corners[i]!.x;
    if (corners[i]!.y < minY) minY = corners[i]!.y;
    if (corners[i]!.x > maxX) maxX = corners[i]!.x;
    if (corners[i]!.y > maxY) maxY = corners[i]!.y;
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** A contour's box as it's drawn: its rounded corners rounded. */
function contourBounds(points: PathPoint[], closed: boolean): Rect | null {
  const rounded = points.some((p) => p.type === 'corner' && (p.cornerRadius ?? 0) > 0);
  return getPathBounds(rounded ? applyCornerRadius(points, closed) : points, closed);
}

/**
 * The box a node's geometry covers in its own space (no transform applied),
 * as it's drawn: rounded corners rounded, a picture's warped corners where
 * they're pulled (T3.2, S26). The one measure of a layer: selection boxes,
 * the tools' hit tests, symbol bounds and the Eraser's all use it. Null for
 * nodes with no geometry of their own: groups, symbol instances, IK targets.
 */
export function getNodeLocalBounds(node: Node): Rect | null {
  switch (node.type) {
    case 'rectangle': {
      const anchor = node.transform.anchor;
      return {
        x: -node.width * anchor.x,
        y: -node.height * anchor.y,
        width: node.width,
        height: node.height,
      };
    }
    case 'ellipse':
      return {
        x: -node.radiusX,
        y: -node.radiusY,
        width: node.radiusX * 2,
        height: node.radiusY * 2,
      };
    case 'polygon': {
      if (!node.cornerRadius || node.cornerRadius <= 0) {
        return getPolygonBounds(0, 0, node.radius, node.sides, 1, 1, node.innerRadius);
      }
      // Rounded corners draw inside the corners' box
      const outline =
        node.innerRadius !== undefined
          ? createStarPath(
              0,
              0,
              node.radius,
              node.innerRadius,
              node.sides,
              undefined,
              node.cornerRadius
            )
          : createPolygonPath(0, 0, node.radius, node.sides, undefined, node.cornerRadius);
      return getPathBounds(outline, true);
    }
    case 'path': {
      const primaryBounds = contourBounds(node.points, node.closed);
      if (!primaryBounds) return null;
      if (!node.subpaths || node.subpaths.length === 0) return primaryBounds;

      // Include subpaths in bounds calculation
      let allBounds = primaryBounds;
      for (const sp of node.subpaths) {
        const spBounds = contourBounds(sp, true);
        if (spBounds) allBounds = rect.union(allBounds, spBounds);
      }
      return allBounds;
    }
    case 'text':
      return getTextLocalBounds(node);
    case 'image': {
      const imgNode = node;
      const anchor = node.transform.anchor;
      const x0 = -imgNode.width * anchor.x;
      const y0 = -imgNode.height * anchor.y;

      // Account for vertex offsets [BL, BR, TL, TR]
      if (imgNode.vertexOffsets) {
        const corners = imageCorners(imgNode);
        const xs = corners.map((c) => c.x);
        const ys = corners.map((c) => c.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
      }

      return {
        x: x0,
        y: y0,
        width: imgNode.width,
        height: imgNode.height,
      };
    }
    case 'video': {
      const anchor = node.transform.anchor;
      return {
        x: -node.width * anchor.x,
        y: -node.height * anchor.y,
        width: node.width,
        height: node.height,
      };
    }
    case 'bone': {
      // Bone anchor is (0,0), extends along +X for length
      const halfH = Math.max(node.length * 0.15, 4);
      return { x: 0, y: -halfH, width: node.length, height: halfH * 2 };
    }
    case 'artboard': {
      const anchor = node.transform.anchor;
      return {
        x: -node.width * anchor.x,
        y: -node.height * anchor.y,
        width: node.width,
        height: node.height,
      };
    }
    case 'symbol-instance':
      return null; // No own geometry — bounds computed from resolved children
    default:
      return null;
  }
}
