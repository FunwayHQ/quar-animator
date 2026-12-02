/**
 * A move's samples (T6.16, D20). The browser hands a fast move's in-between
 * positions over as one event, its coalesced events; a tool that paints takes
 * each, so a quick curve isn't cut into straight lines between frames.
 */
export function pointerSamples(event: PointerEvent): PointerEvent[] {
  const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
  return samples.length > 0 ? samples : [event];
}
