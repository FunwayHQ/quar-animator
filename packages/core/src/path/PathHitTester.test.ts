/**
 * One path hit-tester (T3.4, P2, P6, P10, P17, P19): what's under the
 * pointer on a path — a point, a handle, a segment — is the nearest thing
 * there, the topmost layer's on a tie and a point before a handle; bound
 * shapes are tested where their bones draw them, posed once an event; and
 * the Pen tests its own path, with the keys held.
 */

import { describe, expect, it } from 'vitest';
import type { PathNode, PathPoint, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { managerHarness } from '../test/toolHarness';
import type { DirectSelectionTool } from '../tools/DirectSelectionTool';
import type { PenTool } from '../tools/PenTool';
import type { ToolManagerOptions } from '../tools/ToolManager';
import { PathHitTester, nearestTarget } from './PathHitTester';

function corner(x: number, y: number): PathPoint {
  return { position: { x, y }, handleIn: null, handleOut: null, type: 'corner' };
}

function path(id: string, points: PathPoint[], closed = false): PathNode {
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points,
    closed,
    fills: [],
    strokes: [],
  };
}

/** A bound path's skinning, its mesh's vertices `rest` moved by `shift` (each vertex its own identity map). */
function posing(rest: Vector2[], shift: Vector2, onDeform?: () => void) {
  const vertices = new Float32Array(rest.flatMap((p) => [p.x, p.y]));
  const deformed = new Float32Array(rest.flatMap((p) => [p.x + shift.x, p.y + shift.y]));
  const linear = new Float32Array(rest.flatMap(() => [1, 0, 0, 1]));
  return {
    getTessellatedVertices: () => vertices,
    getDeformedVertices: () => {
      onDeform?.();
      return deformed;
    },
    getVertexSkinMatrices: () => linear,
  } satisfies Partial<ToolManagerOptions>;
}

function direct(overrides: Partial<ToolManagerOptions> = {}) {
  const h = managerHarness(overrides);
  h.manager.setActiveTool('direct-selection');
  const tool = h.manager.getTool<DirectSelectionTool>('direct-selection')!;
  return { h, tool };
}

describe('nearestTarget', () => {
  it('takes the nearest within its reach, the first listed on a tie', () => {
    const at = { x: 0, y: 0 };
    expect(
      nearestTarget(
        [
          { target: 'far', at: { x: 5, y: 0 }, reach: 8 },
          { target: 'near', at: { x: 2, y: 0 }, reach: 8 },
          { target: 'out of reach', at: { x: 1, y: 0 }, reach: 0.5 },
        ],
        at
      )
    ).toBe('near');
    expect(
      nearestTarget(
        [
          { target: 'first', at: { x: 3, y: 0 }, reach: 8 },
          { target: 'second', at: { x: 0, y: 3 }, reach: 8 },
        ],
        at
      )
    ).toBe('first');
    expect(nearestTarget([{ target: 'x', at: { x: 9, y: 0 }, reach: 8 }], at)).toBeNull();
  });
});

describe('Direct Selection picks what’s nearest (P2)', () => {
  it('picks the point clicked, not the first one in reach', () => {
    const { h, tool } = direct();
    h.sceneGraph.addNode(path('p', [corner(0, 0), corner(6, 0), corner(60, 40)]));
    h.selected.add('p');

    h.click({ x: 6, y: 0 });
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'p', pointIndex: 1 }]);
  });

  it('picks the top layer’s point where two paths share one', () => {
    const { h, tool } = direct();
    h.sceneGraph.addNode(path('below', [corner(0, 0), corner(80, 0)]));
    h.sceneGraph.addNode(path('above', [corner(0, 0), corner(0, 80)]));
    h.selected.add('below');
    h.selected.add('above');

    h.click({ x: 0, y: 0 });
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'above', pointIndex: 0 }]);
  });

  it('drags a picked smooth point whose handles are short on screen as a point', () => {
    const { h, tool } = direct();
    const smooth: PathPoint = {
      position: { x: 0, y: 0 },
      handleIn: { x: -3, y: 0 },
      handleOut: { x: 3, y: 0 },
      type: 'smooth',
    };
    h.sceneGraph.addNode(path('p', [smooth, corner(80, 0)]));
    h.selected.add('p');
    tool.setSelectedPoints([{ nodeId: 'p', pointIndex: 0 }]);

    h.drag({ x: 0, y: 0 }, { x: 20, y: 10 }, { steps: 4 });
    const point = (h.sceneGraph.getNode('p') as PathNode).points[0]!;
    expect(point.position).toEqual({ x: 20, y: 10 });
    expect(point.handleIn).toEqual({ x: -3, y: 0 });
    expect(point.handleOut).toEqual({ x: 3, y: 0 });
  });

  it('still takes hold of a handle pressed at its end', () => {
    const { h, tool } = direct();
    const smooth: PathPoint = {
      position: { x: 0, y: 0 },
      handleIn: { x: -40, y: 0 },
      handleOut: { x: 40, y: 0 },
      type: 'smooth',
    };
    h.sceneGraph.addNode(path('p', [smooth, corner(80, 80)]));
    h.selected.add('p');
    tool.setSelectedPoints([{ nodeId: 'p', pointIndex: 0 }]);

    h.drag({ x: 40, y: 0 }, { x: 40, y: 30 }, { steps: 4 });
    const point = (h.sceneGraph.getNode('p') as PathNode).points[0]!;
    expect(point.position).toEqual({ x: 0, y: 0 });
    expect(point.handleOut).toEqual({ x: 40, y: 30 });
  });
});

