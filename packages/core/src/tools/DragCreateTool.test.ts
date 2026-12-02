/**
 * Drawing a shape by dragging it out (T2.7): how small a drag draws nothing
 * is counted in screen pixels (D9), so a pointer's jitter at 25% draws no
 * shape, and a shape under one unit can be drawn at 800%.
 */

import { describe, it, expect } from 'vitest';
import { managerHarness } from '../test/toolHarness';
import { SelectionManager } from '../selection/SelectionManager';
import { createDefaultTransform, createGroupNode } from '../SceneGraph';
import type { Node, ToolType } from '@quar/types';

const shapeTools: ToolType[] = ['rectangle', 'ellipse', 'polygon', 'star', 'artboard'];

/** The shape tool `tool`, at a zoom, dragged `px` screen pixels each way. */
function dragOnScreen(tool: ToolType, zoom: number, px: number) {
  const h = managerHarness();
  h.view(zoom);
  h.manager.setActiveTool(tool);
  const from = h.toWorld({ x: 400, y: 300 });
  const to = h.toWorld({ x: 400 + px, y: 300 + px });
  h.drag(from, to);
  return h;
}

describe('the smallest drag that draws, on screen (D9)', () => {
  it.each(shapeTools)('%s: 2 px of jitter at 25%% is a click, not a tiny shape (D13)', (tool) => {
    const h = dragOnScreen(tool, 0.25, 2);
    const drawn = h.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    const box = new SelectionManager().getSelectionBounds(new Set([drawn[0]!.id]), h.sceneGraph);
    expect(box!.rect.width).toBeGreaterThan(50);
  });

  it.each(shapeTools)(
    '%s: a long drag only 1 px tall draws nothing, and the tool stays',
    (tool) => {
      const h = managerHarness();
      h.manager.setActiveTool(tool);
      h.drag(h.toWorld({ x: 400, y: 300 }), h.toWorld({ x: 600, y: 301 }));
      expect(h.sceneGraph.getRootNodes()).toEqual([]);
      expect(h.manager.getActiveToolType()).toBe(tool);
    }
  );

  it.each(shapeTools)('%s: 6 px at 800%% draws a shape under one unit', (tool) => {
    const h = dragOnScreen(tool, 8, 6);
    const drawn = h.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    expect(h.manager.getActiveToolType()).toBe('selection');
  });

  it.each(shapeTools)('%s: 3 px at 100%% draws', (tool) => {
    expect(dragOnScreen(tool, 1, 3).sceneGraph.getRootNodes()).toHaveLength(1);
  });
});

describe('the Star tool', () => {
  it('says it is the Star tool, and draws stars', () => {
    const h = managerHarness();
    expect(h.manager.getTool('star')?.type).toBe('star');
    expect(h.manager.getTool('polygon')?.type).toBe('polygon');
    h.manager.setActiveTool('star');
    h.drag({ x: 0, y: 0 }, { x: 100, y: 100 });
    const [star] = h.sceneGraph.getRootNodes();
    expect(star).toMatchObject({ type: 'polygon', name: 'Star' });
    expect((star as { innerRadius?: number }).innerRadius).toBeGreaterThan(0);
  });
});

describe('Shift and Alt act as they go down or up, the pointer still (D15)', () => {
  const preview = (h: ReturnType<typeof managerHarness>) =>
    h.manager.getPreviewNode() as {
      width: number;
      height: number;
      transform: { position: { x: number; y: number } };
    };

  it('makes the box a square while Shift is down, and lets it go again', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    expect(preview(h)).toMatchObject({ width: 100, height: 50 });
    h.keyDown('Shift', { shiftKey: true });
    expect(preview(h).width).toBe(preview(h).height);
    h.keyUp('Shift');
    expect(preview(h)).toMatchObject({ width: 100, height: 50 });
  });

  it('draws from the middle while Alt is down', () => {
    const h = managerHarness();
    h.manager.setActiveTool('ellipse');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    expect(preview(h).transform.position).toEqual({ x: 50, y: 25 });
    h.keyDown('Alt', { altKey: true });
    expect(preview(h).transform.position).toEqual({ x: 0, y: 0 });
    h.keyUp('Alt');
    expect(preview(h).transform.position).toEqual({ x: 50, y: 25 });
  });

  it('draws what the keys say at the release', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    h.keyDown('Shift', { shiftKey: true });
    h.release(undefined, { shiftKey: true });
    const [drawn] = h.sceneGraph.getRootNodes() as unknown as { width: number; height: number }[];
    expect(drawn!.width).toBe(drawn!.height);
  });
});

