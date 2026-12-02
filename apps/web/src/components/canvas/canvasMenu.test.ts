/**
 * The canvas's right-click menu, built from the editor's state as it opens
 * (T5.2, C21): out of Canvas.tsx, where it was 450 lines of one useMemo.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SceneGraph, createDefaultTransform, createGroupNode } from '@quar/core';
import type { IKChain, Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import type { ContextMenuEntry, ContextMenuItem } from '../common/ContextMenu';
import { buildCanvasMenu, type CanvasMenuHost } from './canvasMenu';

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

const rectangle = (id: string, strokes: unknown[] = []): Node =>
  ({
    ...base(id, 'rectangle'),
    width: 10,
    height: 10,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes,
  }) as unknown as Node;

const path = (id: string, closed: boolean): Node =>
  ({
    ...base(id, 'path'),
    closed,
    points: [
      { position: { x: 0, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
      { position: { x: 10, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
    ],
    fills: [],
    strokes: [],
  }) as unknown as Node;

const bone = (id: string): Node =>
  ({ ...base(id, 'bone'), length: 50, boneColor: '#f00' }) as unknown as Node;

let sceneGraph: SceneGraph;
let host: CanvasMenuHost;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  host = {
    directSelection: false,
    deletePickedPoints: vi.fn(),
    paste: vi.fn(),
    bindVertices: () => null,
  };
});

function menu(selected: string[] = []): ContextMenuEntry[] {
  useEditorStore.getState().setSelection(selected);
  return buildCanvasMenu(useEditorStore.getState(), sceneGraph, host);
}

const items = (entries: ContextMenuEntry[]) =>
  entries.filter((e): e is ContextMenuItem => !('type' in e && e.type === 'separator'));
const ids = (entries: ContextMenuEntry[]) => items(entries).map((e) => e.id);
const item = (entries: ContextMenuEntry[], id: string) => items(entries).find((e) => e.id === id);

describe('buildCanvasMenu', () => {
  it('with nothing selected: Paste and Select All', () => {
    const entries = menu();
    expect(ids(entries)).toEqual(['paste', 'select-all']);
    item(entries, 'paste')?.onClick();
    expect(host.paste).toHaveBeenCalledTimes(1);

    sceneGraph.addNode(rectangle('a'));
    item(entries, 'select-all')?.onClick();
    expect([...useEditorStore.getState().selectedNodeIds]).toEqual(['a']);
  });

  it('with points picked in Direct Selection: cut, join, delete, counted', () => {
    sceneGraph.addNode(path('p', false));
    useEditorStore.getState().setDirectSelectionPoints([{ nodeId: 'p', pointIndex: 0 }]);
    // Not while another tool is active
    expect(ids(menu(['p']))).toContain('copy');

    host.directSelection = true;
    const one = menu(['p']);
    expect(items(one).map((e) => e.label)).toEqual(['Cut Path Here', 'Join', 'Delete Point']);
    useEditorStore.getState().setDirectSelectionPoints([
      { nodeId: 'p', pointIndex: 0 },
      { nodeId: 'p', pointIndex: 1 },
    ]);
    const two = buildCanvasMenu(useEditorStore.getState(), sceneGraph, host);
    expect(items(two).map((e) => e.label)).toEqual([
      'Cut Path at 2 Points',
      'Join',
      'Delete 2 Points',
    ]);
    item(two, 'delete-point')?.onClick();
    expect(host.deletePickedPoints).toHaveBeenCalledTimes(1);
  });

  it('with one shape: what one shape can do', () => {
    sceneGraph.addNode(rectangle('a'));
    const entries = menu(['a']);
    expect(ids(entries)).toEqual([
      'copy',
      'duplicate',
      'group',
      'ungroup',
      'bring-to-front',
      'bring-forward',
      'send-backward',
      'send-to-back',
      'flip-horizontal',
      'flip-vertical',
      'boolean-union',
      'boolean-subtract',
      'boolean-intersect',
      'boolean-exclude',
      'convert-to-path',
      'outline-stroke',
      'create-brush-profile',
      'toggle-visibility',
      'toggle-lock',
      'delete',
    ]);
    // One layer: no group, no boolean; no stroke to outline
    expect(item(entries, 'group')?.disabled).toBe(true);
    expect(item(entries, 'ungroup')?.disabled).toBe(true);
    expect(item(entries, 'boolean-union')?.disabled).toBe(true);
    expect(item(entries, 'convert-to-path')?.disabled).toBe(false);
    expect(item(entries, 'outline-stroke')?.disabled).toBe(true);
  });

  it('with two shapes: group and booleans, which act on the scene', () => {
    sceneGraph.addNode(rectangle('a', [{ visible: true, width: 1 }]));
    sceneGraph.addNode(rectangle('b'));
    const entries = menu(['a', 'b']);
    expect(item(entries, 'group')?.disabled).toBe(false);
    expect(item(entries, 'boolean-subtract')?.disabled).toBe(false);
    expect(item(entries, 'outline-stroke')?.disabled).toBe(false);

    item(entries, 'group')?.onClick();
    const [groupId] = useEditorStore.getState().selectedNodeIds;
    expect(sceneGraph.getNode(groupId!)?.type).toBe('group');
    expect(sceneGraph.getNode('a')?.parent).toBe(groupId);
  });

  it('with a group: Ungroup; with a boolean group: its operations', () => {
    sceneGraph.addNode(createGroupNode('g', 'Group'));
    expect(item(menu(['g']), 'ungroup')?.disabled).toBe(false);
    expect(ids(menu(['g']))).not.toContain('release-boolean');

    sceneGraph.addNode({ ...createGroupNode('bool', 'Boolean'), booleanOp: 'union' } as Node);
    expect(ids(menu(['bool']))).toEqual(
      expect.arrayContaining([
        'change-op-union',
        'change-op-subtract',
        'change-op-intersect',
        'change-op-exclude',
        'release-boolean',
        'flatten-boolean',
      ])
    );
  });

  it('with paths: reverse, simplify, open or close, and Join for open ones', () => {
    sceneGraph.addNode(path('open', false));
    sceneGraph.addNode(path('shut', true));
    const open = menu(['open']);
    expect(item(open, 'close-path')?.label).toBe('Close Path');
    expect(ids(open)).toEqual(
      expect.arrayContaining(['reverse-path', 'simplify-path', 'join-paths'])
    );

    const shut = menu(['shut']);
    expect(item(shut, 'close-path')?.label).toBe('Open Path');
    expect(ids(shut)).not.toContain('join-paths');

    // A locked path isn't edited
    sceneGraph.updateNode('open', { locked: true });
    expect(ids(menu(['open']))).not.toContain('reverse-path');
  });

  it('with a bone: its IK chain made, or removed when it has one', () => {
    sceneGraph.addNode(bone('root'));
    expect(ids(menu(['root']))).toContain('create-ik-chain');

    const chain: IKChain = {
      id: 'chain',
      name: 'Arm',
      rootBoneId: 'root',
      endEffectorBoneId: 'root',
      targetNodeId: 't',
      maxIterations: 10,
      tolerance: 0.01,
      enabled: true,
    };
    useEditorStore.setState({ ikChains: [chain] });
    const entries = menu(['root']);
    expect(ids(entries)).toContain('remove-ik-chain');
    expect(ids(entries)).not.toContain('create-ik-chain');
    // Two layers: no rigging items
    sceneGraph.addNode(rectangle('a'));
    expect(ids(menu(['root', 'a']))).not.toContain('remove-ik-chain');
  });

  it('with a shape and bones: Bind to Bones; bound: Unbind Mesh and Weight Paint', () => {
    sceneGraph.addNode(rectangle('a'));
    expect(ids(menu(['a']))).not.toContain('bind-to-bones');
    sceneGraph.addNode(bone('root'));
    expect(ids(menu(['a']))).toContain('bind-to-bones');

    sceneGraph.updateNode('a', { skinData: { vertices: [] } } as Partial<Node>);
    const bound = menu(['a']);
    expect(ids(bound)).toEqual(expect.arrayContaining(['unbind-mesh', 'weight-paint']));
    expect(ids(bound)).not.toContain('bind-to-bones');
    item(bound, 'weight-paint')?.onClick();
    expect(['weight-paint', 'selection']).toContain(useEditorStore.getState().activeTool);
  });

  it('shows, hides, locks and deletes the selection, each one undo step', () => {
    sceneGraph.addNode(rectangle('a'));
    sceneGraph.addNode(rectangle('b'));
    const entries = menu(['a', 'b']);
    const undoSteps = () => useEditorStore.getState().undoStack.length;
    const before = undoSteps();

    item(entries, 'toggle-visibility')?.onClick();
    expect(sceneGraph.getNode('a')?.visible).toBe(false);
    expect(sceneGraph.getNode('b')?.visible).toBe(false);
    item(entries, 'toggle-lock')?.onClick();
    expect(sceneGraph.getNode('a')?.locked).toBe(true);
    expect(undoSteps()).toBe(before + 2);

    sceneGraph.updateNode('a', { locked: false });
    sceneGraph.updateNode('b', { locked: false });
    item(entries, 'delete')?.onClick();
    expect(sceneGraph.getNode('a')).toBeUndefined();
  });
});