describe('a bound shape is posed once an event (P17)', () => {
  /** A bound path of 100 points round a 500-vertex mesh, every point picked. */
  function boundCircle() {
    let deforms = 0;
    const around = (n: number, r: number) =>
      Array.from({ length: n }, (_, i) => ({
        x: r * Math.cos((2 * Math.PI * i) / n),
        y: r * Math.sin((2 * Math.PI * i) / n),
      }));
    const { h, tool } = direct(posing(around(500, 200), { x: 0, y: 0 }, () => deforms++));
    const node = path(
      'mesh',
      around(100, 200).map(({ x, y }) => corner(x, y)),
      true
    );
    node.skinData = {} as PathNode['skinData'];
    h.sceneGraph.addNode(node);
    h.selected.add('mesh');
    tool.setSelectedPoints(
      Array.from({ length: 100 }, (_, i) => ({ nodeId: 'mesh', pointIndex: i }))
    );
    return { h, deforms: () => deforms };
  }

  it('once a hover move, however many points are picked', () => {
    const { h, deforms } = boundCircle();
    const before = deforms();
    h.move({ x: 500, y: 500 });
    expect(deforms() - before).toBe(1);
  });

  it('once a drag move', () => {
    const { h, deforms } = boundCircle();
    h.press({ x: 200, y: 0 });
    for (const x of [210, 220, 230]) {
      const before = deforms();
      h.move({ x, y: 0 });
      expect(deforms() - before).toBe(1);
    }
    h.release();
  });
});

describe('the Pen tests its own path, with the keys held (P6, P19)', () => {
  function pen() {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    return { h, tool: h.manager.getTool<PenTool>('pen')! };
  }

  it('Alt-clicking a placed point switches it between corner and smooth', () => {
    const { h, tool } = pen();
    for (const at of [corner(0, 0), corner(100, 0), corner(100, 100)]) h.click(at.position);

    h.click({ x: 100, y: 0 }, { altKey: true });
    expect(tool.getCurrentPath()).toHaveLength(3);
    expect(tool.getCurrentPath()[1]!.type).toBe('smooth');
  });

  it('Alt-clicking the first point switches it, and leaves the path open', () => {
    const { h, tool } = pen();
    for (const at of [corner(0, 0), corner(100, 0), corner(100, 100)]) h.click(at.position);

    h.click({ x: 0, y: 0 }, { altKey: true });
    expect(tool.isCurrentlyDrawing()).toBe(true);
    expect(tool.getCurrentPath()[0]!.type).toBe('smooth');
  });

  it('closes a path of two points at its first point', () => {
    const { h } = pen();
    h.click({ x: 0, y: 0 });
    h.drag({ x: 100, y: 0 }, { x: 100, y: 60 }, { steps: 4 });

    h.click({ x: 0, y: 0 });
    const drawn = [...h.sceneGraph.getNodes()].filter((n) => n.type === 'path') as PathNode[];
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.closed).toBe(true);
    expect(drawn[0]!.points).toHaveLength(2);
  });

  it('moves a placed point dragged, adding none', () => {
    const { h, tool } = pen();
    for (const at of [corner(0, 0), corner(100, 0), corner(100, 100)]) h.click(at.position);

    h.drag({ x: 100, y: 0 }, { x: 120, y: 30 }, { steps: 4 });
    const drawn = tool.getCurrentPath();
    expect(drawn).toHaveLength(3);
    expect(drawn[1]!.position).toEqual({ x: 120, y: 30 });
    expect(drawn[1]!.handleOut).toBeNull();
  });

  it('turns a placed point’s handle dragged by its end', () => {
    const { h, tool } = pen();
    h.click({ x: 0, y: 0 });
    // A smooth point at (100, 0): its handles reach out to (60, 0) and (140, 0)
    h.drag({ x: 100, y: 0 }, { x: 140, y: 0 }, { steps: 4 });

    h.drag({ x: 60, y: 0 }, { x: 60, y: 30 }, { steps: 4 });
    const drawn = tool.getCurrentPath();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.position).toEqual({ x: 100, y: 0 });
    expect(drawn[1]!.handleIn).toEqual({ x: -40, y: 30 });
  });
});

describe('the Pen edits a bound shape where its bones draw it (P10)', () => {
  it('offers to remove a point where it’s posed, not where it rests', () => {
    const rest = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    const h = managerHarness(posing(rest, { x: 300, y: 0 }));
    const node = path(
      'bound',
      rest.map(({ x, y }) => corner(x, y)),
      true
    );
    node.skinData = {} as PathNode['skinData'];
    h.sceneGraph.addNode(node);
    h.selected.add('bound');
    h.manager.setActiveTool('pen');
    const tool = h.manager.getTool<PenTool>('pen')!;

    h.move({ x: 400, y: 0 });
    const overPosed = tool.getCursor();
    h.move({ x: 100, y: 0 });
    const overRest = tool.getCursor();
    expect(overPosed).not.toBe(tool.cursor);
    expect(overRest).toBe(tool.cursor);
  });
});

describe('PathHitTester', () => {
  it('maps a layer’s points to where they’re drawn, once for all of them', () => {
    let poses = 0;
    const h = managerHarness();
    const node = path('p', [corner(0, 0), corner(10, 0)]);
    node.skinData = {} as PathNode['skinData'];
    h.sceneGraph.addNode(node);
    const pose = posing(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      { x: 5, y: 5 }
    );
    const tester = new PathHitTester(h.sceneGraph, () => {
      poses++;
      return {
        vertices: pose.getTessellatedVertices(),
        deformed: pose.getDeformedVertices(),
        linear: pose.getVertexSkinMatrices(),
      };
    });

    expect(tester.pointOnPage(node, 0)).toEqual({ x: 5, y: 5 });
    expect(tester.pointOnPage(node, 1)).toEqual({ x: 15, y: 5 });
    expect(poses).toBe(1);
  });
});
