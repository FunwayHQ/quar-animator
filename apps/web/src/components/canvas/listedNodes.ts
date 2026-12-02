/**
 * The canvas's lists of one kind of layer — its bones, IK targets, artboards —
 * for the overlays that draw them (T4.1, C5):
 *
 * - their ids are found by walking the scene only when its structure changes
 *   (a layer added, removed or moved in the tree), not for each move of a drag;
 * - the nodes come back as the same array while none of them changed (its
 *   revision) and none moved on the page (its world transform: a parent can
 *   move it), so an overlay memoised on the list isn't drawn again when some
 *   other layer moves.
 */

import { useMemo, useRef } from 'react';
import type { SceneGraph } from '@quar/core';
import type { Node } from '@quar/types';

/** The ids of the scene's layers of this type, in the order they're drawn. */
export function idsOfType(sceneGraph: SceneGraph, type: Node['type']): string[] {
  const ids: string[] = [];
  sceneGraph.traverse((node) => {
    if (node.type === type) ids.push(node.id);
  });
  return ids;
}

/** How a listed layer is drawn: which it is, its revision, its place on the page. */
function markOf(sceneGraph: SceneGraph, id: string): string {
  const { a, b, c, d, tx, ty } = sceneGraph.getWorldTransform(id);
  return `${id}@${sceneGraph.getRevision(id)}:${a},${b},${c},${d},${tx},${ty}`;
}

/**
 * These layers (by id), as an array that stays the same while they're drawn
 * the same. `version` says the scene changed (any edit).
 */
export function useListedNodes<T extends Node>(
  sceneGraph: SceneGraph,
  ids: readonly string[],
  version: number
): T[] {
  const last = useRef<{ nodes: T[]; marks: string[] } | null>(null);
  return useMemo(() => {
    const nodes: T[] = [];
    const marks: string[] = [];
    for (const id of ids) {
      const node = sceneGraph.getNode<T>(id);
      if (!node) continue;
      nodes.push(node);
      marks.push(markOf(sceneGraph, id));
    }
    const before = last.current;
    if (
      before &&
      before.marks.length === marks.length &&
      before.marks.every((mark, i) => mark === marks[i])
    ) {
      return before.nodes;
    }
    last.current = { nodes, marks };
    return nodes;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version says the scene changed: its nodes change in place
  }, [sceneGraph, ids, version]);
}
