/**
 * The canvas's keys in one place (T5.2, C21): its key handler, and the three
 * window listeners that sent it keys from elsewhere (the editing keys; group
 * and join; booleans, Convert to Path, Outline Stroke, Create Symbol), each
 * with its own keys and its own focus check, read one table now.
 */

import { describe, it, expect } from 'vitest';
import { canvasCommand, canvasTakesKey } from './canvasKeys';

type Press = Partial<Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'metaKey'>> & {
  ctrl?: boolean;
};

const press = ({ ctrl, ...rest }: Press) => ({
  key: '',
  code: '',
  ctrlKey: ctrl ?? false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...rest,
});

describe('canvasCommand', () => {
  it('names what each of the canvas’s keys does', () => {
    const cases: [Press, string | null][] = [
      [{ key: ' ', code: 'Space' }, 'pan-key'],
      [{ ctrl: true, key: '0', code: 'Digit0' }, 'fit'],
      [{ ctrl: true, key: '1', code: 'Digit1' }, 'zoom-100'],
      [{ metaKey: true, key: '=', code: 'Equal' }, 'zoom-in'],
      [{ ctrl: true, key: '+', code: 'NumpadAdd' }, 'zoom-in'],
      [{ ctrl: true, key: '-', code: 'Minus' }, 'zoom-out'],
      [{ ctrl: true, key: ']' }, 'bring-forward'],
      [{ ctrl: true, shiftKey: true, key: ']' }, 'bring-to-front'],
      [{ ctrl: true, key: '[' }, 'send-backward'],
      [{ ctrl: true, shiftKey: true, key: '[' }, 'send-to-back'],
      [{ ctrl: true, key: 'c' }, 'browser'],
      [{ ctrl: true, key: 'x' }, 'browser'],
      [{ ctrl: true, key: 'v' }, 'browser'],
      [{ ctrl: true, key: 'g' }, 'group'],
      [{ ctrl: true, shiftKey: true, key: 'G' }, 'ungroup'],
      [{ metaKey: true, key: 'j' }, 'join'],
      [{ ctrl: true, key: 'd' }, 'duplicate'],
      [{ ctrl: true, key: 'a' }, 'select-all'],
      [{ key: 'Delete' }, 'delete'],
      [{ key: 'Backspace' }, 'delete'],
      [{ ctrl: true, shiftKey: true, key: 'U' }, 'union'],
      [{ ctrl: true, shiftKey: true, key: 'D' }, 'subtract'],
      [{ ctrl: true, shiftKey: true, key: 'I' }, 'intersect'],
      [{ ctrl: true, shiftKey: true, key: 'X' }, 'exclude'],
      [{ metaKey: true, shiftKey: true, key: 'P' }, 'convert-to-path'],
      [{ ctrl: true, shiftKey: true, key: 'O' }, 'outline-stroke'],
      [{ ctrl: true, shiftKey: true, key: 'K' }, 'create-symbol'],
      // The tool's
      [{ key: 'ArrowLeft' }, null],
      [{ key: 'Enter' }, null],
      [{ key: 'Escape' }, null],
      [{ key: 'v' }, null],
      [{ ctrl: true, shiftKey: true, key: 'J' }, null],
      [{ ctrl: true, altKey: true, key: 'j' }, null],
    ];
    for (const [keys, command] of cases) {
      expect([keys, canvasCommand(press(keys), false)]).toEqual([keys, command]);
    }
  });

  it('leaves the symbol being edited on Escape, else gives Escape to the tool', () => {
    expect(canvasCommand(press({ key: 'Escape' }), true)).toBe('leave-symbol');
    expect(canvasCommand(press({ key: 'Escape' }), false)).toBeNull();
  });
});

