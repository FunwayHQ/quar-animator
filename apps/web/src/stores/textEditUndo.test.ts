/**
 * Creating text is one undo step (T1.9): the Text tool's step, the scene
 * before the layer existed. An edit that ends empty takes the layer and
 * that step away, so nothing is left to undo; editing existing text is one
 * step, as before.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph, createDefaultTransform } from '@quar/core';
import type { TextNode } from '@quar/types';
import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();

function text(id: string, content: string): TextNode {
  return {
    id,
    name: 'Text',
    type: 'text',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    content,
    fontFamily: 'Inter',
    fontSize: 24,
    fontWeight: 400,
    fontStyle: 'normal',
    textAlign: 'left',
    lineHeight: 1.2,
    letterSpacing: 0,
    fills: [],
    strokes: [],
  } as TextNode;
}

describe('text edits and undo', () => {
  let sg: SceneGraph;

  beforeEach(() => {
    store().resetProject();
    store().clearHistory();
    sg = new SceneGraph();
  });

  /** As the Text tool does: a step, the new empty layer, editing it. */
  const createText = () => {
    store().pushUndo(sg);
    sg.addNode(text('t', ''));
    store().setSelection(['t']);
    store().setEditingTextNodeId('t', { created: true });
  };

  it('typing into new text and undoing leaves no layer at all', () => {
    createText();
    store().commitTextEdit(sg, 'Hello');
    expect((sg.getNode('t') as TextNode).content).toBe('Hello');
    expect(store().undoStack).toHaveLength(1);

    store().undo(sg);
    expect(sg.getNode('t')).toBeUndefined();
    expect(store().canUndo).toBe(false);
  });

  it('a click then Escape leaves nothing behind, and nothing to undo', () => {
    createText();
    store().commitTextEdit(sg, '');
    expect(sg.getNode('t')).toBeUndefined();
    expect(store().undoStack).toHaveLength(0);
    expect(store().canUndo).toBe(false);
    expect(store().editingTextNodeId).toBeNull();
  });

  it('editing existing text is one step, undone to the old words', () => {
    sg.addNode(text('t', 'Old'));
    store().setEditingTextNodeId('t');
    store().commitTextEdit(sg, 'New');
    expect(store().undoStack).toHaveLength(1);

    store().undo(sg);
    expect((sg.getNode('t') as TextNode).content).toBe('Old');
  });

  it('existing text left unchanged is no step', () => {
    sg.addNode(text('t', 'Same'));
    store().setEditingTextNodeId('t');
    store().commitTextEdit(sg, 'Same');
    expect(store().undoStack).toHaveLength(0);
  });

  it('existing text emptied is deleted, in one step', () => {
    sg.addNode(text('t', 'Gone'));
    store().setEditingTextNodeId('t');
    store().commitTextEdit(sg, '   ');
    expect(sg.getNode('t')).toBeUndefined();
    store().undo(sg);
    expect((sg.getNode('t') as TextNode).content).toBe('Gone');
  });
});
