/**
 * Canvas gestures driven as a browser drives them (canvasHarness): how a drag
 * starts and ends, and what keys do while it lasts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { useEditorStore } from '../../stores/editorStore';

const rectangle = (id: string): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 100,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    snapToGrid: false,
  });
});

describe('keys mid-drag (T2.1)', () => {
  it('a tool key switches nothing: the brush stroke goes on and lands', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 10 });
    h.move({ x: 60, y: 20 });

    h.key('v');
    expect(useEditorStore.getState().activeTool).toBe('brush');
    h.move({ x: 90, y: 30 });
    h.release();

    const drawn = h.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.type).toBe('path');
  });

  it('Escape drops the shape being drawn, and the tool stays', () => {
    const h = renderCanvasHarness({ tool: 'rectangle' });
    h.press({ x: 0, y: 0 });
    h.move({ x: 80, y: -60 });

    h.key('Escape');
    h.release();

    expect(h.sceneGraph.getRootNodes()).toEqual([]);
    expect(useEditorStore.getState().activeTool).toBe('rectangle');
    expect(useEditorStore.getState().undoStack).toHaveLength(0);
  });
});

describe('the undo step comes with the first change (T2.2)', () => {
  /** A selected square, and an edit undone, so there's a redo to keep. */
  function withRedo() {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.click({ x: 0, y: 0 });
    const store = useEditorStore.getState();
    store.pushUndo(h.sceneGraph);
    h.sceneGraph.updateNode('r', { opacity: 0.5 });
    useEditorStore.getState().undo(h.sceneGraph);
    expect(useEditorStore.getState().redoStack).toHaveLength(1);
    return h;
  }
  const history = () => {
    const { undoStack, redoStack, canRedo } = useEditorStore.getState();
    return { undo: undoStack.length, redo: redoStack.length, canRedo };
  };

  it('a click on a resize handle leaves undo and redo alone', () => {
    const h = withRedo();
    h.click({ x: 50, y: -50 }, { on: h.handle('bottom-right') });
    expect(history()).toEqual({ undo: 0, redo: 1, canRedo: true });
  });

  it('a resize Escape cancels leaves them as they were, and redo still works', () => {
    const h = withRedo();
    const corner = h.handle('bottom-right');
    h.press({ x: 50, y: -50 }, { on: corner });
    h.move({ x: 80, y: -80 }, { on: corner });
    expect(history().undo).toBe(1);

    h.key('Escape');
    h.release({ x: 80, y: -80 }, { on: corner });

    expect(history()).toEqual({ undo: 0, redo: 1, canRedo: true });
    const square = h.sceneGraph.getNode('r') as Node & { width: number };
    expect(square.width).toBe(100);
    useEditorStore.getState().redo(h.sceneGraph);
    expect(h.sceneGraph.getNode('r')?.opacity).toBe(0.5);
  });
});
