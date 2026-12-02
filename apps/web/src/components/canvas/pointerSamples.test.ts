/**
 * A fast move's in-between samples, for the tools that paint (D20).
 */

import { describe, it, expect } from 'vitest';
import { pointerSamples } from './pointerSamples';

describe('pointerSamples', () => {
  it('the coalesced samples when the browser has them', () => {
    const a = { clientX: 1 } as PointerEvent;
    const b = { clientX: 2 } as PointerEvent;
    const move = { clientX: 2, getCoalescedEvents: () => [a, b] } as unknown as PointerEvent;
    expect(pointerSamples(move)).toEqual([a, b]);
  });

  it('the move itself without them, or when there are none', () => {
    const bare = { clientX: 3 } as PointerEvent;
    expect(pointerSamples(bare)).toEqual([bare]);
    const none = { clientX: 4, getCoalescedEvents: () => [] } as unknown as PointerEvent;
    expect(pointerSamples(none)).toEqual([none]);
  });
});
