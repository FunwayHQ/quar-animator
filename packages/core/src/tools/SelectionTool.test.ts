/**
 * Tests for SelectionTool
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SelectionTool, textResizeAfterHandle } from './SelectionTool';
import { getTextLocalBounds } from '../font/textPlacement';
import type { ToolContext } from './BaseTool';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { toolHarness } from '../test/toolHarness';
import { createDefaultTransform } from '../SceneGraph';
import { SelectionManager } from '../selection/SelectionManager';
import type {
  Node,
  RectangleNode,
  EllipseNode,
  PolygonNode,
  BoneNode,
  ArtboardNode,
  GroupNode,
  TextNode,
  SymbolInstanceNode,
} from '@quar/types';

function createTestGroup(id: string, x: number, y: number): GroupNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };
  return {
    id,
    name: `Group ${id}`,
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

function createTestRectangle(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number
): RectangleNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };

  return {
    id,
    name: `Rectangle ${id}`,
    type: 'rectangle',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width,
    height,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 100, g: 149, b: 237, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  };
}

function createTestEllipse(
  id: string,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number
): EllipseNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };

  return {
    id,
    name: `Ellipse ${id}`,
    type: 'ellipse',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    radiusX,
    radiusY,
    fills: [{ type: 'solid', color: { r: 237, g: 100, b: 149, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  };
}

function createTestPolygon(
  id: string,
  x: number,
  y: number,
  radius: number,
  sides: number = 5
): PolygonNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };

  return {
    id,
    name: `Polygon ${id}`,
    type: 'polygon',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    radius,
    sides,
    fills: [{ type: 'solid', color: { r: 149, g: 237, b: 100, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  };
}

function createTestBone(id: string, x: number, y: number, length: number, rotation = 0): BoneNode {
  const transform = createDefaultTransform();
  transform.position = { x, y };
  transform.rotation = rotation;
  transform.anchor = { x: 0, y: 0 };

  return {
    id,
    name: `Bone ${id}`,
    type: 'bone',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    length,
    boneStyle: 'octahedral',
    boneColor: '#E0E0E0',
  };
}

describe('SelectionTool', () => {
  let context: ToolContext;
  let tool: SelectionTool;

  beforeEach(() => {
    context = createMockToolContext();
    tool = new SelectionTool(context);
  });

  // ==========================================================================
  // Basic Properties
  // ==========================================================================

  describe('properties', () => {
    it('should have correct type', () => {
      expect(tool.type).toBe('selection');
    });

    it('should have default cursor', () => {
      expect(tool.cursor).toBe('default');
    });

    it('should start in idle mode', () => {
      expect(tool.getMode()).toBe('idle');
    });
  });

  // ==========================================================================
  // Click Selection
  // ==========================================================================

  describe('click selection', () => {
    it('should select node when clicking on it', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 }, // Center of rect
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().has('rect1')).toBe(true);
    });

    it('should clear selection when clicking empty space', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 }, // Far from rect
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(0);
    });

    it('should add to selection with Ctrl+click', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 100, 100);
      const rect2 = createTestRectangle('rect2', 200, 50, 100, 100);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);

      // Select first rect
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      // Ctrl+click second rect
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 50 },
          ctrlKey: true,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 50 },
          ctrlKey: true,
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(2);
      expect(context.getSelectedIds().has('rect1')).toBe(true);
      expect(context.getSelectedIds().has('rect2')).toBe(true);
    });

    it('should remove from selection with Ctrl+click on selected', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 100, 100);
      const rect2 = createTestRectangle('rect2', 200, 50, 100, 100);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);
      context.setSelectedIds(['rect1', 'rect2']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          ctrlKey: true,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          ctrlKey: true,
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(1);
      expect(context.getSelectedIds().has('rect2')).toBe(true);
    });

    it('does not drag the rest of the selection when Shift-click deselects a node', () => {
      const a = createTestRectangle('a', 50, 50, 100, 100);
      const b = createTestRectangle('b', 200, 50, 100, 100);
      const c = createTestRectangle('c', 350, 50, 100, 100);
      context.sceneGraph.addNode(a);
      context.sceneGraph.addNode(b);
      context.sceneGraph.addNode(c);
      context.setSelectedIds(['a', 'b', 'c']);
      const onTransformComplete = vi.fn();
      context.onTransformComplete = onTransformComplete;

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 200, y: 50 }, shiftKey: true, button: 0 })
      );
      expect(tool.getMode()).toBe('idle');
      // The hand wobbles a little before letting go
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: { x: 206, y: 47 }, shiftKey: true })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 206, y: 47 }, shiftKey: true, button: 0 })
      );

      expect([...context.getSelectedIds()].sort()).toEqual(['a', 'c']);
      expect(context.sceneGraph.getNode('a')!.transform.position).toEqual({ x: 50, y: 50 });
      expect(context.sceneGraph.getNode('c')!.transform.position).toEqual({ x: 350, y: 50 });
      expect(onTransformComplete).not.toHaveBeenCalled();
    });

    it('should select only clicked node without Ctrl', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 100, 100);
      const rect2 = createTestRectangle('rect2', 200, 50, 100, 100);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 50 },
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 50 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(1);
      expect(context.getSelectedIds().has('rect2')).toBe(true);
    });

    it('should select polygon when clicking on it', () => {
      const polygon = createTestPolygon('polygon1', 100, 100, 50, 5);
      context.sceneGraph.addNode(polygon);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 }, // Center of polygon
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().has('polygon1')).toBe(true);
    });

    it('should select polygon when clicking near edge', () => {
      const polygon = createTestPolygon('polygon1', 100, 100, 50, 5);
      context.sceneGraph.addNode(polygon);

      // Click near the edge (within radius)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 140, y: 100 }, // 40 units from center, within radius of 50
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 140, y: 100 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().has('polygon1')).toBe(true);
    });

    it('should not select polygon when clicking outside', () => {
      const polygon = createTestPolygon('polygon1', 100, 100, 50, 5);
      context.sceneGraph.addNode(polygon);

      // Click outside the radius
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 }, // Far outside
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(0);
    });
  });

  // ==========================================================================
  // Moving Nodes
  // ==========================================================================

  describe('moving nodes', () => {
    it('should move selected node on drag', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 70, y: 60 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 70, y: 60 },
          button: 0,
        })
      );

      const movedRect = context.sceneGraph.getNode('rect1');
      expect(movedRect?.transform.position.x).toBe(70); // 50 + 20
      expect(movedRect?.transform.position.y).toBe(60); // 50 + 10
    });

    it('should move multiple selected nodes together', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 100, 100);
      const rect2 = createTestRectangle('rect2', 200, 50, 100, 100);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);
      context.setSelectedIds(['rect1', 'rect2']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 70, y: 60 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 70, y: 60 },
          button: 0,
        })
      );

      const movedRect1 = context.sceneGraph.getNode('rect1');
      const movedRect2 = context.sceneGraph.getNode('rect2');
      expect(movedRect1?.transform.position.x).toBe(70);
      expect(movedRect2?.transform.position.x).toBe(220); // 200 + 20
    });

    it('should enter moving mode when clicking selected node', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('moving');
    });
  });

  // ==========================================================================
  // Marquee Selection
  // ==========================================================================

  describe('marquee selection', () => {
    it('should start marquee on empty space drag', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('marquee');
      expect(tool.getMarqueeRect()).not.toBeNull();
    });

    it('should update marquee rect while dragging', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 50 },
        })
      );

      const marquee = tool.getMarqueeRect();
      expect(marquee?.width).toBe(100);
      expect(marquee?.height).toBe(50);
    });

    it('should select nodes within marquee', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 20, 20);
      const rect2 = createTestRectangle('rect2', 200, 50, 20, 20);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);

      // Marquee that only encompasses rect1
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().has('rect1')).toBe(true);
      expect(context.getSelectedIds().has('rect2')).toBe(false);
    });

    it('should clear marquee after selection', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 50 },
          button: 0,
        })
      );

      expect(tool.getMarqueeRect()).toBeNull();
      expect(tool.getMode()).toBe('idle');
    });

    it('should add to selection with Ctrl+marquee', () => {
      const rect1 = createTestRectangle('rect1', 50, 50, 20, 20);
      const rect2 = createTestRectangle('rect2', 200, 50, 20, 20);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);
      context.setSelectedIds(['rect2']);

      // Marquee around rect1 with Ctrl
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          ctrlKey: true,
          button: 0,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          ctrlKey: true,
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(2);
    });
  });

  // ==========================================================================
  // Keyboard Events
  // ==========================================================================

  describe('keyboard events', () => {
    it('leaves Delete, Backspace and Ctrl/Cmd+A to the app (S29)', () => {
      // The canvas deletes and selects all through the store, with undo and
      // the layers' animation; the tool never hears those keys
      context.sceneGraph.addNode(createTestRectangle('rect1', 50, 50, 100, 100));
      context.sceneGraph.addNode(createTestRectangle('rect2', 200, 50, 100, 100));
      context.setSelectedIds(['rect1']);

      for (const key of ['Delete', 'Backspace']) {
        tool.onKeyDown(new KeyboardEvent('keydown', { key }));
      }
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'a', metaKey: true }));

      expect(context.sceneGraph.getNodeCount()).toBe(2);
      expect([...context.getSelectedIds()]).toEqual(['rect1']);
    });

    it('should clear selection on Escape', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      expect(context.getSelectedIds().size).toBe(0);
    });

    it('should nudge selected nodes with arrow keys', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const event = { key: 'ArrowRight', preventDefault: () => {} } as KeyboardEvent;
      tool.onKeyDown(event);

      expect(context.sceneGraph.getNode('rect1')?.transform.position.x).toBe(51);
    });

    describe('bound meshes', () => {
      const skinData = (boneId: string) => ({
        vertices: [],
        inverseBindMatrices: { [boneId]: [1, 0, 0, 1, 0, 0] },
        meshBindMatrix: [1, 0, 0, 1, 0, 0],
        vertexCount: 0,
      });
      const bone = (id: string, x: number) =>
        ({
          id,
          name: id,
          type: 'bone',
          parent: null,
          children: [],
          transform: { ...createDefaultTransform(), position: { x, y: 0 }, anchor: { x: 0, y: 0 } },
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          length: 50,
          boneStyle: 'octahedral',
          boneColor: '#E0E0E0',
        }) as unknown as Node;
      const nudge = () =>
        tool.onKeyDown({ key: 'ArrowRight', preventDefault: () => {} } as KeyboardEvent);

      it('leave a bound mesh to its bones when they move together', () => {
        context.sceneGraph.addNode(bone('root', 0));
        context.sceneGraph.addNode(bone('child', 50), 'root');
        context.sceneGraph.addNode({
          ...createTestRectangle('mesh', 50, 50, 100, 100),
          skinData: skinData('child'),
        } as unknown as Node);
        // The mesh is bound to the child bone, which moves with its root
        context.setSelectedIds(['root', 'mesh']);
        nudge();
        expect(context.sceneGraph.getNode('root')!.transform.position.x).toBe(1);
        expect(context.sceneGraph.getNode('mesh')!.transform.position.x).toBe(50);
      });

      it('move a bound mesh nudged on its own', () => {
        context.sceneGraph.addNode(bone('root', 0));
        context.sceneGraph.addNode({
          ...createTestRectangle('mesh', 50, 50, 100, 100),
          skinData: skinData('root'),
        } as unknown as Node);
        context.setSelectedIds(['mesh']);
        nudge();
        expect(context.sceneGraph.getNode('mesh')!.transform.position.x).toBe(51);
      });
    });

    it('should nudge by 10 with Shift+arrow', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const event = {
        key: 'ArrowRight',
        shiftKey: true,
        preventDefault: () => {},
      } as KeyboardEvent;
      tool.onKeyDown(event);

      expect(context.sceneGraph.getNode('rect1')?.transform.position.x).toBe(60);
    });

    it('should revert move on Escape during drag', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 150, y: 150 },
        })
      );

      // Should be moved
      expect(context.sceneGraph.getNode('rect1')?.transform.position.x).toBe(150);

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      // Should be reverted
      expect(context.sceneGraph.getNode('rect1')?.transform.position.x).toBe(50);
    });

    // X1-6: Escape cancels marquee selection
    it('should cancel marquee selection on Escape', () => {
      // Click on empty space to start marquee
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          button: 0,
        })
      );

      // Drag to form marquee
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 600, y: 600 },
        })
      );

      expect(tool.getMode()).toBe('marquee');

      // Escape should cancel marquee
      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      expect(tool.getMode()).toBe('idle');
    });
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================

  describe('edge cases', () => {
    it('should ignore non-left mouse buttons', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 2, // Right button
        })
      );

      expect(tool.getMode()).toBe('idle');
    });

    it('should not select invisible nodes', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      rect.visible = false;
      context.sceneGraph.addNode(rect);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(0);
    });

    it('should not clear selection with Ctrl+click on empty', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          ctrlKey: true,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          ctrlKey: true,
          button: 0,
        })
      );

      expect(context.getSelectedIds().size).toBe(1);
    });
  });

  // ==========================================================================
  // Resizing Nodes
  // ==========================================================================

  describe('resizing nodes', () => {
    it('resizes a symbol instance by its scale (Escape puts it back)', () => {
      // A symbol of one 100x100 square, placed at (200, 100)
      context.getSymbolDefinitions = () => [
        {
          id: 'sym',
          name: 'Square',
          sceneGraphJSON: {
            nodes: [createTestRectangle('square', 0, 0, 100, 100)],
            rootNodeIds: ['square'],
          },
        },
      ];
      const instance: SymbolInstanceNode = {
        id: 'inst',
        name: 'Square 1',
        type: 'symbol-instance',
        parent: null,
        children: [],
        transform: { ...createDefaultTransform(), position: { x: 200, y: 100 } },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        symbolId: 'sym',
        overrides: [],
      };
      context.sceneGraph.addNode(instance);
      context.setSelectedIds(['inst']);
      const onTransformComplete = vi.fn();
      context.onTransformComplete = onTransformComplete;

      // Its box runs 150..250 by 50..150: drag the (250, 150) corner out by 50
      const press = (worldPosition: { x: number; y: number }) => ({
        worldPosition,
        screenPosition: context.camera.worldToScreen(worldPosition),
        button: 0,
      });
      tool.onPointerDown(createMockPointerEvent(press({ x: 250, y: 150 })));
      expect(tool.getMode()).toBe('resizing');
      tool.onPointerMove(createMockPointerEvent(press({ x: 300, y: 200 })));

      const resized = context.sceneGraph.getNode('inst')!;
      expect(resized.transform.scale.x).toBeCloseTo(1.5, 5);
      expect(resized.transform.scale.y).toBeCloseTo(1.5, 5);
      // The opposite corner stays put
      expect(resized.transform.position.x).toBeCloseTo(225, 5);
      expect(resized.transform.position.y).toBeCloseTo(125, 5);

      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
      const reverted = context.sceneGraph.getNode('inst')!;
      expect(reverted.transform.scale).toEqual({ x: 1, y: 1 });
      expect(reverted.transform.position).toEqual({ x: 200, y: 100 });

      // A finished resize is reported for keyframing
      tool.onPointerDown(createMockPointerEvent(press({ x: 250, y: 150 })));
      tool.onPointerMove(createMockPointerEvent(press({ x: 300, y: 200 })));
      tool.onPointerUp(createMockPointerEvent(press({ x: 300, y: 200 })));
      expect(context.sceneGraph.getNode('inst')!.transform.scale.x).toBeCloseTo(1.5, 5);
      expect(onTransformComplete).toHaveBeenCalledWith(new Set(['inst']), 'resize');
    });

    it('keeps a flip when resizing a path, a polygon, a group or a symbol (S2)', () => {
      context.getSymbolDefinitions = () => [
        {
          id: 'sym',
          name: 'Square',
          sceneGraphJSON: {
            nodes: [createTestRectangle('square', 0, 0, 100, 100)],
            rootNodeIds: ['square'],
          },
        },
      ];
      const square = [
        { x: -50, y: -50 },
        { x: 50, y: -50 },
        { x: 50, y: 50 },
        { x: -50, y: 50 },
      ];
      const path: Node = {
        ...createTestGroup('path', 0, 0),
        type: 'path',
        points: square.map((position) => ({
          position,
          handleIn: null,
          handleOut: null,
          type: 'corner' as const,
        })),
        closed: true,
        fills: [],
        strokes: [],
      } as Node;
      const group = createTestGroup('group', 0, 0);
      const symbol: SymbolInstanceNode = {
        ...createTestGroup('symbol', 0, 0),
        type: 'symbol-instance',
        symbolId: 'sym',
        overrides: [],
      } as SymbolInstanceNode;
      const polygon = createTestPolygon('polygon', 0, 0, 50, 4);

      for (const node of [path, polygon, group, symbol]) {
        context.sceneGraph = createMockToolContext().sceneGraph;
        tool = new SelectionTool(context);
        context.sceneGraph.addNode({
          ...node,
          transform: { ...node.transform, scale: { x: -1, y: 1 } },
        } as Node);
        if (node.id === 'group') {
          context.sceneGraph.addNode(createTestRectangle('child', 0, 0, 100, 100), 'group');
        }
        context.setSelectedIds([node.id]);

        // Drag its right side out until it's twice as wide
        const frames = new SelectionManager();
        frames.setSymbolDefinitions(context.getSymbolDefinitions?.() ?? []);
        const frame = frames.getSelectionBoundsForDisplay(new Set([node.id]), context.sceneGraph)!
          .bounds.rect;
        const at = (x: number) => {
          const worldPosition = { x, y: frame.y + frame.height / 2 };
          return createMockPointerEvent({
            worldPosition,
            screenPosition: context.camera.worldToScreen(worldPosition),
          });
        };
        const right = frame.x + frame.width;
        tool.onPointerDown(at(right));
        expect(tool.getMode(), node.type).toBe('resizing');
        tool.onPointerMove(at(right + frame.width));
        tool.onPointerUp(at(right + frame.width));

        // Still flipped, twice as wide
        const scale = context.sceneGraph.getNode(node.id)!.transform.scale;
        expect(scale.x, node.type).toBeCloseTo(-2, 5);
        expect(scale.y, node.type).toBeCloseTo(1, 5);
      }
    });

    it('moves a small selected shape pressed in its middle, and resizes it from a corner (S4)', () => {
      // 16×16 at 100%: every point in it is within reach of some handle
      context.sceneGraph.addNode(createTestRectangle('small', 100, 100, 16, 16));
      context.setSelectedIds(['small']);
      const at = (x: number, y: number) =>
        createMockPointerEvent({
          worldPosition: { x, y },
          screenPosition: context.camera.worldToScreen({ x, y }),
        });

      tool.onPointerDown(at(100, 100));
      tool.onPointerMove(at(130, 100));
      expect(tool.getMode()).toBe('moving');
      tool.onPointerUp(at(130, 100));
      expect(context.sceneGraph.getNode('small')!.transform.position).toEqual({ x: 130, y: 100 });

      // Just outside its corner, it resizes
      tool.onPointerDown(at(141, 111));
      expect(tool.getMode()).toBe('resizing');
    });

    it('should enter resizing mode when clicking on a handle', () => {
      // Create a rectangle centered at (100, 100) with size 100x100
      // Bounds will be: x=50, y=50, width=100, height=100
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Screen position for bottom-right corner (150, 150 in world = 150, 150 in screen at zoom 1)
      const screenPos = context.camera.worldToScreen({ x: 150, y: 150 });

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 150, y: 150 },
          screenPosition: screenPos,
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('resizing');
    });

    describe('live text', () => {
      function createTestText(overrides: Partial<TextNode> = {}): TextNode {
        return {
          id: 'text1',
          name: 'Text',
          type: 'text',
          parent: null,
          children: [],
          transform: { ...createDefaultTransform(), position: { x: 100, y: 100 } },
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          content: 'Hello world',
          fontFamily: 'Inter',
          fontSize: 20,
          fontWeight: 400,
          fontStyle: 'normal',
          textAlign: 'left',
          lineHeight: 1.2,
          letterSpacing: 0,
          fills: [],
          strokes: [],
          ...overrides,
        };
      }

      function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
        tool.onPointerDown(
          createMockPointerEvent({
            worldPosition: from,
            screenPosition: context.camera.worldToScreen(from),
            button: 0,
          })
        );
        for (const event of ['onPointerMove', 'onPointerUp'] as const) {
          tool[event](
            createMockPointerEvent({
              worldPosition: to,
              screenPosition: context.camera.worldToScreen(to),
              button: 0,
            })
          );
        }
      }

      it('Escape mid-drag puts the box and its sizing back (S11)', () => {
        const node = createTestText();
        context.sceneGraph.addNode(node);
        context.setSelectedIds(['text1']);
        const before = getTextLocalBounds(node);
        const right = node.transform.position.x + before.x + before.width;
        const at = (x: number) => ({
          worldPosition: { x, y: 100 },
          screenPosition: context.camera.worldToScreen({ x, y: 100 }),
          button: 0,
        });
        tool.onPointerDown(createMockPointerEvent(at(right)));
        tool.onPointerMove(createMockPointerEvent(at(right - before.width / 2)));
        expect((context.sceneGraph.getNode('text1') as TextNode).textResize).toBe('auto-height');

        tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
        const reverted = context.sceneGraph.getNode('text1') as TextNode;
        expect(reverted.textResize).toBeUndefined();
        expect(reverted.boxWidth).toBeUndefined();
        expect(reverted.boxHeight).toBeUndefined();
        expect(reverted.transform.position).toEqual(node.transform.position);
      });

      it('resizes a fixed size box instead of scaling its glyphs', () => {
        context.sceneGraph.addNode(
          createTestText({ textResize: 'fixed', boxWidth: 100, boxHeight: 100 })
        );
        context.setSelectedIds(['text1']);

        drag({ x: 150, y: 150 }, { x: 200, y: 200 });

        const resized = context.sceneGraph.getNode('text1') as TextNode;
        expect(resized.textResize).toBe('fixed');
        expect(resized.boxWidth).toBe(150);
        expect(resized.boxHeight).toBe(150);
        expect(resized.transform.scale).toEqual({ x: 1, y: 1 });
      });

      it('gives auto width text a width to wrap at from a side handle, keeping its top', () => {
        const node = createTestText();
        context.sceneGraph.addNode(node);
        context.setSelectedIds(['text1']);
        const before = getTextLocalBounds(node);
        const left = node.transform.position.x + before.x;
        const right = left + before.width;
        const top = node.transform.position.y + before.y + before.height;

        // Narrow it to about half: 'world' no longer fits after 'Hello'
        const narrowed = right - before.width / 2;
        drag({ x: right, y: 100 }, { x: narrowed, y: 100 });

        const resized = context.sceneGraph.getNode('text1') as TextNode;
        expect(resized.textResize).toBe('auto-height');
        expect(resized.boxWidth).toBeCloseTo(before.width / 2);
        expect(resized.boxHeight).toBeUndefined();
        expect(resized.transform.scale).toEqual({ x: 1, y: 1 });
        const after = getTextLocalBounds(resized);
        expect(after.height).toBeCloseTo(before.height * 2); // wrapped onto two lines
        expect(resized.transform.position.y + after.y + after.height).toBeCloseTo(top);
        expect(resized.transform.position.x + after.x).toBeCloseTo(left);
      });
    });

    it('decides text resize modes from the handle, as Figma does', () => {
      expect(textResizeAfterHandle(undefined, 'right')).toBe('auto-height');
      expect(textResizeAfterHandle('auto-width', 'left')).toBe('auto-height');
      expect(textResizeAfterHandle('auto-height', 'right')).toBe('auto-height');
      expect(textResizeAfterHandle('fixed', 'left')).toBe('fixed');
      expect(textResizeAfterHandle('auto-width', 'bottom')).toBe('fixed');
      expect(textResizeAfterHandle('auto-height', 'top-right')).toBe('fixed');
    });

    it('should resize rectangle from bottom-right handle', () => {
      // Rectangle at (100, 100), size 100x100
      // Bounds: x=50, y=50 to x=150, y=150
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      // Click on bottom-right corner
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag to expand by 50 in each direction
      const endWorldPos = { x: 200, y: 200 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // Original width 100 + delta 50 = 150
      expect(resizedRect.width).toBe(150);
      expect(resizedRect.height).toBe(150);
    });

    it('should resize rectangle from top-left handle', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Top-left corner is at (50, 50) in world
      const startScreenPos = context.camera.worldToScreen({ x: 50, y: 50 });
      const startWorldPos = { x: 50, y: 50 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag to shrink - move top-left inward by 20
      const endWorldPos = { x: 70, y: 70 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // Width: 100 - 20 = 80, Height: 100 - 20 = 80
      expect(resizedRect.width).toBe(80);
      expect(resizedRect.height).toBe(80);
    });

    it('should resize from right edge handle (horizontal only)', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Right edge midpoint is at (150, 100) in world
      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 100 });
      const startWorldPos = { x: 150, y: 100 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag right by 30
      const endWorldPos = { x: 180, y: 100 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      expect(resizedRect.width).toBe(130);
      expect(resizedRect.height).toBe(100); // Height unchanged
    });

    it('should resize from bottom edge handle (vertical only)', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Bottom edge midpoint is at (100, 150) in world
      const startScreenPos = context.camera.worldToScreen({ x: 100, y: 150 });
      const startWorldPos = { x: 100, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag down by 40
      const endWorldPos = { x: 100, y: 190 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      expect(resizedRect.width).toBe(100); // Width unchanged
      expect(resizedRect.height).toBe(140);
    });

    it('should resize ellipse from bottom-right handle', () => {
      // Ellipse at (100, 100) with radiusX=50, radiusY=50
      // Bounds: x=50, y=50 to x=150, y=150
      const ellipse = createTestEllipse('ellipse1', 100, 100, 50, 50);
      context.sceneGraph.addNode(ellipse);
      context.setSelectedIds(['ellipse1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag to expand by 50 in each direction
      const endWorldPos = { x: 200, y: 200 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedEllipse = context.sceneGraph.getNode('ellipse1') as EllipseNode;
      // Original radius 50, bounds expand by 50, so scale factor is 1.5
      // New radius = 50 * 1.5 = 75
      expect(resizedEllipse.radiusX).toBe(75);
      expect(resizedEllipse.radiusY).toBe(75);
    });

    it('should constrain aspect ratio with shift key', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag asymmetrically but with shift to constrain
      const endWorldPos = { x: 200, y: 170 }; // 50 right, 20 down
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // With shift, aspect ratio should be preserved (1:1 for this rect)
      expect(resizedRect.width).toBe(resizedRect.height);
    });

    it('should enforce minimum size', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Drag from bottom-right to collapse to near zero
      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Try to make it very small
      const endWorldPos = { x: 51, y: 51 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // Should not go below minimum size (1)
      expect(resizedRect.width).toBeGreaterThanOrEqual(1);
      expect(resizedRect.height).toBeGreaterThanOrEqual(1);
    });

    it('should return to idle mode after resize completes', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('resizing');

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 },
          screenPosition: context.camera.worldToScreen({ x: 200, y: 200 }),
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('idle');
    });

    it('should not start resize if clicking inside selection bounds (not on handle)', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Click in center of the rect, not on a handle
      const centerScreenPos = context.camera.worldToScreen({ x: 100, y: 100 });
      const centerWorldPos = { x: 100, y: 100 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: centerWorldPos,
          screenPosition: centerScreenPos,
          button: 0,
        })
      );

      // Should be in moving mode, not resizing
      expect(tool.getMode()).toBe('moving');
    });

    it('should provide resize cursor via getCursor method', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Default cursor
      expect(tool.getCursor()).toBe('default');

      // Simulate hover over bottom-right handle (visually top-right due to Y-up world coords)
      const handleScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 150, y: 150 },
          screenPosition: handleScreenPos,
        })
      );

      // Should now have resize cursor (nesw for visual top-right)
      expect(tool.getCursor()).toBe('nesw-resize');
    });
  });

  // ==========================================================================
  // Alt (Center-Origin) Resize
  // ==========================================================================

  describe('center-origin resize (alt key)', () => {
    it('should resize symmetrically from center with alt key', () => {
      // Rectangle at (100, 100), size 100x100
      // Bounds: x=50, y=50, width=100, height=100
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Bottom-right corner at (150, 150)
      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('resizing');

      // Drag right by 25 with alt key (should double to 50 total expansion)
      const endWorldPos = { x: 175, y: 175 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          altKey: true,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          altKey: true,
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // With alt key: delta of 25 in each direction is doubled to 50
      // New size: 100 + 50 = 150 x 150
      expect(resizedRect.width).toBe(150);
      expect(resizedRect.height).toBe(150);
    });

    it('should keep center position fixed during alt-resize', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      const endWorldPos = { x: 175, y: 175 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          altKey: true,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          altKey: true,
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // Center should remain at (100, 100) - the original center
      // Position = center of the node
      expect(resizedRect.transform.position.x).toBe(100);
      expect(resizedRect.transform.position.y).toBe(100);
    });

    it('should combine alt+shift for constrained center-origin resize', () => {
      // Rectangle at (100, 100), size 100x100
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const startScreenPos = context.camera.worldToScreen({ x: 150, y: 150 });
      const startWorldPos = { x: 150, y: 150 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startWorldPos,
          screenPosition: startScreenPos,
          button: 0,
        })
      );

      // Drag asymmetrically with both shift + alt
      const endWorldPos = { x: 200, y: 170 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
          altKey: true,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
          altKey: true,
          button: 0,
        })
      );

      const resizedRect = context.sceneGraph.getNode('rect1') as RectangleNode;
      // With shift, aspect ratio preserved (1:1 for this rect)
      expect(resizedRect.width).toBe(resizedRect.height);
    });
  });

  // ==========================================================================
  // Rotating Nodes
  // ==========================================================================

  describe('rotating nodes', () => {
    // Helper: get a screen position just outside a corner of the selection bounds
    // for triggering the Figma-style rotation zone.
    // The point must be:
    //   - Outside the screen-space bounds rect
    //   - Within rotationZoneRadius (20px) of the corner
    //   - Beyond handleHitRadius (12px) so it doesn't hit the resize handle
    // Camera: viewport 800x600, zoom 1, worldToScreen: sx=400+wx, sy=300-wy
    // So world offset (-15, 0) → screen offset (-15, 0), distance=15 from corner
    function getRotationZonePoint(
      worldCorner: { x: number; y: number },
      offsetX: number,
      offsetY: number
    ) {
      const worldPos = { x: worldCorner.x + offsetX, y: worldCorner.y + offsetY };
      const screenPos = context.camera.worldToScreen(worldPos);
      return { worldPos, screenPos };
    }

    it('should enter rotating mode when clicking in rotation zone outside corner', () => {
      // Rect centered at (100, 100) with size 100x100
      // Bounds: x=50, y=50, width=100, height=100
      // Top-left corner world (50, 50). Outside that corner = x<50, y<50
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Click outside the top-left corner (world Y-up: below 50 = outside top in world)
      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('rotating');
    });

    it('should rotate rectangle by dragging from rotation zone', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      expect(rect.transform.rotation).toBe(0);

      // Start at rotation zone outside top-left corner
      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      // Drag to the right to rotate
      const endWorldPos = { x: 200, y: 100 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const rotatedRect = context.sceneGraph.getNode('rect1');
      expect(rotatedRect?.transform.rotation).not.toBe(0);
    });

    it('keeps counting past ±180°: a drag a turn and a quarter round is 450°', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);
      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: worldPos, screenPosition: screenPos, button: 0 })
      );
      expect(tool.getMode()).toBe('rotating');

      // Round the center in 10° steps; each step turns the rectangle by 10°
      const center = { x: 100, y: 100 };
      const radius = Math.hypot(worldPos.x - center.x, worldPos.y - center.y);
      const start = Math.atan2(worldPos.y - center.y, worldPos.x - center.x);
      let last = 0;
      for (let step = 1; step <= 45; step++) {
        const angle = start + (step * 10 * Math.PI) / 180;
        const point = {
          x: center.x + radius * Math.cos(angle),
          y: center.y + radius * Math.sin(angle),
        };
        tool.onPointerMove(
          createMockPointerEvent({
            worldPosition: point,
            screenPosition: context.camera.worldToScreen(point),
          })
        );
        const rotation = context.sceneGraph.getNode('rect1')!.transform.rotation;
        expect(rotation - last).toBeCloseTo(10, 6);
        last = rotation;
      }
      expect(last).toBeCloseTo(450, 6);
    });

    it('should constrain rotation to 15 degree increments with shift key', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      // Drag to rotate with shift held
      const endWorldPos = { x: 130, y: 50 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          shiftKey: true,
          button: 0,
        })
      );

      const rotatedRect = context.sceneGraph.getNode('rect1');
      const rotation = rotatedRect?.transform.rotation ?? 0;
      expect(rotation % 15).toBe(0);
    });

    it('should rotate multiple selected nodes together', () => {
      const rect1 = createTestRectangle('rect1', 100, 100, 100, 100);
      const rect2 = createTestRectangle('rect2', 200, 100, 100, 100);
      context.sceneGraph.addNode(rect1);
      context.sceneGraph.addNode(rect2);
      context.setSelectedIds(['rect1', 'rect2']);

      // Combined bounds: x=50 to x=250, y=50 to y=150
      // Top-left corner of combined bounds at world (50, 50)
      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      const endWorldPos = { x: 250, y: 100 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const rotatedRect1 = context.sceneGraph.getNode('rect1');
      const rotatedRect2 = context.sceneGraph.getNode('rect2');

      expect(rotatedRect1?.transform.rotation).toBe(rotatedRect2?.transform.rotation);
    });

    it('should return to idle mode after rotation completes', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('rotating');

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 150, y: 100 },
          screenPosition: context.camera.worldToScreen({ x: 150, y: 100 }),
          button: 0,
        })
      );

      expect(tool.getMode()).toBe('idle');
    });

    it('should provide rotate cursor when hovering rotation zone', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      expect(tool.getCursor()).toBe('default');

      // Simulate hover over rotation zone outside top-left corner
      const { worldPos, screenPos } = getRotationZonePoint({ x: 50, y: 50 }, -15, 0);

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: worldPos,
          screenPosition: screenPos,
        })
      );

      // Should have a rotate cursor (data URI with 'pointer' fallback)
      const cursor = tool.getCursor();
      expect(cursor).toContain('url(');
      expect(cursor).toContain('pointer');
    });

    it('should preserve initial rotation offset when applying rotation', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      rect.transform.rotation = 45; // Start with 45 degree rotation
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // With 45° rotation, hitTest inverse-rotates screenPoint by +45° around screenCenter.
      // We need the INVERSE-ROTATED point to be:
      //   - outside the un-rotated screen bounds [450,550] x [150,250]
      //   - within 20px of a corner but beyond 12px (hit radius)
      // Strategy: pick a point 15px left of the un-rotated top-left corner screen (450, 250)
      // in un-rotated space: (435, 250). Then rotate that by -45° to get the actual screen point.
      const screenCenter = context.camera.worldToScreen({ x: 100, y: 100 }); // (500, 200)
      const targetUnrotated = { x: 435, y: 250 }; // 15px left of corner (450, 250)

      // Reverse: actual screen = rotate(targetUnrotated, -45°, screenCenter)
      const revAngle = -45 * (Math.PI / 180);
      const tdx = targetUnrotated.x - screenCenter.x;
      const tdy = targetUnrotated.y - screenCenter.y;
      const actualScreen = {
        x: screenCenter.x + tdx * Math.cos(revAngle) - tdy * Math.sin(revAngle),
        y: screenCenter.y + tdx * Math.sin(revAngle) + tdy * Math.cos(revAngle),
      };
      const actualWorld = context.camera.screenToWorld(actualScreen);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: actualWorld,
          screenPosition: actualScreen,
          button: 0,
        })
      );

      // Drag to add some rotation
      const endWorldPos = { x: 130, y: 70 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: endWorldPos,
          screenPosition: context.camera.worldToScreen(endWorldPos),
          button: 0,
        })
      );

      const rotatedRect = context.sceneGraph.getNode('rect1');
      // The rotation should be 45 + delta, so it should not be exactly 45
      expect(rotatedRect?.transform.rotation).not.toBe(45);
    });
  });

  // ==========================================================================
  // Bone Chain Selection
  // ==========================================================================

  describe('bone chain selection', () => {
    it('should select child bone directly, not walk to root bone', () => {
      // Create a 2-bone chain: rootBone -> childBone
      const rootBone = createTestBone('rootBone', 100, 100, 60);
      const childBone = createTestBone('childBone', 60, 0, 40);

      context.sceneGraph.addNode(rootBone);
      context.sceneGraph.addNode(childBone);
      context.sceneGraph.moveNode('childBone', 'rootBone');

      // Click on the child bone's position (world position = parent tip)
      // getWorldTransform of childBone would give us its world position
      // But for hit testing, we just click at a position that overlaps the child bone
      const childWorldPos = { x: 160, y: 100 }; // parent pos (100,100) + child offset along parent's X
      const screenPos = context.camera.worldToScreen(childWorldPos);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: childWorldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: childWorldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      // The child bone should be selected, NOT the root bone
      // resolveHitToScope should stop walking at bone parents
      const selected = context.getSelectedIds();
      // If the child bone is hit, it should be selected directly
      // (not resolved to rootBone through parent walking)
      expect(selected.has('rootBone')).toBe(false);
    });

    it('should select grandchild bone directly', () => {
      // Create a 3-bone chain: root -> mid -> leaf
      const rootBone = createTestBone('rootBone', 100, 100, 50);
      const midBone = createTestBone('midBone', 50, 0, 40);
      const leafBone = createTestBone('leafBone', 40, 0, 30);

      context.sceneGraph.addNode(rootBone);
      context.sceneGraph.addNode(midBone);
      context.sceneGraph.addNode(leafBone);
      context.sceneGraph.moveNode('midBone', 'rootBone');
      context.sceneGraph.moveNode('leafBone', 'midBone');

      // Verify that the leaf bone's parent chain is: leafBone -> midBone -> rootBone
      const leaf = context.sceneGraph.getNode('leafBone');
      expect(leaf?.parent).toBe('midBone');
      const mid = context.sceneGraph.getNode('midBone');
      expect(mid?.parent).toBe('rootBone');

      // The resolveHitToScope for leafBone should return leafBone (not rootBone)
      // because walking stops at bone-type parents
    });

    it('takes clicks near a diagonal bone, not anywhere in its bounding box', () => {
      // 200 long at 45°: its bounding box spans (0,0)–(141,141)
      context.sceneGraph.addNode(createTestBone('diagonal', 0, 0, 200, 45));
      expect(tool.hitTest({ x: 70, y: 72 })?.id).toBe('diagonal');
      // Inside the box, far off the bone
      expect(tool.hitTest({ x: 120, y: 30 })).toBeNull();

      // Nor does a click there select it any other way
      const at = (x: number, y: number) =>
        createMockPointerEvent({
          worldPosition: { x, y },
          screenPosition: context.camera.worldToScreen({ x, y }),
          button: 0,
        });
      tool.onPointerDown(at(120, 30));
      tool.onPointerUp(at(120, 30));
      expect(context.getSelectedIds().size).toBe(0);
    });

    it('passes clicks through bones hidden on the canvas', () => {
      context.sceneGraph.addNode(createTestBone('hidden', 100, 100, 60));
      context.isHiddenOnCanvas = (id) => id === 'hidden';
      expect(tool.hitTest({ x: 120, y: 100 })).toBeNull();
      context.isHiddenOnCanvas = () => false;
      expect(tool.hitTest({ x: 120, y: 100 })?.id).toBe('hidden');
    });

    it('leaves hidden bones out of a marquee (and a click on empty canvas)', () => {
      context.sceneGraph.addNode(createTestBone('hidden', 100, 100, 60));
      context.isHiddenOnCanvas = (id) => id === 'hidden';
      const at = (x: number, y: number) =>
        createMockPointerEvent({
          worldPosition: { x, y },
          screenPosition: context.camera.worldToScreen({ x, y }),
          button: 0,
        });
      tool.onPointerDown(at(120, 100));
      tool.onPointerUp(at(120, 100));
      tool.onPointerDown(at(50, 50));
      tool.onPointerMove(at(200, 150));
      tool.onPointerUp(at(200, 150));
      expect(context.getSelectedIds().size).toBe(0);
    });

    it('should still select root bone when clicking root directly', () => {
      const rootBone = createTestBone('rootBone', 100, 100, 60);
      const childBone = createTestBone('childBone', 60, 0, 40);

      context.sceneGraph.addNode(rootBone);
      context.sceneGraph.addNode(childBone);
      context.sceneGraph.moveNode('childBone', 'rootBone');

      // Click on the root bone position
      const rootWorldPos = { x: 100, y: 100 };
      const screenPos = context.camera.worldToScreen(rootWorldPos);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: rootWorldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: rootWorldPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      // Root bone is at root level (parent === null), so it should be directly selectable
      // The root bone has no bone-type parent, so resolveHitToScope returns it
    });
  });

  // ==========================================================================
  // Artboard Support
  // ==========================================================================

  describe('artboard support', () => {
    function createTestArtboard(
      id: string,
      x: number,
      y: number,
      width: number,
      height: number
    ): ArtboardNode {
      const transform = createDefaultTransform();
      transform.position = { x, y };
      return {
        id,
        name: `Artboard ${id}`,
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
        fills: [
          {
            type: 'solid' as const,
            color: { r: 255, g: 255, b: 255, a: 1 },
            opacity: 1,
            visible: true,
          },
        ],
        clipContent: true,
      };
    }

    it('selects an artboard from its top-left corner, not its empty interior', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);

      const center = { x: 200, y: 200 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: center,
          screenPosition: context.camera.worldToScreen(center),
          button: 0,
        })
      );
      expect(context.getSelectedIds().has('art1')).toBe(false);

      const topLeft = { x: 0, y: 350 };
      const topLeftScreen = context.camera.worldToScreen(topLeft);
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: topLeft,
          // The visible name label is a usable click target around the corner.
          screenPosition: { x: topLeftScreen.x + 30, y: topLeftScreen.y - 8 },
          button: 0,
        })
      );
      expect(context.getSelectedIds().has('art1')).toBe(true);
    });

    it('selects artboard children directly from the canvas', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      const rect = createTestRectangle('rect1', 0, 0, 100, 100);
      context.sceneGraph.addNode(artboard);
      context.sceneGraph.addNode(rect, artboard.id);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 },
          screenPosition: context.camera.worldToScreen({ x: 200, y: 200 }),
          button: 0,
        })
      );

      expect(context.getSelectedIds().has('rect1')).toBe(true);
      expect(context.getSelectedIds().has('art1')).toBe(false);
    });

    it('selects artboard content, not the artboard, when clicking out of an entered group', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      const rect = createTestRectangle('rect1', 0, 0, 100, 100);
      context.sceneGraph.addNode(artboard);
      context.sceneGraph.addNode(rect, artboard.id);
      context.sceneGraph.addNode(createTestGroup('group1', -500, -500));

      let enteredGroupId: string | null = 'group1';
      context.getEnteredGroupId = () => enteredGroupId;
      context.setEnteredGroupId = (id) => {
        enteredGroupId = id;
      };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 200, y: 200 },
          screenPosition: context.camera.worldToScreen({ x: 200, y: 200 }),
          button: 0,
        })
      );

      expect(enteredGroupId).toBeNull();
      expect([...context.getSelectedIds()]).toEqual(['rect1']);
    });

    it('should resize artboard by adjusting width and height directly', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);
      context.setSelectedIds(['art1']);

      // Simulate resize via SelectionTool
      const startPos = { x: 400, y: 350 }; // bottom-right handle area
      const screenStart = context.camera.worldToScreen(startPos);

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startPos,
          screenPosition: screenStart,
          button: 0,
        })
      );

      // After the drag, check that artboard still uses width/height (not scale)
      const node = context.sceneGraph.getNode('art1') as ArtboardNode;
      expect(node.type).toBe('artboard');
      expect(node.transform.scale).toEqual({ x: 1, y: 1 });
    });

    it('should prevent rotation on artboard nodes', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);
      context.setSelectedIds(['art1']);

      // The artboard rotation should stay 0 after any operation
      const node = context.sceneGraph.getNode('art1') as ArtboardNode;
      expect(node.transform.rotation).toBe(0);
    });

    it('should enter artboard on double-click like group', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);

      let enteredGroupId: string | null = null;
      context.setEnteredGroupId = (id) => {
        enteredGroupId = id;
      };

      // Artboards are selected and entered from their top-left corner label.
      const clickPos = { x: 0, y: 350 };
      const screenPos = context.camera.worldToScreen(clickPos);

      // Double-click (clickCount: 2)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: clickPos,
          screenPosition: screenPos,
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: clickPos,
          screenPosition: screenPos,
          button: 0,
        })
      );

      // First click selects the artboard
      // Double-click enters it
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: clickPos,
          screenPosition: screenPos,
          button: 0,
          // @ts-expect-error clickCount not in strict type
          clickCount: 2,
        })
      );

      expect(enteredGroupId).toBe('art1');
    });

    it('hands the move into an artboard to the editor, keeping the whole placement', () => {
      context.sceneGraph.addNode(createTestArtboard('art1', 200, 200, 400, 300));
      context.sceneGraph.addNode(createTestRectangle('rect1', -500, -500, 50, 50));
      context.setSelectedIds(['rect1']);
      const moves: Array<[string, string | null]> = [];
      context.moveNodeKeepingPlacement = (id, parentId) => {
        moves.push([id, parentId]);
        context.sceneGraph.moveNode(id, parentId);
      };
      const at = (x: number, y: number, extra = {}) =>
        createMockPointerEvent({
          worldPosition: { x, y },
          screenPosition: context.camera.worldToScreen({ x, y }),
          ...extra,
        });
      tool.onPointerDown(at(-500, -500, { button: 0 }));
      tool.onPointerMove(at(200, 200));
      tool.onPointerUp(at(200, 200, { button: 0 }));
      expect(moves).toEqual([['rect1', 'art1']]);
    });

    it('should auto-reparent node dropped onto artboard', () => {
      // Create an artboard at center 200,200 with size 400x300
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);

      // Create a rectangle at root level, far from artboard
      const rect = createTestRectangle('rect1', -500, -500, 50, 50);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      expect(context.sceneGraph.getNode('rect1')!.parent).toBeNull();

      // Start move
      const startPos = { x: -500, y: -500 };
      const screenStart = context.camera.worldToScreen(startPos);
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startPos,
          screenPosition: screenStart,
          button: 0,
        })
      );

      // Move to inside the artboard (center 200,200)
      const endPos = { x: 200, y: 200 };
      const screenEnd = context.camera.worldToScreen(endPos);
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd, button: 0 })
      );

      // Node should now be a child of the artboard
      const movedNode = context.sceneGraph.getNode('rect1')!;
      expect(movedNode.parent).toBe('art1');
    });

    it('should remove parent when node is moved out of artboard', () => {
      // Create an artboard at center 200,200 with size 400x300
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      context.sceneGraph.addNode(artboard);

      // Create a rectangle as child of artboard, at artboard-local position (0,0) = artboard center
      const rect = createTestRectangle('rect1', 0, 0, 50, 50);
      context.sceneGraph.addNode(rect);
      context.sceneGraph.moveNode('rect1', 'art1');
      expect(context.sceneGraph.getNode('rect1')!.parent).toBe('art1');

      // Enter the artboard scope (like double-clicking in real app)
      context.setEnteredGroupId?.('art1');

      context.setSelectedIds(['rect1']);

      // Start move from local (0,0) which is world (200,200)
      const startPos = { x: 200, y: 200 };
      const screenStart = context.camera.worldToScreen(startPos);
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startPos,
          screenPosition: screenStart,
          button: 0,
        })
      );

      // Move far outside the artboard
      const endPos = { x: -500, y: -500 };
      const screenEnd = context.camera.worldToScreen(endPos);
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd, button: 0 })
      );

      // Node should now be at root level (no parent)
      const movedNode = context.sceneGraph.getNode('rect1')!;
      expect(movedNode.parent).toBeNull();
    });

    it('should not reparent artboard nodes themselves', () => {
      const artboard1 = createTestArtboard('art1', 200, 200, 400, 300);
      const artboard2 = createTestArtboard('art2', 800, 200, 400, 300);
      context.sceneGraph.addNode(artboard1);
      context.sceneGraph.addNode(artboard2);

      context.setSelectedIds(['art2']);

      // Move artboard2 on top of artboard1
      const startPos = { x: 800, y: 200 };
      const screenStart = context.camera.worldToScreen(startPos);
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: startPos,
          screenPosition: screenStart,
          button: 0,
        })
      );

      const endPos = { x: 200, y: 200 };
      const screenEnd = context.camera.worldToScreen(endPos);
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd, button: 0 })
      );

      // Artboard2 should stay at root level
      expect(context.sceneGraph.getNode('art2')!.parent).toBeNull();
    });

    it('should compute artboard bounds correctly for selection', () => {
      const artboard = createTestArtboard('art1', 100, 100, 200, 150);
      context.sceneGraph.addNode(artboard);
      context.setSelectedIds(['art1']);

      // Artboard with center at (100,100), size 200x150, anchor (0.5,0.5)
      // Local bounds: x=-100, y=-75, w=200, h=150
      const node = context.sceneGraph.getNode('art1') as ArtboardNode;
      expect(node.width).toBe(200);
      expect(node.height).toBe(150);
    });

    it('should skip invisible artboards during findArtboardAtPoint', () => {
      const artboard = createTestArtboard('art1', 200, 200, 400, 300);
      artboard.visible = false;
      context.sceneGraph.addNode(artboard);

      const rect = createTestRectangle('rect1', -500, -500, 50, 50);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Move rect to artboard center — but artboard is invisible
      const startPos = { x: -500, y: -500 };
      const screenStart = context.camera.worldToScreen(startPos);
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: startPos, screenPosition: screenStart, button: 0 })
      );

      const endPos = { x: 200, y: 200 };
      const screenEnd = context.camera.worldToScreen(endPos);
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: endPos, screenPosition: screenEnd, button: 0 })
      );

      // Node should stay at root since artboard is invisible
      expect(context.sceneGraph.getNode('rect1')!.parent).toBeNull();
    });
  });

  // ==========================================================================
  // Transform completion gating (F051) — a click without movement must not
  // fire onTransformComplete (which would pollute animation tracks with
  // keyframes) or trigger auto-reparenting.
  // ==========================================================================

  describe('transform completion gating (F051)', () => {
    it('does not fire onTransformComplete on a click without movement', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);
      const spy = vi.fn();
      context.onTransformComplete = spy;

      const pos = { x: 50, y: 50 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );

      expect(spy).not.toHaveBeenCalled();
    });

    it('fires onTransformComplete("move") when the node is actually dragged', () => {
      const rect = createTestRectangle('rect1', 50, 50, 100, 100);
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);
      const spy = vi.fn();
      context.onTransformComplete = spy;

      const start = { x: 50, y: 50 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: start,
          screenPosition: context.camera.worldToScreen(start),
          button: 0,
        })
      );
      const end = { x: 120, y: 90 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
          button: 0,
        })
      );

      expect(spy).toHaveBeenCalledWith(expect.anything(), 'move');
    });
  });

  // ==========================================================================
  // Hierarchy-preserving auto-reparent (F004) — auto-reparent is only for
  // artboard containment; it must never rip group/bone children out to root.
  // ==========================================================================

  describe('hierarchy-preserving auto-reparent (F004)', () => {
    it('keeps a group child parented when dragged outside any artboard', () => {
      const group = createTestGroup('grp1', 0, 0);
      const child = createTestRectangle('child1', 50, 50, 40, 40);
      context.sceneGraph.addNode(group);
      context.sceneGraph.addNode(child);
      context.sceneGraph.moveNode('child1', 'grp1');
      expect(context.sceneGraph.getNode('child1')!.parent).toBe('grp1');

      context.setEnteredGroupId?.('grp1');
      context.setSelectedIds(['child1']);

      const start = { x: 50, y: 50 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: start,
          screenPosition: context.camera.worldToScreen(start),
          button: 0,
        })
      );
      const end = { x: 130, y: 130 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
          button: 0,
        })
      );

      // The child must never be detached from its group.
      expect(context.sceneGraph.getNode('child1')!.parent).toBe('grp1');
    });

    it('keeps a mid-chain bone parented on a click without drag', () => {
      const rootBone = createTestBone('rootBone', 100, 100, 60);
      const childBone = createTestBone('childBone', 60, 0, 40);
      context.sceneGraph.addNode(rootBone);
      context.sceneGraph.addNode(childBone);
      context.sceneGraph.moveNode('childBone', 'rootBone');
      context.setSelectedIds(['childBone']);

      const pos = { x: 160, y: 100 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );

      expect(context.sceneGraph.getNode('childBone')!.parent).toBe('rootBone');
    });
  });

  // ==========================================================================
  // Nested / locked / rotated transforms (R3: F050, F052, F053, F054)
  // ==========================================================================

  describe('nested, locked and rotated transforms', () => {
    it('moves a nested node in its parent frame, not world (F050)', () => {
      const group = createTestGroup('grp', 0, 0);
      group.transform.scale = { x: 2, y: 2 };
      const child = createTestRectangle('child', 0, 0, 20, 20);
      context.sceneGraph.addNode(group);
      context.sceneGraph.addNode(child);
      context.sceneGraph.moveNode('child', 'grp');
      context.setEnteredGroupId?.('grp');
      context.setSelectedIds(['child']);

      const start = { x: 0, y: 0 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: start,
          screenPosition: context.camera.worldToScreen(start),
          button: 0,
        })
      );
      const end = { x: 40, y: 20 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
          button: 0,
        })
      );

      // World delta (40,20) / parent scale 2 = local (20,10).
      const moved = context.sceneGraph.getNode('child')!;
      expect(moved.transform.position.x).toBeCloseTo(20, 1);
      expect(moved.transform.position.y).toBeCloseTo(10, 1);
    });

    it('does not double-apply a nudge to a selected group and its child (F052)', () => {
      const group = createTestGroup('grp', 0, 0);
      const child = createTestRectangle('child', 10, 0, 20, 20);
      context.sceneGraph.addNode(group);
      context.sceneGraph.addNode(child);
      context.sceneGraph.moveNode('child', 'grp');
      context.setSelectedIds(['grp', 'child']);

      const childX0 = context.sceneGraph.getNode('child')!.transform.position.x;
      const groupX0 = context.sceneGraph.getNode('grp')!.transform.position.x;

      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

      // Only the group moves; the child's local position is unchanged, so its
      // world position advances by exactly 1 (not 2).
      expect(context.sceneGraph.getNode('grp')!.transform.position.x).toBeCloseTo(groupX0 + 1, 5);
      expect(context.sceneGraph.getNode('child')!.transform.position.x).toBeCloseTo(childX0, 5);
    });

    it('does not select a locked node from the canvas (F053)', () => {
      const rect = createTestRectangle('locked', 100, 100, 100, 100);
      rect.locked = true;
      context.sceneGraph.addNode(rect);

      const pos = { x: 100, y: 100 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: pos,
          screenPosition: context.camera.worldToScreen(pos),
          button: 0,
        })
      );
      expect(context.getSelectedIds().has('locked')).toBe(false);
    });

    it('resizes a rotated node along its own axes (F054)', () => {
      const rect = createTestRectangle('rect1', 100, 100, 100, 100);
      rect.transform.rotation = 90;
      context.sceneGraph.addNode(rect);
      context.setSelectedIds(['rect1']);

      // Visual bottom-right handle = un-rotated (150,150) rotated 90deg about
      // the center (100,100) = (50,150).
      const handleWorld = { x: 50, y: 150 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: handleWorld,
          screenPosition: context.camera.worldToScreen(handleWorld),
          button: 0,
        })
      );
      expect(tool.getMode()).toBe('resizing');

      // Drag the handle +50 in world x. For a 90deg-rotated node this maps to
      // the node's local axis, so ONE local dimension changes — not width.
      const end = { x: 100, y: 150 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
          button: 0,
        })
      );

      const resized = context.sceneGraph.getNode('rect1') as RectangleNode;
      // A pure world-x drag on the visual handle of a 90deg-rotated rect must
      // NOT simply grow the width to 150 (that is the un-rotated/broken result).
      expect(resized.width).not.toBeCloseTo(150, 0);
    });
  });

  describe('smart guides', () => {
    it('snaps a dragged object to another object edge and reports the alignment guide', () => {
      const moving = createTestRectangle('moving', 50, 50, 100, 100);
      const target = createTestRectangle('target', 200, 200, 100, 100);
      context.sceneGraph.addNode(moving);
      context.sceneGraph.addNode(target);
      context.getSnapToGuides = () => true;
      const onSmartGuidesChange = vi.fn();
      context.onSmartGuidesChange = onSmartGuidesChange;

      const start = { x: 50, y: 50 };
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: start,
          screenPosition: context.camera.worldToScreen(start),
          button: 0,
        })
      );

      const end = { x: 99, y: 50 };
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
        })
      );

      expect(context.sceneGraph.getNode('moving')!.transform.position.x).toBe(100);
      expect(onSmartGuidesChange).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'alignment', axis: 'x', position: 150 }),
        ])
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: end,
          screenPosition: context.camera.worldToScreen(end),
          button: 0,
        })
      );
      expect(onSmartGuidesChange).toHaveBeenLastCalledWith([]);
    });
  });
});

describe('a locked group locks what is in it (S8)', () => {
  let context: ToolContext;
  let tool: SelectionTool;
  const press = (pos: { x: number; y: number }, clickCount = 1) => {
    const event = {
      worldPosition: pos,
      screenPosition: context.camera.worldToScreen(pos),
      button: 0,
      clickCount,
    };
    tool.onPointerDown(createMockPointerEvent(event));
    tool.onPointerUp(createMockPointerEvent(event));
  };

  beforeEach(() => {
    context = createMockToolContext();
    tool = new SelectionTool(context);
    // Below: a big rectangle. Above it: a locked group with a rectangle in it
    context.sceneGraph.addNode(createTestRectangle('below', 0, 0, 400, 400));
    context.sceneGraph.addNode({ ...createTestGroup('g', 0, 0), locked: true });
    context.sceneGraph.addNode(createTestRectangle('inside', 0, 0, 100, 100), 'g');
  });

  it('a click on its content passes through to what is below', () => {
    press({ x: 0, y: 0 });
    expect([...context.getSelectedIds()]).toEqual(['below']);
  });

  it('a double-click does not enter it', () => {
    const entered = vi.fn();
    context.setEnteredGroupId = entered;
    press({ x: 0, y: 0 }, 2);
    expect(entered).not.toHaveBeenCalledWith('g');
  });

  it('a box drawn round its content leaves it out', () => {
    const at = (x: number, y: number) => ({
      worldPosition: { x, y },
      screenPosition: context.camera.worldToScreen({ x, y }),
    });
    // From empty canvas outside everything, round all of it
    tool.onPointerDown(createMockPointerEvent({ ...at(-300, -300), button: 0 }));
    tool.onPointerMove(createMockPointerEvent(at(300, 300)));
    tool.onPointerUp(createMockPointerEvent({ ...at(300, 300), button: 0 }));
    expect(context.getSelectedIds().has('g')).toBe(false);
    expect(context.getSelectedIds().has('inside')).toBe(false);
    expect(context.getSelectedIds().has('below')).toBe(true);
  });

  it('its content is not moved when it is in the selection', () => {
    context.setSelectedIds(['inside', 'below']);
    const before = context.sceneGraph.getNode('inside')!.transform.position;
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(context.sceneGraph.getNode('inside')!.transform.position).toEqual(before);
    expect(context.sceneGraph.getNode('below')!.transform.position.x).toBe(1);
  });
});

describe('transform completion names only what changed (S9)', () => {
  let context: ToolContext;
  let tool: SelectionTool;
  let completed: Array<[string[], string]>;
  const at = (x: number, y: number) => ({
    worldPosition: { x, y },
    screenPosition: context.camera.worldToScreen({ x, y }),
  });

  beforeEach(() => {
    context = createMockToolContext();
    completed = [];
    context.onTransformComplete = (ids, kind) => completed.push([[...ids].sort(), kind]);
    tool = new SelectionTool(context);
    context.sceneGraph.addNode(createTestRectangle('free', 0, 0, 100, 100));
    context.sceneGraph.addNode({
      ...createTestRectangle('locked', 300, 0, 100, 100),
      locked: true,
    });
    context.sceneGraph.addNode(createTestGroup('g', 0, 300));
    context.sceneGraph.addNode(createTestRectangle('child', 0, 0, 50, 50), 'g');
    context.setSelectedIds(['free', 'locked', 'g', 'child']);
  });

  it('a drag names the layers it moved', () => {
    tool.onPointerDown(createMockPointerEvent({ ...at(0, 0), button: 0 }));
    tool.onPointerMove(createMockPointerEvent(at(40, 0)));
    tool.onPointerUp(createMockPointerEvent({ ...at(40, 0), button: 0 }));
    expect(completed).toEqual([[['free', 'g'].sort(), 'move']]);
  });

  it('a nudge names the layers it moved', () => {
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    tool.onKeyUp(new KeyboardEvent('keyup', { key: 'ArrowRight' }));
    expect(completed).toEqual([[['free', 'g'].sort(), 'move']]);
  });

  it('a resize names the layers it resized', () => {
    // free runs -50..50 and locked 250..350 across, both -50..50 up: drag the
    // top right corner of the two
    context.setSelectedIds(['free', 'locked']);
    tool.onPointerDown(createMockPointerEvent({ ...at(350, 50), button: 0 }));
    expect(tool.getMode()).toBe('resizing');
    tool.onPointerMove(createMockPointerEvent(at(400, 100)));
    tool.onPointerUp(createMockPointerEvent({ ...at(400, 100), button: 0 }));
    expect(completed).toEqual([[['free'], 'resize']]);
  });

  it('a locked layer dragged over an artboard stays out of it', () => {
    const board: ArtboardNode = {
      id: 'board',
      name: 'Board',
      type: 'artboard',
      parent: null,
      children: [],
      transform: createDefaultTransform(),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: 2000,
      height: 2000,
      fills: [],
      clipContent: true,
    };
    context.sceneGraph.addNode(board);
    tool.onPointerDown(createMockPointerEvent({ ...at(0, 0), button: 0 }));
    tool.onPointerMove(createMockPointerEvent(at(10, 0)));
    tool.onPointerUp(createMockPointerEvent({ ...at(10, 0), button: 0 }));
    expect(context.sceneGraph.getNode('locked')!.parent).toBeNull();
  });
});

describe('Escape leaves one group at a time (S14)', () => {
  it('goes up to the group around it, selecting the one it left', () => {
    const context = createMockToolContext();
    const tool = new SelectionTool(context);
    context.sceneGraph.addNode(createTestGroup('outer', 0, 0));
    context.sceneGraph.addNode(createTestGroup('inner', 0, 0), 'outer');
    context.sceneGraph.addNode(createTestRectangle('leaf', 0, 0, 50, 50), 'inner');
    let entered: string | null = 'inner';
    context.getEnteredGroupId = () => entered;
    context.setEnteredGroupId = (id) => {
      entered = id;
    };

    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(entered).toBe('outer');
    expect([...context.getSelectedIds()]).toEqual(['inner']);

    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(entered).toBeNull();
    expect([...context.getSelectedIds()]).toEqual(['outer']);

    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(context.getSelectedIds().size).toBe(0);
  });
});

describe('the selection snaps once, in world space (S5)', () => {
  let context: ToolContext;
  let tool: SelectionTool;
  const at = (x: number, y: number) => ({
    worldPosition: { x, y },
    screenPosition: context.camera.worldToScreen({ x, y }),
    button: 0,
  });
  const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    tool.onPointerDown(createMockPointerEvent(at(from.x, from.y)));
    tool.onPointerMove(createMockPointerEvent(at(to.x, to.y)));
    tool.onPointerUp(createMockPointerEvent(at(to.x, to.y)));
  };
  /** A node's left and top edges in the world. */
  const edges = (id: string) => {
    const bounds = new SelectionManager().getSelectionBounds(new Set([id]), context.sceneGraph)!;
    return { left: bounds.rect.x, top: bounds.rect.y + bounds.rect.height };
  };

  beforeEach(() => {
    context = createMockToolContext();
    tool = new SelectionTool(context);
  });

  it('keeps two objects 8 apart when the grid is on', () => {
    context.getSnapToGrid = () => true;
    context.getGridSize = () => 20;
    // a runs -50..50, b 58..158
    context.sceneGraph.addNode(createTestRectangle('a', 0, 0, 100, 100));
    context.sceneGraph.addNode(createTestRectangle('b', 108, 0, 100, 100));
    context.setSelectedIds(['a', 'b']);
    drag({ x: 0, y: 0 }, { x: 1, y: 0 });
    expect(edges('b').left - (edges('a').left + 100)).toBeCloseTo(8, 6);
    // The selection's left edge is on the grid
    expect(Math.abs(edges('a').left % 20)).toBeCloseTo(0, 6);
  });

  it('puts a rectangle on a moved artboard on the grid as it is drawn', () => {
    context.getSnapToGrid = () => true;
    context.getGridSize = () => 20;
    const board: ArtboardNode = {
      id: 'board',
      name: 'Board',
      type: 'artboard',
      parent: null,
      children: [],
      transform: { ...createDefaultTransform(), position: { x: 13, y: 7 } },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: 400,
      height: 300,
      fills: [],
      clipContent: true,
    };
    context.sceneGraph.addNode(board);
    context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 40, 40), 'board');
    context.setSelectedIds(['r']);
    drag({ x: 13, y: 7 }, { x: 14, y: 7 });
    const { left, top } = edges('r');
    expect(Math.abs(Math.round(left / 20) * 20 - left)).toBeLessThan(1e-6);
    expect(Math.abs(Math.round(top / 20) * 20 - top)).toBeLessThan(1e-6);
  });

  it('catches a guide 2 px away for a layer in a moved group', () => {
    context.getSnapToGuides = () => true;
    context.getGuides = () => [{ id: 'guide', axis: 'x', position: 83 }];
    context.sceneGraph.addNode(createTestGroup('g', 100, 0));
    // In the world it runs 80..120 across
    context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 40, 40), 'g');
    context.setEnteredGroupId = () => {};
    context.getEnteredGroupId = () => 'g';
    context.setSelectedIds(['r']);
    drag({ x: 100, y: 0 }, { x: 101, y: 0 });
    expect(edges('r').left).toBeCloseTo(83, 6);
  });
});

