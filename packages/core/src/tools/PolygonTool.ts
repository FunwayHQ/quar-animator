/**
 * Polygon Tool for Quar Animator
 * Draws a regular polygon, or a star, by dragging: inscribed in the box
 * dragged out, or (Alt) from the middle
 */

import type { CanvasPointerEvent, Node, PolygonNode, Vector2 } from '@quar/types';
import type { ToolContext } from './BaseTool';
import { createDefaultTransform } from '../SceneGraph';
import { DragCreateTool } from './DragCreateTool';

// ============================================================================
// Types
// ============================================================================

export interface PolygonToolOptions {
  /** Number of sides (3-12 for polygons, or points for stars) */
  sides: number;
  /** Inner radius ratio for star shapes (0-1, where 0.5 = typical star) */
  innerRadiusRatio: number;
  /** Whether to create a star shape instead of a regular polygon */
  isStarMode: boolean;
}

interface DragPolygon {
  cx: number;
  cy: number;
  radius: number;
}

// ============================================================================
// PolygonTool Class
// ============================================================================

/** The Polygon tool, and (made with `star`) the Star tool, which says it's 'star'. */
export class PolygonTool extends DragCreateTool<DragPolygon> {
  /** Tool options for polygon configuration */
  private options: PolygonToolOptions = {
    sides: 5,
    innerRadiusRatio: 0.5,
    isStarMode: false,
  };

  constructor(context: ToolContext, star = false) {
    super(context);
    this.options.isStarMode = star;
  }

  /** 'star' while it draws stars (D25: the Star tool said it was the Polygon tool). */
  get type(): 'polygon' | 'star' {
    return this.options.isStarMode ? 'star' : 'polygon';
  }

  // --------------------------------------------------------------------------
  // Options
  // --------------------------------------------------------------------------

  /**
   * Get current tool options
   */
  getOptions(): Readonly<PolygonToolOptions> {
    return { ...this.options };
  }

  /**
   * Set tool options
   */
  setOptions(options: Partial<PolygonToolOptions>): void {
    if (options.sides !== undefined) {
      this.options.sides = Math.max(3, Math.min(12, Math.floor(options.sides)));
    }
    if (options.innerRadiusRatio !== undefined) {
      this.options.innerRadiusRatio = Math.max(0.1, Math.min(0.9, options.innerRadiusRatio));
    }
    if (options.isStarMode !== undefined) {
      this.options.isStarMode = options.isStarMode;
    }
  }

  /**
   * Set number of sides
   */
  setSides(sides: number): void {
    this.setOptions({ sides });
  }

  /**
   * Set inner radius ratio for stars
   */
  setInnerRadiusRatio(ratio: number): void {
    this.setOptions({ innerRadiusRatio: ratio });
  }

  /**
   * Toggle star mode
   */
  setStarMode(isStarMode: boolean): void {
    this.setOptions({ isStarMode });
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  protected geometry(start: Vector2, end: Vector2, event: CanvasPointerEvent): DragPolygon {
    return this.getPolygonFromPoints(start, end, this.isFromCenter(event));
  }

  protected extent(polygon: DragPolygon): { width: number; height: number } {
    return { width: polygon.radius * 2, height: polygon.radius * 2 };
  }

  protected createNode(polygon: DragPolygon): PolygonNode {
    return this.createPolygonNode(polygon.cx, polygon.cy, polygon.radius);
  }

  /**
   * ↑ and ↓ while it draws add a side (a star's point) or take one away
   * (D16), from 3 to 12; the next one drawn starts with as many.
   */
  onKeyDown(event: KeyboardEvent): void {
    if (this.drawing && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      this.setSides(this.options.sides + (event.key === 'ArrowUp' ? 1 : -1));
      this.refitPreview();
      return;
    }
    super.onKeyDown(event);
  }

  protected fitPreview(preview: Node | null, polygon: DragPolygon): Node | null {
    if (preview?.type !== 'polygon') return preview;
    preview.transform.position = { x: polygon.cx, y: polygon.cy };
    preview.radius = polygon.radius;
    preview.sides = this.options.sides;
    if (this.options.isStarMode) {
      preview.innerRadius = polygon.radius * this.options.innerRadiusRatio;
    }
    return preview;
  }

  /**
   * Calculate polygon center and radius from two points
   */
  private getPolygonFromPoints(
    start: Vector2,
    end: Vector2,
    fromCenter: boolean
  ): { cx: number; cy: number; radius: number } {
    const dx = end.x - start.x;
    const dy = end.y - start.y;

    if (fromCenter) {
      // Draw from center - radius is distance from start to end
      const radius = Math.sqrt(dx * dx + dy * dy);
      return {
        cx: start.x,
        cy: start.y,
        radius,
      };
    }

    // Draw from corner - polygon inscribed in bounding box
    const width = Math.abs(dx);
    const height = Math.abs(dy);
    const radius = Math.min(width, height) / 2;

    // Center of bounding box
    const cx = start.x + dx / 2;
    const cy = start.y + dy / 2;

    return { cx, cy, radius };
  }

  /**
   * Create a polygon node with current options
   */
  private createPolygonNode(cx: number, cy: number, radius: number): PolygonNode {
    const transform = createDefaultTransform();
    transform.position = { x: cx, y: cy };
    transform.anchor = { x: 0.5, y: 0.5 };

    const node: PolygonNode = {
      id: this.context.generateId(),
      name: this.options.isStarMode ? 'Star' : 'Polygon',
      type: 'polygon',
      parent: null,
      children: [],
      transform,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      sides: this.options.sides,
      radius,
      fills: [this.context.defaultFill],
      strokes: [this.context.strokeAt?.({ x: cx, y: cy }) ?? this.context.defaultStroke],
    };

    // Add inner radius for star shapes
    if (this.options.isStarMode) {
      node.innerRadius = radius * this.options.innerRadiusRatio;
    }

    return node;
  }
}
