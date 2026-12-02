/**
 * A layer's pivot is dragged on the canvas (T7.4, S23): its ring follows the
 * pointer without the canvas drawn again for each move, and at the release
 * the pivot is there, the layer where it was, one undo step taking it back.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node, RectangleNode } from '@quar/types';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { act, screen } from '../../test/utils';
import { useEditorStore } from '../../stores/editorStore';

const counts = vi.hoisted(() => ({ canvas: 0 }));

// Called once each time the canvas is drawn: counts its draws
vi.mock('../../hooks/useToolShortcuts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useToolShortcuts')>();
  return {
    ...actual,
    useToolShortcuts: (...args: Parameters<typeof actual.useToolShortcuts>) => {
      counts.canvas++;
      return actual.useToolShortcuts(...args);
    },
  };
});

const rectangle = (id: string): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: {
      ...createDefaultTransform(),
      position: { x: 0, y: 0 },
      anchor: { x: 0.5, y: 0.5 },
    },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 200,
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
  counts.canvas = 0;
});

describe('dragging a pivot on the canvas (T7.4)', () => {
  it('the ring follows the pointer; let go, the pivot is there and the layer where it was', () => {
    const h = renderCanvasHarness();
    act(() => h.sceneGraph.addNode(rectangle('r')));
    act(() => useEditorStore.getState().setSelection(['r']));
    const ring = () => screen.queryByTestId('rotation-pivot');
    const dragged = () => screen.queryByTestId('pivot-drag');
    expect(ring()).not.toBeNull();
    const steps = useEditorStore.getState().undoStack.length;

    h.press({ x: 0, y: 0 });
    h.move({ x: 20, y: 10 });
    expect(dragged()).not.toBeNull();
    // The selection's own ring is left out meanwhile
    expect(ring()).toBeNull();
    const before = counts.canvas;
    for (let i = 2; i <= 6; i++) h.move({ x: i * 10, y: i * 5 });
    expect(counts.canvas).toBe(before);
    const circle = dragged()!.querySelector('circle')!;
    const at = h.toScreen({ x: 60, y: 30 });
    expect(Number(circle.getAttribute('cx'))).toBeCloseTo(at.x);
    expect(Number(circle.getAttribute('cy'))).toBeCloseTo(at.y);
    // To the top-right corner, which it snaps to
    h.move({ x: 97, y: 48 });
    h.release();

    expect(dragged()).toBeNull();
    const r = h.sceneGraph.getNode('r') as RectangleNode;
    expect(r.pivotPlaced).toBe(true);
    expect(r.transform.position).toEqual({ x: 100, y: 50 });
    expect(r.transform.anchor).toEqual({ x: 1, y: 1 });
    expect(useEditorStore.getState().undoStack.length).toBe(steps + 1);
    // The ring is at the new pivot
    const shown = ring()!.querySelector('circle')!;
    const corner = h.toScreen({ x: 100, y: 50 });
    expect(Number(shown.getAttribute('cx'))).toBeCloseTo(corner.x);
    expect(Number(shown.getAttribute('cy'))).toBeCloseTo(corner.y);

    act(() => useEditorStore.getState().undo(h.sceneGraph));
    const back = h.sceneGraph.getNode('r') as RectangleNode;
    expect(back.transform.position).toEqual({ x: 0, y: 0 });
    expect(back.pivotPlaced).toBeFalsy();
  });
});
