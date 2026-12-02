/**
 * Clicks hit the shape, not its box (T7.1, S16): a layer is hit where it's
 * drawn — inside its fill (by its fill rule), or within its stroke's reach —
 * with a few screen pixels' grace at its edge. The empty corner of a turned
 * shape's box, the inside of a big open arc or a diagonal line, the middle of
 * an unfilled frame and a ring's hole reach what's below. A mask's content
 * is hit only inside the mask, a boolean group only where its result is, an
 * artboard that clips its contents only inside the frame. The marquee
 * selects what it touches by the same measure. Text, pictures and symbols
 * keep their box.
 */

import { describe, it, expect } from 'vitest';
import type {
  ArtboardNode,
  Fill,
  GroupNode,
  Node,
  PathNode,
  PathPoint,
  RectangleNode,
  Stroke,
  Vector2,
} from '@quar/types';
import { SelectionTool } from './SelectionTool';
import { DirectSelectionTool } from './DirectSelectionTool';
import { createDefaultTransform } from '../SceneGraph';
import { toolHarness } from '../test/toolHarness';

const solid: Fill = {
  type: 'solid',
  color: { r: 0.2, g: 0.4, b: 0.8, a: 1 },
  opacity: 1,
  visible: true,
};
const line = (width = 2): Stroke =>
  ({
    color: { r: 0, g: 0, b: 0, a: 1 },
    width,
    opacity: 1,
    visible: true,
    cap: 'butt',
    join: 'miter',
  }) as Stroke;

function base(id: string, type: Node['type'], at: Vector2 = { x: 0, y: 0 }, rotation = 0) {
  return {
    id,
    name: id,
    type,
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: at, rotation },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal' as const,
  };
}

function rect(
  id: string,
  size: number,
  options: { at?: Vector2; rotation?: number; fills?: Fill[]; strokes?: Stroke[] } = {}
): RectangleNode {
  return {
    ...base(id, 'rectangle', options.at, options.rotation),
    type: 'rectangle',
    width: size,
    height: size,
    cornerRadius: [0, 0, 0, 0],
    fills: options.fills ?? [solid],
    strokes: options.strokes ?? [],
  };
}

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function path(
  id: string,
  points: Vector2[],
  options: { closed?: boolean; subpaths?: Vector2[][]; fills?: Fill[]; strokes?: Stroke[] } = {}
): PathNode {
  return {
    ...base(id, 'path'),
    type: 'path',
    points: points.map((p) => corner(p.x, p.y)),
    subpaths: options.subpaths?.map((sp) => sp.map((p) => corner(p.x, p.y))),
    closed: options.closed ?? false,
    fills: options.fills ?? [],
    strokes: options.strokes ?? [line()],
  };
}

const square = (half: number, clockwise = false): Vector2[] => {
  const ring = [
    { x: -half, y: -half },
    { x: half, y: -half },
    { x: half, y: half },
    { x: -half, y: half },
  ];
  return clockwise ? ring.reverse() : ring;
};

function setup(zoom = 1) {
  const h = toolHarness((context) => new SelectionTool(context), { zoom });
  const sg = h.context.sceneGraph;
  const selected = () => [...h.context.getSelectedIds()];
  /** A wide filled layer at the bottom, to see what a click reaches instead. */
  const below = () => sg.addNode(rect('below', 600));
  return { h, sg, selected, below };
}

