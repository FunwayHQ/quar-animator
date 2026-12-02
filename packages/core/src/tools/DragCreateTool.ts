/**
 * Drawing a layer by dragging out its box (T2.7, D22): the Rectangle,
 * Ellipse, Polygon/Star and Artboard tools, and the Text tool's box. A tool
 * says what a drag draws (its geometry from the press, the pointer and the
 * modifiers), how the preview follows it, and what happens once it's drawn;
 * the press, the drag, Escape and the release are here, once.
 *
 *   press → preview … (each move) → release: drawn if large enough | Escape: nothing
 *
 * A click without a drag draws the layer at its default size (D13), its top
 * left corner at the click, or its middle with Alt. Space held mid-drag
 * moves what's being drawn with the pointer (D14).
 */

import type { CanvasPointerEvent, Node, Vector2 } from '@quar/types';
import { BaseTool, TOOL_PREVIEW_ID } from './BaseTool';
import { vec2 } from '../math';

/** Space, held to move what's being drawn. */
export const isSpaceKey = (event: KeyboardEvent): boolean =>
  event.code === 'Space' || event.key === ' ';

/**
 * A drag under this many screen pixels either way draws nothing (D9): it's a
 * click, or the pointer's jitter, whatever the zoom.
 */
export const MIN_DRAG_PX = 3;

/** What a click draws, as in Figma (D13). */
export const CLICK_SIZE = { width: 100, height: 100 };

export abstract class DragCreateTool<G> extends BaseTool {
  readonly cursor = 'crosshair';

  private startPoint: Vector2 | null = null;
  /** The press on screen: a release this near is a click. */
  private startScreen: Vector2 | null = null;
  private previewNode: Node | null = null;
  /** The drag's last pointer event: Shift or Alt redo the preview there (D15). */
  private lastEvent: CanvasPointerEvent | null = null;
  /** Space held: where the pointer was, the box moving with it (D14). */
  private movingFrom: Vector2 | null = null;

  /** What a drag from `start` to `end` draws, with the event's modifiers (Shift, Alt). */
  protected abstract geometry(start: Vector2, end: Vector2, event: CanvasPointerEvent): G;

  /** Its size on the page, both ways (for the smallest drag that draws). */
  protected abstract extent(geometry: G): { width: number; height: number };

  /** The layer it draws, with an id of its own. */
  protected abstract createNode(geometry: G): Node;

  /** The preview, fitted to the drag so far (it may change it in place, or give another). */
  protected abstract fitPreview(preview: Node | null, geometry: G): Node | null;

  /** The preview at the press: the layer as it would be drawn. */
  protected beginPreview(geometry: G): Node | null {
    return { ...this.createNode(geometry), id: TOOL_PREVIEW_ID };
  }

  /** Whether it draws: at least MIN_DRAG_PX across on screen, both ways (D9). */
  protected largeEnough(geometry: G): boolean {
    const { width, height } = this.extent(geometry);
    const least = this.screenPx(MIN_DRAG_PX);
    return width >= least && height >= least;
  }

  /** How big a click draws it (null: a click draws nothing). */
  protected clickSize(): { width: number; height: number } | null {
    return CLICK_SIZE;
  }

  /**
   * What a click at `at` draws: its default size, its top left corner there
   * (the page's y points up), or its middle with Alt.
   */
  private clickGeometry(at: Vector2, event: CanvasPointerEvent): G | null {
    const size = this.clickSize();
    if (!size) return null;
    const reach = this.isFromCenter(event) ? 0.5 : 1;
    const corner = { x: at.x + size.width * reach, y: at.y - size.height * reach };
    return this.geometry(at, corner, event);
  }

  /** Whether the release is a click's: within MIN_DRAG_PX of the press on screen, both ways. */
  private isClick(event: CanvasPointerEvent): boolean {
    const from = this.startScreen;
    if (!from) return false;
    const dx = Math.abs(event.screenPosition.x - from.x);
    const dy = Math.abs(event.screenPosition.y - from.y);
    return dx < MIN_DRAG_PX && dy < MIN_DRAG_PX;
  }