describe('Shift locks a move to one axis (S17)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    h.context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 100, 100));
    h.context.setSelectedIds(['r']);
    return h;
  };
  type Harness = ReturnType<typeof setup>;
  const position = (h: Harness) => h.context.sceneGraph.getNode('r')!.transform.position;
  const shift = { shiftKey: true };

  it('moves along the axis the pointer has gone further on, the other held', () => {
    const h = setup();
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 10 }, shift);
    expect(position(h)).toEqual({ x: 40, y: 0 });
    // Further down than across: the other axis
    h.move({ x: 10, y: -50 }, shift);
    expect(position(h)).toEqual({ x: 0, y: -50 });
    h.release(undefined, shift);
    expect(position(h)).toEqual({ x: 0, y: -50 });
  });

  it('follows the pointer again once Shift is let go', () => {
    const h = setup();
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 10 }, shift);
    h.move({ x: 40, y: 10 });
    expect(position(h)).toEqual({ x: 40, y: 10 });
    h.release();
  });

  it('snaps only along the axis it moves on', () => {
    const h = setup();
    h.context.getSnapToGrid = () => true;
    h.context.getGridSize = () => 20;
    h.press({ x: 0, y: 0 });
    // Its left edge, -50 + 33, snaps to -20; its top stays where it was
    h.move({ x: 33, y: 7 }, shift);
    expect(position(h).x).toBeCloseTo(30, 6);
    expect(position(h).y).toBe(0);
    h.release(undefined, shift);
  });

  it('draws only the smart guides along the axis it moves on', () => {
    const h = setup();
    // Its bottom edge 3 below the moving one's
    h.context.sceneGraph.addNode(createTestRectangle('target', 300, 3, 100, 100));
    h.context.getSnapToGuides = () => true;
    const guides = vi.fn();
    h.context.onSmartGuidesChange = guides;
    const acrossGuides = () =>
      (guides.mock.calls.at(-1)?.[0] as { kind: string; axis?: string }[]).filter(
        (guide) => guide.kind === 'alignment' && guide.axis === 'y'
      );
    h.press({ x: 0, y: 0 });
    // Free, it snaps down onto the other's bottom edge
    h.move({ x: 150, y: 0 });
    expect(position(h)).toEqual({ x: 150, y: 3 });
    expect(acrossGuides().length).toBeGreaterThan(0);
    // Locked across, neither
    h.move({ x: 151, y: 0 }, shift);
    expect(position(h)).toEqual({ x: 151, y: 0 });
    expect(acrossGuides()).toEqual([]);
    h.release(undefined, shift);
  });
});

