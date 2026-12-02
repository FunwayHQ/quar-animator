/**
 * The Rigging menu's commands the canvas carries out, in a hook of their own
 * (T5.2, C21): out of Canvas.tsx's View-menu effect, where they waited for
 * the camera (they don't need it). MenuBar.test.tsx checks the menu sends them.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SceneGraph, createDefaultTransform, createGroupNode } from '@quar/core';
import type { IKChain, Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { useRiggingMenuCommands } from './useRiggingMenuCommands';

const base = (id: string, type: string): Node =>
  ({
    id,
    name: id,
    type,
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
  }) as unknown as Node;

const rectangle = (id: string, bound = false): Node =>
  ({
    ...base(id, 'rectangle'),
    width: 10,
    height: 10,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
    ...(bound ? { skinData: { vertices: [] } } : {}),
  }) as unknown as Node;

const bone = (id: string): Node =>
  ({ ...base(id, 'bone'), length: 50, boneColor: '#f00' }) as unknown as Node;

const chain = (id: string, root: string, end: string): IKChain => ({
  id,
  name: id,
  rootBoneId: root,
  endEffectorBoneId: end,
  targetNodeId: 't',
  maxIterations: 10,
  tolerance: 0.01,
  enabled: true,
});

let sceneGraph: SceneGraph;
const spies: { mockRestore(): void }[] = [];
const send = (type: string) =>
  act(() => {
    window.dispatchEvent(new CustomEvent(type));
  });
const spyOnStore = <K extends 'unbindMesh' | 'createIKChain' | 'removeIKChain' | 'bindMeshToBones'>(
  name: K
) => {
  const spy = vi.spyOn(useEditorStore.getState(), name).mockImplementation((() => {}) as never);
  spies.push(spy);
  return spy;
};

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
});

afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore());
});

describe('useRiggingMenuCommands', () => {
  it('binds the selection to the bones with the vertices the renderer gives', () => {
    sceneGraph.addNode(bone('root'));
    sceneGraph.addNode(rectangle('a'));
    const getBindVertices = vi.fn(() => null);
    renderHook(() => useRiggingMenuCommands(sceneGraph, getBindVertices));
    useEditorStore.getState().setSelection(['a']);

    send('menubar:bind-to-bones');
    expect(getBindVertices).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(sceneGraph.getNode('a')).toHaveProperty('skinData');
  });

  it('unbinds each selected bound layer, and a selected group’s', () => {
    const unbind = spyOnStore('unbindMesh');
    sceneGraph.addNode(rectangle('bound', true));
    sceneGraph.addNode(rectangle('loose'));
    sceneGraph.addNode(createGroupNode('g', 'Group'));
    sceneGraph.addNode(rectangle('inside', true), 'g');
    renderHook(() => useRiggingMenuCommands(sceneGraph, () => null));
    useEditorStore.getState().setSelection(['bound', 'loose', 'g']);

    send('menubar:unbind-mesh');
    expect(unbind.mock.calls.map(([, id]) => id)).toEqual(['bound', 'inside']);
  });

  it('makes an IK chain from the first selected bone', () => {
    const create = spyOnStore('createIKChain');
    sceneGraph.addNode(rectangle('a'));
    sceneGraph.addNode(bone('b1'));
    sceneGraph.addNode(bone('b2'));
    renderHook(() => useRiggingMenuCommands(sceneGraph, () => null));
    useEditorStore.getState().setSelection(['a', 'b1', 'b2']);

    send('menubar:create-ik-chain');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(sceneGraph, 'b1');
  });

  it('removes the chain of a selected IK target, or of a bone it starts or ends at', () => {
    const remove = spyOnStore('removeIKChain');
    sceneGraph.addNode(bone('root'));
    sceneGraph.addNode(bone('tip'));
    sceneGraph.addNode({ ...base('target', 'ik-target'), ikChainId: 'arm' } as unknown as Node);
    useEditorStore.setState({ ikChains: [chain('arm', 'root', 'tip')] });
    renderHook(() => useRiggingMenuCommands(sceneGraph, () => null));

    useEditorStore.getState().setSelection(['target']);
    send('menubar:remove-ik-chain');
    useEditorStore.getState().setSelection(['tip']);
    send('menubar:remove-ik-chain');
    expect(remove.mock.calls).toEqual([
      [sceneGraph, 'arm'],
      [sceneGraph, 'arm'],
    ]);
  });

  it('stops listening when the canvas goes', () => {
    const create = spyOnStore('createIKChain');
    sceneGraph.addNode(bone('b1'));
    const { unmount } = renderHook(() => useRiggingMenuCommands(sceneGraph, () => null));
    useEditorStore.getState().setSelection(['b1']);
    unmount();
    send('menubar:create-ik-chain');
    expect(create).not.toHaveBeenCalled();
  });
});
