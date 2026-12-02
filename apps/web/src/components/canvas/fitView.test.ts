/**
 * Fit to Window, and View › Zoom to Selection, Shift+2 (T6.24): the
 * selection's box, its strokes and a margin, filling the view.
 */

import { describe, it, expect } from 'vitest';
import type { Node, RectangleNode } from '@quar/types';
import { Camera, SceneGraph, createDefaultTransform } from '@quar/core';
import { fitViewToArtwork, fitViewToSelection } from './fitView';

function square(id: string, x: number, y: number, size: number): Node {
  return {
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: size,
    height: size,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  } as Node;
}

function camera() {
  const c = new Camera();
  c.setViewport(1000, 600);
  return c;
}

describe('fitViewToArtwork', () => {
  it('centers on the artwork and zooms so it fills the view', () => {
    const sg = new SceneGraph();
    sg.addNode(square('a', 1000, 2000, 100));
    sg.addNode(square('b', 1400, 2000, 100));
    const c = camera();

    fitViewToArtwork(c, sg, []);

    // 500 × 100 of artwork in a 1000 × 600 view less 48 px margins: width decides
    expect(c.position).toEqual({ x: 1200, y: 2000 });
    expect(c.zoom).toBeCloseTo((1000 - 96) / 500);
  });

  it('goes back to 100% at the origin on an empty page', () => {
    const c = camera();
    c.zoomTo(3);
    fitViewToArtwork(c, new SceneGraph(), []);
    expect(c.zoom).toBe(1);
    expect(c.position).toEqual({ x: 0, y: 0 });
  });
});

function rectangle(id: string, x: number, y: number, strokeWidth = 0): RectangleNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };
  return {
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 50,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: strokeWidth
      ? [{ color: { r: 0, g: 0, b: 0, a: 1 }, width: strokeWidth, visible: true } as never]
      : [],
  } as RectangleNode;
}

function setup() {
  const sceneGraph = new SceneGraph();
  sceneGraph.addNode(rectangle('a', 500, 300));
  sceneGraph.addNode(rectangle('b', -400, -200, 20));
  const camera = new Camera();
  camera.setViewport(896, 696);
  return { sceneGraph, camera };
}

describe('fitViewToSelection (T6.24)', () => {
  it('centers the selected layer and fills the view with it, a margin round it', () => {
    const { sceneGraph, camera } = setup();
    expect(fitViewToSelection(camera, sceneGraph, new Set(['a']), [])).toBe(true);
    expect(camera.position.x).toBeCloseTo(500);
    expect(camera.position.y).toBeCloseTo(300);
    // 896 − 2·48 = 800 across for 100 units: 8×
    expect(camera.zoom).toBeCloseTo(8);
  });

  it('takes in the strokes, and every layer selected', () => {
    const { sceneGraph, camera } = setup();
    fitViewToSelection(camera, sceneGraph, new Set(['b']), []);
    // 100 + 20 across (half the stroke each side)
    expect(camera.zoom).toBeCloseTo(800 / 120);

    fitViewToSelection(camera, sceneGraph, new Set(['a', 'b']), []);
    expect(camera.position.x).toBeCloseTo(50);
    expect(camera.position.y).toBeCloseTo(50);
  });

  it('leaves the view alone with nothing selected', () => {
    const { sceneGraph, camera } = setup();
    camera.zoomTo(2);
    expect(fitViewToSelection(camera, sceneGraph, new Set(), [])).toBe(false);
    expect(camera.zoom).toBe(2);
  });
});