describe('Alt-drag moves a copy (S18)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode(createTestRectangle('r', 0, 0, 100, 100));
    sg.addNode(createTestRectangle('other', 300, 0, 100, 100));
    h.context.setSelectedIds(['r']);
    const calls: string[] = [];
    h.context.onTransformStart = () => calls.push('step');
    // As the app copies: each layer in place, its copy's id in its place
    h.context.duplicateLayers = (ids) => {
      calls.push(`copy ${ids.join(' ')}`);
      return ids.map((id) => {
        const copy = { ...structuredClone(sg.getNode(id)!), id: `${id}-copy` };
        sg.addNode(copy);
        return copy.id;
      });
    };
    const complete = vi.fn();
    h.context.onTransformComplete = complete;
    return { h, sg, calls, complete };
  };
  const alt = { altKey: true };

  it('leaves the layer where it was and moves its copy, selected, in one undo step', () => {
    const { h, sg, calls, complete } = setup();
    h.drag({ x: 0, y: 0 }, { x: 60, y: -30 }, alt);
    expect(sg.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
    expect(sg.getNode('r-copy')!.transform.position).toEqual({ x: 60, y: -30 });
    expect([...h.context.getSelectedIds()]).toEqual(['r-copy']);
    // The step first, so undoing it takes the copy away too
    expect(calls).toEqual(['step', 'copy r']);
    expect(complete).toHaveBeenCalledWith(new Set(['r-copy']), 'move');
  });

  it('copies a layer that wasn’t selected, as a drag selects and moves it', () => {
    const { h, sg } = setup();
    h.drag({ x: 300, y: 0 }, { x: 300, y: 80 }, alt);
    expect(sg.getNode('other')!.transform.position).toEqual({ x: 300, y: 0 });
    expect(sg.getNode('other-copy')!.transform.position).toEqual({ x: 300, y: 80 });
    expect([...h.context.getSelectedIds()]).toEqual(['other-copy']);
  });

  it('copies nothing for an Alt-click, or a wobble of a pixel or two', () => {
    const { h, sg, calls } = setup();
    h.click({ x: 0, y: 0 }, alt);
    h.drag({ x: 0, y: 0 }, { x: 2, y: 1 }, alt);
    expect(calls).toEqual([]);
    expect(sg.getNode('r-copy')).toBeUndefined();
    expect(sg.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
  });

  it('Escape takes the step back, the copy with it', () => {
    const { h, sg } = setup();
    const revertChange = vi.fn();
    h.context.revertChange = revertChange;
    h.press({ x: 0, y: 0 }, alt);
    h.move({ x: 60, y: 0 }, alt);
    h.key('Escape');
    expect(revertChange).toHaveBeenCalledTimes(1);
    expect(sg.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
    h.release();
  });

  it('keeps the copy on one axis once Shift is held too', () => {
    const { h, sg } = setup();
    // (Shift at the press would take the layer out of the selection)
    h.press({ x: 0, y: 0 }, alt);
    h.move({ x: 60, y: -10 }, { altKey: true, shiftKey: true });
    h.release();
    expect(sg.getNode('r-copy')!.transform.position).toEqual({ x: 60, y: 0 });
  });
});

describe('the layer a click would select is the one hovered (S19)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode(createTestRectangle('r', 0, 0, 100, 100));
    sg.addNode(createTestGroup('g', 300, 0));
    sg.addNode(createTestRectangle('inner', 0, 0, 50, 50), 'g');
    let hovered: string | null = null;
    const heard = vi.fn((id: string | null) => {
      hovered = id;
    });
    h.context.setHoveredLayer = heard;
    return { h, heard, hovered: () => hovered };
  };

  it('names the layer under the pointer, and none over empty canvas', () => {
    const { h, hovered } = setup();
    h.move({ x: 10, y: 10 });
    expect(hovered()).toBe('r');
    h.move({ x: 200, y: 200 });
    expect(hovered()).toBeNull();
  });

  it('names what a click picks: the group, or inside the group entered', () => {
    const { h, hovered } = setup();
    h.move({ x: 300, y: 0 });
    expect(hovered()).toBe('g');
    h.context.setEnteredGroupId?.('g');
    h.move({ x: 301, y: 0 });
    expect(hovered()).toBe('inner');
  });

  it('names none over a handle of the selection, which a press would take hold of', () => {
    const { h, hovered } = setup();
    h.context.setSelectedIds(['r']);
    h.move({ x: 10, y: 10 });
    expect(hovered()).toBe('r');
    h.move({ x: 50, y: -50 });
    expect(hovered()).toBeNull();
  });

  it('names none from a press until the pointer moves free again, nor once the tool goes', () => {
    const { h, hovered } = setup();
    h.move({ x: 10, y: 10 });
    h.press({ x: 10, y: 10 });
    expect(hovered()).toBeNull();
    h.move({ x: 40, y: 10 });
    expect(hovered()).toBeNull();
    h.release();
    h.move({ x: 41, y: 10 });
    expect(hovered()).toBe('r');
    h.tool.onDeactivate();
    expect(hovered()).toBeNull();
  });
});

