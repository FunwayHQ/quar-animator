/**
 * Ellipse Tool for Quar Animator
 * Draws an ellipse by dragging out its box: Shift for a circle, Alt from the middle.
 */

import type { CanvasPointerEvent, EllipseNode, Node, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { DragCreateTool } from './DragCreateTool';

interface DragEllipse {
  cx: number;
  cy: number;
  radiusX: number;
  radiusY: number;
}

export class EllipseTool extends DragCreateTool<DragEllipse> {
  readonly type = 'ellipse' as const;

  protected geometry(start: Vector2, end: Vector2, event: CanvasPointerEvent): DragEllipse {
    return this.getEllipseFromPoints(
      start,
      end,
      this.isConstrained(event),
      this.isFromCenter(event)
    );
  }

  protected extent(ellipse: DragEllipse): { width: number; height: number } {
    return { width: ellipse.radiusX * 2, height: ellipse.radiusY * 2 };
  }

  protected createNode(e: DragEllipse): EllipseNode {
    return this.createEllipseNode(e.cx, e.cy, e.radiusX, e.radiusY);
  }

  protected fitPreview(preview: Node | null, e: DragEllipse): Node | null {
    if (preview?.type !== 'ellipse') return preview;
    preview.transform.position = { x: e.cx, y: e.cy };
    preview.radiusX = e.radiusX;
    preview.radiusY = e.radiusY;
    return preview;
  }

  private getEllipseFromPoints(
    start: Vector2,
    end: Vector2,
    constrained: boolean,
    fromCenter: boolean
  ): { cx: number; cy: number; radiusX: number; radiusY: number } {
    let width = end.x - start.x;
    let height = end.y - start.y;

    if (constrained) {
      // Constrain to circle
      const size = Math.max(Math.abs(width), Math.abs(height));
      width = Math.sign(width) * size || size;
      height = Math.sign(height) * size || size;
    }

    if (fromCenter) {
      // Draw from center
      return {
        cx: start.x,
        cy: start.y,
        radiusX: Math.abs(width),
        radiusY: Math.abs(height),
      };
    }

    // Draw from corner (ellipse inscribed in bounding box)
    return {
      cx: start.x + width / 2,
      cy: start.y + height / 2,
      radiusX: Math.abs(width) / 2,
      radiusY: Math.abs(height) / 2,
    };
  }

  private createEllipseNode(cx: number, cy: number, radiusX: number, radiusY: number): EllipseNode {
    const transform = createDefaultTransform();
    transform.position = { x: cx, y: cy };
    transform.anchor = { x: 0.5, y: 0.5 };

    return {
      id: this.context.generateId(),
      name: 'Ellipse',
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
      fills: [this.context.defaultFill],
      strokes: [this.context.strokeAt?.({ x: cx, y: cy }) ?? this.context.defaultStroke],
    };
  }
}
