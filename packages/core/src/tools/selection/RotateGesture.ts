/**
 * Turning the selected layers by the rotate handle (T2.5). They turn about
 * one point (a layer's own pivot, else the middle of their frame); each turns
 * by the same angle on the page and its origin swings round the point with it.
 */

import type { Matrix3, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { mat3, vec2 } from '../../math';
import type { SelectionGesture } from './SelectionGesture';

interface TurningLayer {
  rotation: number;
  /** Its position, in its parent's space */
  position: Vector2;
  /** Its origin on the page */
  worldOrigin: Vector2;
  /** Page → its parent's space (null at the top level) */
  parentInverse: Matrix3 | null;
  /** −1 inside a flipped parent, where a turn on the page is the other way round in its own space */
  sign: 1 | -1;
}

export class RotateGesture implements SelectionGesture {
  readonly kind = 'rotate';
  changed = false;
  private readonly layers = new Map<string, TurningLayer>();
  /** The angle from the pivot to the press (radians). */
  private readonly initialAngle: number;
  /** Degrees turned so far, counted past ±180° (a turn and a half is 540°). */
  private turned = 0;

  /** `pivot` is the point they turn about and `from` the press, both in the world. */
  constructor(
    private readonly context: ToolContext,
    ids: string[],
    readonly pivot: Vector2,
    from: Vector2
  ) {
    this.initialAngle = Math.atan2(from.y - pivot.y, from.x - pivot.x);
    const sg = context.sceneGraph;
    for (const id of ids) {
      const node = sg.getNode(id);
      if (!node) continue;
      const world = sg.getWorldTransform(id);
      const parent = node.parent ? sg.getWorldTransform(node.parent) : null;
      this.layers.set(id, {
        rotation: node.transform.rotation,
        position: { ...node.transform.position },
        worldOrigin: { x: world.tx, y: world.ty },
        parentInverse: parent ? mat3.invert(parent) : null,
        sign: parent && parent.a * parent.d - parent.b * parent.c < 0 ? -1 : 1,
      });
    }
  }

  /** Shift: one layer lands on 15° angles (0, 15, 30…); several turn by 15° steps. */
  update(world: Vector2, constrained: boolean): void {
    this.changed = true;
    const { pivot } = this;
    const currentAngle = Math.atan2(world.y - pivot.y, world.x - pivot.x);

    // Kept continuous with the last move: atan2 jumps by 360° at the ±180°
    // seam, and a keyframed rotation tweens by its degrees, so a jump would
    // spin the wrong way
    const raw = (currentAngle - this.initialAngle) * (180 / Math.PI);
    this.turned = raw + 360 * Math.round((this.turned - raw) / 360);
    let delta = this.turned;

    if (constrained) {
      const only = this.layers.size === 1 ? [...this.layers.values()][0] : undefined;
      if (only) {
        const target = Math.round((only.rotation + only.sign * delta) / 15) * 15;
        delta = (target - only.rotation) * only.sign;
      } else {
        delta = Math.round(delta / 15) * 15;
      }
    }

    const rad = delta * (Math.PI / 180);
    const sg = this.context.sceneGraph;
    for (const [id, start] of this.layers) {
      const node = sg.getNode(id);
      if (!node) continue;

      let position = start.position;
      const offset = vec2.subtract(start.worldOrigin, pivot);
      if (Math.abs(offset.x) > 1e-9 || Math.abs(offset.y) > 1e-9) {
        const swung = vec2.add(pivot, vec2.rotate(offset, rad));
        position = start.parentInverse ? mat3.transformPoint(start.parentInverse, swung) : swung;
      }

      sg.updateNode(id, {
        transform: {
          ...node.transform,
          rotation: start.rotation + start.sign * delta,
          position: { ...position },
        },
      });
    }
  }

  /** The turned layers are keyed turned, and those whose origin swung round the pivot moved too. */
  commit(): void {
    if (!this.changed) return;
    const sg = this.context.sceneGraph;
    const moved = new Set(
      [...this.layers]
        .filter(([id, start]) => {
          const now = sg.getNode(id)?.transform.position;
          return now && (now.x !== start.position.x || now.y !== start.position.y);
        })
        .map(([id]) => id)
    );
    this.context.onTransformComplete?.(new Set(this.layers.keys()), 'rotate');
    if (moved.size > 0) this.context.onTransformComplete?.(moved, 'move');
  }

  cancel(): void {
    const sg = this.context.sceneGraph;
    for (const [id, start] of this.layers) {
      const node = sg.getNode(id);
      if (!node) continue;
      sg.updateNode(id, {
        transform: { ...node.transform, rotation: start.rotation, position: { ...start.position } },
      });
    }
  }
}
