/**
 * Points picked with Direct Selection belong to selected layers (T1.6): a
 * change of selection drops the others, and an undo or redo drops them all
 * (its paths may have other points then).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph, createGroupNode } from '@quar/core';
import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();

describe('picked points', () => {
  let sg: SceneGraph;

  beforeEach(() => {
    store().resetProject();
    store().clearHistory();
    sg = new SceneGraph();
    sg.addNode(createGroupNode('a', 'A'));
    sg.addNode(createGroupNode('b', 'B'));
  });

  const pick = () => {
    store().setSelection(['a', 'b']);
    store().setDirectSelectionPoints([
      { nodeId: 'a', pointIndex: 0 },
      { nodeId: 'b', pointIndex: 2 },
    ]);
  };

  it('go with their layer when the selection changes', () => {
    pick();
    store().setSelection(['b']);
    expect(store().directSelectionPoints).toEqual([{ nodeId: 'b', pointIndex: 2 }]);

    pick();
    store().removeFromSelection('a');
    expect(store().directSelectionPoints).toEqual([{ nodeId: 'b', pointIndex: 2 }]);

    pick();
    store().toggleSelection('b');
    expect(store().directSelectionPoints).toEqual([{ nodeId: 'a', pointIndex: 0 }]);

    pick();
    store().clearSelection();
    expect(store().directSelectionPoints).toEqual([]);
  });

  it('stay while their layers stay selected, the same array', () => {
    pick();
    const before = store().directSelectionPoints;
    store().setSelection(['b', 'a']);
    store().addToSelection('a');
    expect(store().directSelectionPoints).toBe(before);
  });

  it('are let go by an undo and a redo', () => {
    store().pushUndo(sg);
    sg.updateNode('a', { name: 'Renamed' });
    pick();

    store().undo(sg);
    expect(store().directSelectionPoints).toEqual([]);

    pick();
    store().redo(sg);
    expect(store().directSelectionPoints).toEqual([]);
  });
});
