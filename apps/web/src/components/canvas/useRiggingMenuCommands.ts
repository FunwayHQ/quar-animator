/**
 * The Rigging menu's commands the canvas carries out (T5.2, C21): Bind to
 * Bones (with the mesh the renderer bends), Unbind Mesh, and making or
 * removing an IK chain, each on the selection as the menu bar sends it.
 * The right-click menu's own items are canvasMenu's.
 */

import { useEffect, useRef } from 'react';
import type { SceneGraph } from '@quar/core';
import type { Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { bindLayersToBones, type GetBindVertices } from './bindToBones';

const isBound = (node: Node) => 'skinData' in node && node.skinData != null;

/** Unbind Mesh: each selected bound layer, and a selected group's bound layers. */
export function unbindSelection(sceneGraph: SceneGraph): void {
  const state = useEditorStore.getState();
  for (const id of state.selectedNodeIds) {
    const node = sceneGraph.getNode(id);
    if (!node) continue;
    if (isBound(node)) {
      state.unbindMesh(sceneGraph, id);
    } else if (node.type === 'group') {
      for (const child of sceneGraph.getChildren(id)) {
        if (isBound(child)) state.unbindMesh(sceneGraph, child.id);
      }
    }
  }
}

/** Create IK Chain: from the first selected bone. */
export function createIKChainFromSelection(sceneGraph: SceneGraph): void {
  const state = useEditorStore.getState();
  for (const id of state.selectedNodeIds) {
    if (sceneGraph.getNode(id)?.type === 'bone') {
      state.createIKChain(sceneGraph, id);
      return;
    }
  }
}

/** Remove IK Chain: a selected IK target's, or the chain a selected bone starts or ends. */
export function removeIKChainOfSelection(sceneGraph: SceneGraph): void {
  const state = useEditorStore.getState();
  for (const id of state.selectedNodeIds) {
    const node = sceneGraph.getNode(id);
    if (node?.type === 'ik-target') {
      state.removeIKChain(sceneGraph, node.ikChainId);
      return;
    }
    if (node?.type === 'bone') {
      const chain = state.ikChains.find((c) => c.rootBoneId === id || c.endEffectorBoneId === id);
      if (chain) {
        state.removeIKChain(sceneGraph, chain.id);
        return;
      }
    }
  }
}

/** Carries out the Rigging menu's commands on this scene while the canvas is there. */
export function useRiggingMenuCommands(
  sceneGraph: SceneGraph,
  getBindVertices: GetBindVertices
): void {
  const getBindVerticesRef = useRef(getBindVertices);
  getBindVerticesRef.current = getBindVertices;

  useEffect(() => {
    const commands: Record<string, () => void> = {
      'menubar:bind-to-bones': () => {
        const state = useEditorStore.getState();
        bindLayersToBones(
          sceneGraph,
          state.selectedNodeIds,
          (node) => getBindVerticesRef.current(node),
          state.bindMeshToBones
        );
      },
      'menubar:unbind-mesh': () => unbindSelection(sceneGraph),
      'menubar:create-ik-chain': () => createIKChainFromSelection(sceneGraph),
      'menubar:remove-ik-chain': () => removeIKChainOfSelection(sceneGraph),
    };
    const entries = Object.entries(commands);
    for (const [type, run] of entries) window.addEventListener(type, run);
    return () => {
      for (const [type, run] of entries) window.removeEventListener(type, run);
    };
  }, [sceneGraph]);
}