describe('canvasTakesKey: the keys the canvas takes with the focus elsewhere', () => {
  const takes = (keys: Press, tool = 'selection' as const) => canvasTakesKey(press(keys), tool);

  it('takes the commands that act on the selection, as the menus do', () => {
    for (const keys of [
      { ctrl: true, key: 'g' },
      { ctrl: true, shiftKey: true, key: 'G' },
      { ctrl: true, key: 'j' },
      { ctrl: true, key: 'd' },
      { metaKey: true, key: 'a' },
      { ctrl: true, key: ']' },
      { ctrl: true, shiftKey: true, key: '[' },
      { ctrl: true, shiftKey: true, key: 'U' },
      { ctrl: true, shiftKey: true, key: 'D' },
      { ctrl: true, shiftKey: true, key: 'K' },
      { key: 'Delete' },
      { key: 'Backspace' },
    ]) {
      expect([keys, takes(keys)]).toEqual([keys, true]);
    }
  });

  it('takes the arrows, Shift or not, to nudge', () => {
    expect(takes({ key: 'ArrowUp' })).toBe(true);
    expect(takes({ key: 'ArrowLeft', shiftKey: true })).toBe(true);
    expect(takes({ key: 'ArrowLeft', ctrl: true })).toBe(false);
  });

  it('takes a brush’s keys while its tool is active', () => {
    expect(takes({ key: '[' })).toBe(false);
    expect(canvasTakesKey(press({ key: '[' }), 'eraser')).toBe(true);
    expect(canvasTakesKey(press({ key: '[' }), 'brush')).toBe(true);
    expect(canvasTakesKey(press({ key: ']' }), 'brush')).toBe(true);
    expect(canvasTakesKey(press({ key: 'x' }), 'weight-paint')).toBe(true);
    expect(canvasTakesKey(press({ key: 'f' }), 'point-magnet')).toBe(true);
    expect(canvasTakesKey(press({ key: 'Escape' }), 'point-magnet')).toBe(true);
    expect(canvasTakesKey(press({ key: '[', shiftKey: true }), 'eraser')).toBe(false);
  });

  it('leaves the view’s keys, cut, copy, paste, Space and letters where they are', () => {
    for (const keys of [
      { ctrl: true, key: '0', code: 'Digit0' },
      { ctrl: true, key: '=', code: 'Equal' },
      { ctrl: true, key: 'c' },
      { ctrl: true, key: 'x' },
      { ctrl: true, key: 'v' },
      { key: ' ', code: 'Space' },
      { key: 'v' },
    ]) {
      expect([keys, takes(keys)]).toEqual([keys, false]);
    }
  });

  it('takes Escape and Enter, plain, from anywhere (T6.25)', () => {
    expect(takes({ key: 'Escape' })).toBe(true);
    expect(takes({ key: 'Enter' })).toBe(true);
    for (const keys of [
      { key: 'Escape', shiftKey: true },
      { key: 'Enter', ctrl: true },
      { key: 'Enter', altKey: true },
      { key: 'Enter', shiftKey: true },
    ]) {
      expect([keys, takes(keys)]).toEqual([keys, false]);
    }
  });

  it('as before, Ctrl+Alt still groups and makes booleans (AltGr), but doesn’t duplicate or delete', () => {
    expect(takes({ ctrl: true, altKey: true, key: 'g' })).toBe(true);
    expect(takes({ ctrl: true, altKey: true, shiftKey: true, key: 'U' })).toBe(true);
    expect(takes({ ctrl: true, altKey: true, key: 'd' })).toBe(false);
    expect(takes({ ctrl: true, altKey: true, key: ']' })).toBe(false);
    expect(takes({ altKey: true, key: 'Delete' })).toBe(false);
    expect(takes({ ctrl: true, key: 'Delete' })).toBe(false);
  });
});

describe('Shift+2 zooms to the selection (T6.24)', () => {
  it('on the canvas and with the focus elsewhere, Shift+2 alone', () => {
    const shift2 = press({ key: '@', code: 'Digit2', shiftKey: true });
    expect(canvasCommand(shift2, false)).toBe('zoom-to-selection');
    expect(canvasTakesKey(shift2, 'selection')).toBe(true);
    expect(canvasCommand(press({ key: '2', code: 'Digit2' }), false)).toBeNull();
    expect(
      canvasCommand(press({ key: '@', code: 'Digit2', shiftKey: true, ctrl: true }), false)
    ).toBeNull();
    expect(
      canvasCommand(press({ key: '@', code: 'Digit2', shiftKey: true, altKey: true }), false)
    ).toBeNull();
  });
});
