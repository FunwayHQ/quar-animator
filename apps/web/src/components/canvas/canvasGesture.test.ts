/**
 * The canvas gesture on its own (T2.3): a press is followed to one end, and a
 * lost pointer ends it as a release where it last was.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CanvasGesture, ClickCounter, type GestureSink } from './canvasGesture';

let holder: HTMLDivElement;

beforeEach(() => {
  holder = document.createElement('div');
  document.body.appendChild(holder);
});
afterEach(() => holder.remove());

const pointer = (type: string, init: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 10,
    clientY: 20,
    button: type === 'pointermove' ? -1 : 0,
    buttons: type === 'pointerup' ? 0 : 1,
    ...init,
  });

function follow() {
  const sink = { move: vi.fn(), up: vi.fn(), activeChange: vi.fn() } satisfies GestureSink;
  const gesture = new CanvasGesture(sink);
  const down = pointer('pointerdown');
  holder.dispatchEvent(down);
  gesture.begin(down, holder);
  return { gesture, sink };
}

describe('CanvasGesture', () => {
  it('follows a press to its pointerup, once, wherever it goes', () => {
    const { gesture, sink } = follow();
    expect(gesture.active).toBe(true);
    expect(holder.hasPointerCapture(1)).toBe(true);

    holder.dispatchEvent(pointer('pointermove', { clientX: 30 }));
    holder.dispatchEvent(pointer('pointerup', { clientX: 40 }));
    holder.dispatchEvent(pointer('pointerup', { clientX: 50 }));

    expect(sink.move).toHaveBeenCalledTimes(1);
    expect(sink.up).toHaveBeenCalledTimes(1);
    expect(sink.up.mock.calls[0]![0].clientX).toBe(40);
    expect(sink.up.mock.calls[0]![1]).toBe('up');
    expect(gesture.active).toBe(false);
    expect(holder.hasPointerCapture(1)).toBe(false);
    expect(sink.activeChange.mock.calls).toEqual([[true], [false]]);
  });

  it.each([
    ['pointercancel', () => holder.dispatchEvent(pointer('pointercancel')), 'cancel'],
    [
      'a lost capture',
      () => holder.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1 })),
      'lost',
    ],
    ['the window losing focus', () => window.dispatchEvent(new FocusEvent('blur')), 'blur'],
    [
      'a move with the button up',
      () => document.body.dispatchEvent(pointer('pointermove', { buttons: 0, clientX: 70 })),
      'released',
    ],
  ])('ends on %s, as a release where the pointer last was', (_what, lose, why) => {
    const { gesture, sink } = follow();
    holder.dispatchEvent(pointer('pointermove', { clientX: 60, shiftKey: true }));

    lose();

    expect(gesture.active).toBe(false);
    expect(sink.up).toHaveBeenCalledTimes(1);
    const [released, reason] = sink.up.mock.calls[0]!;
    expect(reason).toBe(why);
    expect(released).toMatchObject({ buttons: 0, pressure: 0, button: 0 });
    expect(released.clientX).toBe(why === 'released' ? 70 : 60);
    // After the end, moves aren't the gesture's
    document.body.dispatchEvent(pointer('pointermove', { clientX: 90 }));
    expect(sink.move).toHaveBeenCalledTimes(1);
  });

  it('tells the press’s own sink, when it brings one (a pan)', () => {
    const { gesture, sink } = follow();
    gesture.finish();
    const pan = { move: vi.fn(), up: vi.fn() } satisfies GestureSink;
    const down = pointer('pointerdown', { button: 1, buttons: 4 });
    gesture.begin(down, holder, pan);

    holder.dispatchEvent(pointer('pointermove', { buttons: 4 }));
    holder.dispatchEvent(pointer('pointerup', { button: 1 }));

    expect(pan.move).toHaveBeenCalledTimes(1);
    expect(pan.up).toHaveBeenCalledTimes(1);
    expect(sink.move).not.toHaveBeenCalled();
    // The next press is the default sink's again
    const again = pointer('pointerdown');
    gesture.begin(again, holder);
    holder.dispatchEvent(pointer('pointermove'));
    expect(sink.move).toHaveBeenCalledTimes(1);
  });

  it('ignores other pointers', () => {
    const { gesture, sink } = follow();
    holder.dispatchEvent(pointer('pointermove', { pointerId: 2 }));
    holder.dispatchEvent(pointer('pointerup', { pointerId: 2 }));
    expect(sink.move).not.toHaveBeenCalled();
    expect(sink.up).not.toHaveBeenCalled();
    expect(gesture.active).toBe(true);
  });

  it('stops without a release when aborted', () => {
    const { gesture, sink } = follow();
    gesture.abort();
    holder.dispatchEvent(pointer('pointerup'));
    expect(sink.up).not.toHaveBeenCalled();
    expect(gesture.active).toBe(false);
    expect(holder.hasPointerCapture(1)).toBe(false);
  });

  it('ends one press before following another', () => {
    const { gesture, sink } = follow();
    const second = pointer('pointerdown', { pointerId: 2 });
    gesture.finish();
    gesture.begin(second, holder);
    expect(sink.up).toHaveBeenCalledTimes(1);
    holder.dispatchEvent(pointer('pointerup', { pointerId: 2 }));
    expect(sink.up).toHaveBeenCalledTimes(2);
  });
});

describe('ClickCounter', () => {
  const press = (timeStamp: number, clientX = 0, button = 0) => ({
    timeStamp,
    clientX,
    clientY: 0,
    button,
  });

  it('counts presses close in time and place as one more click', () => {
    const clicks = new ClickCounter();
    expect(clicks.press(press(1000))).toBe(1);
    expect(clicks.press(press(1200, 3))).toBe(2);
    expect(clicks.press(press(1400, 3))).toBe(3);
  });

  it('starts again after a pause, a move away or another button', () => {
    const clicks = new ClickCounter();
    clicks.press(press(1000));
    expect(clicks.press(press(1600))).toBe(1);
    expect(clicks.press(press(1700, 20))).toBe(1);
    expect(clicks.press(press(1800, 20, 2))).toBe(1);
  });
});
