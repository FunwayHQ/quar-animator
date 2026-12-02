/**
 * A drag redraws only what it moves (T4.1, C5): the Layers panel waits for
 * the drag to end and is drawn once then; the canvas walks no list of the
 * whole scene for each move, and its overlays that don't show the moving
 * layer aren't drawn again.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Profiler, memo, type ComponentType } from 'react';
import { createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { act } from '../../test/utils';
import { useEditorStore } from '../../stores/editorStore';
import { LayerPanel } from './LayerPanel';

const counts = vi.hoisted(() => ({ artboardOverlay: 0 }));

// The artboard overlay, counted as it's drawn: memoised or not, as it is
vi.mock('../canvas/ArtboardOverlay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../canvas/ArtboardOverlay')>();
  const overlay = actual.ArtboardOverlay as unknown as {
    $$typeof?: symbol;
    type?: ComponentType<object>;
    compare?: (a: object, b: object) => boolean;
  };
  const memoised = overlay.$$typeof === Symbol.for('react.memo');
  const Inner = (memoised ? overlay.type : overlay) as (props: object) => JSX.Element | null;
  const Counted = (props: object) => {
    counts.artboardOverlay++;
    return Inner(props);
  };
  return {
    ...actual,
    ArtboardOverlay: memoised ? memo(Counted, overlay.compare ?? undefined) : Counted,
  };
});

const rectangle = (id: string, x: number): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: {
      ...createDefaultTransform(),
      position: { x, y: 0 },
      anchor: { x: 0.5, y: 0.5 },
    },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 40,
    height: 40,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

const artboard = (): Node =>
  ({
    id: 'board',
    name: 'Board',
    type: 'artboard',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x: 0, y: 2000 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 400,
    height: 300,
    fills: [],
    clipContent: true,
  }) as Node;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    snapToGrid: false,
  });
  counts.artboardOverlay = 0;
});

/** 50 squares in a row and an artboard above them, the Layers panel beside the canvas. */
function fiftyLayers() {
  let layers = 0;
  const h = renderCanvasHarness({
    beside: (
      <Profiler id="layers" onRender={() => layers++}>
        <LayerPanel />
      </Profiler>
    ),
  });
  h.sceneGraph.addNode(artboard());
  for (let i = 0; i < 50; i++) h.sceneGraph.addNode(rectangle(`r${i}`, i * 60 - 1500));
  // r25 sits at (0, 0)
  h.click({ x: 0, y: 0 });
  expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['r25']));
  return { h, layers: () => layers };
}

describe('a drag redraws only what it moves (T4.1)', () => {
  it('draws the Layers panel once, when the drag ends', () => {
    const { h, layers } = fiftyLayers();
    const before = layers();

    h.press({ x: 0, y: 0 });
    for (let i = 1; i <= 10; i++) h.move({ x: i * 5, y: 0 });
    expect(layers() - before).toBe(0);

    h.release();
    expect(h.sceneGraph.getNode('r25')!.transform.position).toEqual({ x: 50, y: 0 });
    expect(layers() - before).toBe(1);
  });

  it('walks no list of the whole scene for a move', () => {
    const { h } = fiftyLayers();
    h.press({ x: 0, y: 0 });
    h.move({ x: 5, y: 0 });

    const traverse = vi.spyOn(h.sceneGraph, 'traverse');
    const traverseVisible = vi.spyOn(h.sceneGraph, 'traverseVisible');
    const roots = vi.spyOn(h.sceneGraph, 'getRootNodes');
    for (let i = 2; i <= 10; i++) h.move({ x: i * 5, y: 0 });
    expect(traverse).not.toHaveBeenCalled();
    expect(traverseVisible).not.toHaveBeenCalled();
    expect(roots).not.toHaveBeenCalled();
    h.release();
  });

  it('leaves the artboard’s frame alone while a square moves, and redraws it when the artboard does', () => {
    const { h } = fiftyLayers();
    const before = counts.artboardOverlay;
    h.drag({ x: 0, y: 0 }, { x: 50, y: 0 }, { steps: 10 });
    expect(counts.artboardOverlay - before).toBe(0);

    // The artboard moved: its frame follows
    act(() =>
      h.sceneGraph.updateNode('board', {
        transform: { ...createDefaultTransform(), position: { x: 100, y: 2000 } },
      })
    );
    expect(counts.artboardOverlay).toBeGreaterThan(before);
  });
});