describe('a click without a drag draws a shape of the default size (D13)', () => {
  const boxOf = (h: ReturnType<typeof managerHarness>) => {
    const [drawn] = h.sceneGraph.getRootNodes();
    return new SelectionManager().getSelectionBounds(new Set([drawn!.id]), h.sceneGraph)!.rect;
  };

  it.each([
    ['rectangle', 100, 100],
    ['ellipse', 100, 100],
    ['artboard', 1920, 1080],
  ] as const)('%s: %d × %d, its top left corner at the click', (tool, width, height) => {
    const h = managerHarness();
    h.manager.setActiveTool(tool);
    h.click({ x: 10, y: 20 });
    const box = boxOf(h);
    expect(box.width).toBeCloseTo(width, 6);
    expect(box.height).toBeCloseTo(height, 6);
    // Y points up: its top is at the click
    expect(box.x).toBeCloseTo(10, 6);
    expect(box.y + box.height).toBeCloseTo(20, 6);
    expect(h.manager.getActiveToolType()).toBe('selection');
  });

  it.each(['polygon', 'star'] as const)('%s: inside a 100 × 100 box from the click', (tool) => {
    const h = managerHarness();
    h.manager.setActiveTool(tool);
    h.click({ x: 10, y: 20 });
    const box = boxOf(h);
    expect(box.width).toBeGreaterThan(80);
    expect(box.width).toBeLessThanOrEqual(100 + 1e-6);
    expect(box.x).toBeGreaterThanOrEqual(10 - 1e-6);
    expect(box.y + box.height).toBeLessThanOrEqual(20 + 1e-6);
  });

  it('centres it on the click with Alt', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.click({ x: 10, y: 20 }, { altKey: true });
    const box = boxOf(h);
    expect(box.x + box.width / 2).toBeCloseTo(10, 6);
    expect(box.y + box.height / 2).toBeCloseTo(20, 6);
    expect(box.width).toBeCloseTo(100, 6);
  });
});

describe('Space held while drawing moves the shape (D14)', () => {
  const box = (h: ReturnType<typeof managerHarness>) => {
    const p = h.manager.getPreviewNode() as unknown as {
      width: number;
      height: number;
      transform: { position: { x: number; y: number } };
    };
    return {
      left: p.transform.position.x - p.width / 2,
      bottom: p.transform.position.y - p.height / 2,
      width: p.width,
      height: p.height,
    };
  };

  it('moves the box with the pointer while Space is down, then sizes it again', () => {
    const h = managerHarness();
    h.manager.setActiveTool('rectangle');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    h.keyDown(' ', { code: 'Space' });
    h.move({ x: 130, y: 70 });
    expect(box(h)).toEqual({ left: 30, bottom: 20, width: 100, height: 50 });
    // Held down, the key repeats: the move goes on from where it is
    h.keyDown(' ', { code: 'Space', repeat: true });
    h.move({ x: 140, y: 70 });
    expect(box(h)).toMatchObject({ left: 40, width: 100 });
    h.keyUp(' ', { code: 'Space' });
    h.move({ x: 160, y: 70 });
    expect(box(h)).toMatchObject({ left: 40, width: 120, height: 50 });
    h.release();
    const [drawn] = h.sceneGraph.getRootNodes() as unknown as { width: number }[];
    expect(drawn!.width).toBe(120);
  });

  it('does nothing with Space before a press', () => {
    const h = managerHarness();
    h.manager.setActiveTool('ellipse');
    h.keyDown(' ', { code: 'Space' });
    h.drag({ x: 0, y: 0 }, { x: 100, y: 100 });
    const [drawn] = h.sceneGraph.getRootNodes() as unknown as { radiusX: number }[];
    expect(drawn!.radiusX).toBe(50);
  });
});

