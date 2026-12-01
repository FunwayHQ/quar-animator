/**
 * How far a wheel or pinch event zooms the canvas (C11): by a factor, so a
 * notch in and a notch out come back to the same zoom; the same for wheels
 * that scroll by lines or pages as for ones that scroll by pixels; never
 * more than twice or half in one event.
 */

/** Pixels a line of scrolling is (Firefox's wheels scroll by lines). */
export const WHEEL_LINE_PIXELS = 40;
/** Zoom per pixel scrolled by a plain wheel: a 100-pixel notch is about 22%. */
const WHEEL_RATE = 0.002;
/**
 * Zoom per pixel of a pinch, which the browser sends as Ctrl+wheel in many
 * small events. A mouse wheel turned with Ctrl held sends one big event a
 * notch: the cap per event keeps that to a plain notch's step or so.
 */
const PINCH_RATE = 0.01;
const PINCH_MAX_STEP = Math.log(1.25);
/** The most one plain wheel event zooms: twice, or half. */
const WHEEL_MAX_STEP = Math.LN2;

interface WheelLike {
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** A wheel delta in pixels, whatever unit the browser gave it in. */
export function wheelPixels(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === 1) return delta * WHEEL_LINE_PIXELS;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/** The factor a wheel or pinch event multiplies the zoom by (scrolling down zooms out). */
export function wheelZoomFactor(event: WheelLike, pageSize: number): number {
  const pixels = wheelPixels(event.deltaY, event.deltaMode, pageSize);
  const pinch = event.ctrlKey || event.metaKey;
  const max = pinch ? PINCH_MAX_STEP : WHEEL_MAX_STEP;
  const step = -pixels * (pinch ? PINCH_RATE : WHEEL_RATE);
  return Math.exp(Math.max(-max, Math.min(max, step)));
}
