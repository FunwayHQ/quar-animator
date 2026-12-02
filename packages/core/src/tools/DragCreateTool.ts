/**
 * Drawing a layer by dragging out its box (T2.7, D22): the Rectangle,
 * Ellipse, Polygon/Star and Artboard tools, and the Text tool's box. A tool
 * says what a drag draws (its geometry from the press, the pointer and the
 * modifiers), how the preview follows it, and what happens once it's drawn;
 * the press, the drag, Escape and the release are here, once.
 *
 *   press → preview … (each move) → release: drawn if large enough | Escape: nothing
 */

import type { CanvasPointerEvent, Node, Vector2 } from '@quar/types';
import { BaseTool, TOOL_PREVIEW_ID } from './BaseTool';

/**
 * A drag under this many screen pixels either way draws nothing (D9): it's a
 * click, or the pointer's jitter, whatever the zoom.
 */
export const MIN_DRAG_PX = 3;

export abstract class DragCreateTool<G> extends BaseTool {
  readonly cursor = 'crosshair';

  private startPoint: Vector2 | null = null;
  private previewNode: Node | null = null;
  /** The drag's last pointer event: Shift or Alt redo the preview there (D15). */
  private lastEvent: CanvasPointerEvent | null = null;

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
    this.lastEvent = event;
    this.previewNode = this.beginPreview(this.geometry(this.startPoint, this.startPoint, event));
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.state.isDragging || !this.startPoint) return;
    this.lastEvent = event;
    const geometry = this.geometry(this.startPoint, event.worldPosition, event);
    this.previewNode = this.fitPreview(this.previewNode, geometry);
  }

  onPointerUp(event: CanvasPointerEvent): void {
    const start = this.startPoint;
    if (this.state.isDragging && start) {
      const geometry = this.geometry(start, event.worldPosition, event);
      if (this.largeEnough(geometry)) {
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
    else this.followModifiers(event);
  }

  onKeyUp(event: KeyboardEvent): void {
    this.followModifiers(event);
  }

  /** Shift or Alt down or up mid-drag: the preview follows at once (D15). */
  private followModifiers(event: KeyboardEvent): void {
    if (event.key !== 'Shift' && event.key !== 'Alt') return;
    if (!this.state.isDragging || !this.startPoint || !this.lastEvent) return;
    const held = { ...this.lastEvent, shiftKey: event.shiftKey, altKey: event.altKey };
    this.lastEvent = held;
    this.previewNode = this.fitPreview(
      this.previewNode,
      this.geometry(this.startPoint, held.worldPosition, held)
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
    this.lastEvent = null;
    this.resetState();
  }
}