describe('a click hits the shape, not its box (T7.1)', () => {
  it('the empty corner of a turned square’s box reaches what’s below', () => {
    const { h, sg, selected, below } = setup();
    below();
    // A diamond: its box is ±70.7 across, its corners there are empty
    sg.addNode(rect('diamond', 100, { rotation: 45 }));
    h.click({ x: 55, y: 55 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 20, y: 20 });
    expect(selected()).toEqual(['diamond']);
  });

  it('a diagonal line on top takes only clicks near it, a few pixels either side', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(
      path('line', [
        { x: -100, y: -100 },
        { x: 100, y: 100 },
      ])
    );
    h.click({ x: 50, y: -50 });
    expect(selected()).toEqual(['below']);
    // 1.4 off the line: on it
    h.click({ x: 52, y: 50 });
    expect(selected()).toEqual(['line']);
    // 4.2 off: within the grace
    h.click({ x: 56, y: 50 });
    expect(selected()).toEqual(['line']);
    // 14 off: not
    h.click({ x: 70, y: 50 });
    expect(selected()).toEqual(['below']);
  });

  it('the grace is in screen pixels: zoomed in, a click as far off in the scene misses', () => {
    const { h, sg, selected, below } = setup(4);
    below();
    sg.addNode(
      path('line', [
        { x: -100, y: -100 },
        { x: 100, y: 100 },
      ])
    );
    // 4.2 units off = 17 px at 4×
    h.click({ x: 56, y: 50 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 51, y: 50 });
    expect(selected()).toEqual(['line']);
  });

  it('the inside of a big open arc reaches what’s below', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(
      path('arc', [
        { x: -100, y: 0 },
        { x: 0, y: 100 },
        { x: 100, y: 0 },
      ])
    );
    h.click({ x: 0, y: 30 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 0, y: 98 });
    expect(selected()).toEqual(['arc']);
  });

  it('a wide stroke reaches out as far as it’s drawn', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(
      path(
        'thick',
        [
          { x: -100, y: 0 },
          { x: 100, y: 0 },
        ],
        { strokes: [line(40)] }
      )
    );
    h.click({ x: 0, y: 22 });
    expect(selected()).toEqual(['thick']);
    h.click({ x: 0, y: 30 });
    expect(selected()).toEqual(['below']);
  });

  it('an unfilled frame is hit on its stroke, not in its middle', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(rect('frame', 100, { fills: [], strokes: [line(2)] }));
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 49, y: 10 });
    expect(selected()).toEqual(['frame']);
  });

  it('a hidden fill doesn’t count either', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(rect('frame', 100, { fills: [{ ...solid, visible: false }], strokes: [line(2)] }));
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['below']);
  });

  it('a layer with no paint at all is still hit inside it, so it can be picked', () => {
    const { h, sg, selected, below } = setup();
    below();
    sg.addNode(rect('bare', 100, { fills: [], strokes: [] }));
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['bare']);
  });

  it('a ring’s hole reaches what’s below, by its fill rule', () => {
    const { h, sg, selected, below } = setup();
    below();
    // Nonzero: the inner square turns the other way, so it's a hole
    sg.addNode(
      path('ring', square(100), {
        closed: true,
        subpaths: [square(50, true)],
        fills: [solid],
        strokes: [],
      })
    );
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 75, y: 0 });
    expect(selected()).toEqual(['ring']);

    // Turning the same way, under nonzero it's filled
    sg.removeNode('ring');
    sg.addNode(
      path('solid', square(100), {
        closed: true,
        subpaths: [square(50)],
        fills: [solid],
        strokes: [],
      })
    );
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['solid']);
    // Even-odd makes it a hole again
    sg.updateNode('solid', { fillRule: 'evenodd' });
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['below']);
  });

  it('a mask’s content is hit only inside the mask', () => {
    const { h, sg, selected, below } = setup();
    below();
    const group: GroupNode = { ...base('masked', 'group'), type: 'group', maskNodeId: 'mask' };
    sg.addNode(group);
    sg.addNode(rect('mask', 100), 'masked');
    sg.addNode(rect('content', 300), 'masked');
    h.click({ x: 100, y: 0 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 20, y: 0 });
    expect(selected()).toEqual(['masked']);
  });

  it('a boolean group is hit where its result is: not in a subtracted hole', () => {
    const { h, sg, selected, below } = setup();
    below();
    const group: GroupNode = {
      ...base('cut', 'group'),
      type: 'group',
      booleanOp: 'subtract',
      fills: [solid],
      strokes: [],
    };
    sg.addNode(group);
    sg.addNode(rect('outer', 200), 'cut');
    sg.addNode(rect('hole', 100), 'cut');
    h.click({ x: 0, y: 0 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 75, y: 0 });
    expect(selected()).toEqual(['cut']);
  });

  it('an artboard that clips its contents: what lies outside it isn’t hit', () => {
    const { h, sg, selected, below } = setup();
    below();
    const board: ArtboardNode = {
      ...base('board', 'artboard'),
      type: 'artboard',
      width: 200,
      height: 200,
      fills: [],
      clipContent: true,
    };
    sg.addNode(board);
    sg.addNode(rect('wide', 100, { at: { x: 120, y: 0 } }), 'board');
    h.click({ x: 150, y: 0 });
    expect(selected()).toEqual(['below']);
    h.click({ x: 90, y: 0 });
    expect(selected()).toEqual(['wide']);
    // Not clipping: what's outside shows, and is hit
    sg.updateNode('board', { clipContent: false });
    h.click({ x: 150, y: 0 });
    expect(selected()).toEqual(['wide']);
  });

  it('the hover outline and a right-click go by the shape too', () => {
    const { h, sg, below } = setup();
    below();
    sg.addNode(rect('diamond', 100, { rotation: 45 }));
    const tool = h.tool;
    expect(tool.layerAt({ x: 55, y: 55 }, h.toScreen({ x: 55, y: 55 }))?.id).toBe('below');
    h.context.setSelectedIds(['diamond']);
    expect(tool.selectionAt({ x: 55, y: 55 })).toBe(false);
    expect(tool.selectionAt({ x: 20, y: 20 })).toBe(true);
  });
});