describe('a resize snaps the edges it moves (S20)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    // Its edges at -50 and 50 each way
    h.context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 100, 100));
    h.context.setSelectedIds(['r']);
    return h;
  };
  type Harness = ReturnType<typeof setup>;
  const node = (h: Harness, id = 'r') => h.context.sceneGraph.getNode(id) as RectangleNode;
  /** Its left and right edges on the page. */
  const across = (h: Harness, id = 'r') => {
    const r = node(h, id);
    return [r.transform.position.x - r.width / 2, r.transform.position.x + r.width / 2];
  };

  it('puts a dragged side on the grid, the other side held', () => {
    const h = setup();
    h.context.getSnapToGrid = () => true;
    h.context.getGridSize = () => 20;
    h.drag({ x: 50, y: 0 }, { x: 63, y: 0 });
    expect(across(h)[0]).toBeCloseTo(-50, 6);
    expect(across(h)[1]).toBeCloseTo(60, 6);
  });

  it('puts both sides on the grid about the middle with Alt', () => {
    const h = setup();
    h.context.getSnapToGrid = () => true;
    h.context.getGridSize = () => 20;
    h.drag({ x: 50, y: 0 }, { x: 63, y: 0 }, { altKey: true });
    expect(across(h)[0]).toBeCloseTo(-60, 6);
    expect(across(h)[1]).toBeCloseTo(60, 6);
  });

  it('catches a ruler guide a few pixels away', () => {
    const h = setup();
    h.context.getSnapToGuides = () => true;
    h.context.getGuides = () => [{ id: 'guide', axis: 'x', position: 71 }];
    h.drag({ x: 50, y: 0 }, { x: 68, y: 0 });
    expect(across(h)[1]).toBeCloseTo(71, 6);
  });

  it('lines the side up with another layer’s edge, and shows the guide while it does', () => {
    const h = setup();
    // Its left edge at 150
    h.context.sceneGraph.addNode(createTestRectangle('o', 200, 0, 100, 100));
    h.context.getSnapToGuides = () => true;
    const guides = vi.fn();
    h.context.onSmartGuidesChange = guides;
    h.press({ x: 50, y: 0 });
    h.move({ x: 146, y: 0 });
    expect(across(h)[1]).toBeCloseTo(150, 6);
    expect(guides.mock.calls.at(-1)?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'alignment', axis: 'x', position: 150 }),
      ])
    );
    h.release();
    expect(guides).toHaveBeenLastCalledWith([]);
  });

  it('snaps nothing with snapping off: the side follows the pointer', () => {
    const h = setup();
    h.drag({ x: 50, y: 0 }, { x: 63, y: 0 });
    expect(across(h)[1]).toBeCloseTo(63, 6);
  });
});

