/**
 * The points Direct Selection edits, whatever the layer (T2.6, P18): a
 * path's points, or a picture's four corners as corner points [BL, BR, TL,
 * TR] whose moves are its corner warp (`vertexOffsets`). One place answers
 * "which points" and "the change that sets them", so the tool and its
 * gestures don't each branch on paths and pictures.
 */

import type { ImageNode, Node, PathPoint, Vector2 } from '@quar/types';
import { getAllPoints, setAllPoints } from '../../path/pathUtils';

/** A picture's unwarped corners [BL, BR, TL, TR], in its own space. */
function imageCorners(node: ImageNode): [Vector2, Vector2, Vector2, Vector2] {
  const x0 = -node.width * node.transform.anchor.x;
  const y0 = -node.height * node.transform.anchor.y;
  const x1 = x0 + node.width;
  const y1 = y0 + node.height;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x0, y: y1 },
    { x: x1, y: y1 },
  ];
}

/** A picture's 4 corners as it's drawn (its warp applied), as corner points [BL, BR, TL, TR]. */
export function getImagePoints(node: ImageNode): PathPoint[] {
  const offsets = node.vertexOffsets;
  return imageCorners(node).map((corner, i) => ({
    position: { x: corner.x + (offsets?.[i]?.x ?? 0), y: corner.y + (offsets?.[i]?.y ?? 0) },
    handleIn: null,
    handleOut: null,
    type: 'corner' as const,
  }));
}

/** The corner warp that puts a picture's corners at `points`. */
export function imagePointsToOffsets(
  node: ImageNode,
  points: PathPoint[]
): [Vector2, Vector2, Vector2, Vector2] {
  const [a, b, c, d] = imageCorners(node).map((corner, i) => {
    const at = points[i]?.position ?? corner;
    return { x: at.x - corner.x, y: at.y - corner.y };
  }) as [Vector2, Vector2, Vector2, Vector2];
  return [a, b, c, d];
}

/** The points Direct Selection edits on this layer, by flat index; none on other kinds. */
export function editablePoints(node: Node | undefined): PathPoint[] | null {
  if (node?.type === 'path') return getAllPoints(node);
  if (node?.type === 'image') return getImagePoints(node);
  return null;
}

/** The change that gives a path or picture these points (by flat index). */
export function withPoints(node: Node, points: PathPoint[]): Partial<Node> {
  if (node.type === 'image') {
    return { vertexOffsets: imagePointsToOffsets(node, points) } as Partial<Node>;
  }
  if (node.type !== 'path') return {};
  const split = setAllPoints(node, points);
  return { points: split.points, subpaths: split.subpaths } as Partial<Node>;
}

/** What a points edit changes on this layer, as it is now (for Escape to put back). */
export function pointsSnapshot(node: Node): Partial<Node> | null {
  if (node.type === 'path') {
    return structuredClone({ points: node.points, subpaths: node.subpaths }) as Partial<Node>;
  }
  if (node.type === 'image') {
    return structuredClone({ vertexOffsets: node.vertexOffsets }) as Partial<Node>;
  }
  return null;
}
