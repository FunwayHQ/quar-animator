/**
 * The canvas's right-click menu (T5.2, C21), built from the editor's state as
 * it opens: Direct Selection's picked points have a menu of their own; a
 * selection gets copy, arrange, boolean, path, rigging and visibility items
 * for what it holds; nothing selected, Paste and Select All.
 *
 * Built once each time the menu opens (not for each move of a drag: it walks
 * the scene, T4.1). Its items act through the editor's actions when clicked.
 */

import type { SceneGraph } from '@quar/core';
import type { Node, PathNode } from '@quar/types';
import type { EditorStore } from '../../stores/editorStore';
import type { ContextMenuEntry } from '../common/ContextMenu';
import { copyLayers } from '../../hooks/useSystemClipboard';
import { promptDialog } from '../common/PromptDialog';
import { bindLayersToBones, bindableLayers, type GetBindVertices } from './bindToBones';
import { flipSelected } from './flipSelected';

/** What the menu needs of the canvas it opened on. */
export interface CanvasMenuHost {
  /** Direct Selection is the tool: picked points get their own menu. */
  directSelection: boolean;
  /** Takes the picked points away, as Delete does. */
  deletePickedPoints: () => void;
  /** Pastes, as Ctrl+V does. */
  paste: () => void;
  /** A layer's mesh, to bind it to bones (the renderer's). */
  bindVertices: GetBindVertices;
}

const SHAPE_TYPES = new Set(['rectangle', 'ellipse', 'polygon', 'path']);
const isBooleanInput = (n: Node) =>
  SHAPE_TYPES.has(n.type) || (n.type === 'group' && n.booleanOp !== undefined);

export function buildCanvasMenu(
  state: EditorStore,
  sceneGraph: SceneGraph,
  host: CanvasMenuHost
): ContextMenuEntry[] {
  const points = state.directSelectionPoints;
  if (host.directSelection && points.length > 0) return pointMenu(state, sceneGraph, host);
  if (state.selectedNodeIds.size > 0) return selectionMenu(state, sceneGraph, host);
  return [
    { id: 'paste', label: 'Paste', shortcut: 'Ctrl+V', onClick: host.paste },
    { type: 'separator' },
    {
      id: 'select-all',
      label: 'Select All',
      shortcut: 'Ctrl+A',
      onClick: () => state.selectAll(sceneGraph),
    },
  ];
}

/** Direct Selection with points picked: cut, join or delete there. */
function pointMenu(
  state: EditorStore,
  sceneGraph: SceneGraph,
  host: CanvasMenuHost
): ContextMenuEntry[] {
  const count = state.directSelectionPoints.length;
  return [
    {
      id: 'cut-at-point',
      label: count === 1 ? 'Cut Path Here' : `Cut Path at ${count} Points`,
      onClick: () => state.cutPathsAtSelectedPoints(sceneGraph),
    },
    {
      id: 'join-path',
      label: 'Join',
      shortcut: 'Ctrl+J',
      onClick: () => state.joinSelectedPaths(sceneGraph),
    },
    { type: 'separator' },
    {
      id: 'delete-point',
      label: count === 1 ? 'Delete Point' : `Delete ${count} Points`,
      shortcut: 'Del',
      danger: true,
      onClick: () => host.deletePickedPoints(),
    },
  ];
}

