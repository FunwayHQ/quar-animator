/**
 * Resizing an artboard by its handles keeps what's on it where it is (T1.3):
 * its layers are placed from its middle, which moves when one side does.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ArtboardNode, Matrix3, RectangleNode, Vector2 } from '@quar/types';
import { SelectionTool } from './SelectionTool';
import type { ToolContext } from './BaseTool';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { createDefaultTransform, createGroupNode } from '../SceneGraph';
import { mat3 } from '../math';

function artboard(id: string, x: number, y: number, width: number, height: number): ArtboardNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };
  return {
    id,
    name: id,
    type: 'artboard',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width,
    height,
    fills: [],
    clipContent: true,
  };
}

function rectangle(id: string, x: number, y: number): RectangleNode {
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
    width: 20,
    height: 20,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  };
}

describe('SelectionTool resizing an artboard', () => {
  let context: ToolContext;
  let tool: SelectionTool;

  const world = (id: string): Vector2 => {
    const m = context.sceneGraph.getWorldTransform(id);
    return { x: m.tx, y: m.ty };
  };
  const event = (worldPosition: Vector2) =>
    createMockPointerEvent({
      worldPosition,
      screenPosition: context.camera.worldToScreen(worldPosition),
    });

  beforeEach(() => {
    context = createMockToolContext();
    tool = new SelectionTool(context);
    // A 200×100 artboard round (0, 0), with a layer on it and a group with a layer
    context.sceneGraph.addNode(artboard('board', 0, 0, 200, 100));
    context.sceneGraph.addNode(rectangle('a', 60, 20), 'board');
    context.sceneGraph.addNode(createGroupNode('g', 'g'), 'board');
    context.sceneGraph.addNode(rectangle('b', -50, -10), 'g');
    context.setSelectedIds(['board']);
  });

  it('keeps its layers where they are as a side is dragged', () => {
    const before = { a: world('a'), b: world('b') };

    // Its right side, from x 100 out to 200
    tool.onPointerDown(event({ x: 100, y: 0 }));
    expect(tool.getMode()).toBe('resizing');
    tool.onPointerMove(event({ x: 200, y: 0 }));

    const board = context.sceneGraph.getNode('board') as ArtboardNode;
    expect(board.width).toBeCloseTo(300, 6);
    expect(board.transform.position.x).toBeCloseTo(50, 6);
    // Live, during the drag
    expect(world('a')).toEqual(before.a);
    expect(world('b')).toEqual(before.b);

    tool.onPointerUp(event({ x: 200, y: 0 }));
    expect(world('a')).toEqual(before.a);
    expect(world('b')).toEqual(before.b);
    // Its direct layers count from its new middle
    expect(context.sceneGraph.getNode('a')!.transform.position).toEqual({ x: 10, y: 20 });
  });

  it('hands each layer’s shift to the app, which re-expresses its animation', () => {
    const shifts: Array<{ id: string; m: Matrix3 }> = [];
    context.reexpressPlacement = vi.fn((id: string, m: Matrix3) => {
      shifts.push({ id, m });
      // As the app does: the layer's transform (and keyframes) by m
      const node = context.sceneGraph.getNode(id)!;
      context.sceneGraph.updateNode(id, {
        transform: {
          ...node.transform,
          position: mat3.transformPoint(m, node.transform.position),
        },
      });
    });
    const before = world('a');

    tool.onPointerDown(event({ x: 100, y: 0 }));
    tool.onPointerMove(event({ x: 200, y: 0 }));
    tool.onPointerUp(event({ x: 200, y: 0 }));

    // Once per direct layer, from where it was when the drag began
    expect(shifts.map((s) => s.id).sort()).toEqual(['a', 'g']);
    expect(shifts[0]!.m.tx).toBeCloseTo(-50, 6);
    expect(shifts[0]!.m.ty).toBeCloseTo(0, 6);
    expect(world('a')).toEqual(before);
  });

  it('puts its layers back with it on Escape', () => {
    tool.onPointerDown(event({ x: 100, y: 0 }));
    tool.onPointerMove(event({ x: 200, y: 0 }));
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(context.sceneGraph.getNode('board')!.transform.position).toEqual({ x: 0, y: 0 });
    expect(context.sceneGraph.getNode('a')!.transform.position).toEqual({ x: 60, y: 20 });
  });
});
