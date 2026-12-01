/**
 * The selection frame (T3.3, S6, S7, S27): the one box the canvas overlay
 * draws round the selection and the Selection tool takes hold of, so the
 * handles you see are the ones that answer.
 *
 * It sits on what's drawn:
 * - one layer: its own box (localBounds) in its world transform, turned as
 *   it's drawn — by its parents' turn as well as its own;
 * - a group, or a symbol instance: what it draws, measured in its own space,
 *   turned with it;
 * - a bound mesh, or a group round bound meshes: where its bones pose it, as
 *   the app measures it (`posed`), unturned;
 * - several layers: one unturned box round them all (posed where they are).
 *
 * A frame is the box `bounds.rect` turned by `rotation` degrees
 * (counterclockwise, Y up) about `bounds.center`: for one layer its origin.
 */

import type { Matrix3, Node, Rect, SymbolDefinition, Vector2 } from '@quar/types';
import type { SceneGraph } from '../SceneGraph';
import { mat3, rect as rects } from '../math';
import { getSymbolBounds } from '../symbols/symbolResolver';
import { getNodeLocalBounds, transformBoundsToWorld } from './localBounds';
import type { SelectionBounds } from './types';

export interface SelectionFrame {
  /** `rect`: the box before its turn; `center`: the point it's turned about. */
  bounds: SelectionBounds;
  /** Its turn, in degrees (counterclockwise). */
  rotation: number;
}

export interface SelectionFrameOptions {
  /** The symbols instances draw. */
  symbols?: readonly SymbolDefinition[];
  /**
   * A layer's box on the page as its bones pose it, when that's not its own
   * (a bound mesh, a group round bound meshes); null for the rest.
   */
  posed?: ((id: string) => Rect | null) | undefined;
}

/**
 * An instance of a symbol that draws nothing (or nothing wide or tall) is
 * given a box this big each way, round its middle, so it can be seen and
 * taken hold of.
 */
export const EMPTY_SYMBOL_FRAME = 10;

/** The selection's frame, or null when nothing selected is shown or has a size. */
export function getSelectionFrame(
  ids: Iterable<string>,
  sceneGraph: SceneGraph,
  options: SelectionFrameOptions = {}
): SelectionFrame | null {
  const nodes: Node[] = [];
  for (const id of ids) {
    const node = sceneGraph.getNode(id);
    if (node?.visible) nodes.push(node);
  }
  if (nodes.length === 0) return null;
  if (nodes.length === 1) return layerFrame(nodes[0]!, sceneGraph, options);

  const boxes: Rect[] = [];
  for (const node of nodes) {
    const box = options.posed?.(node.id) ?? pageBox(node, sceneGraph, options);
    if (box) boxes.push(box);
  }
  if (boxes.length === 0) return null;
  const union = boxes.reduce((a, b) => rects.union(a, b));
  return { bounds: { rect: union, center: rects.center(union) }, rotation: 0 };
}

/**
 * What a group draws, in its own space (before its own transform and its
 * parents'): its layers placed by the transforms below it. Null when it
 * draws nothing or is scaled to nothing.
 */
export function groupContentBox(
  group: Node,
  sceneGraph: SceneGraph,
  symbols: readonly SymbolDefinition[] = []
): Rect | null {
  const toGroup = mat3.invert(sceneGraph.getWorldTransform(group.id));
  return toGroup ? descendantsBox(group, sceneGraph, symbols, toGroup) : null;
}

// ----------------------------------------------------------------------------

function layerFrame(
  node: Node,
  sceneGraph: SceneGraph,
  options: SelectionFrameOptions
): SelectionFrame | null {
  const posed = options.posed?.(node.id);
  if (posed) return { bounds: { rect: { ...posed }, center: rects.center(posed) }, rotation: 0 };

  const own = ownSpaceBox(node, sceneGraph, options.symbols ?? []);
  if (!own) return null;
  const world = sceneGraph.getWorldTransform(node.id);
  const rotation = turnOnPage(node, sceneGraph);
  const center = { x: world.tx, y: world.ty };
  return { bounds: { rect: unturnedBox(own, world, center, rotation), center }, rotation };
}

