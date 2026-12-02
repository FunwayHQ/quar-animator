/**
 * Resizing the selected layers by a handle of their box (T2.5). The box is
 * scaled from the handle, and each layer keeps its place in it: its position
 * maps proportionally and its size scales as its kind resizes
 * (resizeAdapters). The box's stretch is taken along each layer's own axes
 * (T3.3, S6): a layer turned in the box — one of several, or a turned
 * group's — grows along its length when the box does, not across it.
 * What's on a resized artboard stays where it is on the page. An upright
 * box's moving edges snap (S20): to guides, the grid or other layers' edges,
 * as the tool's `snap` says.
 */

import type { Matrix3, Rect, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import type { HandlePosition, SelectionBounds } from '../../selection/types';
import { mat3, vec2 } from '../../math';
import type { SelectionGesture } from './SelectionGesture';
import type { SmartGuide } from '../smartGuides';
import { resizeAdapterFor, type ResizeAdapter } from './resizeAdapters';

/**
 * Where the edges a resize moves snap to: `edges` holds the moving edge's
 * place on each axis it moves on (left or right on x, top or bottom on y),
 * `box` the resized box. Returns how far to shift each, and the smart guides
 * that decided it.
 */
export type ResizeSnap = (
  edges: { x?: number; y?: number },
  box: Rect
) => { offset: Vector2; guides: SmartGuide[] };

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
  /** Its own axes in the box's frame, as unit vectors. */
  axes: OwnAxes;
}

interface OwnAxes {
  x: Vector2;
  y: Vector2;
  /** Its x axis lies nearer the box's y axis: the box's sides are its ends. */
  crossed: boolean;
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

  /** Where Alt resizes about, in the box's unturned frame: a placed pivot (T7.4), else its middle. */
  private readonly about: Vector2 | null;

  /**
   * `bounds` is the box shown at the press and `rotation` its turn in degrees
   * (a single turned layer's; else 0), `from` the press in the world, and
   * `pivot` a point Alt resizes about instead of the middle (in the world).
   */
  constructor(
    private readonly context: ToolContext,
    ids: Iterable<string>,
    private readonly handle: HandlePosition,
    private readonly bounds: SelectionBounds,
    private readonly rotation: number,
    private readonly from: Vector2,
    private readonly snap: ResizeSnap | null = null,
    private readonly showGuides: (guides: SmartGuide[]) => void = () => {},
    pivot: Vector2 | null = null
  ) {
    const rad = (rotation * Math.PI) / 180;
    const c = bounds.center;
    this.about = pivot
      ? rad
        ? vec2.add(c, vec2.rotate(vec2.subtract(pivot, c), -rad))
        : { ...pivot }
      : null;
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
        axes: ownAxes(sg.getWorldTransform(id), rotation),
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
    const box = this.snappedBox(delta, constrained, fromCenter);
    // Below zero where the box turned inside out: the layers flip
    const scale = {
      x: (initial.width > 0 ? box.width / initial.width : 1) * (box.flipX ? -1 : 1),
      y: (initial.height > 0 ? box.height / initial.height : 1) * (box.flipY ? -1 : 1),
    };

    for (const [id, layer] of this.layers) {
      const node = sg.getNode(id);
      if (!node || !layer.adapter) continue;
      // Its place in the box (unturned), kept in the resized one…
      const c = this.bounds.center;
      const at = rad
        ? vec2.add(c, vec2.rotate(vec2.subtract(layer.worldPosition, c), -rad))
        : layer.worldPosition;
      const relX = initial.width > 0 ? (at.x - initial.x) / initial.width : 0;
      const relY = initial.height > 0 ? (at.y - initial.y) / initial.height : 0;
      // (mirrored in a box turned inside out)
      let placed = {
        x: box.x + (box.flipX ? 1 - relX : relX) * box.width,
        y: box.y + (box.flipY ? 1 - relY : relY) * box.height,
      };
      // …turned back round the box's middle, so the corner held stays put
      if (rad) placed = vec2.add(c, vec2.rotate(vec2.subtract(placed, c), rad));
      const position = layer.parentInverse
        ? mat3.transformPoint(layer.parentInverse, placed)
        : placed;
      // …and the box's stretch taken along its own axes
      const handle = layer.axes.crossed ? crossedHandle(this.handle) : this.handle;
      sg.updateNode(
        id,
        layer.adapter.apply(node, layer.start, alongAxes(scale, layer.axes), handle, position)
      );
    }

    for (const [id, { world: start, children }] of this.artboards) {
      this.placeLayers(children, this.artboardShift(id, start));
    }
  }

