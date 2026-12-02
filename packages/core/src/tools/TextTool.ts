/**
 * Text Tool for Quar Animator
 * Works like Figma's: a click starts auto width text, which grows to fit what
 * is typed; a drag draws a fixed size box the text wraps in. Either way the
 * new text opens for inline editing. A click on text there already opens that
 * text instead (D17).
 */

import type { CanvasPointerEvent, Node, RectangleNode, TextNode, Vector2 } from '@quar/types';
import { mat3, rect } from '../math';
import { isEffectivelyLocked } from '../SceneGraph';
import { getTextLocalBounds } from '../font/textPlacement';
import { DragCreateTool } from './DragCreateTool';
import type { DragRect } from './RectangleTool';

/** Drags shorter than this many screen pixels are clicks. */
const DRAG_THRESHOLD_PX = 4;

const DEFAULT_FONT_SIZE = 24;
const DEFAULT_LINE_HEIGHT = 1.2;

interface TextDrag {
  /** Where it was pressed: a click's text starts there. */
  start: Vector2;
  /** The box dragged out. */
  rect: DragRect;
}

export class TextTool extends DragCreateTool<TextDrag> {
  readonly type = 'text' as const;

  /** Text under the press, and where on screen: a click there edits it (D17). */
  private pressed: { text: TextNode; screen: Vector2 } | null = null;

  onPointerDown(event: CanvasPointerEvent): void {
    const text = event.button === 0 ? this.textAt(event.worldPosition) : null;
    this.pressed = text ? { text, screen: { ...event.screenPosition } } : null;
    super.onPointerDown(event);
  }

  onPointerUp(event: CanvasPointerEvent): void {
    const pressed = this.pressed;
    this.pressed = null;
    const moved = pressed
      ? Math.max(
          Math.abs(event.screenPosition.x - pressed.screen.x),
          Math.abs(event.screenPosition.y - pressed.screen.y)
        )
      : Infinity;
    if (pressed && this.state.isDragging && moved < DRAG_THRESHOLD_PX) {
      // A click on text: it's picked and opens for typing, as in Figma
      this.cancel();
      this.context.setSelectedIds([pressed.text.id]);
      this.context.onEnterTextEdit?.(pressed.text.id);
      return;
    }
    super.onPointerUp(event);
  }

  cancel(): boolean {
    this.pressed = null;
    return super.cancel();
  }

  /** The topmost text at this point, in its box however it's turned, that's seen and unlocked. */
  private textAt(point: Vector2): TextNode | null {
    const sceneGraph = this.context.sceneGraph;
    let hit: TextNode | null = null;
    sceneGraph.traverseVisible((node) => {
      if (node.type !== 'text' || isEffectivelyLocked(sceneGraph, node)) return;
      if (this.context.isHiddenOnCanvas?.(node.id)) return;
      const inverse = mat3.invert(sceneGraph.getWorldTransform(node.id));
      if (inverse && rect.contains(getTextLocalBounds(node), mat3.transformPoint(inverse, point))) {
        hit = node;
      }
    });
    return hit;
  }

  protected geometry(start: Vector2, end: Vector2): TextDrag {
    return { start, rect: this.getRectFromPoints(start, end, false, false) };
  }

  protected extent({ rect }: TextDrag): { width: number; height: number } {
    return rect;
  }

  /** A click makes text too (auto width), so any press does. */
  protected largeEnough(): boolean {
    return true;
  }

  protected createNode({ start, rect }: TextDrag): TextNode {
    return this.isDrag(rect) ? this.createFixedText(rect) : this.createAutoWidthText(start);
  }

  /** No preview until it's a drag; then the outline of the box. */
  protected beginPreview(): Node | null {
    return null;
  }

  protected fitPreview(_preview: Node | null, { rect }: TextDrag): Node | null {
    return this.isDrag(rect) ? this.createBoxOutline(rect) : null;
  }

  /** It's picked and opens for typing, its words going into the step just made; the tool stays. */
  protected finish(node: Node): void {
    this.context.setSelectedIds([node.id]);
    this.context.onEnterTextEdit?.(node.id, true);
  }

  /** Whether the pointer moved far enough, on screen, to draw a box. */
  private isDrag(rect: { width: number; height: number }): boolean {
    const threshold = this.screenPx(DRAG_THRESHOLD_PX);
    return rect.width >= threshold || rect.height >= threshold;
  }

  /** Auto width text whose top left corner is at the click. */
  private createAutoWidthText(topLeft: Vector2): TextNode {
    const node = this.createTextNode(topLeft);
    const box = getTextLocalBounds(node);
    node.transform.position = { x: topLeft.x - box.x, y: topLeft.y - (box.y + box.height) };
    return node;
  }

  /** Fixed size text filling the dragged box, at least one line tall. */
  private createFixedText(rect: { x: number; y: number; width: number; height: number }): TextNode {
    const width = Math.max(rect.width, 1);
    const height = Math.max(rect.height, DEFAULT_FONT_SIZE * DEFAULT_LINE_HEIGHT);
    // Y-up: the box hangs down from the top of the drag
    const top = rect.y + rect.height;
    const node = this.createTextNode({ x: rect.x + width / 2, y: top - height / 2 });
    node.textResize = 'fixed';
    node.boxWidth = width;
    node.boxHeight = height;
    return node;
  }

  private createTextNode(position: Vector2): TextNode {
    return {
      id: this.context.generateId(),
      name: 'Text',
      type: 'text',
      parent: null,
      children: [],
      transform: {
        position: { ...position },
        rotation: 0,
        scale: { x: 1, y: 1 },
        anchor: { x: 0.5, y: 0.5 },
        skew: { x: 0, y: 0 },
      },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      content: '',
      fontFamily: 'Inter',
      fontSize: DEFAULT_FONT_SIZE,
      fontWeight: 400,
      fontStyle: 'normal',
      textAlign: 'left',
      lineHeight: DEFAULT_LINE_HEIGHT,
      letterSpacing: 0,
      textResize: 'auto-width',
      // As chosen for new layers, else black or near white against what's behind (T6.11)
      fills: [{ ...(this.context.textFillAt?.(position) ?? this.context.defaultFill) }],
      strokes: [{ ...this.context.defaultStroke, visible: false }],
    };
  }

  /** A hairline rectangle showing the box while it's dragged out. */
  private createBoxOutline(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): RectangleNode {
    return {
      id: 'text-box-preview',
      name: 'Text box',
      type: 'rectangle',
      parent: null,
      children: [],
      transform: {
        position: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        anchor: { x: 0.5, y: 0.5 },
        skew: { x: 0, y: 0 },
      },
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      width: Math.max(rect.width, this.screenPx(1)),
      height: Math.max(rect.height, this.screenPx(1)),
      cornerRadius: [0, 0, 0, 0],
      fills: [],
      strokes: [
        {
          color: { r: 168, g: 85, b: 247, a: 1 },
          width: this.screenPx(1),
          opacity: 1,
          cap: 'butt',
          join: 'miter',
          visible: true,
        },
      ],
    };
  }
}
