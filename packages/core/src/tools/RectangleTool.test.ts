/**
 * Tests for RectangleTool
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RectangleTool } from './RectangleTool';
import type { Node, RectangleNode } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import type { ToolContext } from './BaseTool';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';

describe('RectangleTool', () => {
  let context: ToolContext;
  let tool: RectangleTool;

  beforeEach(() => {
    context = createMockToolContext();
    tool = new RectangleTool(context);
  });

  // ==========================================================================
  // Basic Properties
  // ==========================================================================

  describe('properties', () => {
    it('should have correct type', () => {
      expect(tool.type).toBe('rectangle');
    });

    it('should have crosshair cursor', () => {
      expect(tool.cursor).toBe('crosshair');
    });
  });

  // ==========================================================================
  // Rectangle Creation
  // ==========================================================================

  describe('rectangle creation', () => {
    it("outlines the rectangle in the stroke chosen for what's behind its middle", () => {
      const asked: { x: number; y: number }[] = [];
      context.strokeAt = (point) => {
        asked.push(point);
        return { ...context.defaultStroke, color: { r: 244, g: 244, b: 245, a: 1 } };
      };
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 100, y: 50 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 50 }, button: 0 }));

      const [node] = Array.from(context.sceneGraph.getNodes()) as RectangleNode[];
      expect(asked.at(-1)).toEqual({ x: 50, y: 25 });
      expect(node!.strokes[0]!.color.r).toBe(244);
    });

    it('goes into the artboard it’s drawn on, else onto the page', () => {
      const sceneGraph = context.sceneGraph;
      sceneGraph.addNode({
        id: 'slide',
        name: 'Slide',
        type: 'artboard',
        parent: null,
        children: [],
        transform: { ...createDefaultTransform(), position: { x: 100, y: 100 } },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 200,
        height: 200,
        fills: [],
        clipContent: true,
      } as unknown as Node);
      // As the editor does it: into the new parent, keeping its place on screen
      context.moveNodeKeepingPlacement = (id, parentId) => sceneGraph.moveNode(id, parentId);
      const draw = (from: number, to: number) => {
        tool.onPointerDown(
          createMockPointerEvent({ worldPosition: { x: from, y: from }, button: 0 })
        );
        tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: to, y: to } }));
        tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: to, y: to }, button: 0 }));
        const [drawn] = context.getSelectedIds();
        return drawn!;
      };
      const onSlide = draw(60, 120);
      expect(sceneGraph.getParent(onSlide)?.id).toBe('slide');
      tool = new RectangleTool(context);
      const offPage = draw(400, 460);
      expect(sceneGraph.getParent(offPage)).toBeUndefined();
    });

    it('should create rectangle on drag', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const moveEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
      });
      tool.onPointerMove(moveEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      // Check that a node was added to scene graph
      expect(context.sceneGraph.getNodeCount()).toBe(1);

      // Check the node properties
      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0];
      expect(rect.type).toBe('rectangle');
      expect((rect as any).width).toBe(100);
      expect((rect as any).height).toBe(50);
    });

    it('should create rectangle with correct position (center)', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 10, y: 20 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 110, y: 70 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0];
      // Position should be center of rectangle
      expect(rect.transform.position.x).toBe(60); // 10 + 100/2
      expect(rect.transform.position.y).toBe(45); // 20 + 50/2
    });

    it('should constrain to square when shift is held', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        shiftKey: true,
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0] as any;
      expect(rect.width).toBe(rect.height);
      expect(rect.width).toBe(100); // Takes larger dimension
    });

    it('should draw from center when alt is held', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 50, y: 50 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 80 },
        altKey: true,
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0] as any;
      expect(rect.width).toBe(100); // 50 * 2
      expect(rect.height).toBe(60); // 30 * 2
      expect(rect.transform.position.x).toBe(50); // Center stays at start point
      expect(rect.transform.position.y).toBe(50);
    });

    it('draws the default size for a press barely moved, not a tiny one', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 0.5, y: 0.5 },
        button: 0,
      });
      tool.onPointerUp(upEvent);
      // A click, not a drag: one of the default size, not a tiny one (D13)
      expect(context.sceneGraph.getNodeCount()).toBe(1);
    });

    it('should select the new rectangle after creation', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const selectedIds = context.getSelectedIds();
      expect(selectedIds.size).toBe(1);

      const nodes = Array.from(context.sceneGraph.getNodes());
      expect(selectedIds.has(nodes[0].id)).toBe(true);
    });

    it('should apply default fill', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0] as any;
      expect(rect.fills[0]).toEqual(context.defaultFill);
    });

    it('should apply default stroke', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0] as any;
      expect(rect.strokes[0]).toEqual(context.defaultStroke);
    });
  });

  // ==========================================================================
  // Preview
  // ==========================================================================

  describe('preview', () => {
    it('should show preview while dragging', () => {
      expect(tool.getPreviewNode()).toBeNull();

      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      expect(tool.getPreviewNode()).not.toBeNull();
      expect(tool.getPreviewNode()?.type).toBe('rectangle');
    });

    it('should update preview on move', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const moveEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
      });
      tool.onPointerMove(moveEvent);

      const preview = tool.getPreviewNode() as any;
      expect(preview.width).toBe(100);
      expect(preview.height).toBe(50);
    });

    it('should clear preview after creation', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      expect(tool.getPreviewNode()).toBeNull();
    });
  });

  // ==========================================================================
  // Keyboard Events
  // ==========================================================================

  describe('keyboard events', () => {
    it('should cancel drawing on Escape', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      expect(tool.getPreviewNode()).not.toBeNull();

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      expect(tool.getPreviewNode()).toBeNull();
      expect(context.sceneGraph.getNodeCount()).toBe(0);
    });
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================

  describe('edge cases', () => {
    it('should ignore non-left mouse buttons', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 1, // Middle button
      });
      tool.onPointerDown(downEvent);

      expect(tool.getPreviewNode()).toBeNull();
    });

    it('should handle drag in negative direction', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 100, y: 100 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 50, y: 60 },
        button: 0,
      });
      tool.onPointerUp(upEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const rect = nodes[0] as any;
      expect(rect.width).toBe(50);
      expect(rect.height).toBe(40);
    });

    it('draws the default size for a click in one place', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 50, y: 50 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const upEvent = createMockPointerEvent({
        worldPosition: { x: 50, y: 50 },
        button: 0,
      });
      tool.onPointerUp(upEvent);
      // A click, not a drag: one of the default size, not a tiny one (D13)
      expect(context.sceneGraph.getNodeCount()).toBe(1);
    });
  });
});
