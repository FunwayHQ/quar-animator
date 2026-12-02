/**
 * What the selection overlay draws, on screen, in a hook of its own (T5.2,
 * C21): out of six memos in Canvas.tsx. SelectionOverlay's and the canvas's
 * own tests still check how it's drawn and taken hold of.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Camera, SceneGraph, createDefaultTransform } from '@quar/core';
import type { SelectionTool } from '@quar/core';
import type { Node, Rect, ToolType } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import {
  rectOnScreen,
  useSelectionOverlay,
  type SelectionOverlayInputs,
} from './useSelectionOverlay';

const layer = (id: string, type: string, x: number, y: number, extra: object = {}): Node =>
  ({
    id,
    name: id,
    type,
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    ...extra,
  }) as unknown as Node;

const rectangle = (id: string, x = 0, y = 0) =>
  layer(id, 'rectangle', x, y, {
    width: 100,
    height: 50,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  });

let sceneGraph: SceneGraph;
let camera: Camera;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  camera = new Camera();
  camera.setViewport(800, 600);
});

function mount(overrides: Partial<SelectionOverlayInputs> = {}) {
  return renderHook((props: SelectionOverlayInputs) => useSelectionOverlay(props), {
    initialProps: { ...baseProps(), ...overrides },
  });
}

describe('rectOnScreen', () => {
  it('puts a page box on screen, Y down, its corners the right way round', () => {
    const rect = rectOnScreen(camera, { x: -50, y: 0, width: 100, height: 40 });
    const top = camera.worldToScreen({ x: -50, y: 40 });
    expect(rect.x).toBeCloseTo(top.x);
    expect(rect.y).toBeCloseTo(top.y);
    expect(rect.width).toBeCloseTo(100);
    expect(rect.height).toBeCloseTo(40);
    camera.zoom = 2;
    expect(rectOnScreen(camera, { x: 0, y: 0, width: 10, height: 10 }).width).toBeCloseTo(20);
  });
});

describe('useSelectionOverlay', () => {
  it('draws nothing with nothing selected', () => {
    const { result } = mount();
    expect(result.current).toEqual({
      bounds: null,
      rotation: 0,
      handles: [],
      unseen: false,
      pivot: null,
      marquee: null,
    });
  });

  it('frames the selection on screen, with its handles, and follows the camera', () => {
    sceneGraph.addNode(rectangle('a'));
    const props = { selectedNodeIds: new Set(['a']) };
    const { result, rerender } = mount(props);
    const { bounds, handles } = result.current;
    expect(bounds?.rect.width).toBeCloseTo(100);
    expect(bounds?.rect.height).toBeCloseTo(50);
    const middle = camera.worldToScreen({ x: 0, y: 0 });
    expect(bounds?.center.x).toBeCloseTo(middle.x);
    expect(bounds?.center.y).toBeCloseTo(middle.y);
    expect(handles.map((h) => h.position)).toEqual(
      expect.arrayContaining(['top-left', 'top', 'bottom-right', 'left'])
    );

    // The camera zooms in place: its count says so
    camera.zoom = 2;
    rerender({ ...baseProps(), ...props, cameraVersion: 1 });
    expect(result.current.bounds?.rect.width).toBeCloseTo(200);
  });

  it('frames a bound layer where its bones pose it, measured again when they move', () => {
    sceneGraph.addNode(rectangle('a'));
    const posed = new Map([['a', { x: 300, y: 0, width: 20, height: 20 }]]);
    const props = { selectedNodeIds: new Set(['a']), posedBoxes: { current: posed } };
    const { result, rerender } = mount(props);
    expect(result.current.bounds?.rect.width).toBeCloseTo(20);
    posed.set('a', { x: 300, y: 0, width: 60, height: 20 });
    rerender({ ...baseProps(), ...props, posedBoxesVersion: 1 });
    expect(result.current.bounds?.rect.width).toBeCloseTo(60);
  });

  it('gives bones no resize handles: they have no size', () => {
    sceneGraph.addNode(layer('b', 'bone', 0, 0, { length: 80, boneColor: '#f00' }));
    sceneGraph.addNode(rectangle('a'));
    const { result, rerender } = mount({ selectedNodeIds: new Set(['b']) });
    expect(result.current.bounds).not.toBeNull();
    expect(result.current.handles).toEqual([]);
    // With a shape too, the box resizes both
    rerender({ ...baseProps(), selectedNodeIds: new Set(['b', 'a']) });
    expect(result.current.handles).toHaveLength(8);
  });

  it('shows the rotate pivot the Selection tool turns about, with that tool only', () => {
    sceneGraph.addNode(rectangle('a'));
    const tool = { getRotationPivot: () => ({ x: 10, y: 20 }) } as unknown as SelectionTool;
    const props = { selectedNodeIds: new Set(['a']), getSelectionTool: () => tool };
    const { result, rerender } = mount(props);
    const at = camera.worldToScreen({ x: 10, y: 20 });
    expect(result.current.pivot?.x).toBeCloseTo(at.x);
    expect(result.current.pivot?.y).toBeCloseTo(at.y);
    rerender({ ...baseProps(), ...props, activeTool: 'rectangle' });
    expect(result.current.pivot).toBeNull();
  });

  it('puts the marquee on screen while it has an area', () => {
    const marqueeRect: Rect = { x: 0, y: 0, width: 50, height: 30 };
    const { result, rerender } = mount({ marqueeRect });
    expect(result.current.marquee?.width).toBeCloseTo(50);
    expect(result.current.marquee?.height).toBeCloseTo(30);
    rerender({ ...baseProps(), marqueeRect: { x: 0, y: 0, width: 50, height: 0 } });
    expect(result.current.marquee).toBeNull();
  });
});

/** The inputs mount() starts from, for rerenders that change a few. */
function baseProps(): SelectionOverlayInputs {
  return {
    sceneGraph,
    selectedNodeIds: new Set(),
    sceneGraphVersion: 0,
    posedBoxes: { current: new Map() },
    posedBoxesVersion: 0,
    cameraRef: { current: camera },
    cameraVersion: 0,
    activeTool: 'selection',
    marqueeRect: null,
    getSelectionTool: () => null,
  };
}
