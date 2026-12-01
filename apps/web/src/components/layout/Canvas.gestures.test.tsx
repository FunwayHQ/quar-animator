/**
 * Canvas gestures driven as a browser drives them (canvasHarness): how a drag
 * starts and ends, and what keys do while it lasts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { useEditorStore } from '../../stores/editorStore';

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