  /**
   * The box resized by the drag, its moving edges snapped (S20): the drag
   * shifted so each lands where it snaps. A turned box's edges lie at a
   * slant to the grid and guides: it doesn't snap. Its smart guides are
   * shown only while the edge is still on them (Shift's proportions or the
   * smallest size can take it off).
   */
  private snappedBox(delta: Vector2, constrained: boolean, alt: boolean): ResizedBox {
    const initial = this.bounds.rect;
    const fromCenter = alt ? (this.about ?? true) : false;
    const box = resizedBox(initial, this.handle, delta, constrained, fromCenter);
    if (!this.snap || this.rotation !== 0) return box;
    const edges = movingEdges(box, this.handle);
    const { offset, guides } = this.snap(edges, box);
    const snapped =
      offset.x || offset.y
        ? resizedBox(initial, this.handle, vec2.add(delta, offset), constrained, fromCenter)
        : box;
    const now = movingEdges(snapped, this.handle);
    this.showGuides(
      guides.filter((guide) => {
        if (guide.kind !== 'alignment') return false;
        const edge = now[guide.axis];
        return edge !== undefined && Math.abs(edge - guide.position) < 1e-6;
      })
    );
    return snapped;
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
    this.showGuides([]);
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

/** A resized box, upright, and whether it turned inside out across or up and down. */
export interface ResizedBox extends Rect {
  flipX: boolean;
  flipY: boolean;
}

/**
 * The box `initial` resized by dragging `handle` by `delta` (in the box's
 * frame): kept in proportion when `constrained`, about its middle when
 * `fromCenter` (or about that point, a pivot, T7.4), never under 1 unit.
 * Dragged past the side across from it, a handle turns the box inside out
 * (S22): it's returned upright, flipped.
 */
export function resizedBox(
  initial: Rect,
  handle: HandlePosition,
  delta: Vector2,
  constrained: boolean,
  fromCenter: boolean | Vector2 = false
): ResizedBox {
  // Its edges, the moving ones dragged: the size is signed, below zero once
  // a handle has crossed the other side
  let { x, y, width, height } = initial;
  if (handle.includes('left')) {
    x += delta.x;
    width -= delta.x;
  } else if (handle.includes('right')) {
    width += delta.x;
  }
  if (handle.includes('top')) {
    y += delta.y;
    height -= delta.y;
  } else if (handle.includes('bottom')) {
    height += delta.y;
  }

  // Shift: the box keeps its proportions (by its size, whichever way it faces)
  if (constrained && initial.height !== 0 && initial.width !== 0) {
    const initialAspect = initial.width / initial.height;
    const across = Math.sign(width) || 1;
    const up = Math.sign(height) || 1;
    const corner = handle.includes('-');
    if (!corner && (handle === 'left' || handle === 'right')) {
      // A side handle: its side's size leads, and the other way grows about
      // the middle, the side held centred where it was (S24)
      height = up * (Math.abs(width) / initialAspect);
      y = initial.y + (initial.height - height) / 2;
    } else if (!corner) {
      width = across * Math.abs(height) * initialAspect;
      x = initial.x + (initial.width - width) / 2;
    } else if (Math.abs(width) / Math.abs(height) > initialAspect) {
      // Wider than it was: the height follows
      const newHeight = up * (Math.abs(width) / initialAspect);
      if (handle.includes('top')) y -= newHeight - height;
      height = newHeight;
    } else {
      // Taller: the width follows
      const newWidth = across * Math.abs(height) * initialAspect;
      if (handle.includes('left')) x -= newWidth - width;
      width = newWidth;
    }
  }

  // Alt: about the middle (the change doubled, both ways), or about a pivot
  let centerX = initial.x + initial.width / 2;
  let centerY = initial.y + initial.height / 2;
  if (typeof fromCenter === 'object') {
    ({ x, y, width, height } = scaledAbout(
      initial,
      handle,
      { x, y, width, height },
      fromCenter,
      constrained
    ));
    centerX = fromCenter.x;
    centerY = fromCenter.y;
  } else if (fromCenter) {
    width = initial.width + (width - initial.width) * 2;
    height = initial.height + (height - initial.height) * 2;
    x = centerX - width / 2;
    y = centerY - height / 2;
  }

  // Upright again, and never under 1 unit: held at the side that stays put
  const minSize = 1;
  const upright = (
    start: number,
    size: number,
    held: number,
    middle: number
  ): { start: number; size: number; flipped: boolean } => {
    const flipped = size < 0;
    const low = flipped ? start + size : start;
    const length = Math.abs(size);
    if (length >= minSize) return { start: low, size: length, flipped };
    if (fromCenter) return { start: middle - minSize / 2, size: minSize, flipped };
    // From the side held, towards the moving one
    const towardsHigher = start + size / 2 >= held;
    return { start: towardsHigher ? held : held - minSize, size: minSize, flipped };
  };
  // The side held: across from the moving one
  const heldX = handle.includes('left') ? initial.x + initial.width : initial.x;
  const heldY = handle.includes('top') ? initial.y + initial.height : initial.y;
  const across = upright(x, width, heldX, centerX);
  const up = upright(y, height, heldY, centerY);
  return {
    x: across.start,
    y: up.start,
    width: across.size,
    height: up.size,
    flipX: across.flipped,
    flipY: up.flipped,
  };
}

/**
 * The box scaled about a point (a pivot, T7.4) so the handle's edge goes
 * where `dragged` has it: each moving edge's distance from the point grows
 * or shrinks by the same factor as the side across from it; an axis the
 * handle doesn't move stays, unless `constrained` keeps the proportions,
 * when both go by the leading factor. A pivot on the moving edge scales
 * nothing that way.
 */
function scaledAbout(
  initial: Rect,
  handle: HandlePosition,
  dragged: Rect,
  about: Vector2,
  constrained: boolean
): Rect {
  const factor = (
    start0: number,
    size0: number,
    start: number,
    size: number,
    a: number,
    low: boolean
  ) => {
    const reach = (low ? start0 : start0 + size0) - a;
    if (Math.abs(reach) < 1e-9) return 1;
    return ((low ? start : start + size) - a) / reach;
  };
  const movesX = handle.includes('left') || handle.includes('right');
  const movesY = handle.includes('top') || handle.includes('bottom');
  let fx = movesX
    ? factor(initial.x, initial.width, dragged.x, dragged.width, about.x, handle.includes('left'))
    : 1;
  let fy = movesY
    ? factor(initial.y, initial.height, dragged.y, dragged.height, about.y, handle.includes('top'))
    : 1;
  if (constrained) {
    const lead = !movesY ? fx : !movesX ? fy : Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy;
    fx = lead;
    fy = lead;
  }
  const x = about.x + (initial.x - about.x) * fx;
  const y = about.y + (initial.y - about.y) * fy;
  return { x, y, width: initial.width * fx, height: initial.height * fy };
}

/** Where the edges a handle moves are: left or right across, top or bottom up and down. */
function movingEdges(box: ResizedBox, handle: HandlePosition): { x?: number; y?: number } {
  const edges: { x?: number; y?: number } = {};
  // In a box turned inside out the moving side is on the far side (S22)
  const low = { x: box.x, y: box.y };
  const high = { x: box.x + box.width, y: box.y + box.height };
  if (handle.includes('left')) edges.x = box.flipX ? high.x : low.x;
  else if (handle.includes('right')) edges.x = box.flipX ? low.x : high.x;
  if (handle.includes('top')) edges.y = box.flipY ? high.y : low.y;
  else if (handle.includes('bottom')) edges.y = box.flipY ? low.y : high.y;
  return edges;
}

/** A layer's own axes in a box turned by `rotation` degrees, from its world transform. */
function ownAxes(world: Matrix3, rotation: number): OwnAxes {
  const rad = (-rotation * Math.PI) / 180;
  const unit = (x: number, y: number): Vector2 => {
    const v = vec2.rotate({ x, y }, rad);
    const length = Math.hypot(v.x, v.y);
    return length > 1e-12 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 };
  };
  const x = unit(world.a, world.b);
  const y = unit(world.c, world.d);
  return { x, y, crossed: Math.abs(x.x) < Math.abs(x.y) };
}

/**
 * The box's stretch (`scale`, along its own axes) as it lengthens a layer's
 * axes: for a layer square to it, its own scale or the other way round; for
 * one at a slant, how much each of its axes grows.
 */
function alongAxes(scale: Vector2, axes: OwnAxes): Vector2 {
  const grow = (axis: Vector2, fallback: number) => {
    if (axis.x === 0 && axis.y === 0) return fallback;
    // Flipped as the box's side it lies nearer is (S22)
    const sign = Math.sign(Math.abs(axis.x) >= Math.abs(axis.y) ? scale.x : scale.y) || 1;
    return sign * Math.hypot(scale.x * axis.x, scale.y * axis.y);
  };
  return { x: grow(axes.x, scale.x), y: grow(axes.y, scale.y) };
}

/** The handle as a layer lying across the box sees it: its sides are the box's ends. */
function crossedHandle(handle: HandlePosition): HandlePosition {
  switch (handle) {
    case 'left':
      return 'bottom';
    case 'right':
      return 'top';
    case 'top':
      return 'right';
    case 'bottom':
      return 'left';
    default:
      return handle;
  }
}
