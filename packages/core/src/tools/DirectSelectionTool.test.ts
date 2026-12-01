/**
 * Tests for DirectSelectionTool
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DirectSelectionTool } from './DirectSelectionTool';
import type { ToolContext } from './BaseTool';
import type {
  ArtboardNode,
  Node,
  PathNode,
  PathPoint,
  ImageNode,
  RectangleNode,
  EllipseNode,
  PolygonNode,
} from '@quar/types';
import { createMockToolContext, createMockPointerEvent, createTestVideoNode } from '../test/setup';
import { createDefaultTransform } from '../SceneGraph';

// Helper to create a test path node
function createTestPath(
  context: ToolContext,
  points: PathPoint[],
  closed: boolean = false,
  position: { x: number; y: number } = { x: 0, y: 0 }
): PathNode {
  const transform = createDefaultTransform();
  transform.position = position;

  const node: PathNode = {
    id: context.generateId(),
    name: 'Test Path',
    type: 'path',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points,
    closed,
    fills: [],
    strokes: [context.defaultStroke],
  };

  context.sceneGraph.addNode(node);
  return node;
}

// Helper to create a test path node with subpaths (compound path / text-to-path)
function createTestPathWithSubpaths(
  context: ToolContext,
  points: PathPoint[],
  subpaths: PathPoint[][],
  closed: boolean = true,
  position: { x: number; y: number } = { x: 0, y: 0 }
): PathNode {
  const transform = createDefaultTransform();
  transform.position = position;

  const node: PathNode = {
    id: context.generateId(),
    name: 'Test Compound Path',
    type: 'path',
    parent: null,
    children: [],
    transform,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points,
    subpaths,
    closed,
    fills: [],
    strokes: [context.defaultStroke],
  };

  context.sceneGraph.addNode(node);
  return node;
}

// Helper to create a simple path point
function createPoint(
  x: number,
  y: number,
  type: 'corner' | 'smooth' | 'symmetric' = 'corner'
): PathPoint {
  return {
    position: { x, y },
    handleIn: null,
    handleOut: null,
    type,
  };
}

// Helper to create a smooth path point with handles
function createSmoothPoint(
  x: number,
  y: number,
  handleIn: { x: number; y: number } | null,
  handleOut: { x: number; y: number } | null
): PathPoint {
  return {
    position: { x, y },
    handleIn,
    handleOut,
    type: handleIn || handleOut ? 'smooth' : 'corner',
  };
}

describe('DirectSelectionTool', () => {
  let context: ToolContext;
  let tool: DirectSelectionTool;

  beforeEach(() => {
    context = createMockToolContext();
    tool = new DirectSelectionTool(context);
  });

  // ==========================================================================
  // Basic Properties
  // ==========================================================================

  describe('properties', () => {
    it('should have correct type', () => {
      expect(tool.type).toBe('direct-selection');
    });

    it('should have default cursor', () => {
      expect(tool.cursor).toBe('default');
    });

    it('should start with no selected points', () => {
      expect(tool.getSelectedPoints()).toEqual([]);
    });
  });

  // ==========================================================================
  // Point Selection
  // ==========================================================================

  describe('point selection', () => {
    it('should select point on click', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Click on first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].nodeId).toBe(path.id);
      expect(selected[0].pointIndex).toBe(0);
    });

    it('should clear selection when clicking empty space', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getSelectedPoints().length).toBe(1);

      // Click on empty space
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 500, y: 500 } }));

      expect(tool.getSelectedPoints().length).toBe(0);
    });

    it('should clear node selection when clicking empty space', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select first point (this also selects the node)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(context.getSelectedIds().has(path.id)).toBe(true);

      // Click on empty space
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 500, y: 500 } }));

      expect(context.getSelectedIds().size).toBe(0);
    });

    it('should add to selection with shift+click', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+click second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, shiftKey: true }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(2);
    });

    it('should toggle selection with shift+click on selected point', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+click first point again to deselect
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, shiftKey: true }));

      expect(tool.getSelectedPoints().length).toBe(0);
    });

    it('supports Ctrl/Cmd additive point selection like the Selection tool', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0, metaKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, metaKey: true }));

      expect(tool.getSelectedPoints()).toEqual([
        { nodeId: path.id, pointIndex: 0 },
        { nodeId: path.id, pointIndex: 1 },
      ]);
    });

    it('Ctrl+click on a picked point takes it out, and starts no drag', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0, ctrlKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, ctrlKey: true }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0, ctrlKey: true })
      );
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: { x: 30, y: 30 }, ctrlKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 30, y: 30 }, ctrlKey: true }));

      expect(tool.getSelectedPoints()).toEqual([{ nodeId: path.id, pointIndex: 1 }]);
      const points = (context.sceneGraph.getNode(path.id) as PathNode).points;
      expect(points.map((point) => point.position)).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ]);
    });

    it('should replace selection when clicking different point without shift', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Click second point without shift
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].pointIndex).toBe(1);
    });

    it('should ignore non-left mouse buttons', () => {
      createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Right click on point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 2,
        })
      );

      expect(tool.getSelectedPoints().length).toBe(0);
    });
  });

  // ==========================================================================
  // Point Movement
  // ==========================================================================

  describe('point movement', () => {
    it('should move selected point on drag', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select and drag first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      // Check that point was moved
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].position.x).toBe(50);
      expect(updatedNode.points[0].position.y).toBe(50);
    });

    it('should move multiple selected points together', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+select second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, shiftKey: true }));

      expect(tool.getSelectedPoints().length).toBe(2);

      // Drag from first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 20, y: 20 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 20, y: 20 },
        })
      );

      // Both points should have moved by the same delta
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].position.x).toBe(20);
      expect(updatedNode.points[0].position.y).toBe(20);
      expect(updatedNode.points[1].position.x).toBe(120);
      expect(updatedNode.points[1].position.y).toBe(20);
    });

    it('should not move unselected points', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select and drag first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      // Third point should not have moved
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[2].position.x).toBe(100);
      expect(updatedNode.points[2].position.y).toBe(100);
    });
  });

  // ==========================================================================
  // Handle Manipulation
  // ==========================================================================

  describe('handle manipulation', () => {
    it('should drag handle-out to adjust curve', () => {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -20, y: 0 }, { x: 20, y: 0 }),
        createPoint(100, 0),
      ]);

      // First select the point to make handles visible
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getSelectedPoints().length).toBe(1);

      // Now drag the handle-out (at position 20, 0)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 20, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 30, y: 10 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 30, y: 10 },
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].handleOut).not.toBeNull();
      expect(updatedNode.points[0].handleOut?.x).toBe(30);
      expect(updatedNode.points[0].handleOut?.y).toBe(10);
    });

    it('should update opposite handle for smooth points', () => {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -20, y: 0 }, { x: 20, y: 0 }),
        createPoint(100, 0),
      ]);

      // Select the point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Drag handle-out upward
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 20, y: 0 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 30 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 30 },
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      // Handle-in should be opposite direction
      expect(updatedNode.points[0].handleIn).not.toBeNull();
      // Check that it's pointing in opposite direction (normalized)
      const handleIn = updatedNode.points[0].handleIn!;
      const handleOut = updatedNode.points[0].handleOut!;
      // Dot product of opposite directions should be negative
      const dot = handleIn.x * handleOut.x + handleIn.y * handleOut.y;
      expect(dot).toBeLessThan(0);
    });
  });

  // ==========================================================================
  // Point Deletion
  // ==========================================================================

  describe('point deletion', () => {
    it('should delete selected points on Delete key', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      // Delete it
      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points.length).toBe(2);
      expect(updatedNode.points[1].position.x).toBe(100);
      expect(updatedNode.points[1].position.y).toBe(100);
    });

    it('should delete multiple selected points', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
        createPoint(0, 100),
      ]);

      // Select first and third points
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 100, y: 100 }, shiftKey: true })
      );

      expect(tool.getSelectedPoints().length).toBe(2);

      // Delete them
      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points.length).toBe(2);
    });

    it('should remove path when less than 2 points remain', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select both points
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, shiftKey: true }));

      // Delete them
      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      // Path should be removed
      expect(context.sceneGraph.getNode(path.id)).toBeUndefined();
    });

    it('should handle Backspace same as Delete', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select and delete second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      tool.onKeyDown({ key: 'Backspace' } as KeyboardEvent);

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points.length).toBe(2);
    });

    it('should clear selection after delete', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      // Delete it
      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      expect(tool.getSelectedPoints().length).toBe(0);
    });
  });

  // ==========================================================================
  // Add Point to Segment
  // ==========================================================================

  describe('add point to segment', () => {
    it('should add point on double-click on segment', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      const midPoint = { x: 50, y: 0 };

      // First click
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: midPoint }));

      // Second click (double-click) - need to simulate time passage
      // The tool checks time, so we'll just call onPointerDown again
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points.length).toBe(3);
    });

    it.each(['ctrlKey', 'metaKey'] as const)(
      'a double-click on a segment with %s held adds no point',
      (modifier) => {
        const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
        const midPoint = { x: 50, y: 0 };
        tool.onPointerDown(createMockPointerEvent({ worldPosition: midPoint, button: 0 }));
        tool.onPointerUp(createMockPointerEvent({ worldPosition: midPoint }));
        tool.onPointerDown(
          createMockPointerEvent({ worldPosition: midPoint, button: 0, [modifier]: true })
        );
        tool.onPointerUp(createMockPointerEvent({ worldPosition: midPoint, [modifier]: true }));

        expect((context.sceneGraph.getNode(path.id) as PathNode).points.length).toBe(2);
      }
    );

    it('should select newly added point', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      const midPoint = { x: 50, y: 0 };

      // Double-click to add point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: midPoint }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].pointIndex).toBe(1); // New point inserted at index 1
    });

    it('adds a point on a curve, away from its chord, without changing its shape', () => {
      // An arch from (0,0) to (100,0) that peaks at y=37.5, far from the chord
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, null, { x: 0, y: 50 }),
        createSmoothPoint(100, 0, { x: 0, y: 50 }, null),
      ]);
      const top = { x: 50, y: 37.5 };

      tool.onPointerDown(createMockPointerEvent({ worldPosition: top, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: top }));
      tool.onPointerDown(createMockPointerEvent({ worldPosition: top, button: 0 }));

      const [a, added, b] = (context.sceneGraph.getNode(path.id) as PathNode).points;
      expect(added!.position.x).toBeCloseTo(50);
      expect(added!.position.y).toBeCloseTo(37.5);
      // The halves keep the arch: shorter outer handles, a level handle pair on top
      expect(a!.handleOut!.y).toBeCloseTo(25);
      expect(b!.handleIn!.y).toBeCloseTo(25);
      expect(added!.handleIn!.y).toBeCloseTo(0);
      expect(added!.handleIn!.x).toBeCloseTo(-25);
      expect(added!.handleOut!.x).toBeCloseTo(25);
    });

    it('reports the points it adds and deletes, with the path as it was', () => {
      const onPathPointsChange = vi.fn();
      context.onPathPointsChange = onPathPointsChange;
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const mid = { x: 25, y: 0 };

      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: mid }));
      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));

      expect(onPathPointsChange).toHaveBeenLastCalledWith(
        path.id,
        expect.objectContaining({ points: [createPoint(0, 0), createPoint(100, 0)] }),
        { kind: 'insert', segmentIndex: 0, t: expect.any(Number) as number }
      );
      // Under the pointer
      const added = (context.sceneGraph.getNode(path.id) as PathNode).points[1]!;
      expect(added.position.x).toBeCloseTo(25);

      // The new point is selected: delete it
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }));
      expect(onPathPointsChange).toHaveBeenLastCalledWith(
        path.id,
        expect.objectContaining({ points: expect.arrayContaining([]) as unknown }),
        { kind: 'delete', indices: [1] }
      );
    });

    // X1-2: Y-coordinate interpolation fix
    it('should interpolate Y coordinate correctly for non-horizontal segments', () => {
      // Create a vertical segment from (0,0) to (0,100)
      const path = createTestPath(context, [createPoint(0, 0), createPoint(0, 100)]);

      // Double-click roughly at midpoint of the vertical segment
      const midPoint = { x: 0, y: 50 };

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: midPoint }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: midPoint,
          button: 0,
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      if (updatedNode.points.length === 3) {
        // The added point's Y should be between 0 and 100 (interpolated)
        const addedY = updatedNode.points[1].position.y;
        expect(addedY).toBeGreaterThanOrEqual(0);
        expect(addedY).toBeLessThanOrEqual(100);
      }
    });
  });

  // ==========================================================================
  // Alt-Click Point Type Conversion
  // ==========================================================================

  describe('alt-click point type conversion', () => {
    it('should convert corner point to smooth on alt+click', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Alt+click on middle point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[1].type).toBe('smooth');
      expect(updatedNode.points[1].handleIn).not.toBeNull();
      expect(updatedNode.points[1].handleOut).not.toBeNull();
    });

    it('should convert smooth point to corner on alt+click', () => {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -20, y: 0 }, { x: 20, y: 0 }),
        createPoint(100, 0),
      ]);

      // Alt+click on smooth point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].type).toBe('corner');
      expect(updatedNode.points[0].handleIn).toBeNull();
      expect(updatedNode.points[0].handleOut).toBeNull();
    });

    it('should select the converted point', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Alt+click to convert point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].nodeId).toBe(path.id);
      expect(selected[0].pointIndex).toBe(0);
    });

    it('should not start dragging when alt+clicking to convert', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Alt+click on point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      // Move mouse
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
        })
      );

      // Point should not have moved
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].position.x).toBe(0);
      expect(updatedNode.points[0].position.y).toBe(0);
    });

    it('should calculate handles based on neighbors when converting to smooth', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(50, 50),
        createPoint(100, 0),
      ]);

      // Alt+click on middle point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 50 },
          button: 0,
          altKey: true,
        })
      );

      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      const handleOut = updatedNode.points[1].handleOut!;
      const handleIn = updatedNode.points[1].handleIn!;

      // Handles should be opposite (collinear)
      expect(handleOut.x).toBe(-handleIn.x);
      expect(handleOut.y).toBe(-handleIn.y);
    });

    it('should do nothing when alt+clicking on empty space', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Alt+click on empty space
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
          button: 0,
          altKey: true,
        })
      );

      // Points should be unchanged
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].type).toBe('corner');
      expect(updatedNode.points[1].type).toBe('corner');
    });
  });

  // ==========================================================================
  // Keyboard Events
  // ==========================================================================

  describe('keyboard events', () => {
    it('should clear selection on Escape', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select a point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getSelectedPoints().length).toBe(1);

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      expect(tool.getSelectedPoints().length).toBe(0);
    });

    it('puts a dragged point back on Escape mid-drag, keeping it picked', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const onTransformComplete = vi.fn();
      context.onTransformComplete = onTransformComplete;

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 40, y: 30 } }));
      expect(context.sceneGraph.getNode<PathNode>(path.id)!.points[0]!.position).toEqual({
        x: 40,
        y: 30,
      });

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);
      // Further moves and the release change nothing
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 60, y: 60 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 60, y: 60 } }));

      const node = context.sceneGraph.getNode<PathNode>(path.id)!;
      expect(node.points[0]!.position).toEqual({ x: 0, y: 0 });
      expect(node.points[1]!.position).toEqual({ x: 100, y: 0 });
      expect(onTransformComplete).not.toHaveBeenCalled();
      expect(tool.getSelectedPoints()).toEqual([{ nodeId: path.id, pointIndex: 0 }]);
    });

    it('puts a dragged handle (and its mirrored partner) back on Escape mid-drag', () => {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -20, y: 0 }, { x: 20, y: 0 }),
        createPoint(100, 0),
      ]);
      const onTransformComplete = vi.fn();
      context.onTransformComplete = onTransformComplete;

      // Pick the point, then drag its out-handle
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 20, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 0, y: 30 } }));
      expect(context.sceneGraph.getNode<PathNode>(path.id)!.points[0]!.handleOut).toEqual({
        x: 0,
        y: 30,
      });

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 30 } }));

      const point = context.sceneGraph.getNode<PathNode>(path.id)!.points[0]!;
      expect(point.handleOut).toEqual({ x: 20, y: 0 });
      expect(point.handleIn).toEqual({ x: -20, y: 0 });
      expect(onTransformComplete).not.toHaveBeenCalled();
      expect(tool.getSelectedPoints()).toHaveLength(1);
    });

    it('puts a bent segment back on Escape mid-drag', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const onTransformComplete = vi.fn();
      context.onTransformComplete = onTransformComplete;

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 50, y: 40 } }));
      expect(context.sceneGraph.getNode<PathNode>(path.id)!.points[0]!.handleOut).not.toBeNull();

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 40 } }));

      const node = context.sceneGraph.getNode<PathNode>(path.id)!;
      expect(node.points[0]!.handleOut).toBeNull();
      expect(node.points[1]!.handleIn).toBeNull();
      expect(onTransformComplete).not.toHaveBeenCalled();
    });

    it('should select all points with Ctrl+A when path is selected', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(100, 100),
      ]);

      // Select the node first
      context.setSelectedIds([path.id]);

      tool.onKeyDown({
        key: 'a',
        ctrlKey: true,
        preventDefault: () => {},
      } as unknown as KeyboardEvent);

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(3);
    });
  });

  // ==========================================================================
  // Cursor Feedback
  // ==========================================================================

  describe('cursor feedback', () => {
    it('should show move cursor when hovering over point', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Hover over first point
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
        })
      );

      expect(tool.getCursor()).toBe('move');
    });

    it('should show default cursor when not hovering over anything', () => {
      createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Hover over empty space
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 500, y: 500 },
        })
      );

      expect(tool.getCursor()).toBe('default');
    });

    it('should show crosshair cursor when hovering over handle', () => {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -20, y: 0 }, { x: 20, y: 0 }),
        createPoint(100, 0),
      ]);

      // First select the point to make handles visible
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Hover over handle
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 20, y: 0 },
        })
      );

      expect(tool.getCursor()).toBe('crosshair');
    });
  });

  // ==========================================================================
  // Lifecycle
  // ==========================================================================

  describe('lifecycle', () => {
    it('should clear selection on deactivate', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      // Select a point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getSelectedPoints().length).toBe(1);

      tool.onDeactivate?.();

      expect(tool.getSelectedPoints().length).toBe(0);
    });
  });

  // ==========================================================================
  // Multiple Paths
  // ==========================================================================

  describe('multiple paths', () => {
    it('should select points from different paths', () => {
      const path1 = createTestPath(context, [createPoint(0, 0), createPoint(50, 0)]);

      const path2 = createTestPath(context, [createPoint(100, 100), createPoint(150, 100)], false, {
        x: 0,
        y: 0,
      });

      // Select point from first path
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+select point from second path
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
          shiftKey: true,
        })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 100, y: 100 }, shiftKey: true })
      );

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(2);
      expect(selected[0].nodeId).toBe(path1.id);
      expect(selected[1].nodeId).toBe(path2.id);
    });
  });

  // ==========================================================================
  // Path with Transform Position
  // ==========================================================================

  describe('path with transform position', () => {
    it('should correctly hit test points with path position offset', () => {
      const path = createTestPath(
        context,
        [
          createPoint(0, 0), // Local position
          createPoint(50, 0),
        ],
        false,
        { x: 100, y: 100 }
      ); // Path position offset

      // Click at world position (100, 100) which is local (0, 0)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].pointIndex).toBe(0);
    });

    it('should correctly move points with path position offset', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(50, 0)], false, {
        x: 100,
        y: 100,
      });

      // Select and drag first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
        })
      );

      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 120, y: 120 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 120, y: 120 },
        })
      );

      // Point's local position should have moved by delta
      const updatedNode = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updatedNode.points[0].position.x).toBe(20);
      expect(updatedNode.points[0].position.y).toBe(20);
    });
  });

  // ==========================================================================
  // Multi-Subpath (Compound Path) Support
  // ==========================================================================

  describe('multi-subpath support', () => {
    // Compound path layout:
    //   Main contour (indices 0-2): triangle at (0,0), (100,0), (50,100)
    //   Subpath 1 (indices 3-5): triangle at (200,0), (300,0), (250,100)

    function createCompoundPath(ctx: ToolContext) {
      return createTestPathWithSubpaths(
        ctx,
        [createPoint(0, 0), createPoint(100, 0), createPoint(50, 100)],
        [[createPoint(200, 0), createPoint(300, 0), createPoint(250, 100)]],
        true
      );
    }

    // --- Point Selection ---

    it('should select a point in a subpath by flat index', () => {
      const path = createCompoundPath(context);

      // Click on first point of subpath (200, 0) → flat index 3
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 0 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].nodeId).toBe(path.id);
      expect(selected[0].pointIndex).toBe(3);
    });

    it('should select a point in the main contour of a compound path', () => {
      const path = createCompoundPath(context);

      // Click on second point of main contour (100, 0) → flat index 1
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].pointIndex).toBe(1);
    });

    it('should shift+click to select points across different contours', () => {
      const path = createCompoundPath(context);

      // Select point in main contour
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+select point in subpath
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 300, y: 0 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 300, y: 0 }, shiftKey: true }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(2);
      expect(selected[0].pointIndex).toBe(0); // main contour
      expect(selected[1].pointIndex).toBe(4); // subpath
    });

    // --- Select All ---

    it('should select all points including subpaths with Ctrl+A', () => {
      const path = createCompoundPath(context);
      context.setSelectedIds([path.id]);

      tool.onKeyDown({
        key: 'a',
        ctrlKey: true,
        preventDefault: () => {},
      } as unknown as KeyboardEvent);

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(6); // 3 main + 3 subpath
    });

    // --- Point Movement ---

    it('should move a point in a subpath', () => {
      const path = createCompoundPath(context);

      // Select subpath point at (200, 0) → flat index 3
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0 }));

      // Drag to new position
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 220, y: 20 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 220, y: 20 } }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour should be unchanged
      expect(updated.points[0].position).toEqual({ x: 0, y: 0 });
      expect(updated.points[1].position).toEqual({ x: 100, y: 0 });
      expect(updated.points[2].position).toEqual({ x: 50, y: 100 });
      // Subpath point should be moved
      expect(updated.subpaths).toBeDefined();
      expect(updated.subpaths![0][0].position.x).toBe(220);
      expect(updated.subpaths![0][0].position.y).toBe(20);
      // Other subpath points unchanged
      expect(updated.subpaths![0][1].position).toEqual({ x: 300, y: 0 });
      expect(updated.subpaths![0][2].position).toEqual({ x: 250, y: 100 });
    });

    it('should move points across contours together', () => {
      const path = createCompoundPath(context);

      // Select main point (0, 0)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+select subpath point (200, 0)
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, shiftKey: true }));

      expect(tool.getSelectedPoints().length).toBe(2);

      // Drag from first selected point
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 10, y: 10 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 10, y: 10 } }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updated.points[0].position).toEqual({ x: 10, y: 10 });
      expect(updated.subpaths![0][0].position).toEqual({ x: 210, y: 10 });
    });

    // --- Point Deletion ---

    it('should delete a point from a subpath', () => {
      const path = createCompoundPath(context);

      // Select first subpath point (200, 0) → flat index 3
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 0 } }));

      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour unchanged
      expect(updated.points.length).toBe(3);
      // Subpath lost one point
      expect(updated.subpaths).toBeDefined();
      expect(updated.subpaths![0].length).toBe(2);
      expect(updated.subpaths![0][0].position).toEqual({ x: 300, y: 0 });
      expect(updated.subpaths![0][1].position).toEqual({ x: 250, y: 100 });
    });

    it('should remove an entire subpath contour when all its points are deleted', () => {
      const path = createCompoundPath(context);

      // Select all three subpath points via shift+click
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 300, y: 0 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 300, y: 0 }, shiftKey: true }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 250, y: 100 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 250, y: 100 }, shiftKey: true })
      );

      expect(tool.getSelectedPoints().length).toBe(3);

      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour unchanged
      expect(updated.points.length).toBe(3);
      // Subpaths should be gone
      expect(updated.subpaths).toBeUndefined();
    });

    it('should delete points from both contours simultaneously', () => {
      const path = createCompoundPath(context);

      // Select one main point and one subpath point
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: 100 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 100 } }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 250, y: 100 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 250, y: 100 }, shiftKey: true })
      );

      expect(tool.getSelectedPoints().length).toBe(2);

      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updated.points.length).toBe(2); // main lost 1
      expect(updated.subpaths).toBeDefined();
      expect(updated.subpaths![0].length).toBe(2); // subpath lost 1
    });

    it('should remove entire node when total remaining points < 2', () => {
      // Small compound path: 1 main + 1 subpath point (2 total)
      const path = createTestPathWithSubpaths(
        context,
        [createPoint(0, 0)],
        [[createPoint(100, 0)]],
        false
      );

      // Select both
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, shiftKey: true }));

      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      expect(context.sceneGraph.getNode(path.id)).toBeUndefined();
    });

    // --- Handle Manipulation ---

    it('should drag a handle on a subpath point', () => {
      const path = createTestPathWithSubpaths(
        context,
        [createPoint(0, 0), createPoint(100, 0)],
        [[createSmoothPoint(200, 0, { x: -20, y: 0 }, { x: 20, y: 0 }), createPoint(300, 0)]],
        false
      );

      // Select the subpath smooth point at (200, 0) → flat index 2
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 0 } }));

      expect(tool.getSelectedPoints().length).toBe(1);
      expect(tool.getSelectedPoints()[0].pointIndex).toBe(2);

      // Now drag handle-out at (220, 0)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 220, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 230, y: 15 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 230, y: 15 } }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour unchanged
      expect(updated.points[0].position).toEqual({ x: 0, y: 0 });
      expect(updated.points[1].position).toEqual({ x: 100, y: 0 });
      // Subpath handle should be updated
      expect(updated.subpaths![0][0].handleOut).not.toBeNull();
      expect(updated.subpaths![0][0].handleOut!.x).toBe(30);
      expect(updated.subpaths![0][0].handleOut!.y).toBe(15);
    });

    // --- Alt-Click Point Type Conversion ---

    it('should convert point type in subpath with correct contour-local neighbors', () => {
      const path = createCompoundPath(context);

      // Alt+click on middle subpath point at (300, 0) → flat index 4
      // Its contour neighbors are (200,0) at index 3 and (250,100) at index 5
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 300, y: 0 }, button: 0, altKey: true })
      );

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      const convertedPoint = updated.subpaths![0][1]; // second point in subpath
      expect(convertedPoint.type).toBe('smooth');
      expect(convertedPoint.handleIn).not.toBeNull();
      expect(convertedPoint.handleOut).not.toBeNull();

      // Main contour should be untouched
      expect(updated.points[0].type).toBe('corner');
      expect(updated.points[1].type).toBe('corner');
      expect(updated.points[2].type).toBe('corner');
    });

    it('should wrap neighbors within contour for closed compound path', () => {
      const path = createCompoundPath(context);

      // Alt+click on first subpath point (200, 0) → flat index 3
      // For a closed contour, prev neighbor should be last subpath point (250,100),
      // NOT the last point of the main contour (50,100)
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 200, y: 0 }, button: 0, altKey: true })
      );

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      const converted = updated.subpaths![0][0];
      expect(converted.type).toBe('smooth');

      // Handles should be based on neighbors (250,100) and (300,0), not (50,100)
      // Just verify handles exist and are non-zero — exact values depend on convertPointTypeUtil
      expect(converted.handleIn).not.toBeNull();
      expect(converted.handleOut).not.toBeNull();
    });

    // --- Add Point to Segment ---

    it('should add a point to a segment within a subpath', () => {
      const path = createCompoundPath(context);

      // The segment from (200,0) to (300,0) is on the subpath (flat indices 3→4)
      // Double-click at midpoint (250, 0)
      const mid = { x: 250, y: 0 };
      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: mid }));

      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour should be unchanged
      expect(updated.points.length).toBe(3);
      // Subpath should have gained one point
      expect(updated.subpaths).toBeDefined();
      expect(updated.subpaths![0].length).toBe(4);
    });

    it('should add a point to a segment within the main contour of a compound path', () => {
      const path = createCompoundPath(context);

      // The segment from (0,0) to (100,0) is on the main contour (flat indices 0→1)
      // Double-click at midpoint (50, 0)
      const mid = { x: 50, y: 0 };
      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: mid }));

      tool.onPointerDown(createMockPointerEvent({ worldPosition: mid, button: 0 }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main contour should have gained one point
      expect(updated.points.length).toBe(4);
      // Subpath should be unchanged
      expect(updated.subpaths).toBeDefined();
      expect(updated.subpaths![0].length).toBe(3);
    });

    // --- Closing Segment Stays Within Contour ---

    it('should not hit test a segment crossing from main contour to subpath', () => {
      // Compound path: main has (0,0)→(100,0), subpath has (200,0)→(300,0)
      // There should be no segment between (100,0) and (200,0) — the closing segment
      // of the main contour wraps from (50,100) back to (0,0), not to (200,0)
      const path = createCompoundPath(context);

      // Try to double-click at (150, 0) — between last main and first subpath point
      // This should NOT add a point because there's no segment there
      const pos = { x: 150, y: 0 };
      tool.onPointerDown(createMockPointerEvent({ worldPosition: pos, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: pos }));
      tool.onPointerDown(createMockPointerEvent({ worldPosition: pos, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: pos }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // No point should have been added
      expect(updated.points.length).toBe(3);
      expect(updated.subpaths![0].length).toBe(3);
    });

    // --- Cursor Feedback ---

    it('should show move cursor when hovering over a subpath point', () => {
      createCompoundPath(context);

      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 250, y: 100 } }));

      expect(tool.getCursor()).toBe('move');
    });

    // --- Multiple Subpaths ---

    it('should handle paths with multiple subpaths', () => {
      const path = createTestPathWithSubpaths(
        context,
        [createPoint(0, 0), createPoint(100, 0)],
        [
          [createPoint(200, 0), createPoint(300, 0)],
          [createPoint(400, 0), createPoint(500, 0)],
        ],
        false
      );

      context.setSelectedIds([path.id]);

      tool.onKeyDown({
        key: 'a',
        ctrlKey: true,
        preventDefault: () => {},
      } as unknown as KeyboardEvent);

      // 2 main + 2 subpath1 + 2 subpath2 = 6
      expect(tool.getSelectedPoints().length).toBe(6);
    });

    it('should move a point in the second subpath correctly', () => {
      const path = createTestPathWithSubpaths(
        context,
        [createPoint(0, 0), createPoint(100, 0)],
        [
          [createPoint(200, 0), createPoint(300, 0)],
          [createPoint(400, 0), createPoint(500, 0)],
        ],
        false
      );

      // Click on (400, 0) → flat index 4 (2 main + 2 subpath1 + 0)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 400, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 410, y: 10 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 410, y: 10 } }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      // Main and first subpath unchanged
      expect(updated.points[0].position).toEqual({ x: 0, y: 0 });
      expect(updated.subpaths![0][0].position).toEqual({ x: 200, y: 0 });
      // Second subpath point moved
      expect(updated.subpaths![1][0].position).toEqual({ x: 410, y: 10 });
      expect(updated.subpaths![1][1].position).toEqual({ x: 500, y: 0 });
    });

    // --- No Subpaths Backward Compatibility ---

    it('should call onTransformComplete with vertex-move after point drag', () => {
      const completeCalls: Array<{ nodeIds: Set<string>; type: string }> = [];
      context.onTransformComplete = (nodeIds, type) => {
        completeCalls.push({ nodeIds, type });
      };

      const path = createTestPath(
        context,
        [createPoint(0, 0), createPoint(100, 0), createPoint(50, 100)],
        true
      );

      context.setSelectedIds([path.id]);

      // Select a point
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Drag the selected point
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 10, y: 10 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 10, y: 10 } }));

      expect(completeCalls.length).toBe(1);
      expect(completeCalls[0].type).toBe('vertex-move');
      expect(completeCalls[0].nodeIds.has(path.id)).toBe(true);

      // Clean up
      delete context.onTransformComplete;
    });

    it('should behave identically for paths without subpaths', () => {
      const path = createTestPath(
        context,
        [createPoint(0, 0), createPoint(100, 0), createPoint(50, 100)],
        true
      );

      context.setSelectedIds([path.id]);

      tool.onKeyDown({
        key: 'a',
        ctrlKey: true,
        preventDefault: () => {},
      } as unknown as KeyboardEvent);

      expect(tool.getSelectedPoints().length).toBe(3);

      // Move first point
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 5, y: 5 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 5, y: 5 } }));

      const updated = context.sceneGraph.getNode(path.id) as PathNode;
      expect(updated.points[0].position).toEqual({ x: 5, y: 5 });
      expect(updated.subpaths).toBeUndefined();
    });
  });

  // ==========================================================================
  // Image Vertex Editing
  // ==========================================================================

  describe('image vertex editing', () => {
    // Helper to create a test image node
    function createTestImage(
      ctx: ToolContext,
      width: number = 100,
      height: number = 100,
      position: { x: number; y: number } = { x: 0, y: 0 },
      vertexOffsets?: [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ]
    ): ImageNode {
      const transform = createDefaultTransform();
      transform.position = position;

      const node: ImageNode = {
        id: ctx.generateId(),
        name: 'Test Image',
        type: 'image',
        parent: null,
        children: [],
        transform,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        src: 'data:image/png;base64,test',
        width,
        height,
        naturalWidth: width,
        naturalHeight: height,
        cornerRadius: [0, 0, 0, 0],
        vertexOffsets,
      };

      ctx.sceneGraph.addNode(node);
      return node;
    }

    it('should select an image vertex on click', () => {
      // Image at (0,0) with anchor (0.5,0.5), so BL corner = (-50, -50)
      const img = createTestImage(context, 100, 100);

      // Click on bottom-left corner
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -50, y: -50 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].nodeId).toBe(img.id);
      expect(selected[0].pointIndex).toBe(0); // BL = index 0
    });

    it('should select different image corners', () => {
      const img = createTestImage(context, 100, 100);

      // Click on bottom-right corner (50, -50)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: -50 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: -50 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].pointIndex).toBe(1); // BR = index 1
    });

    it('offers no corners to pull on a video layer: videos aren’t distorted', () => {
      context.sceneGraph.addNode(createTestVideoNode('video', 0, 0, 100, 100));

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));

      expect(tool.getSelectedPoints()).toEqual([]);
      expect(context.sceneGraph.getNode('video')).not.toHaveProperty('vertexOffsets');
    });

    it('should drag an image vertex and update vertexOffsets', () => {
      const img = createTestImage(context, 100, 100);

      // Select BL corner at (-50, -50)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));

      // Drag to new position
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));

      const updated = context.sceneGraph.getNode(img.id) as ImageNode;
      expect(updated.vertexOffsets).toBeDefined();
      // BL offset should be (10, 10) from base (-50, -50)
      expect(updated.vertexOffsets![0].x).toBeCloseTo(10);
      expect(updated.vertexOffsets![0].y).toBeCloseTo(10);
      // Other corners should be zero
      expect(updated.vertexOffsets![1].x).toBeCloseTo(0);
      expect(updated.vertexOffsets![1].y).toBeCloseTo(0);
      expect(updated.vertexOffsets![2].x).toBeCloseTo(0);
      expect(updated.vertexOffsets![2].y).toBeCloseTo(0);
      expect(updated.vertexOffsets![3].x).toBeCloseTo(0);
      expect(updated.vertexOffsets![3].y).toBeCloseTo(0);
    });

    it('should preserve existing vertexOffsets when dragging', () => {
      const img = createTestImage(context, 100, 100, { x: 0, y: 0 }, [
        { x: 5, y: 5 }, // BL
        { x: -5, y: 0 }, // BR
        { x: 0, y: -5 }, // TL
        { x: 10, y: 10 }, // TR
      ]);

      // The TR corner base position is (50, 50), with offset (10,10) = (60, 60)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 60, y: 60 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 65, y: 65 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 65, y: 65 } }));

      const updated = context.sceneGraph.getNode(img.id) as ImageNode;
      expect(updated.vertexOffsets).toBeDefined();
      // TR offset should be (15, 15) — base is (50,50), new absolute is (65,65)
      expect(updated.vertexOffsets![3].x).toBeCloseTo(15);
      expect(updated.vertexOffsets![3].y).toBeCloseTo(15);
      // Other offsets should remain unchanged
      expect(updated.vertexOffsets![0].x).toBeCloseTo(5);
      expect(updated.vertexOffsets![0].y).toBeCloseTo(5);
    });

    it('should shift+click to select multiple image vertices', () => {
      const img = createTestImage(context, 100, 100);

      // Select BL corner
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -50, y: -50 } }));

      // Shift+select TR corner (50, 50)
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 50, y: 50 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 50 }, shiftKey: true }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(2);
      expect(selected[0].pointIndex).toBe(0); // BL
      expect(selected[1].pointIndex).toBe(3); // TR
    });

    it('should show move cursor when hovering over image vertex', () => {
      createTestImage(context, 100, 100);

      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: -50, y: -50 } }));

      expect(tool.getCursor()).toBe('move');
    });

    it('should fire onTransformComplete with vertex-move after image drag', () => {
      const completeCalls: Array<{ nodeIds: Set<string>; type: string }> = [];
      context.onTransformComplete = (nodeIds, type) => {
        completeCalls.push({ nodeIds, type });
      };

      const img = createTestImage(context, 100, 100);
      context.setSelectedIds([img.id]);

      // Select BL corner
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -50, y: -50 } }));

      // Drag the selected vertex
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -50, y: -50 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: -40, y: -40 } }));

      expect(completeCalls.length).toBe(1);
      expect(completeCalls[0].type).toBe('vertex-move');
      expect(completeCalls[0].nodeIds.has(img.id)).toBe(true);

      delete context.onTransformComplete;
    });

    it('should select image and path vertices together with shift+click', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const img = createTestImage(context, 100, 100, { x: 200, y: 0 });

      // Select path point at (0, 0)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Shift+select image BL corner at (150, -50)
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 150, y: -50 }, button: 0, shiftKey: true })
      );
      tool.onPointerUp(
        createMockPointerEvent({ worldPosition: { x: 150, y: -50 }, shiftKey: true })
      );

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(2);
      expect(selected[0].nodeId).toBe(path.id);
      expect(selected[1].nodeId).toBe(img.id);
    });

    it('should handle image at offset position', () => {
      const img = createTestImage(context, 100, 100, { x: 200, y: 100 });

      // BL corner should be at (200-50, 100-50) = (150, 50)
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 150, y: 50 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 150, y: 50 } }));

      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(1);
      expect(selected[0].nodeId).toBe(img.id);
      expect(selected[0].pointIndex).toBe(0); // BL
    });
  });

  // ==========================================================================
  // Shape-to-Path Auto-Conversion (Bug 3 fix)
  // ==========================================================================

  describe('shape-to-path auto-conversion', () => {
    function createTestRectangle(
      ctx: ToolContext,
      width: number,
      height: number,
      position: { x: number; y: number } = { x: 0, y: 0 }
    ): RectangleNode {
      const transform = createDefaultTransform();
      transform.position = position;

      const node: RectangleNode = {
        id: ctx.generateId(),
        name: 'Test Rect',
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
        fills: [ctx.defaultFill],
        strokes: [ctx.defaultStroke],
      };

      ctx.sceneGraph.addNode(node);
      return node;
    }

    function createTestPolygon(
      ctx: ToolContext,
      radius: number,
      sides: number,
      position: { x: number; y: number } = { x: 0, y: 0 }
    ): PolygonNode {
      const transform = createDefaultTransform();
      transform.position = position;

      const node: PolygonNode = {
        id: ctx.generateId(),
        name: 'Test Polygon',
        type: 'polygon',
        parent: null,
        children: [],
        transform,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        sides,
        radius,
        fills: [ctx.defaultFill],
        strokes: [ctx.defaultStroke],
      };

      ctx.sceneGraph.addNode(node);
      return node;
    }

    function createTestEllipse(
      ctx: ToolContext,
      radiusX: number,
      radiusY: number,
      position: { x: number; y: number } = { x: 0, y: 0 }
    ): EllipseNode {
      const transform = createDefaultTransform();
      transform.position = position;

      const node: EllipseNode = {
        id: ctx.generateId(),
        name: 'Test Ellipse',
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
        fills: [ctx.defaultFill],
        strokes: [ctx.defaultStroke],
      };

      ctx.sceneGraph.addNode(node);
      return node;
    }

    it('should convert selected rectangle to path on click', () => {
      let convertedId: string | null = null;
      context.convertShapeToPath = vi.fn((nodeId: string) => {
        // Simulate the store action: remove old node, add path node
        const node = context.sceneGraph.getNode(nodeId);
        if (!node || node.type !== 'rectangle') return null;

        const pathId = context.generateId();
        const pathNode: PathNode = {
          id: pathId,
          name: `${node.name} (Path)`,
          type: 'path',
          parent: null,
          children: [],
          transform: { ...node.transform },
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          points: [
            createPoint(-25, -15),
            createPoint(25, -15),
            createPoint(25, 15),
            createPoint(-25, 15),
          ],
          closed: true,
          fills: [],
          strokes: [],
        };

        context.sceneGraph.addNode(pathNode);
        context.sceneGraph.removeNode(nodeId);
        context.setSelectedIds([pathId]);
        convertedId = pathId;
        return pathId;
      });

      const rect = createTestRectangle(context, 50, 30);

      // Single click on the rectangle → triggers conversion immediately
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(context.convertShapeToPath).toHaveBeenCalledWith(rect.id);
      expect(convertedId).not.toBeNull();
    });

    it('should not convert when convertShapeToPath is not available', () => {
      context.convertShapeToPath = undefined;

      const rect = createTestRectangle(context, 50, 30);

      // Click on the rectangle — no converter available, just selects
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Should have selected the node without conversion
      expect(context.getSelectedIds().has(rect.id)).toBe(true);
    });

    it('should convert selected polygon to path on click', () => {
      context.convertShapeToPath = vi.fn((nodeId: string) => {
        const pathId = context.generateId();
        const pathNode: PathNode = {
          id: pathId,
          name: 'Polygon (Path)',
          type: 'path',
          parent: null,
          children: [],
          transform: createDefaultTransform(),
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          points: [createPoint(0, 50), createPoint(43, -25), createPoint(-43, -25)],
          closed: true,
          fills: [],
          strokes: [],
        };
        context.sceneGraph.addNode(pathNode);
        context.sceneGraph.removeNode(nodeId);
        context.setSelectedIds([pathId]);
        return pathId;
      });

      const poly = createTestPolygon(context, 50, 3);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(context.convertShapeToPath).toHaveBeenCalledWith(poly.id);
    });

    it('should convert ellipse to path on click', () => {
      context.convertShapeToPath = vi.fn((nodeId: string) => {
        const pathId = context.generateId();
        const pathNode: PathNode = {
          id: pathId,
          name: 'Ellipse (Path)',
          type: 'path',
          parent: null,
          children: [],
          transform: createDefaultTransform(),
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          points: [
            createPoint(30, 0),
            createPoint(0, 20),
            createPoint(-30, 0),
            createPoint(0, -20),
          ],
          closed: true,
          fills: [],
          strokes: [],
        };
        context.sceneGraph.addNode(pathNode);
        context.sceneGraph.removeNode(nodeId);
        context.setSelectedIds([pathId]);
        return pathId;
      });

      const ellipse = createTestEllipse(context, 30, 20);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(context.convertShapeToPath).toHaveBeenCalledWith(ellipse.id);
    });

    it('should not convert path nodes (already a path)', () => {
      context.convertShapeToPath = vi.fn(() => null);

      const path = createTestPath(
        context,
        [createPoint(0, 0), createPoint(100, 0), createPoint(100, 100)],
        true
      );
      context.setSelectedIds([path.id]);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Path nodes should go through normal point selection, not conversion
      expect(context.convertShapeToPath).not.toHaveBeenCalled();
    });

    it('should select all points after converting shape to path', () => {
      context.convertShapeToPath = vi.fn((nodeId: string) => {
        const pathId = context.generateId();
        const pathNode: PathNode = {
          id: pathId,
          name: 'Rect (Path)',
          type: 'path',
          parent: null,
          children: [],
          transform: createDefaultTransform(),
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          points: [
            createPoint(-25, -15),
            createPoint(25, -15),
            createPoint(25, 15),
            createPoint(-25, 15),
          ],
          closed: true,
          fills: [],
          strokes: [],
        };
        context.sceneGraph.addNode(pathNode);
        context.sceneGraph.removeNode(nodeId);
        context.setSelectedIds([pathId]);
        return pathId;
      });

      const rect = createTestRectangle(context, 50, 30);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // After conversion, all 4 points should be selected
      const selected = tool.getSelectedPoints();
      expect(selected.length).toBe(4);
    });
  });

  describe('handles, conversion and locked layers', () => {
    /** A smooth point at the origin, handles 50 either side, selected. */
    function selectedSmoothPoint() {
      const path = createTestPath(context, [
        createSmoothPoint(0, 0, { x: -50, y: 0 }, { x: 50, y: 0 }),
        createPoint(200, 0),
      ]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      return path;
    }

    it('Alt-dragging a handle moves only that handle', () => {
      const path = selectedSmoothPoint();
      const handle = { x: 50, y: 0 };
      tool.onPointerDown(createMockPointerEvent({ worldPosition: handle, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 40, y: 40 }, altKey: true }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 40, y: 40 } }));

      const point = (context.sceneGraph.getNode(path.id) as PathNode).points[0]!;
      expect(point.handleOut).toEqual({ x: 40, y: 40 });
      expect(point.handleIn).toEqual({ x: -50, y: 0 });
      expect(point.type).toBe('corner');
    });

    it('a plain handle drag keeps the other handle opposite', () => {
      const path = selectedSmoothPoint();
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 0, y: 50 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 50 } }));

      const point = (context.sceneGraph.getNode(path.id) as PathNode).points[0]!;
      expect(point.handleIn!.x).toBeCloseTo(0);
      expect(point.handleIn!.y).toBeCloseTo(-50);
    });

    it('Alt-clicking a point can be undone, and is keyed like a handle drag', () => {
      const onTransformStart = vi.fn();
      const onTransformComplete = vi.fn();
      context.onTransformStart = onTransformStart;
      context.onTransformComplete = onTransformComplete;
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(200, 50),
      ]);

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0, altKey: true })
      );

      expect((context.sceneGraph.getNode(path.id) as PathNode).points[1]!.type).toBe('smooth');
      expect(onTransformStart).toHaveBeenCalledTimes(1);
      expect(onTransformComplete).toHaveBeenCalledWith(new Set([path.id]), 'vertex-move');
    });

    it("doesn't edit a locked path's points", () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      context.sceneGraph.updateNode(path.id, { locked: true });

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 30, y: 30 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 30, y: 30 } }));

      expect(tool.getSelectedPoints()).toEqual([]);
      expect((context.sceneGraph.getNode(path.id) as PathNode).points[0]!.position).toEqual({
        x: 0,
        y: 0,
      });
    });

    it("doesn't edit the points of a path inside a locked group", () => {
      const group: Node = {
        id: 'group',
        name: 'Group',
        type: 'group',
        parent: null,
        children: [],
        transform: createDefaultTransform(),
        visible: true,
        locked: true,
        opacity: 1,
        blendMode: 'normal',
      } as Node;
      context.sceneGraph.addNode(group);
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      context.sceneGraph.removeNode(path.id);
      context.sceneGraph.addNode({ ...path, parent: null }, 'group');
      context.setEnteredGroupId = vi.fn();
      context.getEnteredGroupId = () => 'group';

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));

      expect(tool.getSelectedPoints()).toEqual([]);
    });
  });

  describe('arrow-key nudge', () => {
    const key = (k: string, shiftKey = false) =>
      new KeyboardEvent('keydown', { key: k, shiftKey, cancelable: true });

    it('moves the selected points 1 unit, 10 with Shift, up meaning up', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onKeyDown(key('ArrowRight'));
      tool.onKeyDown(key('ArrowUp', true));

      const points = (context.sceneGraph.getNode(path.id) as PathNode).points;
      expect(points[0]!.position).toEqual({ x: 1, y: 10 });
      expect(points[1]!.position).toEqual({ x: 100, y: 0 });
    });

    it('moves in screen directions on a rotated path', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      context.sceneGraph.updateNode(path.id, {
        transform: { ...path.transform, rotation: 90 },
      });
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onKeyDown(key('ArrowRight', true));

      // Turned 90°, the path's local -Y points right on screen
      const point = (context.sceneGraph.getNode(path.id) as PathNode).points[0]!;
      expect(point.position.x).toBeCloseTo(0);
      expect(point.position.y).toBeCloseTo(-10);
    });

    it('takes one undo step for a run of presses, keyed when the key is let go', () => {
      const onTransformStart = vi.fn();
      const onTransformComplete = vi.fn();
      context.onTransformStart = onTransformStart;
      context.onTransformComplete = onTransformComplete;
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      onTransformStart.mockClear();

      tool.onKeyDown(key('ArrowLeft'));
      tool.onKeyDown(key('ArrowLeft'));
      tool.onKeyUp!(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));

      expect(onTransformStart).toHaveBeenCalledTimes(1);
      expect(onTransformComplete).toHaveBeenCalledWith(new Set([path.id]), 'vertex-move');
    });

    it('does nothing with no points picked', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onKeyDown(key('ArrowRight'));
      expect((context.sceneGraph.getNode(path.id) as PathNode).points[0]!.position).toEqual({
        x: 0,
        y: 0,
      });
    });
  });

  describe('marquee point selection', () => {
    const drag = (
      from: { x: number; y: number },
      to: { x: number; y: number },
      shiftKey = false
    ) => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: from, button: 0, shiftKey }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: to, shiftKey }));
      expect(tool.getMarqueeRect()).not.toBeNull();
      tool.onPointerUp(createMockPointerEvent({ worldPosition: to, shiftKey }));
    };

    it('picks the points inside the box, from empty canvas', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(200, 0),
      ]);

      drag({ x: -20, y: -20 }, { x: 120, y: 20 });

      expect(tool.getSelectedPoints()).toEqual([
        { nodeId: path.id, pointIndex: 0 },
        { nodeId: path.id, pointIndex: 1 },
      ]);
      expect(context.getSelectedIds().has(path.id)).toBe(true);
      expect(tool.getMarqueeRect()).toBeNull();
    });

    it('adds to the picked points with Shift, across paths', () => {
      const a = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const b = createTestPath(context, [createPoint(0, 300), createPoint(100, 300)]);

      drag({ x: -20, y: -20 }, { x: 20, y: 20 });
      drag({ x: 80, y: 280 }, { x: 120, y: 320 }, true);

      expect(tool.getSelectedPoints()).toEqual([
        { nodeId: a.id, pointIndex: 0 },
        { nodeId: b.id, pointIndex: 1 },
      ]);
    });

    it('adds to the picked points with Ctrl or Cmd too', () => {
      const path = createTestPath(context, [
        createPoint(0, 0),
        createPoint(100, 0),
        createPoint(200, 0),
      ]);

      drag({ x: -20, y: -20 }, { x: 20, y: 20 });
      for (const [from, to, modifier] of [
        [{ x: 80, y: -20 }, { x: 120, y: 20 }, { ctrlKey: true }],
        [{ x: 180, y: -20 }, { x: 220, y: 20 }, { metaKey: true }],
      ] as const) {
        tool.onPointerDown(createMockPointerEvent({ worldPosition: from, button: 0, ...modifier }));
        tool.onPointerMove(createMockPointerEvent({ worldPosition: to, ...modifier }));
        tool.onPointerUp(createMockPointerEvent({ worldPosition: to, ...modifier }));
      }

      expect(tool.getSelectedPoints()).toEqual([
        { nodeId: path.id, pointIndex: 0 },
        { nodeId: path.id, pointIndex: 1 },
        { nodeId: path.id, pointIndex: 2 },
      ]);
    });

    it('Escape mid-marquee drops the box: nothing is picked and the tool stays', () => {
      createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const setActiveTool = vi.fn();
      context.setActiveTool = setActiveTool;

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: -20, y: -20 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 120, y: 20 } }));
      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);
      expect(tool.getMarqueeRect()).toBeNull();
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 120, y: 20 } }));

      expect(tool.getSelectedPoints()).toEqual([]);
      expect(setActiveTool).not.toHaveBeenCalled();
    });

    it('a click without dragging still selects the layer under it', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 100)], true);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 60, y: 40 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 60, y: 40 } }));

      expect(context.getSelectedIds().has(path.id)).toBe(true);
    });

    it('a click on empty canvas clears the picked points', () => {
      createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      expect(tool.getSelectedPoints()).toHaveLength(1);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 500, y: 500 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 500, y: 500 } }));

      expect(tool.getSelectedPoints()).toEqual([]);
    });
  });

  describe('dragging a segment', () => {
    it('bends it, the middle following the pointer, as one undo step', () => {
      const onTransformStart = vi.fn();
      const onTransformComplete = vi.fn();
      context.onTransformStart = onTransformStart;
      context.onTransformComplete = onTransformComplete;
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      // The straight segment's middle, in its cubic parameter, is at x=50
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 50, y: 20 } }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 50, y: 30 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 30 } }));

      const [a, b] = (context.sceneGraph.getNode(path.id) as PathNode).points;
      expect(a!.position).toEqual({ x: 0, y: 0 });
      expect(a!.handleOut!.y).toBeCloseTo(40);
      expect(b!.handleIn!.y).toBeCloseTo(40);
      expect(onTransformStart).toHaveBeenCalledTimes(1);
      expect(onTransformComplete).toHaveBeenCalledWith(new Set([path.id]), 'vertex-move');
      expect(context.getSelectedIds().has(path.id)).toBe(true);
    });

    it('a Ctrl/Cmd click on a segment adds its path to the selected layers', () => {
      const a = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      const b = createTestPath(context, [createPoint(0, 300), createPoint(100, 300)]);
      context.setSelectedIds([a.id]);
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 50, y: 300 }, button: 0, metaKey: true })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 300 }, metaKey: true }));

      expect([...context.getSelectedIds()]).toEqual([a.id, b.id]);
    });

    it('a click on a segment without dragging selects the path, changing nothing', () => {
      const path = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 50, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 0 } }));

      const [a] = (context.sceneGraph.getNode(path.id) as PathNode).points;
      expect(a!.handleOut).toBeNull();
      expect(context.getSelectedIds().has(path.id)).toBe(true);
    });
  });

  describe('a bound path its bones pose', () => {
    // The bones turn the path a quarter turn and move it to x = 500:
    // (x, y) at rest is drawn at (500 - y, x)
    let path: PathNode;
    beforeEach(() => {
      path = createTestPath(context, [
        { ...createPoint(0, 0), handleOut: { x: 20, y: 0 } },
        createPoint(100, 0),
      ]);
      context.sceneGraph.updateNode(path.id, { skinData: {} as PathNode['skinData'] });
      const rest = () => {
        const node = context.sceneGraph.getNode(path.id) as PathNode;
        return node.points.flatMap((p) => [p.position.x, p.position.y]);
      };
      context.getTessellatedVertices = () => new Float32Array(rest());
      context.getDeformedVertices = () => {
        const xy = rest();
        return new Float32Array(xy.flatMap((v, i) => (i % 2 === 0 ? [500 - xy[i + 1]!, v] : [])));
      };
      context.getVertexSkinMatrices = () =>
        new Float32Array(path.points.flatMap(() => [0, 1, -1, 0]));
    });
    const down = (x: number, y: number) =>
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x, y }, button: 0 }));
    const move = (x: number, y: number) =>
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x, y } }));
    const up = (x: number, y: number) =>
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x, y } }));
    const node = () => context.sceneGraph.getNode(path.id) as PathNode;

    it('picks a point where the bones draw it, not where it is at rest', () => {
      down(100, 0);
      up(100, 0);
      expect(tool.getSelectedPoints()).toEqual([]);
      down(500, 100);
      up(500, 100);
      expect(tool.getSelectedPoints()).toEqual([{ nodeId: path.id, pointIndex: 1 }]);
    });

    it('moves a dragged point so the bones draw it under the pointer', () => {
      down(500, 100);
      move(490, 100);
      up(490, 100);
      // Drawn at (500 - 10, 100): 10 up at rest
      expect(node().points[1]!.position).toEqual({ x: 100, y: 10 });
    });

    it('drags a handle where the bones turn it', () => {
      down(500, 0);
      up(500, 0);
      // Its handle (20, 0) is drawn turned: at (500, 20)
      down(500, 20);
      move(490, 20);
      up(490, 20);
      expect(node().points[0]!.handleOut).toEqual({ x: 20, y: 10 });
    });

    it('nudges points by what the arrow keys mean on screen', () => {
      down(500, 100);
      up(500, 100);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      // One to the left on screen is one up at rest
      expect(node().points[1]!.position).toEqual({ x: 100, y: 1 });
    });
  });

  describe('snapping a dragged point', () => {
    const dragPoint = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: from, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: to }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: to }));
    };

    it("lands on another path's point when dropped close to it", () => {
      const moving = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      createTestPath(context, [createPoint(200, 50), createPoint(300, 50)]);

      dragPoint({ x: 100, y: 0 }, { x: 197, y: 53 });

      expect((context.sceneGraph.getNode(moving.id) as PathNode).points[1]!.position).toEqual({
        x: 200,
        y: 50,
      });
    });

    it('stays where dropped with nothing in reach', () => {
      const moving = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      dragPoint({ x: 100, y: 0 }, { x: 137, y: 23 });
      expect((context.sceneGraph.getNode(moving.id) as PathNode).points[1]!.position).toEqual({
        x: 137,
        y: 23,
      });
    });

    it('snaps to the grid, and to a guide on its axis, when those are on', () => {
      context.getSnapToGrid = () => true;
      context.getGridSize = () => 20;
      context.getSnapToGuides = () => true;
      context.getGuides = () => [{ id: 'g', axis: 'x', position: 133 }];
      const moving = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);

      dragPoint({ x: 100, y: 0 }, { x: 131, y: 27 });

      // x on the guide at 133, y on the grid at 20
      expect((context.sceneGraph.getNode(moving.id) as PathNode).points[1]!.position).toEqual({
        x: 133,
        y: 20,
      });
    });

    it('moves the other picked points by the same snapped amount', () => {
      const moving = createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]);
      createTestPath(context, [createPoint(200, 50), createPoint(300, 50)]);
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));
      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 100, y: 0 }, button: 0, shiftKey: true })
      );
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 198, y: 49 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 198, y: 49 } }));

      const points = (context.sceneGraph.getNode(moving.id) as PathNode).points;
      expect(points[1]!.position).toEqual({ x: 200, y: 50 });
      expect(points[0]!.position).toEqual({ x: 100, y: 50 });
    });
  });

  describe('inside an artboard', () => {
    /** An artboard 400×300 centred at (200, 200): a scope of its own, like the page. */
    function addArtboard(): ArtboardNode {
      const transform = createDefaultTransform();
      transform.position = { x: 200, y: 200 };
      const artboard: ArtboardNode = {
        id: 'art',
        name: 'Artboard',
        type: 'artboard',
        parent: null,
        children: [],
        transform,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 400,
        height: 300,
        fills: [
          { type: 'solid', color: { r: 255, g: 255, b: 255, a: 1 }, opacity: 1, visible: true },
        ],
        clipContent: true,
      };
      context.sceneGraph.addNode(artboard);
      return artboard;
    }

    /** Move a node made at the root into a parent, keeping its local transform. */
    function moveInto<T extends Node>(node: T, parentId: string): T {
      context.sceneGraph.removeNode(node.id);
      context.sceneGraph.addNode({ ...node, parent: null }, parentId);
      return context.sceneGraph.getNode(node.id) as T;
    }

    const click = (at: { x: number; y: number }) => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: at,
          screenPosition: context.camera.worldToScreen(at),
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: at }));
    };

    it('picks and drags a point of a path on the artboard, not the artboard', () => {
      const artboard = addArtboard();
      // Local to the artboard: its points are drawn at (200, 200) and (300, 200)
      const path = moveInto(
        createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]),
        artboard.id
      );

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 300, y: 200 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 320, y: 230 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 320, y: 230 } }));

      expect(tool.getSelectedPoints()).toEqual([{ nodeId: path.id, pointIndex: 1 }]);
      expect([...context.getSelectedIds()]).toEqual([path.id]);
      expect((context.sceneGraph.getNode(path.id) as PathNode).points[1]!.position).toEqual({
        x: 120,
        y: 30,
      });
    });

    it('a click on the path selects it, and a marquee picks its points', () => {
      const artboard = addArtboard();
      const path = moveInto(
        createTestPath(context, [createPoint(0, 0), createPoint(100, 0), createPoint(100, 100)]),
        artboard.id
      );

      click({ x: 250, y: 200 });
      expect([...context.getSelectedIds()]).toEqual([path.id]);

      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 180, y: 180 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 320, y: 220 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 320, y: 220 } }));
      expect(tool.getSelectedPoints()).toEqual([
        { nodeId: path.id, pointIndex: 0 },
        { nodeId: path.id, pointIndex: 1 },
      ]);
    });

    it("picks a picture's corner on the artboard", () => {
      const artboard = addArtboard();
      const image: ImageNode = {
        id: 'img',
        name: 'Picture',
        type: 'image',
        parent: null,
        children: [],
        transform: createDefaultTransform(),
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        src: 'data:image/png;base64,test',
        width: 100,
        height: 100,
        naturalWidth: 100,
        naturalHeight: 100,
        cornerRadius: [0, 0, 0, 0],
      };
      context.sceneGraph.addNode(image, artboard.id);

      // Anchored at its middle: its bottom-left corner is drawn at (150, 150)
      click({ x: 150, y: 150 });

      expect(tool.getSelectedPoints()).toEqual([{ nodeId: 'img', pointIndex: 0 }]);
    });

    it('turns a rectangle on the artboard into a path to edit', () => {
      const artboard = addArtboard();
      const rect: RectangleNode = {
        id: 'rect',
        name: 'Rectangle',
        type: 'rectangle',
        parent: null,
        children: [],
        transform: createDefaultTransform(),
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 100,
        height: 100,
        cornerRadius: [0, 0, 0, 0],
        fills: [context.defaultFill],
        strokes: [],
      };
      context.sceneGraph.addNode(rect, artboard.id);
      const convertShapeToPath = vi.fn(() => null);
      context.convertShapeToPath = convertShapeToPath;

      click({ x: 210, y: 210 });

      expect(convertShapeToPath).toHaveBeenCalledWith('rect');
    });

    it('selects a group on the artboard, then enters it to edit its paths', () => {
      const artboard = addArtboard();
      const group = {
        id: 'group',
        name: 'Group',
        type: 'group',
        parent: null,
        children: [],
        transform: createDefaultTransform(),
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
      } as Node;
      context.sceneGraph.addNode(group, artboard.id);
      const path = moveInto(
        createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]),
        'group'
      );
      let entered: string | null = null;
      context.getEnteredGroupId = () => entered;
      context.setEnteredGroupId = (id) => {
        entered = id;
      };

      // As on the page, its points are in reach once the group is entered
      click({ x: 300, y: 200 });
      expect([...context.getSelectedIds()]).toEqual(['group']);
      expect(tool.getSelectedPoints()).toEqual([]);
      click({ x: 250, y: 200 });
      expect(entered).toBe('group');

      click({ x: 300, y: 200 });
      expect(tool.getSelectedPoints()).toEqual([{ nodeId: path.id, pointIndex: 1 }]);
    });

    it("clears the selection on the artboard's empty area, and picks the artboard by its label", () => {
      const artboard = addArtboard();
      const path = moveInto(
        createTestPath(context, [createPoint(0, 0), createPoint(100, 0)]),
        artboard.id
      );
      click({ x: 300, y: 200 });
      expect(context.getSelectedIds().has(path.id)).toBe(true);

      click({ x: 100, y: 300 });
      expect(context.getSelectedIds().size).toBe(0);
      expect(tool.getSelectedPoints()).toEqual([]);

      // The name label sits just above the top-left corner, (0, 350)
      const corner = context.camera.worldToScreen({ x: 0, y: 350 });
      click(context.camera.screenToWorld({ x: corner.x + 30, y: corner.y - 8 }));
      expect([...context.getSelectedIds()]).toEqual(['art']);
    });
  });
  // ==========================================================================
  // Picked points follow the selection (T1.6)
  // ==========================================================================

  describe('picked points follow the selection (P1)', () => {
    const corner = (x: number, y: number): PathPoint => ({
      position: { x, y },
      handleIn: null,
      handleOut: null,
      type: 'corner',
    });
    const square = () => [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)];

    it('a point picked on a layer no longer selected isn’t deleted', () => {
      const a = createTestPath(context, square(), true);
      const b = createTestPath(context, square(), true, { x: 500, y: 0 });
      context.setSelectedIds([a.id]);
      tool.setSelectedPoints([{ nodeId: a.id, pointIndex: 0 }]);

      // Another layer is selected (in the Layers panel, say), then Delete
      context.setSelectedIds([b.id]);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }));

      expect((context.sceneGraph.getNode(a.id) as PathNode).points).toHaveLength(4);
      expect((context.sceneGraph.getNode(b.id) as PathNode).points).toHaveLength(4);
      expect(tool.getSelectedPoints()).toEqual([]);
    });

    it('drops points past the end of a path that lost some (an undo)', () => {
      const a = createTestPath(context, square(), true);
      context.setSelectedIds([a.id]);
      tool.setSelectedPoints([
        { nodeId: a.id, pointIndex: 1 },
        { nodeId: a.id, pointIndex: 3 },
      ]);
      context.sceneGraph.updateNode(a.id, { points: square().slice(0, 3) } as Partial<PathNode>);

      expect(tool.getSelectedPoints()).toEqual([{ nodeId: a.id, pointIndex: 1 }]);
    });
  });
  describe('a path deleted whole goes to the app (P4)', () => {
    it('when fewer than two of its points are left', () => {
      const removeLayers = vi.fn((ids: string[]) => {
        for (const id of ids) context.sceneGraph.removeNode(id);
      });
      context.removeLayers = removeLayers;
      const corner = (x: number, y: number): PathPoint => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner',
      });
      const path = createTestPath(context, [corner(0, 0), corner(100, 0), corner(100, 100)]);
      context.setSelectedIds([path.id]);
      tool.setSelectedPoints([
        { nodeId: path.id, pointIndex: 0 },
        { nodeId: path.id, pointIndex: 1 },
      ]);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }));

      expect(removeLayers).toHaveBeenCalledWith([path.id]);
      expect(context.sceneGraph.getNode(path.id)).toBeUndefined();
    });
  });
});
