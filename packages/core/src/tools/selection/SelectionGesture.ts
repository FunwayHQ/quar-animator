/**
 * A drag of the Selection tool's (T2.5, S28): a move, a resize or a turn of
 * the selected layers, from its press to its release.
 *
 *   new (press) → update … (each move) → commit (release) | cancel (Escape, a tool switch)
 *
 * A gesture changes the scene graph; the tool around it owns the undo step
 * (its first update begins it, a cancel takes it back) and the mode.
 */

import type { Vector2 } from '@quar/types';

export interface SelectionGesture {
  readonly kind: 'move' | 'resize' | 'rotate' | 'pivot';
  /** Whether an update has come: before it, a release changes nothing. */
  readonly changed: boolean;
  /** The pointer is at `world` (Shift and Alt as held): the layers follow. */
  update(world: Vector2, shift: boolean, alt: boolean): void;
  /** Released: the app hears what changed (keyframes, a change of parent). */
  commit(): void;
  /** Given up: every layer as it was at the press. */
  cancel(): void;
}
