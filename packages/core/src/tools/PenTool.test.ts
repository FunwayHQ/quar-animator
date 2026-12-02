/**
 * Tests for PenTool
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PenTool } from './PenTool';
import { constrainTo45 } from '../path/pointUtils';
import type { ToolContext } from './BaseTool';
import type { PathNode } from '@quar/types';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { createDefaultTransform } from '../SceneGraph';
import { managerHarness } from '../test/toolHarness';

describe('PenTool', () => {
  let context: ToolContext;
  let tool: PenTool;

  beforeEach(() => {
    context = createMockToolContext();
    tool = new PenTool(context);
  });

  // ==========================================================================
  // Basic Properties
  // ==========================================================================

  describe('properties', () => {
    it('should have correct type', () => {
      expect(tool.type).toBe('pen');
    });

    it('should have crosshair cursor', () => {
      expect(tool.cursor).toBe('crosshair');
    });

    it('should not be drawing initially', () => {
      expect(tool.isCurrentlyDrawing()).toBe(false);
    });
  });

  // ==========================================================================
  // Point Creation
  // ==========================================================================

  describe('point creation', () => {
    it('should create corner point on click', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);
      tool.onPointerUp(downEvent);

      expect(tool.isCurrentlyDrawing()).toBe(true);
      expect(tool.getCurrentPath().length).toBe(1);
      expect(tool.getCurrentPath()[0].type).toBe('corner');
    });

    it('should create smooth point with handles on drag', () => {
      const downEvent = createMockPointerEvent({
        worldPosition: { x: 0, y: 0 },
        button: 0,
      });
      tool.onPointerDown(downEvent);

      const moveEvent = createMockPointerEvent({
        worldPosition: { x: 50, y: 0 },
      });
      tool.onPointerMove(moveEvent);
      tool.onPointerUp(moveEvent);

      const path = tool.getCurrentPath();
      expect(path.length).toBe(1);
      expect(path[0].type).toBe('smooth');
      expect(path[0].handleOut).not.toBeNull();
      expect(path[0].handleIn).not.toBeNull();
    });

    it('should add multiple points', () => {
      // First point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      // Third point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      expect(tool.getCurrentPath().length).toBe(3);
    });
  });

  // ==========================================================================
  // Path Closure
  // ==========================================================================

  describe('path closure', () => {
    it('should close path when clicking near start point', () => {
      // Create triangle points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 100 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 100 } }));

      // Click near start point to close (within threshold)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 2, y: 2 }, // Close to (0,0)
          button: 0,
        })
      );

      // Path should be finalized
      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(context.sceneGraph.getNodeCount()).toBe(1);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const path = nodes[0] as any;
      expect(path.closed).toBe(true);
    });
  });

  // ==========================================================================
  // Keyboard Events
  // ==========================================================================

  describe('keyboard events', () => {
    it('should finish open path on Enter', () => {
      // Create two points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);

      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(context.sceneGraph.getNodeCount()).toBe(1);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const path = nodes[0] as any;
      expect(path.closed).toBe(false);
    });

    it('Escape with one point leaves nothing', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);

      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(context.sceneGraph.getNodeCount()).toBe(0);
    });

    it('should remove last point on Backspace', () => {
      // Create two points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      expect(tool.getCurrentPath().length).toBe(2);

      tool.onKeyDown({ key: 'Backspace' } as KeyboardEvent);

      expect(tool.getCurrentPath().length).toBe(1);
    });

    it('should cancel when removing last remaining point', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onKeyDown({ key: 'Backspace' } as KeyboardEvent);

      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(tool.getCurrentPath().length).toBe(0);
    });

    it('should handle Delete key same as Backspace', () => {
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);

      expect(tool.getCurrentPath().length).toBe(1);
    });
  });

  // ==========================================================================
  // Preview
  // ==========================================================================

  describe('preview', () => {
    it('should show preview while drawing', () => {
      expect(tool.getPreviewNode()).toBeNull();

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getPreviewNode()).not.toBeNull();
      expect(tool.getPreviewNode()?.type).toBe('path');
    });

    it('should clear preview after path is finished', () => {
      // Create two points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);

      expect(tool.getPreviewNode()).toBeNull();
    });
  });

  // ==========================================================================
  // Lifecycle
  // ==========================================================================

  describe('lifecycle', () => {
    it('should finalize path when deactivated', () => {
      // Create two points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onDeactivate?.();

      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(context.sceneGraph.getNodeCount()).toBe(1);
    });

    it('should cancel path if less than 2 points when deactivated', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onDeactivate?.();

      expect(context.sceneGraph.getNodeCount()).toBe(0);
    });
  });

  // ==========================================================================
  // Fill/Stroke
  // ==========================================================================

  describe('fill and stroke', () => {
    it('should apply fill to closed path', () => {
      // Create triangle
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 100 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 100 } }));

      // Close the path
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      const nodes = Array.from(context.sceneGraph.getNodes());
      const path = nodes[0] as any;
      expect(path.fills[0]).toEqual(context.defaultFill);
    });

    it('should not apply fill to open path', () => {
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const path = nodes[0] as any;
      expect(path.fills).toHaveLength(0);
    });

    it('should always apply stroke', () => {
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));

      tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);

      const nodes = Array.from(context.sceneGraph.getNodes());
      const path = nodes[0] as any;
      expect(path.strokes[0]).toEqual(context.defaultStroke);
    });
  });

  // ==========================================================================
  // Alt-Click Point Type Conversion
  // ==========================================================================

  describe('alt-click point type conversion', () => {
    it('should convert corner point to smooth on alt+click', () => {
      // Create first point as corner
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // Create second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      expect(tool.getCurrentPath()[0].type).toBe('corner');

      // Alt+click on first point to convert to smooth
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      const path = tool.getCurrentPath();
      expect(path[0].type).toBe('smooth');
      expect(path[0].handleIn).not.toBeNull();
      expect(path[0].handleOut).not.toBeNull();
    });

    it('should convert smooth point to corner on alt+click', () => {
      // Create first point with handles (drag to make smooth)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 50, y: 0 },
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 50, y: 0 } }));

      // Create second point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      expect(tool.getCurrentPath()[0].type).toBe('smooth');

      // Alt+click on first point to convert to corner
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      const path = tool.getCurrentPath();
      expect(path[0].type).toBe('corner');
      expect(path[0].handleIn).toBeNull();
      expect(path[0].handleOut).toBeNull();
    });

    it('should not add new point when alt+clicking on existing point', () => {
      // Create two points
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
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 0 } }));

      expect(tool.getCurrentPath().length).toBe(2);

      // Alt+click on first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
          altKey: true,
        })
      );

      // Should still have only 2 points
      expect(tool.getCurrentPath().length).toBe(2);
    });

    it('should add new point when alt+clicking on empty space', () => {
      // Create first point
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      expect(tool.getCurrentPath().length).toBe(1);

      // Alt+click on empty space (not on existing point)
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 100, y: 100 },
          button: 0,
          altKey: true,
        })
      );

      // Should add a new point
      expect(tool.getCurrentPath().length).toBe(2);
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

      expect(tool.isCurrentlyDrawing()).toBe(false);
    });

    it('should not finalize path with single point', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);

      // Should still be drawing since only 1 point
      expect(context.sceneGraph.getNodeCount()).toBe(0);
    });

    it('should handle very small handle drag as corner', () => {
      tool.onPointerDown(
        createMockPointerEvent({
          worldPosition: { x: 0, y: 0 },
          button: 0,
        })
      );

      // Move only a tiny bit
      tool.onPointerMove(
        createMockPointerEvent({
          worldPosition: { x: 0.5, y: 0.5 },
        })
      );

      tool.onPointerUp(
        createMockPointerEvent({
          worldPosition: { x: 0.5, y: 0.5 },
        })
      );

      const path = tool.getCurrentPath();
      expect(path[0].type).toBe('corner');
    });
  });

  // ==========================================================================
  // Degenerate Path Validation
  // ==========================================================================

  describe('degenerate path validation', () => {
    it('should not create a node when all points are at the same location', () => {
      // Click twice at the same position (a third click there would close it)
      for (let i = 0; i < 2; i++) {
        tool.onPointerDown(
          createMockPointerEvent({
            worldPosition: { x: 100, y: 100 },
            button: 0,
          })
        );
        tool.onPointerUp(
          createMockPointerEvent({
            worldPosition: { x: 100, y: 100 },
          })
        );
      }

      // Try to finalize with Enter
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

      // No node should be added since bounding box is < 0.1
      const nodes = Array.from(context.sceneGraph.getNodes());
      expect(nodes.length).toBe(0);
      expect(tool.isCurrentlyDrawing()).toBe(false);
    });

    it('keeps a loop whose points meet but whose handles curve it out', () => {
      // A point with its handle dragged out to the right…
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 100 } }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 150, y: 100 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 150, y: 100 } }));
      // …and one on top of it with its handle dragged out upward
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 100.05 } }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 100, y: 150 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 150 } }));

      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

      const nodes = Array.from(context.sceneGraph.getNodes());
      expect(nodes).toHaveLength(1);
      expect(nodes[0]!.type).toBe('path');
      expect((nodes[0] as PathNode).points).toHaveLength(2);
      expect(tool.isCurrentlyDrawing()).toBe(false);
    });
  });

  describe('rubber band', () => {
    const click = (x: number, y: number) => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x, y }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x, y }, buttons: 0 }));
    };
    const hover = (x: number, y: number) =>
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x, y }, buttons: 0 }));

    it('is there only while drawing', () => {
      hover(10, 10);
      expect(tool.getRubberBand()).toBeNull();
    });

    it('runs from the last point to the pointer', () => {
      click(0, 0);
      hover(50, 20);
      expect(tool.getRubberBand()).toEqual({ to: { x: 50, y: 20 }, closing: false });
    });

    it('says when a click would close the path', () => {
      click(0, 0);
      click(100, 0);
      click(50, 80);
      hover(3, 2);
      expect(tool.getRubberBand()?.closing).toBe(true);
      hover(30, 30);
      expect(tool.getRubberBand()?.closing).toBe(false);
    });

    it('is hidden while a handle is being dragged out', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 30, y: 0 }, buttons: 1 }));
      expect(tool.getRubberBand()).toBeNull();
    });
  });

  it("outlines a finished path in the stroke chosen for what's behind its middle", () => {
    const asked: { x: number; y: number }[] = [];
    context.strokeAt = (point) => {
      asked.push(point);
      return { ...context.defaultStroke, color: { r: 244, g: 244, b: 245, a: 1 } };
    };
    for (const [x, y] of [
      [0, 0],
      [100, 0],
      [100, 60],
    ] as const) {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x, y }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x, y }, buttons: 0 }));
    }
    tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

    const [node] = Array.from(context.sceneGraph.getNodes()) as PathNode[];
    expect(asked).toEqual([{ x: 50, y: 30 }]);
    expect(node!.strokes[0]!.color.r).toBe(244);
  });

  describe('Shift and Alt', () => {
    it('constrainTo45 keeps how far along the nearest 45° line the pointer is', () => {
      expect(constrainTo45({ x: 0, y: 0 }, { x: 100, y: 8 })).toEqual({ x: 100, y: 0 });
      const diagonal = constrainTo45({ x: 0, y: 0 }, { x: 50, y: 60 });
      expect(diagonal.x).toBeCloseTo(diagonal.y);
      expect(diagonal.x).toBeCloseTo(55);
    });

    it('Shift-click places the point on a 45° line from the last, and so does the line to it', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, buttons: 0 }));

      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: { x: 97, y: 6 }, buttons: 0, shiftKey: true })
      );
      expect(tool.getRubberBand()?.to).toEqual({ x: 97, y: 0 });

      tool.onPointerDown(
        createMockPointerEvent({ worldPosition: { x: 97, y: 6 }, button: 0, shiftKey: true })
      );
      expect(tool.getCurrentPath()[1]!.position).toEqual({ x: 97, y: 0 });
    });

    it('Shift holds a handle being dragged out to 45°', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: { x: 40, y: 3 }, buttons: 1, shiftKey: true })
      );
      expect(tool.getCurrentPath()[0]!.handleOut).toEqual({ x: 40, y: 0 });
    });

    it('Alt-dragging out a handle leaves the incoming one where it was', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 40, y: 0 }, buttons: 1 }));
      tool.onPointerMove(
        createMockPointerEvent({ worldPosition: { x: 0, y: 40 }, buttons: 1, altKey: true })
      );

      const point = tool.getCurrentPath()[0]!;
      expect(point.handleOut).toEqual({ x: 0, y: 40 });
      expect(point.handleIn).toEqual({ x: -40, y: -0 });
      expect(point.type).toBe('corner');
    });
  });

  describe('editing a selected path', () => {
    function addPath(points: [number, number][], closed: boolean) {
      const node = {
        id: context.generateId(),
        name: 'Path',
        type: 'path' as const,
        parent: null,
        children: [],
        transform: createDefaultTransform(),
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal' as const,
        points: points.map(([x, y]) => ({
          position: { x, y },
          handleIn: null,
          handleOut: null,
          type: 'corner' as const,
        })),
        closed,
        fills: [],
        strokes: [],
      };
      context.sceneGraph.addNode(node);
      return node;
    }
    const pointsOf = (id: string) =>
      (context.sceneGraph.getNode(id) as PathNode).points.map((p) => p.position);
    const click = (x: number, y: number) => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x, y }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x, y }, buttons: 0 }));
    };

    it('adds a point where a segment is clicked, keeping the shape', () => {
      const onPathPointsChange = vi.fn();
      context.onPathPointsChange = onPathPointsChange;
      const path = addPath(
        [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        true
      );
      context.setSelectedIds([path.id]);

      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 100, y: 50 }, buttons: 0 }));
      expect(tool.getCursor()).toMatch(/^url\(/);
      click(100, 50);

      expect(pointsOf(path.id)).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 50 },
        { x: 100, y: 100 },
      ]);
      expect(tool.isCurrentlyDrawing()).toBe(false);
      expect(onPathPointsChange).toHaveBeenCalledWith(
        path.id,
        expect.anything(),
        expect.objectContaining({ kind: 'insert', segmentIndex: 1 })
      );
    });

    it('removes a point that is clicked', () => {
      const path = addPath(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
        ],
        true
      );
      context.setSelectedIds([path.id]);

      click(100, 0);

      expect(pointsOf(path.id)).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]);
    });

    it("starts drawing from an open path's end rather than removing it", () => {
      const path = addPath(
        [
          [0, 0],
          [100, 0],
          [200, 0],
        ],
        false
      );
      context.setSelectedIds([path.id]);

      click(200, 0);

      expect(pointsOf(path.id)).toHaveLength(3);
      expect(tool.isCurrentlyDrawing()).toBe(true);
    });

    it('draws on from the end of an open path, into the same path', () => {
      const onPathPointsChange = vi.fn();
      context.onPathPointsChange = onPathPointsChange;
      const path = addPath(
        [
          [0, 0],
          [100, 0],
        ],
        false
      );

      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 99, y: 1 }, buttons: 0 }));
      expect(tool.getCursor()).toMatch(/^url\(/);
      click(100, 0);
      click(100, 100);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(pointsOf(path.id)).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ]);
      expect([...context.getSelectedIds()]).toEqual([path.id]);
      expect(onPathPointsChange).toHaveBeenCalledWith(path.id, expect.anything(), {
        kind: 'extend',
        at: 'end',
        points: [expect.objectContaining({ position: { x: 100, y: 100 } })],
      });
    });

    it('draws on from the start, keeping the path the right way round', () => {
      const path = addPath(
        [
          [0, 0],
          [100, 0],
        ],
        false
      );
      click(0, 0);
      click(-50, 50);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(pointsOf(path.id)).toEqual([
        { x: -50, y: 50 },
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ]);
    });

    it('closes the path on a click on its other end, giving it a fill', () => {
      const path = addPath(
        [
          [0, 0],
          [100, 0],
        ],
        false
      );
      click(100, 0);
      click(50, 80);
      click(0, 0);

      const closed = context.sceneGraph.getNode(path.id) as PathNode;
      expect(closed.closed).toBe(true);
      expect(closed.points).toHaveLength(3);
      expect(closed.fills).toHaveLength(1);
      expect(tool.isCurrentlyDrawing()).toBe(false);
    });

    it('reports a close with the points it drew on, so Shape keyframes close too (P8)', () => {
      const onPathPointsChange = vi.fn();
      context.onPathPointsChange = onPathPointsChange;
      const path = addPath(
        [
          [0, 0],
          [100, 0],
        ],
        false
      );
      click(100, 0);
      click(50, 80);
      click(0, 0);
      expect(onPathPointsChange).toHaveBeenCalledWith(path.id, expect.anything(), {
        kind: 'extend',
        at: 'end',
        points: [expect.objectContaining({ position: { x: 50, y: 80 } })],
        closed: true,
      });
    });

    it('reports a close that adds no point (P8)', () => {
      const onPathPointsChange = vi.fn();
      context.onPathPointsChange = onPathPointsChange;
      const path = addPath(
        [
          [0, 0],
          [100, 0],
          [50, 80],
        ],
        false
      );
      click(50, 80);
      click(0, 0);
      expect((context.sceneGraph.getNode(path.id) as PathNode).closed).toBe(true);
      expect(onPathPointsChange).toHaveBeenCalledWith(path.id, expect.anything(), {
        kind: 'extend',
        at: 'end',
        points: [],
        closed: true,
      });
    });

    it('keeps the points added on Escape (P11, Q2)', () => {
      const path = addPath(
        [
          [0, 0],
          [100, 0],
        ],
        false
      );
      click(100, 0);
      click(100, 100);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(pointsOf(path.id)).toHaveLength(3);
    });

    it("works in a moved, scaled path's own space", () => {
      const path = addPath(
        [
          [0, 0],
          [10, 0],
        ],
        false
      );
      context.sceneGraph.updateNode(path.id, {
        transform: { ...path.transform, position: { x: 200, y: 0 }, scale: { x: 2, y: 2 } },
      });
      // Its end is at world (220, 0)
      click(220, 0);
      click(220, 40);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }));

      const added = pointsOf(path.id)[2]!;
      expect(added.x).toBeCloseTo(10);
      expect(added.y).toBeCloseTo(20);
    });

    it('leaves paths that are not selected, or locked, alone', () => {
      const unselected = addPath(
        [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        true
      );
      click(100, 50);
      expect(pointsOf(unselected.id)).toHaveLength(3);
      tool.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }));

      const locked = addPath(
        [
          [0, 300],
          [100, 300],
          [100, 400],
        ],
        true
      );
      context.sceneGraph.updateNode(locked.id, { locked: true });
      context.setSelectedIds([locked.id]);
      click(100, 350);
      expect(pointsOf(locked.id)).toHaveLength(3);
    });
  });
});

describe('finishing a path keeps it (P11, Q2)', () => {
  const pathsOf = (h: ReturnType<typeof managerHarness>) =>
    h.sceneGraph.getRootNodes().filter((node): node is PathNode => node.type === 'path');
  const drawn = (h: ReturnType<typeof managerHarness>) => {
    const [path] = pathsOf(h);
    const m = h.sceneGraph.getWorldTransform(path!.id);
    return {
      closed: path!.closed,
      points: path!.points.map((p) => ({
        x: Math.round(p.position.x + m.tx),
        y: Math.round(p.position.y + m.ty),
      })),
    };
  };

  it.each(['Escape', 'Enter'])('%s keeps it, open, and the Selection tool takes over', (key) => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.click({ x: 100, y: 100 });
    h.key(key);
    expect(drawn(h)).toEqual({
      closed: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
    });
    expect(h.manager.getActiveTool()?.type).toBe('selection');
  });

  it('Escape while a point’s handle is dragged out keeps the path, that point too', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.press({ x: 100, y: 0 });
    h.move({ x: 140, y: 20 });
    h.key('Escape');
    h.release({ x: 140, y: 20 });
    expect(drawn(h).points).toHaveLength(2);
  });

  it('a double-click places the last point and finishes, with no point twice', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.doubleClick({ x: 200, y: 50 });
    expect(drawn(h)).toEqual({
      closed: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 50 },
      ],
    });
  });

  it.each(['ctrlKey', 'metaKey'] as const)(
    'a click away with %s finishes it, adding no point',
    (modifier) => {
      const h = managerHarness();
      h.manager.setActiveTool('pen');
      h.click({ x: 0, y: 0 });
      h.click({ x: 100, y: 0 });
      h.click({ x: 300, y: 300 }, { [modifier]: true });
      expect(drawn(h).points).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ]);
      expect(h.manager.getActiveTool()?.type).toBe('selection');
    }
  );
});

describe('the Pen snaps; Space moves the point being placed (P12)', () => {
  const pathAt = (h: ReturnType<typeof managerHarness>, points: Array<[number, number]>) => {
    h.sceneGraph.addNode({
      id: 'other',
      name: 'Other',
      type: 'path',
      parent: null,
      children: [],
      transform: createDefaultTransform(),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      points: points.map(([x, y]) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      })),
      closed: false,
      fills: [],
      strokes: [],
    } as PathNode);
  };
  const newPath = (h: ReturnType<typeof managerHarness>) => {
    const path = h.sceneGraph
      .getRootNodes()
      .find((node): node is PathNode => node.type === 'path' && node.id !== 'other')!;
    const m = h.sceneGraph.getWorldTransform(path.id);
    return path.points.map((p) => ({
      x: +(p.position.x + m.tx).toFixed(3),
      y: +(p.position.y + m.ty).toFixed(3),
      handleOut: p.handleOut,
    }));
  };
  const at = (points: ReturnType<typeof newPath>) => points.map(({ x, y }) => ({ x, y }));

  it('onto a point of another path within reach', () => {
    const h = managerHarness();
    // Its middle point: a press on an open end would carry that path on
    pathAt(h, [
      [0, 100],
      [100, 100],
      [300, 100],
    ]);
    h.manager.setActiveTool('pen');
    h.click({ x: 103, y: 98 });
    h.click({ x: 200, y: 0 });
    h.key('Enter');
    expect(at(newPath(h))).toEqual([
      { x: 100, y: 100 },
      { x: 200, y: 0 },
    ]);
  });

  it('onto the grid and guides when those are on, a guide first', () => {
    const h = managerHarness({
      getSnapToGrid: () => true,
      getGridSize: () => 20,
      getSnapToGuides: () => true,
      getGuides: () => [{ id: 'g', axis: 'x', position: 55 }],
    });
    h.manager.setActiveTool('pen');
    h.click({ x: 47, y: 61 });
    h.click({ x: 52, y: 133 });
    h.key('Enter');
    expect(at(newPath(h))).toEqual([
      { x: 40, y: 60 },
      { x: 55, y: 140 },
    ]);
  });

  it('not with Shift, which keeps the line to 45° instead', () => {
    const h = managerHarness({ getSnapToGrid: () => true, getGridSize: () => 20 });
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 103, y: 4 }, { shiftKey: true });
    h.key('Enter');
    expect(at(newPath(h))[1]).toEqual({ x: 103, y: 0 });
  });

  it('the line to the pointer ends where a click would place the point', () => {
    const h = managerHarness({ getSnapToGrid: () => true, getGridSize: () => 20 });
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.move({ x: 47, y: 61 });
    const pen = h.manager.getActiveTool() as PenTool;
    expect(pen.getRubberBand()?.to).toEqual({ x: 40, y: 60 });
  });

  it('Space held while a handle is dragged out moves the point; let go, the handle again', () => {
    const h = managerHarness();
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.press({ x: 100, y: 0 });
    h.move({ x: 130, y: 0 });
    h.keyDown(' ', { code: 'Space' });
    h.move({ x: 130, y: 50 });
    h.keyUp(' ', { code: 'Space' });
    h.move({ x: 160, y: 50 });
    h.release({ x: 160, y: 50 });
    h.key('Enter');
    const [, placed] = newPath(h);
    expect({ x: placed!.x, y: placed!.y }).toEqual({ x: 100, y: 50 });
    expect(placed!.handleOut).toEqual({ x: 60, y: 0 });
  });
});

describe('the Pen joins onto another open path’s end (P16)', () => {
  const addOpen = (
    h: ReturnType<typeof managerHarness>,
    id: string,
    points: Array<[number, number]>,
    change: Partial<PathNode> = {}
  ) =>
    h.sceneGraph.addNode({
      id,
      name: id,
      type: 'path',
      parent: null,
      children: [],
      transform: createDefaultTransform(),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      points: points.map(([x, y]) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      })),
      closed: false,
      fills: [],
      strokes: [],
      ...change,
    } as PathNode);
  const worldPoints = (h: ReturnType<typeof managerHarness>, id: string) => {
    const path = h.sceneGraph.getNode(id) as PathNode;
    const m = h.sceneGraph.getWorldTransform(id);
    return path.points.map((p) => [
      Math.round(m.a * p.position.x + m.c * p.position.y + m.tx),
      Math.round(m.b * p.position.x + m.d * p.position.y + m.ty),
    ]);
  };
  const paths = (h: ReturnType<typeof managerHarness>) =>
    h.sceneGraph.getRootNodes().filter((node) => node.type === 'path');

  it('a new path clicked onto its start: that path takes the points drawn, in front', () => {
    const changes: unknown[] = [];
    const h = managerHarness({
      onPathPointsChange: (_id, _before, change) => changes.push(change),
    });
    // Moved and scaled: the join works in its own space
    addOpen(
      h,
      'b',
      [
        [0, 0],
        [50, 0],
      ],
      {
        transform: {
          ...createDefaultTransform(),
          position: { x: 200, y: 0 },
          scale: { x: 2, y: 2 },
        },
      }
    );
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 50 });
    h.click({ x: 200, y: 0 });
    expect(paths(h).map((node) => node.id)).toEqual(['b']);
    expect(worldPoints(h, 'b')).toEqual([
      [0, 0],
      [100, 50],
      [200, 0],
      [300, 0],
    ]);
    expect(changes).toEqual([expect.objectContaining({ kind: 'extend', at: 'start' })]);
    expect([...h.selected]).toEqual(['b']);
    expect(h.manager.getActiveTool()?.type).toBe('selection');
  });

  it('clicked onto its last point: the points go on after it, the path keeping its direction', () => {
    const h = managerHarness();
    addOpen(h, 'b', [
      [300, 0],
      [200, 0],
    ]);
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.click({ x: 200, y: 0 });
    expect(worldPoints(h, 'b')).toEqual([
      [300, 0],
      [200, 0],
      [100, 0],
      [0, 0],
    ]);
  });

  it('carrying a path on and clicking onto another’s end: one path, the other layer gone', () => {
    const h = managerHarness();
    addOpen(h, 'a', [
      [-100, 0],
      [0, 0],
    ]);
    addOpen(h, 'b', [
      [200, 0],
      [300, 0],
    ]);
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 }); // carries a on from its end
    h.click({ x: 100, y: 0 });
    h.click({ x: 200, y: 0 }); // onto b's start
    expect(paths(h).map((node) => node.id)).toEqual(['a']);
    expect(worldPoints(h, 'a')).toEqual([
      [-100, 0],
      [0, 0],
      [100, 0],
      [200, 0],
      [300, 0],
    ]);
  });

  it('shows over the end, while drawing, the cursor that carries a path on', () => {
    const h = managerHarness();
    addOpen(h, 'b', [
      [200, 0],
      [300, 0],
    ]);
    h.manager.setActiveTool('pen');
    h.move({ x: 200, y: 0 });
    const carryOn = h.manager.getCursor();
    h.move({ x: 500, y: 500 });
    const plain = h.manager.getCursor();
    expect(carryOn).not.toBe(plain);
    h.click({ x: 0, y: 0 });
    h.move({ x: 200, y: 0 });
    expect(h.manager.getCursor()).toBe(carryOn);
    h.move({ x: 100, y: 100 });
    expect(h.manager.getCursor()).toBe(plain);
  });

  it('leaves a locked path, or a path’s end far off, alone: the click places a point', () => {
    const h = managerHarness();
    addOpen(
      h,
      'b',
      [
        [200, 0],
        [300, 0],
      ],
      { locked: true }
    );
    h.manager.setActiveTool('pen');
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.click({ x: 200, y: 0 });
    h.key('Enter');
    expect(paths(h)).toHaveLength(2);
    expect(worldPoints(h, 'b')).toHaveLength(2);
  });
});
