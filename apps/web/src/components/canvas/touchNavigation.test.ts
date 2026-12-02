/**
 * Fingers on the canvas (T7.2): one finger is the tools', two move the view
 * (pan by their middle, zoom by their spread about it) after giving up the
 * first finger's drag, fingers left from a pinch do nothing till lifted, and
 * a hand resting while the pen draws does nothing at all.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { TouchNavigation } from './touchNavigation';

const touch = (pointerId: number, clientX: number, clientY: number, type = 'touch') => ({
  pointerId,
  pointerType: type,
  clientX,
  clientY,
});

/** A pointer event on the document, as the browser sends one after a press. */
function send(type: string, pointerId: number, clientX = 0, clientY = 0, pointerType = 'touch') {
  document.dispatchEvent(
    new PointerEvent(type, { pointerId, pointerType, clientX, clientY, bubbles: true })
  );
}

let nav: TouchNavigation | null = null;
afterEach(() => nav?.dispose());

function setup() {
  const options = {
    origin: () => ({ left: 100, top: 50 }),
    pan: vi.fn(),
    zoomBy: vi.fn(),
    giveUpPress: vi.fn(),
    activeChange: vi.fn(),
  };
  nav = new TouchNavigation(options);
  return { nav, ...options };
}

describe('TouchNavigation', () => {
  it('leaves one finger, a mouse and a pen to the tools', () => {
    const { nav, giveUpPress } = setup();
    expect(nav.press(touch(1, 200, 200))).toBe(false);
    expect(nav.press(touch(9, 0, 0, 'mouse'))).toBe(false);
    send('pointerup', 1);
    expect(nav.press(touch(5, 0, 0, 'pen'))).toBe(false);
    expect(giveUpPress).not.toHaveBeenCalled();
    expect(nav.active).toBe(false);
  });

  it('a second finger gives up the first one’s drag; the two pan by their middle', () => {
    const { nav, pan, giveUpPress, activeChange } = setup();
    nav.press(touch(1, 200, 200));
    expect(nav.press(touch(2, 300, 200))).toBe(true);
    expect(giveUpPress).toHaveBeenCalledTimes(1);
    expect(activeChange).toHaveBeenLastCalledWith(true);
    expect(nav.active).toBe(true);

    // Both move 40 right and 10 down
    send('pointermove', 1, 240, 210);
    send('pointermove', 2, 340, 210);
    const moved = pan.mock.calls.reduce(
      (sum: { x: number; y: number }, [d]: [{ x: number; y: number }]) => ({
        x: sum.x + d.x,
        y: sum.y + d.y,
      }),
      { x: 0, y: 0 }
    );
    expect(moved).toEqual({ x: 40, y: 10 });
  });

  it('their spread zooms about the point between them, in the canvas’s pixels', () => {
    const { nav, zoomBy } = setup();
    nav.press(touch(1, 200, 200));
    nav.press(touch(2, 300, 200));
    // Apart from 100 to 200, about their middle (250, 200) → canvas (150, 150)
    send('pointermove', 1, 150, 200);
    send('pointermove', 2, 350, 200);
    const factor = zoomBy.mock.calls.reduce((product: number, [f]: [number]) => product * f, 1);
    expect(factor).toBeCloseTo(2);
    expect(zoomBy.mock.lastCall?.[1]).toEqual({ x: 150, y: 150 });
  });

  it('a finger left from a pinch is still the view’s until it’s lifted', () => {
    const { nav, pan, activeChange } = setup();
    nav.press(touch(1, 200, 200));
    nav.press(touch(2, 300, 200));
    send('pointerup', 2);
    expect(nav.active).toBe(true);
    // One finger alone moves nothing
    pan.mockClear();
    send('pointermove', 1, 260, 260);
    expect(pan).not.toHaveBeenCalled();
    // Another comes down: they pinch again, with no drag to give up
    expect(nav.press(touch(3, 400, 260))).toBe(true);
    send('pointerup', 1);
    send('pointerup', 3);
    expect(nav.active).toBe(false);
    expect(activeChange).toHaveBeenLastCalledWith(false);
    // Then one finger is the tools' again
    expect(nav.press(touch(4, 200, 200))).toBe(false);
  });

  it('a cancelled touch ends like a lifted one', () => {
    const { nav } = setup();
    nav.press(touch(1, 200, 200));
    nav.press(touch(2, 300, 200));
    send('pointercancel', 1);
    send('pointercancel', 2);
    expect(nav.active).toBe(false);
  });

  it('a hand resting on the screen while the pen draws does nothing', () => {
    const { nav, giveUpPress } = setup();
    expect(nav.press(touch(7, 200, 200, 'pen'))).toBe(false);
    expect(nav.press(touch(1, 400, 400))).toBe(true);
    expect(nav.press(touch(2, 450, 400))).toBe(true);
    expect(giveUpPress).not.toHaveBeenCalled();
    send('pointerup', 7, 0, 0, 'pen');
    send('pointerup', 1);
    send('pointerup', 2);
    // The pen lifted: a finger is the tools' again
    expect(nav.press(touch(3, 200, 200))).toBe(false);
  });

  it('a pen coming down gives up what a hand that landed first was doing', () => {
    const { nav, giveUpPress, pan } = setup();
    expect(nav.press(touch(1, 400, 400))).toBe(false);
    expect(nav.press(touch(7, 200, 200, 'pen'))).toBe(false);
    expect(giveUpPress).toHaveBeenCalledTimes(1);
    // The hand moving on does nothing
    send('pointermove', 1, 420, 430);
    expect(pan).not.toHaveBeenCalled();
    send('pointerup', 7, 0, 0, 'pen');
    send('pointerup', 1);
    expect(nav.active).toBe(false);
    expect(nav.press(touch(3, 200, 200))).toBe(false);
  });
});