function selectionMenu(
  state: EditorStore,
  sceneGraph: SceneGraph,
  host: CanvasMenuHost
): ContextMenuEntry[] {
  const selectedNodeIds = state.selectedNodeIds;
  const selected = Array.from(selectedNodeIds)
    .map((id) => sceneGraph.getNode(id))
    .filter((node): node is Node => node !== undefined);

  const hasGroup = selected.some((n) => n.type === 'group');
  const canBoolean = selected.filter(isBooleanInput).length >= 2;
  const hasBooleanGroup = selected.some((n) => n.type === 'group' && n.booleanOp !== undefined);
  const pathNodes = selected.filter((n): n is PathNode => n.type === 'path' && !n.locked);
  const pathsClosed = pathNodes.length > 0 && pathNodes.every((path) => path.closed);

  return [
    {
      id: 'copy',
      label: 'Copy',
      shortcut: 'Ctrl+C',
      onClick: () => copyLayers(sceneGraph, 'copy'),
    },
    {
      id: 'duplicate',
      label: 'Duplicate',
      shortcut: 'Ctrl+D',
      onClick: () => state.duplicateSelection(sceneGraph),
    },
    { type: 'separator' },
    {
      id: 'group',
      label: 'Group',
      shortcut: 'Ctrl+G',
      disabled: selectedNodeIds.size < 2,
      onClick: () => state.groupSelection(sceneGraph),
    },
    {
      id: 'ungroup',
      label: 'Ungroup',
      shortcut: 'Ctrl+Shift+G',
      disabled: !hasGroup,
      onClick: () => state.ungroupSelection(sceneGraph),
    },
    { type: 'separator' },
    {
      id: 'bring-to-front',
      label: 'Bring to Front',
      shortcut: 'Ctrl+Shift+]',
      onClick: () => state.bringToFront(sceneGraph),
    },
    {
      id: 'bring-forward',
      label: 'Bring Forward',
      shortcut: 'Ctrl+]',
      onClick: () => state.bringForward(sceneGraph),
    },
    {
      id: 'send-backward',
      label: 'Send Backward',
      shortcut: 'Ctrl+[',
      onClick: () => state.sendBackward(sceneGraph),
    },
    {
      id: 'send-to-back',
      label: 'Send to Back',
      shortcut: 'Ctrl+Shift+[',
      onClick: () => state.sendToBack(sceneGraph),
    },
    { type: 'separator' },
    {
      id: 'flip-horizontal',
      label: 'Flip Horizontal',
      shortcut: 'Shift+H',
      onClick: () => flipSelected(sceneGraph, 'horizontal'),
    },
    {
      id: 'flip-vertical',
      label: 'Flip Vertical',
      shortcut: 'Shift+V',
      onClick: () => flipSelected(sceneGraph, 'vertical'),
    },
    { type: 'separator' },
    {
      id: 'boolean-union',
      label: 'Union',
      shortcut: 'Ctrl+Shift+U',
      disabled: !canBoolean,
      onClick: () => state.booleanUnion(sceneGraph),
    },
    {
      id: 'boolean-subtract',
      label: 'Subtract',
      shortcut: 'Ctrl+Shift+D',
      disabled: !canBoolean,
      onClick: () => state.booleanSubtract(sceneGraph),
    },
    {
      id: 'boolean-intersect',
      label: 'Intersect',
      shortcut: 'Ctrl+Shift+I',
      disabled: !canBoolean,
      onClick: () => state.booleanIntersect(sceneGraph),
    },
    {
      id: 'boolean-exclude',
      label: 'Exclude',
      shortcut: 'Ctrl+Shift+X',
      disabled: !canBoolean,
      onClick: () => state.booleanExclude(sceneGraph),
    },
    ...(hasBooleanGroup ? booleanGroupItems(state, sceneGraph) : []),
    ...(pathNodes.length > 0 ? pathItems(state, sceneGraph, pathNodes, pathsClosed) : []),
    { type: 'separator' },
    {
      id: 'convert-to-path',
      label: 'Convert to Path',
      shortcut: 'Ctrl+Shift+P',
      disabled: !selected.some(
        ({ type }) =>
          type === 'text' || type === 'rectangle' || type === 'ellipse' || type === 'polygon'
      ),
      onClick: () => state.convertSelectionToPaths(sceneGraph),
    },
    {
      id: 'outline-stroke',
      label: 'Outline Stroke',
      shortcut: 'Ctrl+Shift+O',
      disabled: !selected.some((n) => {
        const strokes = (n as { strokes?: { visible: boolean }[] }).strokes;
        return strokes?.some((s) => s.visible) ?? false;
      }),
      onClick: () => state.outlineStroke(sceneGraph),
    },
    ...(selected.some((n) => SHAPE_TYPES.has(n.type))
      ? [
          {
            id: 'create-brush-profile',
            label: 'Create Profile from Selection',
            onClick: () => {
              void promptDialog({
                title: 'New Brush Profile',
                placeholder: 'Profile name',
                confirmLabel: 'Create',
              }).then((profileName) => {
                if (profileName) state.createBrushProfileFromSelection(sceneGraph, profileName);
              });
            },
          },
        ]
      : []),
    ...riggingItems(state, sceneGraph, host),
    { type: 'separator' },
    {
      id: 'toggle-visibility',
      label: 'Show/Hide',
      onClick: () => {
        // One undo step, as in the Layers panel
        state.pushUndo(sceneGraph);
        for (const id of selectedNodeIds) {
          const node = sceneGraph.getNode(id);
          if (node) sceneGraph.updateNode(id, { visible: !node.visible });
        }
      },
    },
    {
      id: 'toggle-lock',
      label: 'Lock/Unlock',
      onClick: () => {
        state.pushUndo(sceneGraph);
        for (const id of selectedNodeIds) {
          const node = sceneGraph.getNode(id);
          if (node) sceneGraph.updateNode(id, { locked: !node.locked });
        }
      },
    },
    { type: 'separator' },
    {
      id: 'delete',
      label: 'Delete',
      shortcut: 'Del',
      danger: true,
      onClick: () => state.deleteSelection(sceneGraph),
    },
  ];
}

