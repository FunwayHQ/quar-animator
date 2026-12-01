/**
 * One selection frame (T3.3, S6, S7, S27): the box the overlay draws and the
 * box the Selection tool takes hold of are the same, and they sit on what's
 * drawn — a turned group's turn, a turned parent's, a bound mesh's pose.
 */

import { describe, expect, it } from 'vitest';
import type {
  GroupNode,
  Rect,
  RectangleNode,
  SymbolDefinition,
  SymbolInstanceNode,
  TextNode,
} from '@quar/types';
import { SceneGraph, createDefaultTransform } from '../SceneGraph';
import { managerHarness } from '../test/toolHarness';
import { getSelectionFrame } from './selectionFrame';

/** A node's usual fields (a children list of its own each time). */
const common = () => ({
  parent: null,
  children: [] as string[],
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal' as const,
});

function rect(id: string, x: number, y: number, width: number, height: number, rotation = 0) {
  const transform = createDefaultTransform();
  transform.position = { x, y };
  transform.rotation = rotation;
  return {
    ...common(),
    id,
    name: id,
    type: 'rectangle',
    transform,
    width,
    height,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  } as RectangleNode;
}

function group(id: string, rotation = 0): GroupNode {
  const transform = createDefaultTransform();
  transform.rotation = rotation;
  return { ...common(), id, name: id, type: 'group', transform } as GroupNode;
}

/** The frame's corners on the page, turned as it's drawn. */
function corners(frame: NonNullable<ReturnType<typeof getSelectionFrame>>) {
  const { rect: r, center: c } = frame.bounds;
  const rad = (frame.rotation * Math.PI) / 180;
  const turn = (x: number, y: number) => ({
    x: c.x + (x - c.x) * Math.cos(rad) - (y - c.y) * Math.sin(rad),
    y: c.y + (x - c.x) * Math.sin(rad) + (y - c.y) * Math.cos(rad),
  });
  return [
    turn(r.x, r.y),
    turn(r.x + r.width, r.y),
    turn(r.x + r.width, r.y + r.height),
    turn(r.x, r.y + r.height),
  ];
}

function expectRect(actual: Rect | undefined, expected: Rect) {
  expect(actual).toBeDefined();
  expect(actual!.x).toBeCloseTo(expected.x, 6);
  expect(actual!.y).toBeCloseTo(expected.y, 6);
  expect(actual!.width).toBeCloseTo(expected.width, 6);
  expect(actual!.height).toBeCloseTo(expected.height, 6);
}

