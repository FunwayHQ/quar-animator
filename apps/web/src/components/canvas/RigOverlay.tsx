/**
 * The bones and IK targets drawn over the canvas (T5.2, C21): shown while the
 * Bone tool is active, a bone is selected, or there are IK targets to drag.
 * Bones outside their Vitruvian controller's active group aren't drawn, and
 * the bones physics moves are marked.
 *
 * The lists are found again only when the scene's structure changes, and stay
 * the same while none of their layers changed, so a drag of another layer
 * doesn't redraw the bones or walk the scene for each move (T4.1).
 */

import { useMemo } from 'react';
import type { Camera, SceneGraph } from '@quar/core';
import type { BoneNode, IKTargetNode } from '@quar/types';
import { evaluateVitruvianControllers } from '@quar/rigging';
import { useEditorStore } from '../../stores/editorStore';
import { BoneOverlay } from './BoneOverlay';
import { idsOfType, useListedNodes } from './listedNodes';

export interface RigOverlayProps {
  sceneGraph: SceneGraph;
  /** Counts layers added, removed or moved in the tree. */
  structureVersion: number;
  /** Counts the scene's changes. */
  sceneGraphVersion: number;
  selectedNodeIds: Set<string>;
  camera: Camera | null;
  cameraVersion: number;
}

export function RigOverlay({
  sceneGraph,
  structureVersion,
  sceneGraphVersion,
  selectedNodeIds,
  camera,
  cameraVersion,
}: RigOverlayProps) {
  const activeTool = useEditorStore((state) => state.activeTool);
  const ikChains = useEditorStore((state) => state.ikChains);
  const vitruvianControllers = useEditorStore((state) => state.vitruvianControllers);
  const dynamicChains = useEditorStore((state) => state.dynamicChains);

  const boneIds = useMemo(
    () => idsOfType(sceneGraph, 'bone'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- structureVersion says layers came, went or moved in the tree
    [sceneGraph, structureVersion]
  );
  const ikTargetIds = useMemo(
    () => idsOfType(sceneGraph, 'ik-target'),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the bones'
    [sceneGraph, structureVersion]
  );
  const boneNodes = useListedNodes<BoneNode>(sceneGraph, boneIds, sceneGraphVersion);
  const ikTargetNodes = useListedNodes<IKTargetNode>(sceneGraph, ikTargetIds, sceneGraphVersion);

  const hiddenBoneIds = useMemo(
    () =>
      vitruvianControllers.length > 0
        ? evaluateVitruvianControllers(vitruvianControllers)
        : undefined,
    [vitruvianControllers]
  );

  const dynamicChainBoneIds = useMemo(() => {
    const ids = new Set<string>();
    for (const chain of dynamicChains) {
      if (chain.enabled) for (const boneId of chain.boneIds) ids.add(boneId);
    }
    return ids.size > 0 ? ids : undefined;
  }, [dynamicChains]);

  const anything = boneNodes.length > 0 || ikTargetNodes.length > 0;
  const wanted =
    activeTool === 'bone' ||
    boneNodes.some((bone) => selectedNodeIds.has(bone.id)) ||
    ikTargetNodes.length > 0;
  if (!anything || !wanted) return null;

  return (
    <BoneOverlay
      boneNodes={boneNodes}
      ikTargetNodes={ikTargetNodes}
      ikChains={ikChains}
      selectedNodeIds={selectedNodeIds}
      camera={camera}
      cameraVersion={cameraVersion}
      sceneGraph={sceneGraph}
      hiddenBoneIds={hiddenBoneIds}
      dynamicChainBoneIds={dynamicChainBoneIds}
    />
  );
}