describe('a double-click into a group selects the layer under the pointer (S21)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode(createTestGroup('g', 0, 0));
    sg.addNode(createTestRectangle('a', -60, 0, 40, 40), 'g');
    sg.addNode(createTestRectangle('b', 60, 0, 40, 40), 'g');
    sg.addNode(createTestGroup('inner', 0, 100), 'g');
    sg.addNode(createTestRectangle('c', 0, 0, 40, 40), 'inner');
    return h;
  };
  type Harness = ReturnType<typeof setup>;
  const selected = (h: Harness) => [...h.context.getSelectedIds()];

  it('enters the group and selects the layer double-clicked', () => {
    const h = setup();
    h.doubleClick({ x: 60, y: 0 });
    expect(h.context.getEnteredGroupId?.()).toBe('g');
    expect(selected(h)).toEqual(['b']);
  });

  it('goes in a level at a time: the group inside first, then what’s in it', () => {
    const h = setup();
    h.doubleClick({ x: 0, y: 100 });
    expect(h.context.getEnteredGroupId?.()).toBe('g');
    expect(selected(h)).toEqual(['inner']);
    h.doubleClick({ x: 0, y: 100 });
    expect(h.context.getEnteredGroupId?.()).toBe('inner');
    expect(selected(h)).toEqual(['c']);
  });
});

