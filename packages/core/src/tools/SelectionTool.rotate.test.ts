/**
 * The rotate handle turns the selection about one point (T1.1): a layer's own
 * pivot (its origin) when that lies inside it, else the selection's center;
 * several layers turn about their shared center. Shift snaps one layer's angle
 * to 15° steps, and several layers' turn.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { GroupNode, Node, PathNode, RectangleNode, Vector2 } from '@quar/types';
import { SelectionTool } from './SelectionTool';
import type { ToolContext } from './BaseTool';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { createDefaultTransform } from '../SceneGraph';
import { mat3 } from '../math';
import { SelectionManager } from '../selection/SelectionManager';

function rectangle(id: string, x: number, y: number, w: number, h: number): RectangleNode {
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
    width: w,
    height: h,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  };
}

/** A path drawn as the Pen draws it today: origin at the page corner, points on the page. */
function penPath(id: string, origin: Vector2, corners: Vector2[]): PathNode {
  const transform = createDefaultTransform();
  transform.position = { ...origin };
  transform.anchor = { x: 0, y: 0 };
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points: corners.map((p) => ({
      position: { x: p.x - origin.x, y: p.y - origin.y },
      handleIn: null,
      handleOut: null,
      type: 'corner' as const,
    })),
    closed: true,
    fills: [],
    strokes: [],
  };
}

/** A group as Ctrl+G makes it: an identity transform, so its origin is the page corner. */
function identityGroup(id: string): GroupNode {
  const transform = createDefaultTransform();
  transform.anchor = { x: 0, y: 0 };
  return {
    id,
    name: id,
    type: 'group',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
  };
}

function worldPoint(context: ToolContext, id: string, local: Vector2 = { x: 0, y: 0 }): Vector2 {
  return mat3.transformPoint(context.sceneGraph.getWorldTransform(id), local);
}

/** Degrees the node's own x axis points at, on the page. */
function worldAngle(context: ToolContext, id: string): number {
  const m = context.sceneGraph.getWorldTransform(id);
  return (Math.atan2(m.b, m.a) * 180) / Math.PI;
}

function expectNear(actual: Vector2, expected: Vector2, digits = 6) {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
}

