/**
 * A drag of the Direct Selection tool's (T2.6): picked points, a handle, a
 * bent segment, or a marquee picking points, from its press to its release.
 *
 *   new (press) → update … (each move) → commit (release) | cancel (Escape, a tool switch)
 *
 * The tool around it owns the undo step (`beginChange`, given to the
 * gesture, begins it at the first write; a cancel takes it back).
 */

import type { Matrix3, Node, Rect, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { mat3, rect, screenTolerance, vec2 } from '../../math';
import { pointsSnapshot } from '../../path/vertexSource';

export interface DirectGesture {
  readonly kind: 'points' | 'handle' | 'bend' | 'marquee';
  /** Whether it has changed the scene: before it, a release changes nothing. */
  readonly changed: boolean;
  /**
   * The pointer is at `world`; `free` (Alt or Ctrl held) breaks a handle
   * from its twin, and `constrain` (Shift) holds the drag to 45° steps.
   */
  update(world: Vector2, free: boolean, constrain: boolean): void;
  /** Released: the app hears what changed (keyframes). */
  commit(): void;
  /** Given up: every point as it was at the press. */
  cancel(): void;
}

/** A matrix's linear part (rotation, scale, skew): how it maps offsets such as handles. */
export function linearPart(m: Matrix3): Matrix3 {
  return { a: m.a, b: m.b, c: m.c, d: m.d, tx: 0, ty: 0 };
}

/** Page offsets → offsets in the space a point is drawn from (`frame`); null when it can't be inverted. */
export function offsetToLocal(frame: Matrix3): Matrix3 | null {
  return mat3.invert(linearPart(frame));
}

/** An offset on the page in the space `toLocal` maps into (as it is, without one). */
export function localOffset(toLocal: Matrix3 | null, offset: Vector2): Vector2 {
  return toLocal ? mat3.transformPoint(toLocal, offset) : offset;
}

/**
 * A drag that edits layers' points: it keeps each layer's points as they
 * were, begins the undo step at its first write, and Escape puts them back.
 */
export abstract class PointsEdit implements DirectGesture {
  abstract readonly kind: 'points' | 'handle' | 'bend';
  changed = false;
  private readonly originals = new Map<string, Partial<Node>>();

  constructor(
    protected readonly context: ToolContext,
    /** Begins the undo step, the layers edited known (shapes among them become paths). */
    private readonly beginChange: (edited: Set<string>) => void
  ) {}

  abstract update(world: Vector2, free: boolean, constrain: boolean): void;

  /** The layers it edits, keyed after a change as an edit of their points. */
  protected abstract get edited(): Set<string>;

  commit(): void {
    if (this.changed) this.context.onTransformComplete?.(this.edited, 'vertex-move');
  }

  cancel(): void {
    for (const [id, points] of this.originals) this.context.sceneGraph.updateNode(id, points);
  }

  /** Keep a layer's points as they are, before the drag changes them. */
  protected remember(node: Node): void {
    if (this.originals.has(node.id)) return;
    const snapshot = pointsSnapshot(node);
    if (snapshot) this.originals.set(node.id, snapshot);
  }

  /** The drag's first change: its undo step begins. */
  protected start(): void {
    if (this.changed) return;
    this.changed = true;
    this.beginChange(this.edited);
  }

  /** One write of a layer's points. */
  protected write(id: string, change: Partial<Node>): void {
    this.start();
    this.context.sceneGraph.updateNode(id, change);
  }
}

/**
 * A drag from off the path's points: past a few pixels, a box that picks the
 * points inside on release; else it was a click, which picks a layer.
 */
export class MarqueeGesture implements DirectGesture {
  readonly kind = 'marquee';
  readonly changed = false;
  /** The box so far (none while it may still be a click). */
  rect: Rect | null = null;

  constructor(
    private readonly context: ToolContext,
    private readonly from: Vector2,
    /** Whether the points it picks add to those picked (Shift, Ctrl/Cmd). */
    readonly additive: boolean
  ) {}

  update(world: Vector2): void {
    if (
      this.rect ||
      vec2.distance(world, this.from) > screenTolerance(3, this.context.camera.zoom)
    ) {
      this.rect = rect.fromPoints(this.from, world);
    }
  }

  commit(): void {}

  cancel(): void {
    this.rect = null;
  }
}
