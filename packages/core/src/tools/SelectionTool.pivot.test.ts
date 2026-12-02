/**
 * A layer's pivot is dragged on the canvas (T7.4, S23): a press on its ring
 * (one layer selected) moves it, snapping to the frame's corners, side
 * middles and middle, and the app moves it there at the release; a
 * double-click on a pivot placed by hand puts it back in the middle. A turn
 * then goes about it wherever it is, and an Alt-resize scales about it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { GroupNode, RectangleNode, TextNode, Vector2 } from '@quar/types';
import { SelectionTool } from './SelectionTool';
import type { ToolContext } from './BaseTool';
import { toolHarness, type ToolDriver } from '../test/toolHarness';
import { createDefaultTransform } from '../SceneGraph';
import { SelectionManager } from '../selection/SelectionManager';
import { getSelectionFrame } from '../selection/selectionFrame';
import { frameMiddle, pivotKind, pivotSnapPoints } from '../selection/pivot';
import { resizedBox } from './selection/ResizeGesture';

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

let context: ToolContext;
let tool: SelectionTool;
let h: ToolDriver<SelectionTool>;
let setPivot: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setPivot = vi.fn(() => true);
  const harness = toolHarness((c) => {
    c.setPivot = setPivot as unknown as NonNullable<ToolContext['setPivot']>;
    c.onTransformStart = vi.fn();
    c.revertChange = vi.fn();
    return new SelectionTool(c);
  });
  h = harness;
  context = harness.context;
  tool = harness.tool;
  // A 200 × 100 rectangle round (100, 50): its pivot is its middle
  context.sceneGraph.addNode(rectangle('r', 100, 50, 200, 100));
  context.setSelectedIds(['r']);
});

describe('dragging a pivot', () => {
  it('a press on the ring drags the pivot, not the layer; the app moves it at the release', () => {
    h.press({ x: 100, y: 50 });
    h.move({ x: 130, y: 60 });
    h.move({ x: 150, y: 70 });
    // Nothing moved: the ring is where the pivot would go
    expect(context.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 100, y: 50 });
    expect(tool.getRotationPivot()).toEqual({ x: 150, y: 70 });
    expect(tool.getPivotDrag()).toEqual({ x: 150, y: 70 });
    expect(setPivot).not.toHaveBeenCalled();

    h.release();
    expect(setPivot).toHaveBeenCalledTimes(1);
    expect(setPivot).toHaveBeenCalledWith('r', { x: 150, y: 70 }, true);
    // One undo step, begun as it moved
    expect(context.onTransformStart).toHaveBeenCalledTimes(1);
    expect(context.revertChange).not.toHaveBeenCalled();
    expect(tool.getPivotDrag()).toBeNull();
  });

  it('snaps to a corner, a side’s middle or the middle near enough on screen', () => {
    h.press({ x: 100, y: 50 });
    // 5 px from the top-right corner (200, 100)
    h.move({ x: 196, y: 97 });
    expect(tool.getPivotDrag()).toEqual({ x: 200, y: 100 });
    // Past the snap: where the pointer is
    h.move({ x: 170, y: 80 });
    expect(tool.getPivotDrag()).toEqual({ x: 170, y: 80 });
    // The bottom side's middle
    h.move({ x: 103, y: 3 });
    expect(tool.getPivotDrag()).toEqual({ x: 100, y: 0 });
    h.release();
    expect(setPivot).toHaveBeenCalledWith('r', { x: 100, y: 0 }, true);
  });

  it('a press elsewhere on the layer still moves it', () => {
    h.drag({ x: 140, y: 50 }, { x: 160, y: 50 });
    expect(context.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 120, y: 50 });
    expect(setPivot).not.toHaveBeenCalled();
  });

  it('a layer small on screen moves from its middle too', () => {
    h.view(0.1, { x: 100, y: 50 });
    // 20 × 10 px on screen
    h.drag({ x: 100, y: 50 }, { x: 300, y: 50 });
    expect(context.sceneGraph.getNode('r')!.transform.position.x).toBeGreaterThan(100);
    expect(setPivot).not.toHaveBeenCalled();
  });

  it('a click on the ring changes nothing and takes no step', () => {
    h.click({ x: 100, y: 50 });
    expect(setPivot).not.toHaveBeenCalled();
    expect(context.onTransformStart).not.toHaveBeenCalled();
  });

  it('Escape mid-drag leaves the pivot where it was', () => {
    h.press({ x: 100, y: 50 });
    h.move({ x: 150, y: 70 });
    h.key('Escape');
    h.release();
    expect(setPivot).not.toHaveBeenCalled();
    expect(tool.getRotationPivot()).toEqual({ x: 100, y: 50 });
  });

  it('when the app won’t move it, the step it began goes', () => {
    setPivot.mockReturnValue(false);
    h.drag({ x: 100, y: 50 }, { x: 150, y: 70 });
    expect(setPivot).toHaveBeenCalled();
    expect(context.revertChange).toHaveBeenCalledTimes(1);
  });

  it('several layers selected have no pivot to drag: a press in their middle moves them', () => {
    context.sceneGraph.addNode(rectangle('s', 300, 50, 100, 100));
    context.setSelectedIds(['r', 's']);
    // Their middle: (175, 50), inside r
    h.drag({ x: 175, y: 50 }, { x: 185, y: 50 });
    expect(setPivot).not.toHaveBeenCalled();
    expect(context.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 110, y: 50 });
  });

  it('text keeps its pivot', () => {
    const text = {
      ...rectangle('t', 0, 0, 0, 0),
      type: 'text',
      content: 'Hi',
      fontFamily: 'Inter',
      fontSize: 24,
      fontWeight: 400,
      fontStyle: 'normal',
      textAlign: 'left',
      lineHeight: 1.2,
      letterSpacing: 0,
    } as unknown as TextNode;
    expect(pivotKind(text, context.sceneGraph)).toBeNull();
    expect(pivotKind(context.sceneGraph.getNode('r')!, context.sceneGraph)).toBe('anchor');
  });

  it('the hover over the ring shows the move cursor, and no layer outline', () => {
    const hovered: Array<string | null> = [];
    context.setHoveredLayer = (id) => hovered.push(id);
    h.move({ x: 102, y: 51 });
    expect(tool.getCursor()).toBe('move');
    expect(hovered.at(-1)).toBeNull();
    h.move({ x: 160, y: 60 });
    expect(tool.getCursor()).toBe('default');
  });
});

describe('a pivot placed by hand', () => {
  /** r with its pivot moved to its left side's middle, as the app leaves it. */
  function placeAtLeft() {
    const r = context.sceneGraph.getNode('r') as RectangleNode;
    context.sceneGraph.updateNode('r', {
      pivotPlaced: true,
      transform: { ...r.transform, position: { x: 0, y: 50 }, anchor: { x: 0, y: 0.5 } },
    });
  }

  it('a double-click puts it back in the middle', () => {
    placeAtLeft();
    h.doubleClick({ x: 0, y: 50 });
    expect(setPivot).toHaveBeenLastCalledWith('r', { x: 100, y: 50 }, false);
    expect(context.onTransformStart).toHaveBeenCalledTimes(1);
  });

  it('a double-click on a pivot never placed is the layer’s own (a group is entered)', () => {
    const group: GroupNode = {
      ...rectangle('g', 0, 0, 0, 0),
      type: 'group',
      children: [],
    } as unknown as GroupNode;
    context.sceneGraph.addNode(group);
    context.sceneGraph.moveNode('r', 'g');
    context.setSelectedIds(['g']);
    context.setEnteredGroupId = vi.fn();
    h.doubleClick({ x: 100, y: 50 });
    expect(context.setEnteredGroupId).toHaveBeenCalledWith('g');
    expect(setPivot).not.toHaveBeenCalled();
  });

  it('the rotate handle turns about it, even outside the layer', () => {
    const r = context.sceneGraph.getNode('r') as RectangleNode;
    // Origin (−100, 50), left of the box: kept because it was placed
    context.sceneGraph.updateNode('r', {
      pivotPlaced: true,
      transform: { ...r.transform, position: { x: -100, y: 50 }, anchor: { x: -0.5, y: 0.5 } },
    });
    const frame = getSelectionFrame(['r'], context.sceneGraph);
    expect(frameMiddle(frame!)).toEqual({ x: 100, y: 50 });
    expect(new SelectionManager().getRotationPivot(['r'], context.sceneGraph, frame!)).toEqual({
      x: -100,
      y: 50,
    });
    expect(tool.getRotationPivot()).toEqual({ x: -100, y: 50 });
    // Not placed: the middle, as before
    context.sceneGraph.updateNode('r', { pivotPlaced: undefined });
    expect(tool.getRotationPivot()).toEqual({ x: 100, y: 50 });
  });

  it('an Alt-drag of a handle scales about it', () => {
    placeAtLeft();
    // The right side's handle, dragged 100 right with Alt: about the left
    // side, so it grows only rightwards, as far as the drag
    h.press({ x: 200, y: 50 });
    h.move({ x: 250, y: 50 }, { altKey: true });
    h.move({ x: 300, y: 50 }, { altKey: true });
    h.release({ x: 300, y: 50 }, { altKey: true });
    const r = context.sceneGraph.getNode('r') as RectangleNode;
    const frame = getSelectionFrame(['r'], context.sceneGraph)!;
    expect(frame.bounds.rect.x).toBeCloseTo(0);
    expect(frame.bounds.rect.x + frame.bounds.rect.width).toBeCloseTo(300);
    expect(r.width * r.transform.scale.x).toBeCloseTo(300);
  });
});

