import { describe, it, expect } from 'vitest';
import { wheelPixels, wheelZoomFactor, WHEEL_LINE_PIXELS } from './wheelZoom';

const wheel = (deltaY: number, more: Partial<Parameters<typeof wheelZoomFactor>[0]> = {}) =>
  wheelZoomFactor({ deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, ...more }, 600);

describe('wheelZoomFactor (C11)', () => {
  it('a notch in and one out multiply to no zoom at all', () => {
    expect(wheel(-100) * wheel(100)).toBeCloseTo(1, 12);
    expect(wheel(-4, { ctrlKey: true }) * wheel(4, { ctrlKey: true })).toBeCloseTo(1, 12);
  });

  it('scrolling up zooms in, down zooms out', () => {
    expect(wheel(-100)).toBeGreaterThan(1);
    expect(wheel(100)).toBeLessThan(1);
  });

  it('zooms at most twice or half in one event', () => {
    expect(wheel(1200)).toBeCloseTo(0.5, 12);
    expect(wheel(-5000)).toBeCloseTo(2, 12);
  });

  it('a pinch zooms faster per pixel, but a Ctrl+wheel notch no more than a notch or so', () => {
    expect(wheel(-4, { ctrlKey: true })).toBeGreaterThan(wheel(-4));
    expect(wheel(-100, { ctrlKey: true })).toBeLessThanOrEqual(1.25 + 1e-12);
  });

  it('counts lines and pages in pixels', () => {
    expect(wheelPixels(3, 1, 600)).toBe(3 * WHEEL_LINE_PIXELS);
    expect(wheelPixels(1, 2, 600)).toBe(600);
    expect(wheel(3, { deltaMode: 1 })).toBeCloseTo(wheel(3 * WHEEL_LINE_PIXELS), 12);
  });
});