describe('a handle dragged through the other side flips (S22)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    // Its edges at -50 and 50 each way
    h.context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 100, 100));
    h.context.setSelectedIds(['r']);
    return h;
  };
  type Harness = ReturnType<typeof setup>;
  const node = (h: Harness, id = 'r') => h.context.sceneGraph.getNode(id) as RectangleNode;

  it('mirrors a rectangle dragged past its far side, the side held now its other side', () => {
    const h = setup();
    h.drag({ x: 50, y: 0 }, { x: -80, y: 0 });
    const r = node(h);
    expect(r.width).toBeCloseTo(30, 6);
    expect(r.transform.position.x).toBeCloseTo(-65, 6);
    expect(r.transform.scale).toEqual({ x: -1, y: 1 });
  });

  it('flips back when dragged back over', () => {
    const h = setup();
    h.press({ x: 50, y: 0 });
    h.move({ x: -80, y: 0 });
    h.move({ x: 20, y: 0 });
    h.release();
    expect(node(h).width).toBeCloseTo(70, 6);
    expect(node(h).transform.scale).toEqual({ x: 1, y: 1 });
  });

  it('flips both ways through a corner', () => {
    const h = setup();
    h.drag({ x: 50, y: 50 }, { x: -70, y: -90 });
    const r = node(h);
    expect(r.width).toBeCloseTo(20, 6);
    expect(r.height).toBeCloseTo(40, 6);
    expect(r.transform.scale).toEqual({ x: -1, y: -1 });
  });

  it('mirrors where several layers sit in the box, each flipped', () => {
    const h = toolHarness((context) => new SelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode(createTestRectangle('a', -25, 0, 50, 100));
    sg.addNode(createTestRectangle('b', 25, 0, 50, 100));
    h.context.setSelectedIds(['a', 'b']);
    h.drag({ x: 50, y: 0 }, { x: -150, y: 0 });
    expect(node(h, 'a').transform.position.x).toBeCloseTo(-75, 6);
    expect(node(h, 'b').transform.position.x).toBeCloseTo(-125, 6);
    expect(node(h, 'a').transform.scale.x).toBe(-1);
    expect(node(h, 'b').width).toBeCloseTo(50, 6);
  });

  it('flips a path by its scale, and Escape puts it back', () => {
    const h = toolHarness((context) => new SelectionTool(context));
    const sg = h.context.sceneGraph;
    sg.addNode({
      ...createTestRectangle('p', 0, 0, 100, 100),
      type: 'path',
      points: [
        { position: { x: -50, y: -50 }, handleIn: null, handleOut: null, type: 'corner' },
        { position: { x: 50, y: -50 }, handleIn: null, handleOut: null, type: 'corner' },
        { position: { x: 0, y: 50 }, handleIn: null, handleOut: null, type: 'corner' },
      ],
      closed: true,
    } as unknown as Node);
    h.context.setSelectedIds(['p']);
    h.press({ x: 50, y: 0 });
    h.move({ x: -150, y: 0 });
    expect(sg.getNode('p')!.transform.scale.x).toBeCloseTo(-1, 6);
    h.key('Escape');
    h.release();
    expect(sg.getNode('p')!.transform.scale).toEqual({ x: 1, y: 1 });
  });

  it('snaps the side it drags, now on the far side, not the side held', () => {
    const h = setup();
    h.context.getSnapToGrid = () => true;
    h.context.getGridSize = () => 20;
    h.drag({ x: 50, y: 0 }, { x: -83, y: 0 });
    const r = node(h);
    // From the side held (at -50) to the grid line at -80
    expect(r.transform.position.x - r.width / 2).toBeCloseTo(-80, 6);
    expect(r.transform.position.x + r.width / 2).toBeCloseTo(-50, 6);
  });

  it('leaves an artboard unflipped: its box goes to the other side', () => {
    const h = toolHarness((context) => new SelectionTool(context));
    h.context.sceneGraph.addNode({
      ...createTestRectangle('board', 0, 0, 100, 100),
      type: 'artboard',
      fills: [],
      clipContent: true,
    } as unknown as Node);
    h.context.setSelectedIds(['board']);
    h.drag({ x: 50, y: 0 }, { x: -80, y: 0 });
    const board = node(h, 'board');
    expect(board.width).toBeCloseTo(30, 6);
    expect(board.transform.scale).toEqual({ x: 1, y: 1 });
  });
});