describe('SelectionTool rotation pivot', () => {
  let context: ToolContext;
  let tool: SelectionTool;
  let completions: Array<{ ids: string[]; type: string }>;

  beforeEach(() => {
    context = createMockToolContext();
    completions = [];
    context.onTransformComplete = vi.fn((ids: Set<string>, type) => {
      completions.push({ ids: [...ids].sort(), type });
    });
    context.onTransformStart = vi.fn();
    tool = new SelectionTool(context);
    tool.onActivate?.();
  });

  /** The selection's frame as the handles see it. */
  function frame() {
    const display = new SelectionManager().getSelectionBoundsForDisplay(
      context.getSelectedIds(),
      context.sceneGraph
    );
    if (!display) throw new Error('no selection frame');
    return display.bounds;
  }

  /**
   * Press just outside the frame's top-left corner (the rotate zone), then
   * sweep the pointer `degrees` round `about`, in 5° steps.
   */
  function rotate(
    degrees: number,
    about: Vector2,
    opts: { shiftKey?: boolean; release?: boolean } = {}
  ) {
    const { rect: f } = frame();
    const corner = { x: f.x, y: f.y + f.height };
    const start = { x: corner.x - 10, y: corner.y + 10 };
    tool.onPointerDown(
      createMockPointerEvent({
        worldPosition: start,
        screenPosition: context.camera.worldToScreen(start),
      })
    );
    expect(tool.getMode()).toBe('rotating');
    const radius = Math.hypot(start.x - about.x, start.y - about.y);
    const from = Math.atan2(start.y - about.y, start.x - about.x);
    const steps = Math.max(1, Math.round(Math.abs(degrees) / 5));
    let point = start;
    for (let i = 1; i <= steps; i++) {
      const angle = from + ((degrees * i) / steps) * (Math.PI / 180);
      point = { x: about.x + radius * Math.cos(angle), y: about.y + radius * Math.sin(angle) };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: point,
          screenPosition: context.camera.worldToScreen(point),
          shiftKey: opts.shiftKey ?? false,
        })
      );
    }
    if (opts.release !== false) {
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: point,
          screenPosition: context.camera.worldToScreen(point),
        })
      );
    }
  }

  it('turns a rectangle about its center, its own pivot, without moving it', () => {
    context.sceneGraph.addNode(rectangle('r', 100, 50, 80, 40));
    context.setSelectedIds(['r']);

    rotate(90, { x: 100, y: 50 });

    const r = context.sceneGraph.getNode('r') as Node;
    expect(r.transform.rotation).toBeCloseTo(90, 6);
    expect(r.transform.position).toEqual({ x: 100, y: 50 });
    expect(completions).toEqual([{ ids: ['r'], type: 'rotate' }]);
  });

  it('turns a Pen path whose origin is the page corner about its center, in place', () => {
    // A square from (200,100) to (300,200): its origin (0,0) lies outside it
    context.sceneGraph.addNode(
      penPath('p', { x: 0, y: 0 }, [
        { x: 200, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 200 },
        { x: 200, y: 200 },
      ])
    );
    context.setSelectedIds(['p']);

    rotate(90, { x: 250, y: 150 });

    expect(context.sceneGraph.getNode('p')!.transform.rotation).toBeCloseTo(90, 6);
    // Turned a quarter about its middle (250,150): the corner that was at the
    // bottom-left is at the bottom-right, the bottom-right at the top-right
    expectNear(worldPoint(context, 'p', { x: 200, y: 100 }), { x: 300, y: 100 });
    expectNear(worldPoint(context, 'p', { x: 300, y: 100 }), { x: 300, y: 200 });
    // Its position changed, so it's keyed as a move too
    expect(completions).toEqual([
      { ids: ['p'], type: 'rotate' },
      { ids: ['p'], type: 'move' },
    ]);
  });

  it('turns a Ctrl+G group about its content, so its layers stay where they were', () => {
    context.sceneGraph.addNode(identityGroup('g'));
    context.sceneGraph.addNode(rectangle('a', 200, 100, 40, 40), 'g');
    context.sceneGraph.addNode(rectangle('b', 300, 100, 40, 40), 'g');
    context.setSelectedIds(['g']);

    rotate(90, { x: 250, y: 100 });

    // Turned about the content's center (250,100): a goes below it, b above
    expectNear(worldPoint(context, 'a'), { x: 250, y: 50 });
    expectNear(worldPoint(context, 'b'), { x: 250, y: 150 });
  });

  it('turns a rigged part about its own pivot when that lies inside it', () => {
    // An arm from (0,0) to (100,20) whose origin, the shoulder, is at its left end
    context.sceneGraph.addNode(
      penPath('arm', { x: 10, y: 10 }, [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 20 },
        { x: 0, y: 20 },
      ])
    );
    context.setSelectedIds(['arm']);

    rotate(90, { x: 10, y: 10 });

    const arm = context.sceneGraph.getNode('arm')!;
    expect(arm.transform.rotation).toBeCloseTo(90, 6);
    // The shoulder stays put: no change of position
    expect(arm.transform.position).toEqual({ x: 10, y: 10 });
    // The hand end now points up from the shoulder
    expectNear(worldPoint(context, 'arm', { x: 90, y: 0 }), { x: 10, y: 100 });
  });

  it('turns several layers about their shared center', () => {
    context.sceneGraph.addNode(rectangle('a', 0, 0, 20, 20));
    context.sceneGraph.addNode(rectangle('b', 100, 0, 20, 20));
    context.setSelectedIds(['a', 'b']);

    rotate(90, { x: 50, y: 0 });

    expectNear(context.sceneGraph.getNode('a')!.transform.position, { x: 50, y: -50 });
    expectNear(context.sceneGraph.getNode('b')!.transform.position, { x: 50, y: 50 });
    expect(context.sceneGraph.getNode('a')!.transform.rotation).toBeCloseTo(90, 6);
    expect(context.sceneGraph.getNode('b')!.transform.rotation).toBeCloseTo(90, 6);
    expect(completions).toEqual([
      { ids: ['a', 'b'], type: 'rotate' },
      { ids: ['a', 'b'], type: 'move' },
    ]);
  });

  it('turns a layer inside a flipped group the way the pointer goes', () => {
    const g = identityGroup('g');
    g.transform.scale = { x: -1, y: 1 };
    context.sceneGraph.addNode(g);
    context.sceneGraph.addNode(rectangle('r', -100, 0, 40, 20), 'g'); // drawn at (100,0)
    context.setSelectedIds(['r']);
    const before = worldAngle(context, 'r');

    rotate(30, worldPoint(context, 'r'));

    const turn = ((((worldAngle(context, 'r') - before + 180) % 360) + 360) % 360) - 180;
    expect(turn).toBeCloseTo(30, 4);
  });

  it('snaps one layer’s angle to 15° steps with Shift', () => {
    const r = rectangle('r', 0, 0, 80, 40);
    r.transform.rotation = 7;
    context.sceneGraph.addNode(r);
    context.setSelectedIds(['r']);

    rotate(10, { x: 0, y: 0 }, { shiftKey: true, release: false });
    expect(context.sceneGraph.getNode('r')!.transform.rotation).toBeCloseTo(15, 6);
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));

    rotate(20, { x: 0, y: 0 }, { shiftKey: true });
    expect(context.sceneGraph.getNode('r')!.transform.rotation).toBeCloseTo(30, 6);
  });

  it('snaps the turn of several layers to 15° steps with Shift', () => {
    const a = rectangle('a', 0, 0, 20, 20);
    a.transform.rotation = 7;
    context.sceneGraph.addNode(a);
    context.sceneGraph.addNode(rectangle('b', 100, 0, 20, 20));
    context.setSelectedIds(['a', 'b']);

    rotate(20, { x: 50, y: 0 }, { shiftKey: true });

    expect(context.sceneGraph.getNode('a')!.transform.rotation).toBeCloseTo(22, 6);
    expect(context.sceneGraph.getNode('b')!.transform.rotation).toBeCloseTo(15, 6);
  });

  it('puts the rotation and the position back on Escape', () => {
    context.sceneGraph.addNode(identityGroup('g'));
    context.sceneGraph.addNode(rectangle('a', 200, 100, 40, 40), 'g');
    context.setSelectedIds(['g']);

    rotate(90, { x: 200, y: 100 }, { release: false });
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));

    const g = context.sceneGraph.getNode('g')!;
    expect(g.transform.rotation).toBe(0);
    expect(g.transform.position).toEqual({ x: 0, y: 0 });
    expectNear(worldPoint(context, 'a'), { x: 200, y: 100 });
  });
  it('leaves an artboard in the selection unturned, as it does one alone (T1.21)', () => {
    context.sceneGraph.addNode({
      id: 'board',
      name: 'board',
      type: 'artboard',
      parent: null,
      children: [],
      transform: { ...createDefaultTransform(), position: { x: -300, y: 0 } },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: 200,
      height: 150,
      fills: [],
      clipContent: true,
    } as Node);
    context.sceneGraph.addNode(rectangle('r', 100, 50, 80, 40));
    context.setSelectedIds(['board', 'r']);
    // The ring shows where the rectangle turns round: its own middle
    expect(tool.getRotationPivot()).toEqual({ x: 100, y: 50 });

    rotate(90, { x: 100, y: 50 });

    expect(context.sceneGraph.getNode('board')!.transform.rotation).toBe(0);
    expect(context.sceneGraph.getNode('board')!.transform.position).toEqual({ x: -300, y: 0 });
    expect(worldAngle(context, 'r')).toBeCloseTo(90, 4);
    expect(completions.find((c) => c.type === 'rotate')?.ids).toEqual(['r']);
  });

  describe('getRotationPivot', () => {
    it('says where the next turn goes round: a shape’s middle, a path’s middle, a joint', () => {
      context.sceneGraph.addNode(rectangle('r', 100, 50, 80, 40));
      context.sceneGraph.addNode(
        penPath('p', { x: 0, y: 0 }, [
          { x: 200, y: 100 },
          { x: 300, y: 100 },
          { x: 300, y: 200 },
          { x: 200, y: 200 },
        ])
      );
      expect(tool.getRotationPivot()).toBeNull();

      context.setSelectedIds(['r']);
      expect(tool.getRotationPivot()).toEqual({ x: 100, y: 50 });
      context.setSelectedIds(['p']);
      expectNear(tool.getRotationPivot()!, { x: 250, y: 150 });
      context.setSelectedIds(['r', 'p']);
      expectNear(tool.getRotationPivot()!, { x: 180, y: 115 });
    });

    it('stays where the turn began while several layers turn, as their box changes', () => {
      context.sceneGraph.addNode(rectangle('a', 0, 0, 100, 80));
      context.sceneGraph.addNode(rectangle('b', 300, 0, 20, 20));
      context.setSelectedIds(['a', 'b']);
      const before = tool.getRotationPivot()!;

      rotate(45, before, { release: false });

      // Their box now has another middle, but the turn is still about the first
      const box = frame().center;
      expect(Math.hypot(box.x - before.x, box.y - before.y)).toBeGreaterThan(1);
      expectNear(tool.getRotationPivot()!, before);
    });

    it('is null for artboards alone, which don’t turn', () => {
      const transform = createDefaultTransform();
      context.sceneGraph.addNode({
        id: 'ab',
        name: 'ab',
        type: 'artboard',
        parent: null,
        children: [],
        transform,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 100,
        height: 100,
        fills: [],
        clipContent: true,
      } as Node);
      context.setSelectedIds(['ab']);
      expect(tool.getRotationPivot()).toBeNull();
    });
  });
});
