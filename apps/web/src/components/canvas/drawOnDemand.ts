/**
 * When the canvas draws (T4.6, C24): not on every animation frame, but on the
 * first after something it shows changed. A still scene was drawn 60 times a
 * second for nothing: 1,284 layers kept the GPU process at about 70% of a core.
 *
 * - `invalidate` says something changed (the scene, the camera, the store, a
 *   press…): the next frame draws.
 * - A frame that couldn't show everything yet (a picture still loading, a
 *   video playing or being decoded, a frame that failed) asks for the next.
 * - Loaded fonts are watched by their generation, as text waits for them.
 * - A backstop draws now and then whatever happens, so anything that changes
 *   the picture without saying so is shown within a second, not never.
 * - Changes made while a frame is drawn (IK posing the bones it's about to
 *   draw) are the frame's own: the canvas doesn't pass them on.
 */

export interface DrawScheduler {
  /** Something the canvas shows changed: draw on the next frame. */
  invalidate(): void;
  /** At an animation frame (its time in ms): whether to draw it. */
  shouldDraw(now: number): boolean;
  /** A frame was drawn at `now`; `wantsMore` asks for the next one too. */
  drew(now: number, wantsMore: boolean): void;
}

export interface DrawSchedulerOptions {
  /** The longest the canvas goes without drawing, in ms (1000). */
  backstopMs?: number;
  /** A count that changes when fonts load (FontManager.generation). */
  generation?: () => number;
}

export function createDrawScheduler({
  backstopMs = 1000,
  generation,
}: DrawSchedulerOptions = {}): DrawScheduler {
  let dirty = true;
  let lastDraw = -Infinity;
  let lastGeneration = generation?.();
  return {
    invalidate() {
      dirty = true;
    },
    shouldDraw(now) {
      const fonts = generation?.();
      if (fonts !== lastGeneration) {
        lastGeneration = fonts;
        dirty = true;
      }
      return dirty || now - lastDraw >= backstopMs;
    },
    drew(now, wantsMore) {
      lastDraw = now;
      dirty = wantsMore;
    },
  };
}
