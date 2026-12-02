/**
 * The layer a click would select is outlined as the pointer hovers it (T6.3,
 * S19), and its row in the Layers panel lights up; hovering a row outlines
 * its layer on the canvas.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { act, fireEvent, screen } from '../../test/utils';
import { useEditorStore } from '../../stores/editorStore';
import { LayerPanel } from './LayerPanel';

const rectangle = (id: string, x: number): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y: 0 }, anchor: { x: 0.5, y: 0.5 } },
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

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set() });
});

const outline = () => screen.queryByTestId('hover-outline');

function withLayers(options: Parameters<typeof renderCanvasHarness>[0] = {}) {
  const h = renderCanvasHarness({ beside: <LayerPanel />, ...options });
  act(() => {
    h.sceneGraph.addNode(rectangle('a', 0));
    h.sceneGraph.addNode(rectangle('b', 100));
  });
  return h;
}

describe('the layer a click would select is outlined (T6.3)', () => {
  it('outlines the layer under the pointer at its box, and none once the pointer is off it', () => {
    const h = withLayers();
    h.move({ x: 5, y: 5 });
    const box = outline()?.querySelector('rect');
    expect(box).toBeTruthy();
    const topLeft = h.toScreen({ x: -20, y: 20 });
    expect(Number(box?.getAttribute('x'))).toBeCloseTo(topLeft.x);
    expect(Number(box?.getAttribute('y'))).toBeCloseTo(topLeft.y);
    expect(Number(box?.getAttribute('width'))).toBeCloseTo(40);

    h.move({ x: 300, y: 300 });
    expect(outline()).toBeNull();
  });

  it('lights the hovered layer’s row in the Layers panel', () => {
    const h = withLayers();
    h.move({ x: 100, y: 0 });
    expect(screen.getByTestId('layer-row-b').dataset.hovered).toBe('true');
    expect(screen.getByTestId('layer-row-a').dataset.hovered).toBeUndefined();
  });

  it('outlines the layer of a hovered row, whatever the tool', () => {
    withLayers({ tool: 'rectangle' });
    fireEvent.pointerEnter(screen.getByTestId('layer-row-b'));
    expect(outline()).not.toBeNull();
    fireEvent.pointerLeave(screen.getByTestId('layer-row-b'));
    expect(outline()).toBeNull();
  });

  it('leaves a selected layer to its selection frame', () => {
    const h = withLayers();
    act(() => useEditorStore.getState().setSelection(['a']));
    h.move({ x: 5, y: 5 });
    expect(outline()).toBeNull();
  });

  it('goes when the pointer leaves the canvas, or presses', () => {
    const h = withLayers();
    h.move({ x: 5, y: 5 });
    fireEvent.pointerLeave(h.canvas);
    expect(outline()).toBeNull();

    h.move({ x: 6, y: 5 });
    expect(outline()).not.toBeNull();
    h.press({ x: 6, y: 5 });
    expect(outline()).toBeNull();
    h.release();
  });

  it('isn’t drawn while the timeline plays', () => {
    const h = withLayers();
    h.move({ x: 5, y: 5 });
    act(() => useEditorStore.setState({ isPlaying: true }));
    expect(outline()).toBeNull();
  });
});
