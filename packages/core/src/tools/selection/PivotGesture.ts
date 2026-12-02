/**
 * A drag of a layer's pivot (T7.4, S23): from the ring the canvas draws,
 * to where it's let go, snapping to the corners, side middles and middle of
 * the layer's frame. Nothing changes until the release: then the app moves
 * the pivot there, the layer staying where it is (selection/pivot.ts).
 */

import type { Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { vec2 } from '../../math';
import type { SelectionGesture } from './SelectionGesture';

export class PivotGesture implements SelectionGesture {
  readonly kind = 'pivot' as const;
  changed = false;
  /** Where the pivot is now, in the world. */
  at: Vector2;

  /**
   * `from` is the pivot as the press found it, `press` the press, `snaps`
   * the points it snaps to within `snapDistance`, all in the world.
   */
  constructor(
    private readonly context: ToolContext,
    readonly nodeId: string,
    private readonly from: Vector2,
    private readonly press: Vector2,
    private readonly snaps: Vector2[],
    private readonly snapDistance: number
  ) {
    this.at = { ...from };
  }

  update(world: Vector2): void {
    this.changed = true;
    const dragged = vec2.add(this.from, vec2.subtract(world, this.press));
    let best: Vector2 | null = null;
    let bestDistance = this.snapDistance;
    for (const snap of this.snaps) {
      const distance = vec2.distance(snap, dragged);
      if (distance <= bestDistance) {
        best = snap;
        bestDistance = distance;
      }
    }
    this.at = best ? { ...best } : dragged;
  }

  /** Let go: the app moves the pivot here. False when it wouldn't. */
  commit(): boolean {
    return this.changed ? (this.context.setPivot?.(this.nodeId, this.at, true) ?? false) : false;
  }

  /** Nothing moved before the release: nothing to put back. */
  cancel(): void {}
}
