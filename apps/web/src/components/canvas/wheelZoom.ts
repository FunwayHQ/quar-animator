/**
 * How far a zooming wheel event zooms the canvas (C11, T6.23): a trackpad
 * pinch, which the browser sends as Ctrl+wheel in many small events, or a
 * wheel turned with Ctrl/Cmd held. By a factor, so a notch in and a notch
 * out come back to the same zoom, and the same for wheels that scroll by
 * lines or pages as for ones that scroll by pixels. A plain scroll pans
 * (Q1, as in Figma).
 */

/** Pixels a line of scrolling is (Firefox's wheels scroll by lines). */
export const WHEEL_LINE_PIXELS = 40;
/** Zoom per pixel: a pinch follows the fingers. */
const ZOOM_RATE = 0.01;
/**
 * The most one event zooms. A mouse wheel turned with Ctrl held sends one
 * big event a notch: this keeps it to a 1.25× step.
 */
const MAX_STEP = Math.log(1.25);

interface WheelLike {
  deltaY: number;
  deltaMode: number;
}

/** A wheel delta in pixels, whatever unit the browser gave it in. */
export function wheelPixels(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === 1) return delta * WHEEL_LINE_PIXELS;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/** The factor a zooming wheel event multiplies the zoom by (scrolling down zooms out). */
export function wheelZoomFactor(event: WheelLike, pageSize: number): number {
  const step = -wheelPixels(event.deltaY, event.deltaMode, pageSize) * ZOOM_RATE;
  return Math.exp(Math.max(-MAX_STEP, Math.min(MAX_STEP, step)));
}
