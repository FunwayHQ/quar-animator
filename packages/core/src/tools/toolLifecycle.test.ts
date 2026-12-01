/**
 * Every tool has one lifecycle (T2.1): it says when it's busy (a gesture is
 * live), cancels what it's doing on Escape and puts the scene back, and takes
 * back its last step on undo where it has one (the Pen's last point). While a
 * tool is busy its tool keys switch nothing, so a drag isn't dropped halfway.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Node, PathNode, PathPoint, ToolType, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { managerHarness } from '../test/toolHarness';
import type { PointMagnetTool } from './PointMagnetTool';
import type { EraserTool } from './EraserTool';

function rectangle(id: string, x: number, y: number, width: number, height: number): Node {
  return {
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
  } as Node;
}

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function square(id: string): PathNode {
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0, y: 0 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points: [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)],
    closed: true,
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  };
}

const sceneOf = (h: ReturnType<typeof managerHarness>) =>
  JSON.stringify(h.sceneGraph.getRootNodes().map((n) => h.sceneGraph.getNode(n.id)));

describe('Escape mid-gesture cancels it and puts the scene back', () => {
  const drawingTools: ToolType[] = [
    'rectangle',
    'ellipse',
    'polygon',
    'star',
    'artboard',
    'text',
    'brush',
    'bone',
  ];

  it.each(drawingTools)('the %s tool draws nothing', (tool) => {
    const h = managerHarness();
    h.manager.setActiveTool(tool);
    h.press({ x: 0, y: 0 });
    h.move({ x: 60, y: -40 });
    h.move({ x: 120, y: -80 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');

    expect(h.manager.isBusy()).toBe(false);
    expect(h.manager.getPreviewNode()).toBeNull();
    h.release();
    expect(h.sceneGraph.getRootNodes()).toEqual([]);
    // Escape took back the drag, not the tool
    expect(h.manager.getActiveToolType()).toBe(tool);
  });

  it('the Selection tool puts moved layers back', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    const before = sceneOf(h);
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 30 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(sceneOf(h)).toBe(before);
    // The selection stays: that Escape cancelled the move
    expect([...h.selected]).toEqual(['r']);
  });

  it('the Selection tool drops its box select', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.press({ x: -300, y: 300 });
    h.move({ x: 300, y: -300 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(h.selected.size).toBe(0);
    expect(h.manager.isBusy()).toBe(false);
  });

  it('Direct Selection puts a dragged point back', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(square('sq'));
    h.selected.add('sq');
    h.manager.setActiveTool('direct-selection');
    const before = sceneOf(h);
    h.press({ x: 100, y: 100 });
    h.move({ x: 140, y: 150 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(sceneOf(h)).toBe(before);
  });

  it('the Pen drops the point whose handle is being dragged out', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 30 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(h.manager.isBusy()).toBe(false);
    expect(h.manager.getPreviewNode()).toBeNull();
    expect(h.sceneGraph.getRootNodes()).toEqual([]);
  });

  it('the Hand tool puts the view back', () => {
    const h = managerHarness();
    h.manager.setActiveTool('hand');
    const start = h.camera.position;
    h.press({ x: 0, y: 0 });
    h.move({ x: 50, y: 20 });
    expect(h.camera.position).not.toEqual(start);

    h.key('Escape');
    h.release();

    expect(h.camera.position).toEqual(start);
  });

  it('the Eraser erases nothing with a stroke cancelled', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.manager.setActiveTool('eraser');
    const before = sceneOf(h);
    h.press({ x: -80, y: 0 });
    h.move({ x: 0, y: 0 });
    h.move({ x: 80, y: 0 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(sceneOf(h)).toBe(before);
  });

  it('the Eraser has the points it erased put back', () => {
    const revertChange = vi.fn();
    const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
    h.sceneGraph.addNode(square('sq'));
    h.manager.setActiveTool('eraser');
    h.manager.getTool<EraserTool>('eraser')!.setMode('point');
    h.press({ x: 100, y: 100 });
    // The point went at once
    expect((h.sceneGraph.getNode('sq') as PathNode).points).toHaveLength(3);

    h.key('Escape');
    h.release();

    // What it changed is the app's to put back (keyframes went with the point)
    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(h.manager.isBusy()).toBe(false);
  });

  it('Weight Paint has the weights it painted put back', () => {
    const revertChange = vi.fn();
    const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
    h.sceneGraph.addNode({
      ...rectangle('bound', 0, 0, 100, 100),
      skinData: { inverseBindMatrices: { bone: [1, 0, 0, 1, 0, 0] }, vertexWeights: [] },
    } as unknown as Node);
    h.selected.add('bound');
    h.manager.setActiveTool('weight-paint');
    expect(h.manager.getActiveToolType()).toBe('weight-paint');
    h.press({ x: 0, y: 0 });
    expect(h.manager.isBusy()).toBe(true);

    h.key('Escape');
    h.release();

    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(h.manager.isBusy()).toBe(false);
  });

  it('the Point Magnet puts its sculpt back as it was when the stroke began', () => {
    const h = managerHarness({ onTransformStart: vi.fn() });
    h.manager.setActiveTool('point-magnet');
    const magnet = h.manager.getTool<PointMagnetTool>('point-magnet')!;
    const earlier = new Map([['n', [{ vertexIndex: 0, dx: 1, dy: 2 }]]]);
    magnet.setWorkingOffsets(earlier);
    h.press({ x: 0, y: 0 });
    // The stroke sculpts
    magnet.setWorkingOffsets(new Map([['n', [{ vertexIndex: 0, dx: 9, dy: 9 }]]]));

    h.key('Escape');
    h.release();

    expect(magnet.getWorkingOffsets()).toEqual(earlier);
    // A second Escape, with no stroke, still drops the sculpt as before
    h.key('Escape');
    expect(magnet.getWorkingOffsets().size).toBe(0);
  });
});

describe('a tool key mid-drag', () => {
  it('switches nothing: the brush stroke goes on and lands', () => {
    const h = managerHarness();
    h.manager.setActiveTool('brush');
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 10 });

    h.key('v');
    expect(h.manager.getActiveToolType()).toBe('brush');
    h.move({ x: 80, y: 20 });
    h.release();

    expect(h.sceneGraph.getRootNodes()).toHaveLength(1);
    expect(h.sceneGraph.getRootNodes()[0]!.type).toBe('path');
  });

  it('switches once the drag is over', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.drag({ x: 0, y: 0 }, { x: 50, y: 50 });
    h.manager.setActiveTool('rectangle');

    h.key('v');

    expect(h.manager.getActiveToolType()).toBe('selection');
  });

  it('switches from a Pen between clicks: no button is held', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 50, y: 0 });
    expect(h.manager.isBusy()).toBe(false);

    h.key('v');

    expect(h.manager.getActiveToolType()).toBe('selection');
  });
});

describe('undo while a tool is drawing', () => {
  const penPoints = (h: ReturnType<typeof managerHarness>): Vector2[] =>
    ((h.manager.getPreviewNode() as PathNode | null)?.points ?? []).map((p) => p.position);

  it('takes back the Pen’s last point, then its path, then hands undo back', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 50, y: 0 });
    h.click({ x: 50, y: 50 });
    expect(penPoints(h)).toHaveLength(3);

    expect(h.manager.undoStep()).toBe(true);
    expect(penPoints(h)).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ]);
    expect(h.manager.undoStep()).toBe(true);
    expect(h.manager.undoStep()).toBe(true);
    expect(h.manager.getPreviewNode()).toBeNull();
    // Nothing of the tool's left to take back: undo is the app's again
    expect(h.manager.undoStep()).toBe(false);
  });

  it('has nothing to take back from a tool that isn’t drawing', () => {
    const h = managerHarness();
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    expect(h.manager.undoStep()).toBe(false);
    h.manager.setActiveTool('brush');
    expect(h.manager.undoStep()).toBe(false);
  });
});

describe('a gesture whose scene was replaced (T2.3)', () => {
  /** The scene as an update from elsewhere leaves it: the layer is at (200, 0). */
  const replaceScene = (h: ReturnType<typeof managerHarness>, id: string) => {
    h.sceneGraph.fromJSON(h.sceneGraph.toJSON());
    const node = h.sceneGraph.getNode(id)!;
    h.sceneGraph.updateNode(id, { transform: { ...node.transform, position: { x: 200, y: 0 } } });
  };

  it('is forgotten by the Selection tool, which puts nothing back', () => {
    const revertChange = vi.fn();
    const h = managerHarness({ revertChange, onTransformStart: vi.fn() });
    h.sceneGraph.addNode(rectangle('r', 0, 0, 100, 100));
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 0 });
    replaceScene(h, 'r');

    h.manager.abandon();
    h.move({ x: 80, y: 0 });
    h.release();

    expect(h.manager.isBusy()).toBe(false);
    expect(h.sceneGraph.getNode('r')?.transform.position).toEqual({ x: 200, y: 0 });
    expect(revertChange).not.toHaveBeenCalled();
  });

  it('is forgotten by Direct Selection, the points left as the new scene has them', () => {
    const h = managerHarness({ onTransformStart: vi.fn() });
    h.sceneGraph.addNode(square('sq'));
    h.selected.add('sq');
    h.manager.setActiveTool('direct-selection');
    h.press({ x: 100, y: 100 });
    h.move({ x: 140, y: 150 });
    h.sceneGraph.fromJSON(h.sceneGraph.toJSON());
    const replaced = sceneOf(h);

    h.manager.abandon();
    h.release();

    expect(h.manager.isBusy()).toBe(false);
    expect(sceneOf(h)).toBe(replaced);
  });

  it('draws nothing when a drawing tool forgets it', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 60, y: -40 });
    h.manager.abandon();
    h.release();
    expect(h.sceneGraph.getRootNodes()).toEqual([]);
    expect(h.manager.getPreviewNode()).toBeNull();
  });
});
