/**
 * The Selection tool's gestures (T2.5): a move, resize or turn left mid-drag
 * (the tool switched away) goes back as Escape would have it, and one table
 * says how each kind of layer resizes, what Escape puts back and what a
 * resize keys.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Node } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import { managerHarness } from '../../test/toolHarness';
import { SelectionTool } from '../SelectionTool';
import { resizeKeyedProperties } from './resizeAdapters';

function rectangle(id: string): Node {
  return {
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 100,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  } as Node;
}

describe('a gesture the tool is switched away from (S28)', () => {
  it.each([
    ['a move', 'moving', { x: 0, y: 0 }, { x: 40, y: 30 }],
    ['a resize', 'resizing', { x: 50, y: -50 }, { x: 90, y: -90 }],
    ['a turn', 'rotating', { x: 60, y: -60 }, { x: 0, y: -90 }],
  ])('puts %s back, its undo step dropped', (_what, mode, from, to) => {
    const revertChange = vi.fn();
    const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
    h.sceneGraph.addNode(rectangle('r'));
    h.selected.add('r');
    const before = JSON.stringify(h.sceneGraph.getNode('r'));

    h.press(from);
    h.move(to);
    const tool = h.manager.getTool('selection') as SelectionTool;
    expect(tool.getMode()).toBe(mode);
    expect(JSON.stringify(h.sceneGraph.getNode('r'))).not.toBe(before);
    h.manager.setActiveTool('rectangle');

    expect(JSON.stringify(h.sceneGraph.getNode('r'))).toBe(before);
    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(tool.isBusy()).toBe(false);
  });
});

describe('resizeKeyedProperties (S25)', () => {
  const node = (type: string, extra: object = {}) =>
    ({ ...rectangle('n'), type, ...extra }) as Node;
  const position = ['transform.position.x', 'transform.position.y'];
  const scale = ['transform.scale.x', 'transform.scale.y'];

  it.each([
    ['rectangle', ['width', 'height']],
    ['artboard', ['width', 'height']],
    ['ellipse', ['radiusX', 'radiusY']],
    ['polygon', scale],
    ['path', scale],
    ['text', scale],
    ['group', scale],
    ['symbol-instance', scale],
    ['video', ['width', 'height']],
  ])('names a %s’s position and size', (type, size) => {
    expect(resizeKeyedProperties(node(type))).toEqual([...position, ...size]);
  });

  it('names a picture’s corner warp, which stretches with it', () => {
    const warp = [
      { x: 1, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 2 },
      { x: 0, y: 0 },
    ];
    expect(resizeKeyedProperties(node('image', { vertexOffsets: warp }))).toEqual([
      ...position,
      'width',
      'height',
      ...[0, 1, 2, 3].flatMap((i) => [`vertexOffsets.${i}.x`, `vertexOffsets.${i}.y`]),
    ]);
    expect(resizeKeyedProperties(node('image'))).toEqual([...position, 'width', 'height']);
  });

  it('names only the position of what has no size to key (a bone)', () => {
    expect(resizeKeyedProperties(node('bone'))).toEqual(position);
  });
});
