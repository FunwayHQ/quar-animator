/**
 * How panels follow the scene (T4.1): not for the animation shown, once at
 * the end of a drag for its moves.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph, createGroupNode } from '@quar/core';
import { useEditorStore } from './editorStore';
import { followScene } from './sceneFollow';
import { poseScene } from './scenePosing';

let sceneGraph: SceneGraph;

beforeEach(() => {
  useEditorStore.setState({ gestureActive: false });
  sceneGraph = new SceneGraph();
  sceneGraph.addNode(createGroupNode('a', 'A'));
  sceneGraph.addNode(createGroupNode('b', 'B'));
});

const rename = (id: string, name: string) => sceneGraph.updateNode(id, { name });

describe('followScene', () => {
  it('hears each edit, and none of the animation being shown', () => {
    let heard = 0;
    followScene(sceneGraph, () => heard++);
    rename('a', 'A1');
    poseScene(() => rename('a', 'A2'));
    expect(heard).toBe(1);
  });

  it('hears a drag’s edits once, when it ends', () => {
    let heard = 0;
    followScene(sceneGraph, () => heard++);
    useEditorStore.getState().setGestureActive(true);
    for (let i = 0; i < 10; i++) rename('a', `A${i}`);
    expect(heard).toBe(0);

    useEditorStore.getState().setGestureActive(false);
    expect(heard).toBe(1);
    // A press that edits nothing tells nothing
    useEditorStore.getState().setGestureActive(true);
    useEditorStore.getState().setGestureActive(false);
    expect(heard).toBe(1);
  });

  it('tells nothing once unsubscribed, even of a drag it heard', () => {
    let heard = 0;
    const off = followScene(sceneGraph, () => heard++);
    useEditorStore.getState().setGestureActive(true);
    rename('a', 'A1');
    off();
    useEditorStore.getState().setGestureActive(false);
    expect(heard).toBe(0);
  });

  it('hears only the edits that concern it', () => {
    let heard = 0;
    followScene(sceneGraph, () => heard++, {
      events: ['nodeChanged'],
      concerns: (event) => event.nodeId === 'b',
    });
    rename('a', 'A1');
    expect(heard).toBe(0);
    rename('b', 'B1');
    expect(heard).toBe(1);
  });
});
