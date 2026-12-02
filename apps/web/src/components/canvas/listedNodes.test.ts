/**
 * The canvas's lists of bones, IK targets and artboards (T4.1): the same
 * array while nothing they show changes, a new one when a listed layer
 * changes or moves on the page — a parent moving it too.
 */

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { SceneGraph, createDefaultTransform, createGroupNode } from '@quar/core';
import type { Node } from '@quar/types';
import { idsOfType, useListedNodes } from './listedNodes';

const bone = (id: string): Node =>
  ({
    ...createGroupNode(id, id),
    type: 'bone',
    length: 50,
  }) as unknown as Node;

function scene() {
  const sceneGraph = new SceneGraph();
  sceneGraph.addNode(createGroupNode('arm', 'Arm'));
  sceneGraph.addNode(bone('b1'), 'arm');
  sceneGraph.addNode(createGroupNode('other', 'Other'));
  return sceneGraph;
}

const moved = (x: number) => ({
  transform: { ...createDefaultTransform(), position: { x, y: 0 } },
});

describe('useListedNodes', () => {
  it('keeps the list while other layers change, and gives a new one when a listed layer moves', () => {
    const sceneGraph = scene();
    const ids = idsOfType(sceneGraph, 'bone');
    expect(ids).toEqual(['b1']);
    let version = 0;
    const { result, rerender } = renderHook(() => useListedNodes(sceneGraph, ids, version));
    const first = result.current;

    // Another layer moved: the same list
    sceneGraph.updateNode('other', moved(100));
    version++;
    rerender();
    expect(result.current).toBe(first);

    // Its parent moved: the bone is somewhere else on the page
    sceneGraph.updateNode('arm', moved(40));
    version++;
    rerender();
    expect(result.current).not.toBe(first);
    const second = result.current;

    // The bone itself changed
    sceneGraph.updateNode('b1', { name: 'Upper arm' });
    version++;
    rerender();
    expect(result.current).not.toBe(second);
    expect(result.current[0]!.name).toBe('Upper arm');
  });
});