describe('↑ and ↓ while drawing a polygon or star change its sides (D16)', () => {
  const sides = (node: unknown) => (node as { sides: number }).sides;

  it('adds and takes away sides as it draws, and the next one starts with as many', () => {
    const h = managerHarness();
    h.manager.setActiveTool('polygon');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 100 });
    expect(sides(h.manager.getPreviewNode())).toBe(5);
    const up = h.keyDown('ArrowUp');
    h.keyDown('ArrowUp');
    expect(up.defaultPrevented).toBe(true);
    expect(sides(h.manager.getPreviewNode())).toBe(7);
    h.keyDown('ArrowDown');
    h.release();
    expect(sides(h.sceneGraph.getRootNodes()[0])).toBe(6);

    h.manager.setActiveTool('polygon');
    h.drag({ x: 200, y: 0 }, { x: 300, y: 100 });
    expect(sides(h.sceneGraph.getRootNodes()[1])).toBe(6);
  });

  it('keeps 3 to 12 of them, and gives a star its points', () => {
    const h = managerHarness();
    h.manager.setActiveTool('star');
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 100 });
    for (let i = 0; i < 5; i++) h.keyDown('ArrowDown');
    expect(sides(h.manager.getPreviewNode())).toBe(3);
    for (let i = 0; i < 12; i++) h.keyDown('ArrowUp');
    h.release();
    expect(h.sceneGraph.getRootNodes()[0]).toMatchObject({ sides: 12, name: 'Star' });
  });

  it('leaves the arrows alone when it isn’t drawing', () => {
    const h = managerHarness();
    h.manager.setActiveTool('polygon');
    const up = h.keyDown('ArrowUp');
    expect(up.defaultPrevented).toBe(false);
    h.drag({ x: 0, y: 0 }, { x: 100, y: 100 });
    expect(sides(h.sceneGraph.getRootNodes()[0])).toBe(5);
  });
});

describe('what stays seen with the fill or stroke off for new layers (T6.11)', () => {
  it('a brush stroke is filled anyway, in the fill’s color', () => {
    const red = {
      type: 'solid' as const,
      color: { r: 255, g: 0, b: 0, a: 1 },
      opacity: 1,
      visible: false,
    };
    const h = managerHarness({ getDefaultFill: () => red });
    h.manager.setActiveTool('brush');
    h.drag({ x: 0, y: 0 }, { x: 120, y: 40 }, { steps: 8 });
    const [stroke] = h.sceneGraph.getRootNodes();
    expect((stroke as { fills: unknown[] }).fills).toEqual([{ ...red, visible: true }]);
  });

  it('an open Pen path is stroked anyway', () => {
    const h = managerHarness({
      strokeAt: () => ({ color: { r: 0, g: 0, b: 0, a: 1 }, width: 3, visible: false }) as never,
    });
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.key('Enter');
    const [path] = h.sceneGraph.getRootNodes();
    expect((path as { strokes: { visible: boolean; width: number }[] }).strokes[0]).toMatchObject({
      visible: true,
      width: 3,
    });
  });
});

