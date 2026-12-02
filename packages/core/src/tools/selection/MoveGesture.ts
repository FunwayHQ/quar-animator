/**
 * Moving the selected layers by dragging them (T2.5). The selection's box
 * snaps once, in the world (S5): every layer then moves by the same world
 * delta, so gaps between them hold and layers in groups or on artboards land
 * on the grid and guides as drawn. A released move puts what it dropped onto
 * an artboard into it, and what it took off one out. Shift keeps it on one
 * axis (S17): across or up and down, whichever the pointer has gone further on.
 */

import type { Node, Rect, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import type { SceneGraph } from '../../SceneGraph';
import { guideAxis, type SmartGuide } from '../smartGuides';
import { mat3, vec2 } from '../../math';
import type { SelectionGesture } from './SelectionGesture';

/** Where a moved box snaps to: its shift, and the smart guides that decided it. */
export type MoveSnap = (box: Rect) => { offset: Vector2; guides: SmartGuide[] };

/** A world-space delta in `node`'s parent's space, so layers in scaled or turned groups follow the pointer. */
export function worldDeltaToLocal(
  sceneGraph: SceneGraph,
  node: Node,
  worldDelta: Vector2
): Vector2 {
  if (!node.parent) return worldDelta;
  const pw = sceneGraph.getWorldTransform(node.parent);
  const linear = { a: pw.a, b: pw.b, c: pw.c, d: pw.d, tx: 0, ty: 0 };
  const inv = mat3.invert(linear);
  return inv ? mat3.transformPoint(inv, worldDelta) : worldDelta;
}

export function translateRect(bounds: Rect, offset: Vector2): Rect {
  return { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y };
}

/** `v` with only its `axis` part (all of it with no axis). */
function onAxis(v: Vector2, axis: 'x' | 'y' | null): Vector2 {
  if (axis === 'x') return { x: v.x, y: 0 };
  if (axis === 'y') return { x: 0, y: v.y };
  return v;
}

export class MoveGesture implements SelectionGesture {
  readonly kind = 'move';
  changed = false;
  /** Each moving layer's position at the press, in its parent's space. */
  private readonly start = new Map<string, Vector2>();

  /**
   * `ids` are the layers that move (the movable selection), `from` the press
   * in the world, `box` their world box then (null: no snapping).
   */
  constructor(
    private readonly context: ToolContext,
    ids: string[],
    private readonly from: Vector2,
    private readonly box: Rect | null,
    private readonly snap: MoveSnap,
    private readonly showGuides: (guides: SmartGuide[]) => void
  ) {
    for (const id of ids) {
      const node = context.sceneGraph.getNode(id);
      if (node) this.start.set(id, { ...node.transform.position });
    }
  }

  /** The layers moving. */
  get ids(): Set<string> {
    return new Set(this.start.keys());
  }

  update(world: Vector2, shift = false): void {
    this.changed = true;
    const sg = this.context.sceneGraph;
    const moved = vec2.subtract(world, this.from);
    const axis = shift ? (Math.abs(moved.x) >= Math.abs(moved.y) ? 'x' : 'y') : null;
    const pointerDelta = onAxis(moved, axis);
    const snap = this.box
      ? this.snap(translateRect(this.box, pointerDelta))
      : { offset: { x: 0, y: 0 }, guides: [] };
    // Locked, it snaps and shows guides only along the axis it moves on
    this.showGuides(axis ? snap.guides.filter((guide) => guideAxis(guide) === axis) : snap.guides);
    const worldDelta = vec2.add(pointerDelta, onAxis(snap.offset, axis));

    for (const [id, startPos] of this.start) {
      const node = sg.getNode(id);
      if (!node) continue;
      const position = vec2.add(startPos, worldDeltaToLocal(sg, node, worldDelta));
      sg.updateNode(id, { transform: { ...node.transform, position } });
    }
  }

  /**
   * Keyed where it was moved, before a change of parent re-expresses the keys
   * in the new parent's space. Only the layers moved: not locked ones, a moved
   * group's content or a mesh its bones carried (S9).
   */
  commit(): void {
    if (!this.changed) return;
    const moved = this.ids;
    this.context.onTransformComplete?.(moved, 'move');
    reparentAfterMove(this.context, moved);
  }

  cancel(): void {
    const sg = this.context.sceneGraph;
    for (const [id, position] of this.start) {
      const node = sg.getNode(id);
      if (node) sg.updateNode(id, { transform: { ...node.transform, position } });
    }
    this.showGuides([]);
  }
}

/** The deepest visible artboard holding a world-space point. */
export function artboardAtPoint(sceneGraph: SceneGraph, worldPoint: Vector2): Node | null {
  let deepest: Node | null = null;
  let deepestDepth = -1;

  const visit = (nodeId: string, depth: number): void => {
    const node = sceneGraph.getNode(nodeId);
    if (!node || !node.visible || node.type !== 'artboard') return;
    const inv = mat3.invert(sceneGraph.getWorldTransform(nodeId));
    if (!inv) return;
    const local = mat3.transformPoint(inv, worldPoint);
    const hw = node.width / 2;
    const hh = node.height / 2;
    if (local.x >= -hw && local.x <= hw && local.y >= -hh && local.y <= hh) {
      if (depth > deepestDepth) {
        deepest = node;
        deepestDepth = depth;
      }
      for (const childId of node.children) visit(childId, depth + 1);
    }
  };

  for (const rootNode of sceneGraph.getRootNodes()) visit(rootNode.id, 0);
  return deepest;
}

/**
 * Moved layers whose middle lands on an artboard go into it, and those taken
 * off one come out: the editor re-expresses the whole placement in the new
 * parent's space (rotation, scale, keyframes and binding with it). Only free
 * layers and an artboard's own move: a group's, a bone's or a symbol
 * instance's children keep their parent, and artboards stay where they are.
 */
function reparentAfterMove(context: ToolContext, movedIds: Set<string>): void {
  const sg = context.sceneGraph;
  for (const id of movedIds) {
    const node = sg.getNode(id);
    if (!node || node.type === 'artboard') continue;

    const currentParent = node.parent;
    if (currentParent !== null && sg.getNode(currentParent)?.type !== 'artboard') continue;

    const wt = sg.getWorldTransform(id);
    const center = mat3.transformPoint(wt, { x: 0, y: 0 });
    const targetParentId = artboardAtPoint(sg, center)?.id ?? null;

    if (targetParentId === currentParent || targetParentId === id) continue;
    // Not into a layer that's also moving
    if (targetParentId && movedIds.has(targetParentId)) continue;

    context.moveNodeKeepingPlacement(id, targetParentId);
  }
}
