import { describe, it, expect } from 'vitest';
import { wheelPixels, wheelZoomFactor, WHEEL_LINE_PIXELS } from './wheelZoom';

/** A pinch, or a wheel turned with Ctrl/Cmd held: the events that zoom (T6.23). */
const zoom = (deltaY: number, deltaMode = 0) => wheelZoomFactor({ deltaY, deltaMode }, 600);

describe('wheelZoomFactor (C11, T6.23)', () => {
  it('a notch in and one out multiply to no zoom at all', () => {
    expect(zoom(-100) * zoom(100)).toBeCloseTo(1, 12);
    expect(zoom(-4) * zoom(4)).toBeCloseTo(1, 12);
  });

  it('fingers apart (scrolling up) zoom in, together zoom out', () => {
    expect(zoom(-4)).toBeGreaterThan(1);
    expect(zoom(4)).toBeLessThan(1);
  });

  it('a pinch follows the fingers, but a wheel notch steps no more than 1.25×', () => {
    expect(zoom(-4)).toBeCloseTo(Math.exp(0.04), 12);
    expect(zoom(-100)).toBeCloseTo(1.25, 12);
    expect(zoom(5000)).toBeCloseTo(0.8, 12);
  });

  it('counts lines and pages in pixels', () => {
    expect(wheelPixels(3, 1, 600)).toBe(3 * WHEEL_LINE_PIXELS);
    expect(wheelPixels(1, 2, 600)).toBe(600);
    expect(zoom(0.1, 1)).toBeCloseTo(zoom(0.1 * WHEEL_LINE_PIXELS), 12);
  });
});
