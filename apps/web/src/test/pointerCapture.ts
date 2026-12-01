/**
 * Pointer capture for jsdom, which has none: `setPointerCapture`,
 * `releasePointerCapture` and `hasPointerCapture` on every element, kept as
 * a browser keeps them (T2.0).
 *
 * A capture asked for takes effect when the browser next "processes pending
 * pointer capture": before the next pointer event for that pointer, and after
 * a pointerup or pointercancel, which release it. The element that loses it
 * gets `lostpointercapture`; the one that gains it, `gotpointercapture`. The
 * canvas harness (canvasHarness.tsx) does that processing and sends a captured
 * pointer's events to the element that holds it. Events fired any other way
 * (fireEvent) aren't routed: there the methods only keep the record.
 *
 * An element that sets its own `setPointerCapture` (a test's mock) shadows
 * these.
 */

/** Who holds each pointer now. */
const captured = new Map<number, Element>();
/** Asked for since: an element, or null for a release. */
const pending = new Map<number, Element | null>();

/** The element a pointer's events go to now, if one holds it. */
export function pointerCaptureTarget(pointerId: number): Element | null {
  const holder = captured.get(pointerId);
  return holder?.isConnected ? holder : null;
}

function captureEvent(type: 'gotpointercapture' | 'lostpointercapture', pointerId: number) {
  return new PointerEvent(type, { pointerId, bubbles: true, composed: true });
}

/**
 * Process the pending capture of a pointer, as the browser does before its next
 * event and after its release. An element taken out of the page loses it.
 */
export function processPendingPointerCapture(pointerId: number): void {
  const holder = captured.get(pointerId) ?? null;
  let next = pending.has(pointerId) ? (pending.get(pointerId) ?? null) : holder;
  pending.delete(pointerId);
  if (next && !next.isConnected) next = null;
  if (holder === next) {
    if (holder && !holder.isConnected) captured.delete(pointerId);
    return;
  }
  if (holder) {
    captured.delete(pointerId);
    (holder.isConnected ? holder : document).dispatchEvent(
      captureEvent('lostpointercapture', pointerId)
    );
  }
  if (next) {
    captured.set(pointerId, next);
    next.dispatchEvent(captureEvent('gotpointercapture', pointerId));
  }
}

/** A pointerup or pointercancel lets the pointer go (implicit release). */
export function releasePointerAfterUp(pointerId: number): void {
  pending.set(pointerId, null);
  processPendingPointerCapture(pointerId);
}

/** Forget every capture (between tests). */
export function resetPointerCapture(): void {
  captured.clear();
  pending.clear();
}

/** Give elements the pointer capture methods jsdom lacks. */
export function installPointerCapture(): void {
  const proto = Element.prototype as Element & Record<string, unknown>;
  if (typeof proto.setPointerCapture === 'function') return;
  Object.defineProperties(Element.prototype, {
    setPointerCapture: {
      configurable: true,
      writable: true,
      value(this: Element, pointerId: number) {
        if (!this.isConnected) throw new DOMException('Not in the page', 'InvalidStateError');
        pending.set(pointerId, this);
      },
    },
    releasePointerCapture: {
      configurable: true,
      writable: true,
      value(this: Element, pointerId: number) {
        if (this.hasPointerCapture(pointerId)) pending.set(pointerId, null);
      },
    },
    hasPointerCapture: {
      configurable: true,
      writable: true,
      value(this: Element, pointerId: number) {
        const holder = pending.has(pointerId) ? pending.get(pointerId) : captured.get(pointerId);
        return holder === this;
      },
    },
  });
}
