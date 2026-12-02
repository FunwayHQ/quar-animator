/**
 * The canvas draws when something changed, not every frame (T4.6).
 */

import { describe, it, expect } from 'vitest';
import { createDrawScheduler } from './drawOnDemand';

/** Frames 16 ms apart from `from`, each drawn when asked; how many were. */
function run(scheduler: ReturnType<typeof createDrawScheduler>, from: number, frames: number) {
  let drawn = 0;
  for (let i = 0; i < frames; i++) {
    const now = from + i * 16;
    if (scheduler.shouldDraw(now)) {
      drawn++;
      scheduler.drew(now, false);
    }
  }
  return drawn;
}

describe('createDrawScheduler', () => {
  it('draws the first frame, then none while nothing changes', () => {
    const scheduler = createDrawScheduler();
    expect(run(scheduler, 0, 30)).toBe(1);
  });

  it('draws once after a change, however many changes', () => {
    const scheduler = createDrawScheduler();
    run(scheduler, 0, 5);
    scheduler.invalidate();
    scheduler.invalidate();
    expect(run(scheduler, 100, 10)).toBe(1);
  });

  it('keeps drawing while a frame asks for the next', () => {
    const scheduler = createDrawScheduler();
    let drawn = 0;
    for (let i = 0; i < 10; i++) {
      if (scheduler.shouldDraw(i * 16)) {
        drawn++;
        // A picture still loading for the first five frames
        scheduler.drew(i * 16, i < 4);
      }
    }
    expect(drawn).toBe(5);
  });

  it('draws when a font arrives', () => {
    let generation = 0;
    const scheduler = createDrawScheduler({ generation: () => generation });
    run(scheduler, 0, 5);
    generation++;
    expect(run(scheduler, 100, 5)).toBe(1);
  });

  it('draws now and then all the same (the backstop)', () => {
    const scheduler = createDrawScheduler({ backstopMs: 1000 });
    // 3 s of frames: the first, then one a second
    expect(run(scheduler, 0, 188)).toBe(3);
  });
});
