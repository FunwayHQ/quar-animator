/**
 * Resizing the selected layers by a handle of their box (T2.5). The box is
 * scaled from the handle, and each layer keeps its place in it: its position
 * maps proportionally and its size scales as its kind resizes
 * (resizeAdapters). A single turned layer resizes along its own axes (F054).
 * What's on a resized artboard stays where it is on the page.
 */

import type { Matrix3, Rect, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import type { HandlePosition, SelectionBounds } from '../../selection/types';
import { mat3, vec2 } from '../../math';
import type { SelectionGesture } from './SelectionGesture';
import { resizeAdapterFor, type ResizeAdapter } from './resizeAdapters';

interface ResizedLayer {
  /** How it resizes (none: it only moves, as a bone among the selection does). */
  adapter: ResizeAdapter | null;
  /** What the adapter kept at the press. */
  start: unknown;
  /** Its position at the press, in its parent's space… */
  position: Vector2;
  /** …and on the page, which maps into the resized box. */
  worldPosition: Vector2;
  /** Page → its parent's space (null at the top level). */
  parentInverse: Matrix3 | null;
}

/**
 * Each resized artboard's world transform at the press, with its direct
 * layers' positions then: they're placed from its middle, which moves, so
 * they're shifted back to stay where they are.
 */
interface ResizedArtboard {
  world: Matrix3;
  children: Map<string, Vector2>;
}

export class ResizeGesture implements SelectionGesture {
  readonly kind = 'resize';
  changed = false;
  private readonly layers = new Map<string, ResizedLayer>();
  private readonly artboards = new Map<string, ResizedArtboard>();

  /**
   * `bounds` is the box shown at the press and `rotation` its turn in degrees
   * (a single turned layer's; else 0), `from` the press in the world.
   */
  constructor(
    private readonly context: ToolContext,
    ids: Iterable<string>,
    private readonly handle: HandlePosition,
    private readonly bounds: SelectionBounds,
    private readonly rotation: number,
    private readonly from: Vector2
  ) {
    const sg = context.sceneGraph;
    for (const id of ids) {
      const node = sg.getNode(id);
      if (!node) continue;
      const parentWorld = node.parent ? sg.getWorldTransform(node.parent) : null;
      const adapter = resizeAdapterFor(node);
      this.layers.set(id, {
        adapter,
        start: adapter?.capture(node),
        position: { ...node.transform.position },
        worldPosition: parentWorld
          ? mat3.transformPoint(parentWorld, node.transform.position)
          : { ...node.transform.position },
        parentInverse: parentWorld ? mat3.invert(parentWorld) : null,
      });

      if (node.type === 'artboard' && node.children.length > 0) {
        const children = new Map<string, Vector2>();
        for (const childId of node.children) {
          const child = sg.getNode(childId);
          if (child) children.set(childId, { ...child.transform.position });
        }
        this.artboards.set(id, { world: sg.getWorldTransform(id), children });
      }
    }
  }

  /** The layers resizing. */
  get ids(): Set<string> {
    return new Set(this.layers.keys());
  }

  /** Shift keeps the box's proportions, Alt resizes it about its middle. */
  update(world: Vector2, constrained: boolean, fromCenter: boolean): void {
    this.changed = true;
    const sg = this.context.sceneGraph;
    const initial = this.bounds.rect;
    const rad = (this.rotation * Math.PI) / 180;
    const worldDelta = vec2.subtract(world, this.from);
    // For a single turned layer, the drag in the box's unturned frame
    const delta = rad ? vec2.rotate(worldDelta, -rad) : worldDelta;
    const box = resizedBox(initial, this.handle, delta, constrained, fromCenter);
    const scale = {
      x: initial.width > 0 ? box.width / initial.width : 1,
      y: initial.height > 0 ? box.height / initial.height : 1,
    };

    for (const [id, layer] of this.layers) {
      const node = sg.getNode(id);
      if (!node || !layer.adapter) continue;
      // Its place in the box, kept in the resized one…
      const relX = initial.width > 0 ? (layer.worldPosition.x - initial.x) / initial.width : 0;
      const relY = initial.height > 0 ? (layer.worldPosition.y - initial.y) / initial.height : 0;
      let placed = { x: box.x + relX * box.width, y: box.y + relY * box.height };
      // …turned back round the box's middle, so the corner held stays put
      if (rad) {
        const c = this.bounds.center;
        placed = vec2.add(c, vec2.rotate(vec2.subtract(placed, c), rad));
      }
      const position = layer.parentInverse
        ? mat3.transformPoint(layer.parentInverse, placed)
        : placed;
      sg.updateNode(id, layer.adapter.apply(node, layer.start, scale, this.handle, position));
    }

    for (const [id, { world: start, children }] of this.artboards) {
      this.placeLayers(children, this.artboardShift(id, start));
    }
  }

  /**
   * An artboard's layers' shift goes to the app, which re-expresses their
   * animation too (without it, the shifted positions stay as they are).
   */
  commit(): void {
    if (!this.changed) return;
    const reexpress = this.context.reexpressPlacement;
    if (reexpress) {
      for (const [id, { world, children }] of this.artboards) {
        const m = this.artboardShift(id, world);
        if (!m) continue;
        this.placeLayers(children, null);
        for (const childId of children.keys()) reexpress(childId, m);
      }
    }
    this.context.onTransformComplete?.(this.ids, 'resize');
  }

  cancel(): void {
    const sg = this.context.sceneGraph;
    for (const [id, layer] of this.layers) {
      const node = sg.getNode(id);
      if (!node) continue;
      sg.updateNode(
        id,
        layer.adapter
          ? layer.adapter.revert(node, layer.start, layer.position)
          : { transform: { ...node.transform, position: layer.position } }
      );
    }
    for (const { children } of this.artboards.values()) this.placeLayers(children, null);
  }

  /**
   * Old artboard space → new, for an artboard whose world transform was
   * `world`: a layer at p stays put at m·p. Null when it hasn't moved.
   */
  private artboardShift(id: string, world: Matrix3): Matrix3 | null {
    const toNew = mat3.invert(this.context.sceneGraph.getWorldTransform(id));
    if (!toNew) return null;
    const m = mat3.multiply(toNew, world);
    const moved =
      Math.abs(m.a - 1) > 1e-12 ||
      Math.abs(m.b) > 1e-12 ||
      Math.abs(m.c) > 1e-12 ||
      Math.abs(m.d - 1) > 1e-12 ||
      Math.abs(m.tx) > 1e-9 ||
      Math.abs(m.ty) > 1e-9;
    return moved ? m : null;
  }

  /** Layers at their `start` positions, moved by `m` (none: as they were). */
  private placeLayers(start: Map<string, Vector2>, m: Matrix3 | null): void {
    const sg = this.context.sceneGraph;
    for (const [id, position] of start) {
      const node = sg.getNode(id);
      if (!node) continue;
      const placed = m ? mat3.transformPoint(m, position) : position;
      if (placed.x === node.transform.position.x && placed.y === node.transform.position.y)
        continue;
      sg.updateNode(id, { transform: { ...node.transform, position: { ...placed } } });
    }
  }
}

/**
 * The box `initial` resized by dragging `handle` by `delta` (in the box's
 * frame): kept in proportion when `constrained`, about its middle when
 * `fromCenter`, never under 1 unit.
 */
export function resizedBox(
  initial: Rect,
  handle: HandlePosition,
  delta: Vector2,
  constrained: boolean,
  fromCenter = false
): Rect {
  let { x, y, width, height } = initial;

  switch (handle) {
    case 'top-left':
      x += delta.x;
      y += delta.y;
      width -= delta.x;
      height -= delta.y;
      break;
    case 'top':
      y += delta.y;
      height -= delta.y;
      break;
    case 'top-right':
      y += delta.y;
      width += delta.x;
      height -= delta.y;
      break;
    case 'right':
      width += delta.x;
      break;
    case 'bottom-right':
      width += delta.x;
      height += delta.y;
      break;
    case 'bottom':
      height += delta.y;
      break;
    case 'bottom-left':
      x += delta.x;
      width -= delta.x;
      height += delta.y;
      break;
    case 'left':
      x += delta.x;
      width -= delta.x;
      break;
  }

  // Shift: the box keeps its proportions
  if (constrained) {
    if (initial.height === 0 || initial.width === 0) return { x, y, width, height };
    const initialAspect = initial.width / initial.height;
    const currentAspect = width / height;

    if (currentAspect > initialAspect) {
      // Wider than it was: the height follows
      const newHeight = width / initialAspect;
      if (handle.includes('top')) y -= newHeight - height;
      height = newHeight;
    } else {
      // Taller: the width follows
      const newWidth = height * initialAspect;
      if (handle.includes('left')) x -= newWidth - width;
      width = newWidth;
    }
  }

  // Alt: about the middle (the change doubled, both ways)
  if (fromCenter) {
    const centerX = initial.x + initial.width / 2;
    const centerY = initial.y + initial.height / 2;
    width = initial.width + (width - initial.width) * 2;
    height = initial.height + (height - initial.height) * 2;
    x = centerX - width / 2;
    y = centerY - height / 2;
  }

  const minSize = 1;
  if (width < minSize) {
    if (fromCenter) x = initial.x + initial.width / 2 - minSize / 2;
    else if (handle.includes('left')) x = initial.x + initial.width - minSize;
    width = minSize;
  }
  if (height < minSize) {
    if (fromCenter) y = initial.y + initial.height / 2 - minSize / 2;
    else if (handle.includes('top')) y = initial.y + initial.height - minSize;
    height = minSize;
  }

  return { x, y, width, height };
}