describe('the frame sits on what’s drawn', () => {
  it('turns with a turned group: its handles on the shape', () => {
    const sg = new SceneGraph();
    sg.addNode(group('g', 90));
    sg.addNode(rect('bar', 0, 0, 100, 20), 'g');

    const frame = getSelectionFrame(['g'], sg)!;
    expect(frame.rotation).toBeCloseTo(90);
    expect(frame.bounds.rect.width).toBeCloseTo(100);
    expect(frame.bounds.rect.height).toBeCloseTo(20);
    // Its corners are the bar's, drawn upright: x −10…10, y −50…50
    for (const p of corners(frame)) {
      expect(Math.abs(p.x)).toBeCloseTo(10);
      expect(Math.abs(p.y)).toBeCloseTo(50);
    }
  });

  it('turns with a layer’s parents as well as its own turn', () => {
    const sg = new SceneGraph();
    sg.addNode(group('g', 30));
    sg.addNode(rect('child', 0, 0, 100, 20, 15), 'g');

    const frame = getSelectionFrame(['child'], sg)!;
    expect(frame.rotation).toBeCloseTo(45);
    expect(frame.bounds.rect.width).toBeCloseTo(100);
    expect(frame.bounds.rect.height).toBeCloseTo(20);
  });

  it('is the box round several layers, unturned', () => {
    const sg = new SceneGraph();
    sg.addNode(rect('bar', 0, 0, 100, 20, 90));
    sg.addNode(rect('square', 100, 0, 20, 20));

    const frame = getSelectionFrame(['bar', 'square'], sg)!;
    expect(frame.rotation).toBe(0);
    expectRect(frame.bounds.rect, { x: -10, y: -50, width: 120, height: 100 });
  });

  it('frames a bound mesh where its bones pose it', () => {
    const sg = new SceneGraph();
    sg.addNode(rect('mesh', 0, 0, 100, 100));
    const posed = (id: string) => (id === 'mesh' ? { x: 300, y: 0, width: 100, height: 80 } : null);

    const frame = getSelectionFrame(['mesh'], sg, { posed })!;
    expect(frame.rotation).toBe(0);
    expectRect(frame.bounds.rect, { x: 300, y: 0, width: 100, height: 80 });
  });

  it('puts one box round two bound meshes, as posed', () => {
    const sg = new SceneGraph();
    sg.addNode(rect('arm', 0, 0, 10, 10));
    sg.addNode(rect('leg', 0, 0, 10, 10));
    const boxes: Record<string, Rect> = {
      arm: { x: 100, y: 100, width: 50, height: 20 },
      leg: { x: -60, y: -40, width: 30, height: 90 },
    };

    const frame = getSelectionFrame(['arm', 'leg'], sg, { posed: (id) => boxes[id] ?? null })!;
    expectRect(frame.bounds.rect, { x: -60, y: -40, width: 210, height: 160 });
  });

  it('gives an instance of a symbol that draws nothing a small box, so it can be seen', () => {
    const symbol: SymbolDefinition = {
      id: 'empty',
      name: 'Empty',
      sceneGraphJSON: { nodes: [group('nothing')], rootNodeIds: ['nothing'] },
    };
    const transform = createDefaultTransform();
    transform.position = { x: 40, y: 30 };
    const sg = new SceneGraph();
    sg.addNode({
      ...common(),
      id: 'inst',
      name: 'inst',
      type: 'symbol-instance',
      transform,
      symbolId: 'empty',
      overrides: [],
    } as SymbolInstanceNode);

    const frame = getSelectionFrame(['inst'], sg, { symbols: [symbol] })!;
    expect(frame).not.toBeNull();
    expect(frame.bounds.rect.width).toBeGreaterThan(0);
    expect(frame.bounds.rect.height).toBeGreaterThan(0);
    expect(frame.bounds.rect.x + frame.bounds.rect.width / 2).toBeCloseTo(40);
    expect(frame.bounds.rect.y + frame.bounds.rect.height / 2).toBeCloseTo(30);
  });
});