/** A layer's box in its own space: what it draws there. */
function ownSpaceBox(
  node: Node,
  sceneGraph: SceneGraph,
  symbols: readonly SymbolDefinition[]
): Rect | null {
  switch (node.type) {
    case 'group':
      return groupContentBox(node, sceneGraph, symbols);
    case 'symbol-instance':
      return symbolBox(node.symbolId, symbols);
    default:
      return getNodeLocalBounds(node);
  }
}

/** A layer's box on the page, unturned: round what it draws, its group's layers each. */
function pageBox(node: Node, sceneGraph: SceneGraph, options: SelectionFrameOptions): Rect | null {
  const symbols = options.symbols ?? [];
  if (node.type === 'group') return descendantsBox(node, sceneGraph, symbols, null);
  const own =
    node.type === 'symbol-instance' ? symbolBox(node.symbolId, symbols) : getNodeLocalBounds(node);
  return own ? transformBoundsToWorld(own, sceneGraph.getWorldTransform(node.id)) : null;
}

/** The box round a group's layers, each measured on the page then taken into `space`. */
function descendantsBox(
  group: Node,
  sceneGraph: SceneGraph,
  symbols: readonly SymbolDefinition[],
  space: Matrix3 | null
): Rect | null {
  let union: Rect | null = null;
  for (const desc of sceneGraph.getDescendants(group.id)) {
    if (!desc.visible) continue;
    // An instance has no layers of its own: what it draws comes from its symbol
    const own =
      desc.type === 'symbol-instance'
        ? symbolBox(desc.symbolId, symbols)
        : getNodeLocalBounds(desc);
    if (!own) continue;
    const world = sceneGraph.getWorldTransform(desc.id);
    const box = transformBoundsToWorld(own, space ? mat3.multiply(space, world) : world);
    union = union ? rects.union(union, box) : box;
  }
  return union;
}

/** What a symbol draws, in an instance's space; a small box when it draws nothing. */
function symbolBox(symbolId: string, symbols: readonly SymbolDefinition[]): Rect | null {
  const def = symbols.find((d) => d.id === symbolId);
  if (!def) return null;
  const box =
    def.sceneGraphJSON.nodes.length > 0
      ? getSymbolBounds(def.sceneGraphJSON.nodes, symbols, new Set([def.id]))
      : { x: 0, y: 0, width: 0, height: 0 };
  // Nothing wide or tall: a small box round its middle
  const widen = (at: number, size: number) =>
    size > 0
      ? { at, size }
      : { at: at + size / 2 - EMPTY_SYMBOL_FRAME / 2, size: EMPTY_SYMBOL_FRAME };
  const x = widen(box.x, box.width);
  const y = widen(box.y, box.height);
  return { x: x.at, y: y.at, width: x.size, height: y.size };
}

/**
 * How a layer is turned on the page, in degrees: its own turn and its
 * parents' (mirrored by a parent that flips it). A layer at the top level
 * keeps its own turn, as it's written.
 */
function turnOnPage(node: Node, sceneGraph: SceneGraph): number {
  const own = node.transform.rotation;
  if (!node.parent) return own;
  const p = sceneGraph.getWorldTransform(node.parent);
  const parentTurn = (Math.atan2(p.b, p.a) * 180) / Math.PI;
  const flipped = p.a * p.d - p.b * p.c < 0;
  return parentTurn + (flipped ? -own : own);
}

/**
 * A box in a layer's own space, carried onto the page and turned back by
 * `rotation` about `center`: the frame's box before its turn.
 */
function unturnedBox(own: Rect, world: Matrix3, center: Vector2, rotation: number): Rect {
  const rad = (-rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners: Vector2[] = [
    { x: own.x, y: own.y },
    { x: own.x + own.width, y: own.y },
    { x: own.x + own.width, y: own.y + own.height },
    { x: own.x, y: own.y + own.height },
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    const p = mat3.transformPoint(world, corner);
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const x = center.x + dx * cos - dy * sin;
    const y = center.y + dx * sin + dy * cos;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