describe('new layers go into the group you’ve entered (D18)', () => {
  const groupAt = (id: string, x: number, y: number, type: 'group' | 'symbol-instance' = 'group') =>
    ({
      ...createGroupNode(id, id),
      type,
      ...(type === 'symbol-instance' ? { symbolId: 's', overrides: {} } : {}),
      transform: { ...createDefaultTransform(), position: { x, y }, scale: { x: 2, y: 2 } },
    }) as Node;
  const worldOf = (h: ReturnType<typeof managerHarness>, id: string) => {
    const m = h.sceneGraph.getWorldTransform(id);
    return { x: m.tx, y: m.ty };
  };

  it.each(['rectangle', 'ellipse', 'polygon', 'text'] as const)(
    '%s: on top inside it, where it was drawn',
    (tool) => {
      const h = managerHarness({ getEnteredGroupId: () => 'g' });
      h.sceneGraph.addNode(groupAt('g', 100, 0));
      h.sceneGraph.addNode(createGroupNode('inside', 'inside'), 'g');
      h.manager.setActiveTool(tool);
      h.drag({ x: 0, y: 0 }, { x: 100, y: 60 });
      const g = h.sceneGraph.getNode('g')!;
      expect(g.children).toHaveLength(2);
      const drawn = g.children[1]!;
      expect(h.sceneGraph.getRootNodes().map((n) => n.id)).toEqual(['g']);
      if (tool !== 'text') {
        expect(worldOf(h, drawn).x).toBeCloseTo(50, 6);
        expect(worldOf(h, drawn).y).toBeCloseTo(30, 6);
      }
    }
  );

  it('a Pen path and a brush stroke too', () => {
    const h = managerHarness({ getEnteredGroupId: () => 'g' });
    h.sceneGraph.addNode(groupAt('g', 100, 0));
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.key('Enter');
    h.manager.setActiveTool('brush');
    h.drag({ x: 0, y: 50 }, { x: 120, y: 90 }, { steps: 8 });
    expect(h.sceneGraph.getNode('g')!.children).toHaveLength(2);
  });

  it('inside an entered group on an artboard, the group, not the artboard', () => {
    const h = managerHarness({ getEnteredGroupId: () => 'g' });
    h.sceneGraph.addNode({
      ...createGroupNode('board', 'board'),
      type: 'artboard',
      width: 1000,
      height: 1000,
      fills: [],
      clipContent: true,
    } as unknown as Node);
    h.sceneGraph.addNode(groupAt('g', 0, 0), 'board');
    h.manager.setActiveTool('rectangle');
    h.drag({ x: 0, y: 0 }, { x: 100, y: 60 });
    expect(h.sceneGraph.getNode('g')!.children).toHaveLength(1);
    expect(h.sceneGraph.getNode('board')!.children).toEqual(['g']);
  });

  it.each(['selection', 'direct-selection'] as const)(
    'stays entered from %s to a drawing tool, so what’s drawn goes in',
    (from) => {
      let entered: string | null = null;
      const h = managerHarness({
        getEnteredGroupId: () => entered,
        setEnteredGroupId: (id) => {
          entered = id;
        },
      });
      h.sceneGraph.addNode(groupAt('g', 100, 0));
      h.manager.setActiveTool(from);
      entered = 'g';
      h.manager.setActiveTool('ellipse');
      expect(entered).toBe('g');
      h.drag({ x: 0, y: 0 }, { x: 100, y: 60 });
      expect(h.sceneGraph.getNode('g')!.children).toHaveLength(1);
    }
  );

  it('a hidden or locked group (or one inside such) leaves it on the page', () => {
    for (const change of [{ visible: false }, { locked: true }]) {
      const h = managerHarness({ getEnteredGroupId: () => 'g' });
      h.sceneGraph.addNode({ ...groupAt('outer', 0, 0), ...change });
      h.sceneGraph.addNode(groupAt('g', 100, 0), 'outer');
      h.manager.setActiveTool('rectangle');
      h.drag({ x: 0, y: 0 }, { x: 100, y: 60 });
      expect(h.sceneGraph.getNode('g')!.children).toEqual([]);
      expect(h.sceneGraph.getRootNodes()).toHaveLength(2);
    }
  });

  it('an artboard, or an entered symbol instance, leaves it on the page', () => {
    const h = managerHarness({ getEnteredGroupId: () => 'i' });
    h.sceneGraph.addNode(groupAt('i', 100, 0, 'symbol-instance'));
    h.manager.setActiveTool('rectangle');
    h.drag({ x: 400, y: 0 }, { x: 500, y: 60 });
    expect(h.sceneGraph.getNode('i')!.children).toEqual([]);
    expect(h.sceneGraph.getRootNodes()).toHaveLength(2);

    const g = managerHarness({ getEnteredGroupId: () => 'g' });
    g.sceneGraph.addNode(groupAt('g', 100, 0));
    g.manager.setActiveTool('artboard');
    g.drag({ x: 0, y: 0 }, { x: 300, y: 200 });
    expect(g.sceneGraph.getNode('g')!.children).toEqual([]);
  });
});