describe('the Selection tool takes hold of the frame it shows', () => {
  it('lengthens a turned group from the handle at the bar’s end', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(group('g', 90));
    h.sceneGraph.addNode(rect('bar', 0, 0, 100, 20), 'g');
    h.manager.setActiveTool('selection');
    h.click({ x: 0, y: 0 });
    expect([...h.selected]).toEqual(['g']);

    // The bar stands upright; its own right end is at the top, (0, 50)
    h.drag({ x: 0, y: 50 }, { x: 0, y: 100 }, { steps: 4 });
    const g = h.sceneGraph.getNode('g')!;
    expect(g.transform.scale.x).toBeCloseTo(1.5);
    expect(g.transform.scale.y).toBeCloseTo(1);
    // Its bottom end stays where it was
    expect(g.transform.position.y - 75).toBeCloseTo(-50);
  });

  it('resizes a child of a turned group along its own axes', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(group('g', 30));
    h.sceneGraph.addNode(rect('child', 0, 0, 100, 20, 15), 'g');
    h.manager.setActiveTool('selection');
    h.selected.add('child');

    // Its right end is 50 along 45°; dragged 50 further out that way
    const along = (d: number) => ({ x: d * Math.SQRT1_2, y: d * Math.SQRT1_2 });
    h.drag(along(50), along(100), { steps: 4 });
    const child = h.sceneGraph.getNode('child') as RectangleNode;
    expect(child.width).toBeCloseTo(150);
    expect(child.height).toBeCloseTo(20);
  });

  it('stretches a turned bar among several along its own length', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(rect('bar', 0, 0, 100, 20, 90));
    h.sceneGraph.addNode(rect('square', 100, 0, 20, 20));
    h.manager.setActiveTool('selection');
    h.selected.add('bar');
    h.selected.add('square');

    // The box spans y −50…50: its top handle, pulled up 100, doubles its height
    h.drag({ x: 50, y: 50 }, { x: 50, y: 150 }, { steps: 4 });
    const bar = h.sceneGraph.getNode('bar') as RectangleNode;
    const square = h.sceneGraph.getNode('square') as RectangleNode;
    // The bar stands upright: its own width is its height on the page
    expect(bar.width).toBeCloseTo(200);
    expect(bar.height).toBeCloseTo(20);
    expect(square.width).toBeCloseTo(20);
    expect(square.height).toBeCloseTo(40);
  });

  it('resizes a turned text box among several by its height when the box widens across it', () => {
    const h = managerHarness();
    const transform = createDefaultTransform();
    transform.rotation = 90;
    h.sceneGraph.addNode({
      ...common(),
      id: 'words',
      name: 'words',
      type: 'text',
      transform,
      content: 'Hello world',
      fontFamily: 'Inter',
      fontSize: 20,
      fontWeight: 400,
      fontStyle: 'normal',
      textAlign: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
      fills: [],
      strokes: [],
    } as TextNode);
    h.sceneGraph.addNode(rect('square', 200, 0, 20, 20));
    h.manager.setActiveTool('selection');
    h.selected.add('words');
    h.selected.add('square');
    const before = getSelectionFrame(['words'], h.sceneGraph)!.bounds.rect;
    const box = getSelectionFrame(['words', 'square'], h.sceneGraph)!.bounds.rect;

    // The box's right side, pulled out to twice its width: across the text,
    // whose lines run up the page, so its box grows taller, not wider
    const right = { x: box.x + box.width, y: box.y + box.height / 2 };
    h.drag(right, { x: right.x + box.width, y: right.y }, { steps: 4 });
    const words = h.sceneGraph.getNode('words') as TextNode;
    expect(words.textResize).toBe('fixed');
    expect(words.boxWidth).toBeCloseTo(before.width);
    expect(words.boxHeight).toBeCloseTo(before.height * 2);
  });

  it('takes hold of a bound mesh’s handles where its pose draws them', () => {
    const posed = (id: string) =>
      id === 'mesh' ? { x: 300, y: 0, width: 100, height: 100 } : null;
    const h = managerHarness({ posedBounds: posed });
    h.sceneGraph.addNode(rect('mesh', 0, 0, 100, 100));
    h.manager.setActiveTool('selection');
    h.selected.add('mesh');

    // The posed box's right handle, at (400, 50)
    h.drag({ x: 400, y: 50 }, { x: 450, y: 50 }, { steps: 4 });
    expect((h.sceneGraph.getNode('mesh') as RectangleNode).width).toBeCloseTo(150);
    expect([...h.selected]).toEqual(['mesh']);
  });

  it('moves a selected bound mesh dragged by what’s drawn', () => {
    const posed = (id: string) =>
      id === 'mesh' ? { x: 300, y: 0, width: 100, height: 100 } : null;
    const h = managerHarness({ posedBounds: posed });
    h.sceneGraph.addNode(rect('mesh', 0, 0, 100, 100));
    h.manager.setActiveTool('selection');
    h.selected.add('mesh');

    h.drag({ x: 350, y: 50 }, { x: 370, y: 40 }, { steps: 4 });
    expect(h.sceneGraph.getNode('mesh')!.transform.position).toEqual({ x: 20, y: -10 });
  });
});
