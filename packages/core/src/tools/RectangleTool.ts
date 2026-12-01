/**
 * Rectangle Tool for Quar Animator
 * Draws a rectangle by dragging out its box: Shift for a square, Alt from the middle.
 */

import type { CanvasPointerEvent, Node, RectangleNode, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { DragCreateTool } from './DragCreateTool';

/** A box on the page: its bottom left corner (Y up) and size. */
export interface DragRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class RectangleTool extends DragCreateTool<DragRect> {
  readonly type = 'rectangle' as const;

  protected geometry(start: Vector2, end: Vector2, event: CanvasPointerEvent): DragRect {
    return this.getRectFromPoints(start, end, this.isConstrained(event), this.isFromCenter(event));
  }

  protected extent(rect: DragRect): { width: number; height: number } {
    return rect;
  }

  protected createNode(rect: DragRect): RectangleNode {
    return this.createRectangleNode(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      rect.width,
      rect.height
    );
  }

  protected fitPreview(preview: Node | null, rect: DragRect): Node | null {
    if (preview?.type !== 'rectangle') return preview;
    preview.transform.position = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    preview.width = rect.width;
    preview.height = rect.height;
    return preview;
  }

  private createRectangleNode(
    cx: number,
    cy: number,
    width: number,
    height: number
  ): RectangleNode {
    const transform = createDefaultTransform();
    transform.position = { x: cx, y: cy };
    transform.anchor = { x: 0.5, y: 0.5 };

    return {
      id: this.context.generateId(),
      name: 'Rectangle',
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
      fills: [this.context.defaultFill],
      strokes: [this.context.strokeAt?.({ x: cx, y: cy }) ?? this.context.defaultStroke],
    };
  }
}
