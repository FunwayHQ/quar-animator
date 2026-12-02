/**
 * Direct Selection on rectangles, ellipses and polygons (T6.20, P13, Q5):
 * a click picks the shape and shows its points, and it stays a shape — its
 * corner radius, sides and size settings kept — until its points are
 * edited. The first edit (a drag, a nudge, Delete, Alt-click, a point
 * added) makes it a path, in place, inside that edit's undo step.
 */

import { describe, it, expect, vi } from 'vitest';
import type { EllipseNode, Node, PathNode, RectangleNode, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import type { SceneGraph } from '../../SceneGraph';
import { managerHarness } from '../../test/toolHarness';
import { getShapeOutlinePoints } from '../../path/shapeToPath';
import { getAllPoints } from '../../path/pathUtils';
import { mat3 } from '../../math';

const base = {
  parent: null,
  children: [],
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal' as const,
  fills: [],
  strokes: [],
};

function rectangle(id = 'rect', change: Partial<RectangleNode> = {}): RectangleNode {
  return {
    ...base,
    id,
    name: id,
    type: 'rectangle',
    transform: createDefaultTransform(),
    width: 100,
    height: 60,
    cornerRadius: [0, 0, 0, 0],
    ...change,
  } as RectangleNode;
}

function ellipse(id = 'ell'): EllipseNode {
  return {
    ...base,
    id,
    name: id,
    type: 'ellipse',
    transform: createDefaultTransform(),
    radiusX: 50,
    radiusY: 30,
  } as EllipseNode;
}

/** The app's Convert to Path, as the store does it: in place, the same id. */
function convertInPlace(graph: () => SceneGraph, order: string[]) {
  return vi.fn((id: string): string | null => {
    order.push('convert');
    const sg = graph();
    const node = sg.getNode(id);
    const outline = node && getShapeOutlinePoints(node);
    if (!node || !outline) return null;
    const path = {
      ...base,
      id,
      name: node.name,
      type: 'path',
      parent: node.parent,
      transform: structuredClone(node.transform),
      points: outline.points,
      subpaths: outline.subpaths,
      closed: outline.closed,
    } as PathNode;
    sg.removeNode(id);
    sg.addNode(path, node.parent ?? undefined);
    return id;
  });
}

function setup(...nodes: Node[]) {
  const order: string[] = [];
  let h: ReturnType<typeof managerHarness> | null = null;
  const convertShapeToPath = convertInPlace(() => h!.sceneGraph, order);
  const onTransformStart = vi.fn(() => order.push('undo step'));
  const revertChange = vi.fn();
  h = managerHarness({ convertShapeToPath, onTransformStart, revertChange });
  for (const node of nodes) h.sceneGraph.addNode(node);
  // Selected, as a shape whose points are shown is (T6.22)
  for (const node of nodes) h.selected.add(node.id);
  h.manager.setActiveTool('direct-selection');
  return { h, convertShapeToPath, onTransformStart, revertChange, order };
}

/** A layer's points on the page. */
function pagePoints(sg: SceneGraph, id: string): Vector2[] {
  const node = sg.getNode(id)!;
  const outline = node.type === 'path' ? getAllPoints(node) : getShapeOutlinePoints(node)!.points;
  const world = sg.getWorldTransform(id);
  return outline.map((p) => {
    const at = mat3.transformPoint(world, p.position);
    return { x: Math.round(at.x), y: Math.round(at.y) };
  });
}

describe('shapes stay shapes until a point is edited (T6.20)', () => {
  it('a click on a rectangle picks it and leaves it a rectangle', () => {
    const { h, convertShapeToPath } = setup(rectangle('rect', { cornerRadius: [8, 8, 8, 8] }));
    h.click({ x: 0, y: 0 });
    expect(h.sceneGraph.getNode('rect')?.type).toBe('rectangle');
    expect(convertShapeToPath).not.toHaveBeenCalled();
    expect([...h.selected]).toEqual(['rect']);
  });

  it('Shift-click adds a shape to the selection, still a shape', () => {
    const { h, convertShapeToPath } = setup(
      rectangle('a'),
      rectangle('b', {
        transform: { ...createDefaultTransform(), position: { x: 300, y: 0 } },
      })
    );
    h.click({ x: 0, y: 0 });
    h.click({ x: 300, y: 0 }, { shiftKey: true });
    expect([...h.selected].sort()).toEqual(['a', 'b']);
    expect(convertShapeToPath).not.toHaveBeenCalled();
  });

  it('a click on one of its corners picks that point, and it stays a rectangle', () => {
    const { h, convertShapeToPath } = setup(rectangle());
    const corner = pagePoints(h.sceneGraph, 'rect')[0]!;
    h.click(corner);
    const tool = h.manager.getActiveTool() as unknown as {
      getSelectedPoints(): Array<{ nodeId: string; pointIndex: number }>;
    };
    expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'rect', pointIndex: 0 }]);
    expect(h.sceneGraph.getNode('rect')?.type).toBe('rectangle');
    expect(convertShapeToPath).not.toHaveBeenCalled();
  });

  it('dragging a corner makes it a path, in place, in the drag’s undo step', () => {
    const { h, convertShapeToPath, order } = setup(rectangle());
    const before = pagePoints(h.sceneGraph, 'rect');
    const corner = before[0]!;
    h.drag(corner, { x: corner.x - 20, y: corner.y - 10 });
    const node = h.sceneGraph.getNode('rect');
    expect(node?.type).toBe('path');
    expect(convertShapeToPath).toHaveBeenCalledTimes(1);
    // The step first, the conversion inside it
    expect(order).toEqual(['undo step', 'convert']);
    expect(pagePoints(h.sceneGraph, 'rect')).toEqual([
      { x: corner.x - 20, y: corner.y - 10 },
      ...before.slice(1),
    ]);
    expect([...h.selected]).toEqual(['rect']);
  });

  it('an ellipse’s picked point has its handles: dragging one makes it a path', () => {
    const { h, convertShapeToPath } = setup(ellipse());
    const point = pagePoints(h.sceneGraph, 'ell')[0]!;
    h.click(point);
    const node = h.sceneGraph.getNode('ell')!;
    const outline = getShapeOutlinePoints(node)!.points[0]!;
    const handle = outline.handleOut!;
    const end = { x: point.x + handle.x, y: point.y + handle.y };
    h.drag(end, { x: end.x + 15, y: end.y + 15 });
    expect(convertShapeToPath).toHaveBeenCalledTimes(1);
    const path = h.sceneGraph.getNode('ell') as PathNode;
    expect(path.type).toBe('path');
    expect(path.points[0]!.handleOut).not.toEqual(handle);
  });

  it('Delete, the arrow keys and Alt-click make it a path as they edit it', () => {
    const del = setup(rectangle());
    del.h.click(pagePoints(del.h.sceneGraph, 'rect')[1]!);
    del.h.key('Delete');
    expect(del.order).toEqual(['undo step', 'convert']);
    expect((del.h.sceneGraph.getNode('rect') as PathNode).points).toHaveLength(3);

    const nudge = setup(rectangle());
    const corner = pagePoints(nudge.h.sceneGraph, 'rect')[2]!;
    nudge.h.click(corner);
    nudge.h.key('ArrowRight');
    expect(nudge.order).toEqual(['undo step', 'convert']);
    expect(pagePoints(nudge.h.sceneGraph, 'rect')[2]).toEqual({ x: corner.x + 1, y: corner.y });

    const alt = setup(rectangle());
    alt.h.click(pagePoints(alt.h.sceneGraph, 'rect')[0]!, { altKey: true });
    expect(alt.order).toEqual(['undo step', 'convert']);
    expect((alt.h.sceneGraph.getNode('rect') as PathNode).points[0]!.type).toBe('smooth');
  });

  it('a double-click on an edge makes it a path with a point there', () => {
    const { h, order } = setup(rectangle());
    h.click({ x: 0, y: 0 }); // picks it
    const [a, b] = pagePoints(h.sceneGraph, 'rect');
    const middle = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    h.click(middle);
    h.click(middle);
    expect(order).toEqual(['undo step', 'convert']);
    expect((h.sceneGraph.getNode('rect') as PathNode).points).toHaveLength(5);
  });

  it('Escape mid-drag hands the conversion back to the app with the drag', () => {
    const { h, revertChange } = setup(rectangle());
    const corner = pagePoints(h.sceneGraph, 'rect')[0]!;
    h.press(corner);
    h.move({ x: corner.x - 30, y: corner.y });
    h.key('Escape');
    expect(revertChange).toHaveBeenCalledTimes(1);
  });

  it('a double-click with the Selection tool shows a shape’s points, a shape still', () => {
    const { h, convertShapeToPath } = setup(rectangle());
    h.manager.setActiveTool('selection');
    h.doubleClick({ x: 0, y: 0 });
    expect(h.manager.getActiveTool()?.type).toBe('direct-selection');
    expect([...h.selected]).toEqual(['rect']);
    expect(h.sceneGraph.getNode('rect')?.type).toBe('rectangle');
    expect(convertShapeToPath).not.toHaveBeenCalled();
  });

  it('a click, then a drag straight after it, still moves the shape with the Selection tool', () => {
    const { h } = setup(rectangle());
    h.manager.setActiveTool('selection');
    h.click({ x: 0, y: 0 });
    // The browser counts the second press as a double-click's
    h.drag({ x: 0, y: 0 }, { x: 40, y: 0 }, { clickCount: 2 });
    expect(h.manager.getActiveTool()?.type).toBe('selection');
    expect(h.sceneGraph.getNode('rect')?.transform.position.x).toBeCloseTo(40);
  });

  it('a locked shape’s points aren’t offered', () => {
    const { h, convertShapeToPath } = setup(rectangle('rect', { locked: true }));
    const corner = pagePoints(h.sceneGraph, 'rect')[0]!;
    h.drag(corner, { x: corner.x - 20, y: corner.y - 10 });
    expect(h.sceneGraph.getNode('rect')?.type).toBe('rectangle');
    expect(convertShapeToPath).not.toHaveBeenCalled();
  });
});