  /** Into the scene: onto the topmost artboard it's drawn on, else the page. */
  protected place(node: Node): void {
    this.addDrawnNode(node);
  }

  /** Once drawn: it's picked, and the Selection tool takes over. */
  protected finish(node: Node): void {
    this.context.setSelectedIds([node.id]);
    this.context.setActiveTool('selection');
  }

  onPointerDown(event: CanvasPointerEvent): void {
    if (event.button !== 0) return;
    this.state.isDragging = true;
    this.startPoint = { ...event.worldPosition };
    this.startScreen = { ...event.screenPosition };
    this.lastEvent = event;
    this.previewNode = this.beginPreview(this.geometry(this.startPoint, this.startPoint, event));
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.state.isDragging || !this.startPoint) return;
    this.lastEvent = event;
    if (this.movingFrom) {
      // Space held: the press moves as far as the pointer, the box with it
      this.startPoint = vec2.add(
        this.startPoint,
        vec2.subtract(event.worldPosition, this.movingFrom)
      );
      this.movingFrom = { ...event.worldPosition };
    }
    const geometry = this.geometry(this.startPoint, event.worldPosition, event);
    this.previewNode = this.fitPreview(this.previewNode, geometry);
  }

  onPointerUp(event: CanvasPointerEvent): void {
    const start = this.startPoint;
    if (this.state.isDragging && start) {
      const dragged = this.geometry(start, event.worldPosition, event);
      const geometry = this.largeEnough(dragged)
        ? dragged
        : this.isClick(event)
          ? this.clickGeometry(start, event)
          : null;
      if (geometry) {
        const node = this.createNode(geometry);
        this.context.onTransformStart?.();
        this.place(node);
        this.finish(node);
      }
    }
    this.reset();
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.cancel();
    else if (isSpaceKey(event)) this.startMoving();
    else this.followModifiers(event);
  }

  onKeyUp(event: KeyboardEvent): void {
    if (isSpaceKey(event)) this.movingFrom = null;
    else this.followModifiers(event);
  }

  /** Space down mid-drag: from here the box follows the pointer (a key repeat changes nothing). */
  private startMoving(): void {
    if (!this.state.isDragging || this.movingFrom || !this.lastEvent) return;
    this.movingFrom = { ...this.lastEvent.worldPosition };
  }

  /** Shift or Alt down or up mid-drag: the preview follows at once (D15). */
  private followModifiers(event: KeyboardEvent): void {
    if (event.key !== 'Shift' && event.key !== 'Alt') return;
    if (!this.lastEvent) return;
    this.lastEvent = { ...this.lastEvent, shiftKey: event.shiftKey, altKey: event.altKey };
    this.refitPreview();
  }

  /** Whether a drag is drawing now. */
  protected get drawing(): boolean {
    return this.state.isDragging && this.startPoint !== null;
  }

  /** The preview fitted again where the pointer is, for a change made without a move. */
  protected refitPreview(): void {
    if (!this.drawing || !this.startPoint || !this.lastEvent) return;
    this.previewNode = this.fitPreview(
      this.previewNode,
      this.geometry(this.startPoint, this.lastEvent.worldPosition, this.lastEvent)
    );
  }

  /** Escape mid-drag: nothing is drawn. */
  cancel(): boolean {
    if (!this.state.isDragging) return false;
    this.reset();
    return true;
  }

  onDeactivate(): void {
    this.reset();
  }

  getPreviewNode(): Node | null {
    return this.previewNode;
  }

  private reset(): void {
    this.previewNode = null;
    this.startPoint = null;
    this.startScreen = null;
    this.lastEvent = null;
    this.movingFrom = null;
    this.resetState();
  }
}
