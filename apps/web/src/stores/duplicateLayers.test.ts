/**
 * Copies of layers for an Alt-drag (T6.2, S18): made where the layers are,
 * just above them, with their animation as Duplicate copies it; no undo step
 * of their own (the drag's holds them), and the clipboard left alone.
 * Canvas.gestures.test.tsx checks the drag itself, its undo and Escape.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph, createDefaultTransform } from '@quar/core';
import { createKeyframe, createTimeline, createTrack } from '@quar/animation';
import type { RectangleNode } from '@quar/types';
import { useEditorStore } from './editorStore';

function rect(id: string, x: number, parent: string | null = null): RectangleNode {
  const transform = createDefaultTransform();
  transform.position = { x, y: 0 };
  return {
    id,
    name: id,
    type: 'rectangle',
    parent,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 40,
    height: 20,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  };
}

let sceneGraph: SceneGraph;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  sceneGraph = new SceneGraph();
  sceneGraph.addNode(rect('a', 0));
  sceneGraph.addNode(rect('b', 100));
  useEditorStore.setState({
    timeline: {
      ...createTimeline(),
      tracks: [
        createTrack('a', 'transform.position.x', [createKeyframe(0, 0), createKeyframe(10, 50)]),
      ],
    },
  });
});

describe('duplicateLayers', () => {
  it('copies a layer where it is, just above it, with its keyframes, and selects the copy', () => {
    const [copy] = useEditorStore.getState().duplicateLayers(sceneGraph, ['a']);
    expect(copy).toBeDefined();
    expect(copy).not.toBe('a');
    expect(sceneGraph.getRootNodes().map((node) => node.id)).toEqual(['a', copy, 'b']);
    expect(sceneGraph.getNode(copy!)!.transform.position).toEqual({ x: 0, y: 0 });

    const { timeline, selectedNodeIds } = useEditorStore.getState();
    const track = timeline.tracks.find((t) => t.nodeId === copy);
    expect(track?.property).toBe('transform.position.x');
    // Not moved the way a paste moves them
    expect(track?.keyframes.map((k) => [k.time, k.value])).toEqual([
      [0, 0],
      [10, 50],
    ]);
    expect([...selectedNodeIds]).toEqual([copy]);
  });

  it('records no undo step and leaves the clipboard as it was', () => {
    useEditorStore.setState({ selectedNodeIds: new Set(['b']) });
    useEditorStore.getState().copySelection(sceneGraph);
    const clipboard = useEditorStore.getState().clipboard;

    useEditorStore.getState().duplicateLayers(sceneGraph, ['a']);
    expect(useEditorStore.getState().undoStack).toHaveLength(0);
    expect(useEditorStore.getState().clipboard).toBe(clipboard);
  });

  it('returns the copies in the order asked, a group’s layers copied inside its copy', () => {
    const group = {
      ...rect('g', 0),
      type: 'group',
      children: [],
    } as unknown as RectangleNode;
    sceneGraph.addNode(group);
    sceneGraph.addNode(rect('inner', 5, 'g'), 'g');

    const copies = useEditorStore.getState().duplicateLayers(sceneGraph, ['b', 'g']);
    expect(copies).toHaveLength(2);
    expect(sceneGraph.getNode(copies[0]!)!.transform.position.x).toBe(100);
    const groupCopy = sceneGraph.getNode(copies[1]!)!;
    expect(groupCopy.type).toBe('group');
    expect(groupCopy.children).toHaveLength(1);
    expect(groupCopy.children[0]).not.toBe('inner');
    expect(sceneGraph.getRootNodes().map((node) => node.id)).toEqual([
      'a',
      'b',
      copies[0],
      'g',
      copies[1],
    ]);
  });
});