/** A boolean group selected: change its operation, release or flatten it. */
function booleanGroupItems(state: EditorStore, sceneGraph: SceneGraph): ContextMenuEntry[] {
  return [
    { type: 'separator' },
    {
      id: 'change-op-union',
      label: 'Change to Union',
      onClick: () => state.changeBooleanOp(sceneGraph, 'union'),
    },
    {
      id: 'change-op-subtract',
      label: 'Change to Subtract',
      onClick: () => state.changeBooleanOp(sceneGraph, 'subtract'),
    },
    {
      id: 'change-op-intersect',
      label: 'Change to Intersect',
      onClick: () => state.changeBooleanOp(sceneGraph, 'intersect'),
    },
    {
      id: 'change-op-exclude',
      label: 'Change to Exclude',
      onClick: () => state.changeBooleanOp(sceneGraph, 'exclude'),
    },
    { type: 'separator' },
    {
      id: 'release-boolean',
      label: 'Release Boolean',
      onClick: () => state.releaseBooleanGroup(sceneGraph),
    },
    {
      id: 'flatten-boolean',
      label: 'Flatten Boolean',
      onClick: () => state.flattenBooleanGroup(sceneGraph),
    },
  ];
}

/** Paths selected (unlocked): reverse, simplify, open or close, join open ones. */
function pathItems(
  state: EditorStore,
  sceneGraph: SceneGraph,
  pathNodes: PathNode[],
  pathsClosed: boolean
): ContextMenuEntry[] {
  return [
    { type: 'separator' },
    {
      id: 'reverse-path',
      label: 'Reverse Path',
      onClick: () => state.reverseSelectedPaths(sceneGraph),
    },
    {
      id: 'simplify-path',
      label: 'Simplify Path',
      onClick: () => state.simplifySelectedPaths(sceneGraph),
    },
    {
      id: 'close-path',
      label: pathsClosed ? 'Open Path' : 'Close Path',
      onClick: () => state.setSelectedPathsClosed(sceneGraph, !pathsClosed),
    },
    ...(pathNodes.some((path) => !path.closed)
      ? [
          {
            id: 'join-paths',
            label: 'Join',
            shortcut: 'Ctrl+J',
            onClick: () => state.joinSelectedPaths(sceneGraph),
          },
        ]
      : []),
  ];
}

/**
 * One layer selected: a bone's IK chain made or removed, an IK target's
 * chain removed, a shape or picture (or a group's) bound, unbound or weight
 * painted, as the Rigging menu has them.
 */
function riggingItems(
  state: EditorStore,
  sceneGraph: SceneGraph,
  host: CanvasMenuHost
): ContextMenuEntry[] {
  const [onlyId, ...others] = state.selectedNodeIds;
  if (onlyId === undefined || others.length > 0) return [];
  const node = sceneGraph.getNode(onlyId);
  if (!node) return [];

  if (node.type === 'bone') {
    const chain = state.ikChains.find(
      (c) => c.rootBoneId === node.id || c.endEffectorBoneId === node.id
    );
    return [
      { type: 'separator' },
      chain
        ? {
            id: 'remove-ik-chain',
            label: 'Remove IK Chain',
            onClick: () => state.removeIKChain(sceneGraph, chain.id),
          }
        : {
            id: 'create-ik-chain',
            label: 'Create IK Chain',
            onClick: () => state.createIKChain(sceneGraph, node.id),
          },
    ];
  }

  if (node.type === 'ik-target') {
    const chainId = node.ikChainId;
    return [
      { type: 'separator' },
      {
        id: 'remove-ik-chain',
        label: 'Remove IK Chain',
        onClick: () => state.removeIKChain(sceneGraph, chainId),
      },
    ];
  }

  // What Bind to Bones binds, as the Rigging menu has it: a shape or picture,
  // or a group's; a group with none of them offers nothing
  const layers = bindableLayers(sceneGraph, node);
  if (layers.length === 0) return [];
  const isBound = (layer: Node) => 'skinData' in layer && layer.skinData != null;
  const bound = layers.some(isBound);
  let hasBones = false;
  sceneGraph.traverse((n) => {
    if (n.type === 'bone') hasBones = true;
  });

  const items: ContextMenuEntry[] = [];
  if (!bound && hasBones) {
    items.push({
      id: 'bind-to-bones',
      label: 'Bind to Bones',
      onClick: () =>
        bindLayersToBones(sceneGraph, [node.id], host.bindVertices, state.bindMeshToBones),
    });
  }
  if (bound) {
    items.push(
      {
        id: 'unbind-mesh',
        label: 'Unbind Mesh',
        onClick: () => {
          // A group's bound shapes and pictures, every one
          for (const layer of layers) {
            if (isBound(layer)) state.unbindMesh(sceneGraph, layer.id);
          }
        },
      },
      {
        id: 'weight-paint',
        label: 'Weight Paint',
        onClick: () => state.setActiveTool('weight-paint'),
      }
    );
  }
  return items.length > 0 ? [{ type: 'separator' }, ...items] : [];
}
