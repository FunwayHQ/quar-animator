/**
 * The tool harness drives a tool, or a ToolManager, as the canvas does (T2.0).
 */

import { describe, it, expect } from 'vitest';
import type { Node, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { SelectionTool } from '../tools/SelectionTool';
import { BrushTool } from '../tools/BrushTool';
import { ToolManager } from '../tools/ToolManager';
import { SceneGraph } from '../SceneGraph';
import { Camera } from '../Camera';
import { driveTool, managerTarget, toolHarness } from './toolHarness';

const rectangle = (id: string, x: number, y: number, width: number, height: number): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y }, anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width,
    height,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

const expectNear = (actual: Vector2, expected: Vector2) => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
};

describe('the tool harness', () => {
  it('moves a layer by a drag in world space, the screen points following the zoom', () => {
    const h = toolHarness((context) => new SelectionTool(context), { zoom: 2 });
    h.context.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));

    h.drag({ x: 0, y: 0 }, { x: 30, y: 10 });

    expectNear(h.context.sceneGraph.getNode('r')!.transform.position, { x: 30, y: 10 });
    const last = h.events[h.events.length - 1]!;
    expect(last.worldPosition).toEqual({ x: 30, y: 10 });
    // 800 × 600 view, zoom 2, Y up
    expectNear(last.screenPosition, { x: 460, y: 280 });
  });

  it('holds the button only while pressed, counts clicks, and keeps its own time', () => {
    const h = toolHarness((context) => new SelectionTool(context));
    h.move({ x: 5, y: 5 });
    h.doubleClick({ x: 0, y: 0 });

    expect(h.events.map((e) => e.buttons)).toEqual([0, 1, 0, 1, 0]);
    expect(h.events.map((e) => e.clickCount)).toEqual([1, 1, 1, 2, 2]);
    const times = h.events.map((e) => e.timestamp);
    expect(times).toEqual([1016, 1032, 1048, 1064, 1080]);
  });

  it('gives a pen its pressure, a mouse 0.5, and 0 once let go', () => {
    const h = toolHarness((context) => new BrushTool(context));
    h.press({ x: 0, y: 0 }, { pressure: 0.2 });
    h.move({ x: 10, y: 0 }, { pressure: 0.9 });
    h.release();
    h.drag({ x: 0, y: 20 }, { x: 10, y: 20 }, { steps: 1 });

    expect(h.events.map((e) => e.pressure)).toEqual([0.2, 0.9, 0, 0.5, 0.5, 0]);
  });

  it('sends keys to the tool: an arrow nudges the selection', () => {
    const h = toolHarness((context) => new SelectionTool(context));
    h.context.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.context.setSelectedIds(['r']);

    h.key('ArrowLeft');
    h.key('ArrowDown', { shiftKey: true });

    expectNear(h.context.sceneGraph.getNode('r')!.transform.position, { x: -1, y: -10 });
  });

  it('drives a ToolManager: a tool key, then a drag with that tool', () => {
    const selected = new Set<string>();
    const camera = new Camera();
    const sceneGraph = new SceneGraph();
    const manager = new ToolManager({
      sceneGraph,
      camera,
      getSelectedIds: () => selected,
      setSelectedIds: (ids) => {
        selected.clear();
        ids.forEach((id) => selected.add(id));
      },
      addToSelection: (id) => selected.add(id),
      clearSelection: () => selected.clear(),
      getDefaultFill: () => ({
        type: 'solid',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
      }),
      getDefaultStroke: () => ({
        color: { r: 0, g: 0, b: 0, a: 1 },
        width: 1,
        opacity: 1,
        cap: 'round',
        join: 'round',
        visible: true,
        align: 'center',
      }),
    });
    const h = driveTool(managerTarget(manager), camera);

    h.key('r');
    h.drag({ x: 0, y: 0 }, { x: 40, y: -20 });

    expect(manager.getActiveToolType()).not.toBe('rectangle');
    const [drawn] = sceneGraph.getRootNodes();
    expect(drawn).toMatchObject({ type: 'rectangle', width: 40, height: 20 });
  });
});