describe('resizedBox about a point', () => {
  const initial = { x: 0, y: 0, width: 100, height: 100 };

  it('a side handle: the moving side’s distance from the point scales', () => {
    const box = resizedBox(initial, 'right', { x: 50, y: 0 }, false, { x: 25, y: 50 });
    // The right side 75 → 125 from the point: 5/3 as far, the left side too
    expect(box.x).toBeCloseTo(25 - 25 * (5 / 3));
    expect(box.x + box.width).toBeCloseTo(150);
    expect(box.y).toBe(0);
    expect(box.height).toBe(100);
  });

  it('a corner with Shift keeps the proportions about the point', () => {
    const box = resizedBox(initial, 'top-right', { x: 100, y: 20 }, true, { x: 0, y: 0 });
    // The leading change: across (×2)
    expect(box).toMatchObject({ x: 0, y: 0, width: 200, height: 200 });
  });

  it('the middle as the point is the plain Alt-resize', () => {
    const about = resizedBox(initial, 'top-left', { x: -10, y: 30 }, false, { x: 50, y: 50 });
    const plain = resizedBox(initial, 'top-left', { x: -10, y: 30 }, false, true);
    expect(about.x).toBeCloseTo(plain.x);
    expect(about.y).toBeCloseTo(plain.y);
    expect(about.width).toBeCloseTo(plain.width);
    expect(about.height).toBeCloseTo(plain.height);
  });
});

describe('pivotSnapPoints', () => {
  it('the nine places of a turned frame, turned with it', () => {
    const points = pivotSnapPoints({
      bounds: { rect: { x: -50, y: -10, width: 100, height: 20 }, center: { x: 0, y: 0 } },
      rotation: 90,
    });
    expect(points).toHaveLength(9);
    const near = (p: Vector2, q: Vector2) =>
      Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
    // The right side's middle (50, 0), turned a quarter: (0, 50)
    expect(points.some((p) => near(p, { x: 0, y: 50 }))).toBe(true);
    expect(points.some((p) => near(p, { x: 0, y: 0 }))).toBe(true);
  });
});
