/**
 * Artboard Tool for Quar Animator
 * Draws an artboard (like a Figma frame) by dragging out its box; the
 * layers it's drawn around go into it.
 */

import type { ArtboardNode, CanvasPointerEvent, Node, Vector2 } from '@quar/types';
import { createDefaultTransform } from '../SceneGraph';
import { SelectionManager } from '../selection/SelectionManager';
import { DragCreateTool } from './DragCreateTool';
import type { DragRect } from './RectangleTool';

// ============================================================================
// ArtboardTool Class
// ============================================================================

export class ArtboardTool extends DragCreateTool<DragRect> {
  readonly type = 'artboard' as const;

  protected geometry(start: Vector2, end: Vector2, event: CanvasPointerEvent): DragRect {
    return this.getRectFromPoints(start, end, this.isConstrained(event), this.isFromCenter(event));
  }

  protected extent(rect: DragRect): { width: number; height: number } {
    return rect;
  }

  /** A click draws a Full HD artboard (D13). */
  protected clickSize(): { width: number; height: number } {
    return { width: 1920, height: 1080 };
  }

  protected createNode(rect: DragRect): ArtboardNode {
    return this.createArtboardNode(
      rect.x + rect.width / 2,
      rect.y + rect.height / 2,
      rect.width,
      rect.height
    );
  }

  protected fitPreview(preview: Node | null, rect: DragRect): Node | null {
    if (preview?.type !== 'artboard') return preview;
    preview.transform.position = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    preview.width = rect.width;
    preview.height = rect.height;
    return preview;
  }

  /** On the page (artboards aren't drawn into artboards), taking in the layers it's drawn around. */
  protected place(node: Node): void {
    this.context.sceneGraph.addNode(node);
    if (node.type === 'artboard') this.adoptContainedLayers(node);
  }

  // --------------------------------------------------------------------------
  // Private Methods
  // --------------------------------------------------------------------------

  /**
   * Layers the new artboard was drawn around go into it, like a Figma frame
   * drawn around existing layers: every visible root layer whose bounds lie
   * entirely inside the artboard, in their stacking order. Layers partly
   * outside, layers inside groups, and other artboards stay where they are.
   */
  private adoptContainedLayers(artboard: ArtboardNode): void {
    const sceneGraph = this.context.sceneGraph;
    const bounds = new SelectionManager();
    const boundsOf = (id: string) => bounds.getSelectionBounds(new Set([id]), sceneGraph)?.rect;
    const frame = boundsOf(artboard.id);
    if (!frame) return;

    const EPSILON = 1e-6;
    const inside = (x: number, y: number) =>
      x >= frame.x - EPSILON &&
      y >= frame.y - EPSILON &&
      x <= frame.x + frame.width + EPSILON &&
      y <= frame.y + frame.height + EPSILON;
    const contained = sceneGraph.getRootNodes().filter((node) => {
      if (node.id === artboard.id || node.type === 'artboard' || !node.visible) return false;
      const rect = boundsOf(node.id);
      if (!rect) {
        // Point-like layers (IK targets) have no area: go by their position
        const world = sceneGraph.getWorldTransform(node.id);
        return inside(world.tx, world.ty);
      }
      return inside(rect.x, rect.y) && inside(rect.x + rect.width, rect.y + rect.height);
    });
    for (const node of contained) this.context.moveNodeKeepingPlacement(node.id, artboard.id);
  }

  /**
   * Artboard 1, Artboard 2, …: one past the highest number an artboard on
   * the page has in its name, as Figma numbers frames (D21), so the slide
   * picker, the timeline and exports tell them apart.
   */
  private nextName(): string {
    let highest = 0;
    for (const node of this.context.sceneGraph.getRootNodes()) {
      const number = node.type === 'artboard' ? /^Artboard (\d+)$/.exec(node.name)?.[1] : undefined;
      if (number) highest = Math.max(highest, Number(number));
    }
    return `Artboard ${highest + 1}`;
  }

  private createArtboardNode(cx: number, cy: number, width: number, height: number): ArtboardNode {
    const transform = createDefaultTransform();
    transform.position = { x: cx, y: cy };
    transform.anchor = { x: 0.5, y: 0.5 };
    transform.rotation = 0;

    return {
      id: this.context.generateId(),
      name: this.nextName(),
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
        { type: 'solid', color: { r: 255, g: 255, b: 255, a: 1 }, opacity: 1, visible: true },
      ],
      clipContent: true,
    };
  }
}