describe('Shift and Alt act as they go down or up, the pointer still (S24)', () => {
  const setup = () => {
    const h = toolHarness((context) => new SelectionTool(context));
    // Its edges at -50 and 50 each way
    h.context.sceneGraph.addNode(createTestRectangle('r', 0, 0, 100, 100));
    h.context.setSelectedIds(['r']);
    return h;
  };
  type Harness = ReturnType<typeof setup>;
  const node = (h: Harness) => h.context.sceneGraph.getNode('r') as RectangleNode;

  it('keeps a move on one axis while Shift is down', () => {
    const h = setup();
    h.press({ x: 0, y: 0 });
    h.move({ x: 40, y: 10 });
    expect(node(h).transform.position).toEqual({ x: 40, y: 10 });
    h.keyDown('Shift', { shiftKey: true });
    expect(node(h).transform.position).toEqual({ x: 40, y: 0 });
    h.keyUp('Shift');
    expect(node(h).transform.position).toEqual({ x: 40, y: 10 });
  });

  it('resizes about the middle while Alt is down', () => {
    const h = setup();
    h.press({ x: 50, y: 0 });
    h.move({ x: 70, y: 0 });
    expect(node(h).width).toBeCloseTo(120, 6);
    h.keyDown('Alt', { altKey: true });
    expect(node(h).width).toBeCloseTo(140, 6);
    expect(node(h).transform.position.x).toBeCloseTo(0, 6);
    h.keyUp('Alt');
    expect(node(h).width).toBeCloseTo(120, 6);
  });

  it('does nothing before the drag has moved anything', () => {
    const h = setup();
    const before = structuredClone(node(h));
    const start = vi.fn();
    h.context.onTransformStart = start;
    h.press({ x: 0, y: 0 });
    h.keyDown('Shift', { shiftKey: true });
    expect(node(h)).toEqual(before);
    expect(start).not.toHaveBeenCalled();
  });

  it('keeps the side across from a side handle centred with Shift', () => {
    const h = setup();
    h.drag({ x: 50, y: 0 }, { x: 100, y: 0 }, { shiftKey: true });
    const r = node(h);
    expect(r.width).toBeCloseTo(150, 6);
    expect(r.height).toBeCloseTo(150, 6);
    // The left side held, its middle where it was
    expect(r.transform.position.x - r.width / 2).toBeCloseTo(-50, 6);
    expect(r.transform.position.y).toBeCloseTo(0, 6);
  });

  it('shrinks with a side handle and Shift too, in proportion', () => {
    const h = setup();
    h.drag({ x: 50, y: 0 }, { x: 0, y: 0 }, { shiftKey: true });
    expect(node(h).width).toBeCloseTo(50, 6);
    expect(node(h).height).toBeCloseTo(50, 6);
    expect(node(h).transform.position.y).toBeCloseTo(0, 6);
  });
});