describe('the marquee selects what it touches, by the shape (T7.1)', () => {
  it('a box over a turned square’s empty corner leaves it; one over its edge takes it', () => {
    const { h, sg, selected } = setup();
    sg.addNode(rect('diamond', 100, { rotation: 45 }));
    h.drag({ x: 45, y: 45 }, { x: 65, y: 65 });
    expect(selected()).toEqual([]);
    // Started off it (a press on it would move it), across its edge
    h.drag({ x: 50, y: 50 }, { x: 30, y: 30 });
    expect(selected()).toEqual(['diamond']);
  });

  it('a box beside a diagonal line leaves it; one across it takes it', () => {
    const { h, sg, selected } = setup();
    sg.addNode(
      path('line', [
        { x: -100, y: -100 },
        { x: 100, y: 100 },
      ])
    );
    h.drag({ x: 40, y: -60 }, { x: 60, y: -40 });
    expect(selected()).toEqual([]);
    h.drag({ x: 40, y: 30 }, { x: 60, y: 45 });
    expect(selected()).toEqual(['line']);
  });

  it('a mask’s content outside the mask isn’t touched', () => {
    const { h, sg, selected } = setup();
    const group: GroupNode = { ...base('masked', 'group'), type: 'group', maskNodeId: 'mask' };
    sg.addNode(group);
    sg.addNode(rect('mask', 100), 'masked');
    sg.addNode(rect('content', 300), 'masked');
    h.drag({ x: 90, y: -10 }, { x: 120, y: 10 });
    expect(selected()).toEqual([]);
    h.drag({ x: 120, y: 10 }, { x: 30, y: -10 });
    expect(selected()).toEqual(['masked']);
  });
});

describe('Direct Selection picks layers by the shape too (T7.1)', () => {
  it('a click in a turned square’s empty corner picks what’s below; on it, the square', () => {
    const h = toolHarness((context) => new DirectSelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode(rect('below', 600));
    sg.addNode(rect('diamond', 100, { rotation: 45 }));
    h.click({ x: 55, y: 55 });
    expect([...h.context.getSelectedIds()]).toEqual(['below']);
    h.click({ x: 20, y: 20 });
    expect([...h.context.getSelectedIds()]).toEqual(['diamond']);
  });
});
