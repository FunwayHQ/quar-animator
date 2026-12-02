/**
 * The bones and IK targets drawn over the canvas, in a component of its own
 * (T5.2, C21): when they show, and what BoneOverlay is given. BoneOverlay's
 * own tests check how they're drawn.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { SceneGraph, createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { RigOverlay, type RigOverlayProps } from './RigOverlay';

const drawn = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock('./BoneOverlay', () => ({
  BoneOverlay: (props: Record<string, unknown>) => {
    drawn.props.push(props);
    return <svg data-testid="bones" />;
  },
}));

const node = (id: string, type: string, extra: object = {}): Node =>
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
    ...extra,
  }) as unknown as Node;
const bone = (id: string) => node(id, 'bone', { length: 50, boneColor: '#f00' });

let sceneGraph: SceneGraph;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().setActiveTool('selection');
  sceneGraph = new SceneGraph();
  drawn.props = [];
});

function show(props: Partial<RigOverlayProps> = {}) {
  const all: RigOverlayProps = {
    sceneGraph,
    structureVersion: 0,
    sceneGraphVersion: 0,
    selectedNodeIds: new Set(),
    camera: null,
    cameraVersion: 0,
    ...props,
  };
  return render(<RigOverlay {...all} />);
}

const last = () => drawn.props[drawn.props.length - 1]!;

/** Whether the bones are drawn with these props (each look on its own). */
function drawsBones(props: Partial<RigOverlayProps> = {}) {
  const view = show(props);
  const shown = view.queryByTestId('bones') !== null;
  view.unmount();
  return shown;
}

describe('RigOverlay', () => {
  it('draws nothing in a scene without bones or IK targets, whatever the tool', () => {
    useEditorStore.getState().setActiveTool('bone');
    expect(drawsBones()).toBe(false);
  });

  it('shows the bones while the Bone tool is active or a bone is selected', () => {
    sceneGraph.addNode(bone('upper'));
    sceneGraph.addNode(node('shape', 'rectangle'));
    expect(drawsBones()).toBe(false);
    expect(drawsBones({ selectedNodeIds: new Set(['shape']) })).toBe(false);
    expect(drawsBones({ selectedNodeIds: new Set(['upper']) })).toBe(true);
    expect((last().boneNodes as Node[]).map((b) => b.id)).toEqual(['upper']);

    useEditorStore.getState().setActiveTool('bone');
    expect(drawsBones()).toBe(true);
  });

  it('always shows IK targets, to drag', () => {
    sceneGraph.addNode(bone('upper'));
    sceneGraph.addNode(node('target', 'ik-target', { ikChainId: 'arm' }));
    show();
    expect((last().ikTargetNodes as Node[]).map((t) => t.id)).toEqual(['target']);
  });

  it('marks the bones enabled physics moves, and hides none without a Vitruvian controller', () => {
    sceneGraph.addNode(bone('a'));
    sceneGraph.addNode(bone('b'));
    useEditorStore.setState({
      dynamicChains: [
        { id: 'tail', enabled: true, boneIds: ['b'] },
        { id: 'off', enabled: false, boneIds: ['a'] },
      ] as never,
    });
    show({ selectedNodeIds: new Set(['a']) });
    expect([...(last().dynamicChainBoneIds as Set<string>)]).toEqual(['b']);
    expect(last().hiddenBoneIds).toBeUndefined();
  });

  it('finds the bones again when the scene’s structure changes', () => {
    useEditorStore.getState().setActiveTool('bone');
    sceneGraph.addNode(bone('a'));
    const view = show();
    act(() => sceneGraph.addNode(bone('b')));
    view.rerender(
      <RigOverlay
        sceneGraph={sceneGraph}
        structureVersion={1}
        sceneGraphVersion={1}
        selectedNodeIds={new Set()}
        camera={null}
        cameraVersion={0}
      />
    );
    expect((last().boneNodes as Node[]).map((b) => b.id)).toEqual(['a', 'b']);
  });
});
