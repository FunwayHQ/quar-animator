/**
 * Tests for the canvas's editing keys working anywhere in the editor
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useEditShortcuts } from './useEditShortcuts';
import { useEditorStore } from '../stores/editorStore';

describe('useEditShortcuts', () => {
  const onKeyDown = vi.fn();
  const onKeyUp = vi.fn();
  let canvas: HTMLCanvasElement;
  let place: HTMLElement;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    place = document.createElement('div');
    document.body.append(canvas, place);
    useEditorStore.setState({ activeTool: 'selection' });
    renderHook(() => useEditShortcuts({ canvasRef: { current: canvas }, onKeyDown, onKeyUp }));
  });
  afterEach(() => {
    document.body.innerHTML = '';
    onKeyDown.mockReset();
    onKeyUp.mockReset();
  });

  /** Press a key with focus on `target`; the event, to see whether it was taken. */
  function press(key: string, init: KeyboardEventInit = {}, target: Element = place) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  it('sends Delete, the arrows, Ctrl/Cmd+D, +A and +[ / ] from elsewhere to the canvas', () => {
    const events = [
      press('Delete'),
      press('Backspace'),
      press('ArrowLeft'),
      press('ArrowUp', { shiftKey: true }),
      press('d', { ctrlKey: true }),
      press('a', { metaKey: true }),
      press(']', { ctrlKey: true }),
      press('[', { ctrlKey: true, shiftKey: true }),
    ];

    expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
      'Delete',
      'Backspace',
      'ArrowLeft',
      'ArrowUp',
      'd',
      'a',
      ']',
      '[',
    ]);
    // The browser doesn't also bookmark the page, or scroll a list
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it('lets an arrow go too, so a run of nudges ends as one step', () => {
    place.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
    place.dispatchEvent(new KeyboardEvent('keyup', { key: 'q', bubbles: true }));
    expect(onKeyUp).toHaveBeenCalledTimes(1);
  });

  it('gives Shift and Alt to the canvas, down and up, from anywhere, the browser keeping them (S24)', () => {
    const input = document.createElement('input');
    document.body.append(input);
    const events = [press('Shift', { shiftKey: true }), press('Alt', { altKey: true }, input)];
    place.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
    expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
      'Shift',
      'Alt',
    ]);
    expect(onKeyUp.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
      'Shift',
      'Alt',
    ]);
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    // Pressed on the canvas, its own handler has them
    press('Shift', { shiftKey: true }, canvas);
    expect(onKeyDown).toHaveBeenCalledTimes(2);
  });

  it("leaves the canvas's own keys to the canvas: never twice", () => {
    press('Delete', {}, canvas);
    press('d', { ctrlKey: true }, canvas);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(onKeyUp).not.toHaveBeenCalled();
  });

  it('gives the brush keys to Weight Paint, the Point Magnet and the Eraser', () => {
    press('[');
    press('x');
    expect(onKeyDown).not.toHaveBeenCalled(); // the Selection tool has no brush

    useEditorStore.setState({ activeTool: 'weight-paint' });
    press('[');
    press('X');
    useEditorStore.setState({ activeTool: 'point-magnet' });
    press('f');
    press('Escape');
    useEditorStore.setState({ activeTool: 'eraser' });
    press(']');
    press('x'); // not the Eraser's

    expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
      '[',
      'X',
      'f',
      'Escape',
      ']',
    ]);
  });

  it('leaves other keys alone: tool letters, the view’s keys, cut, copy, paste, Alt', () => {
    press('a');
    press('v');
    press('0', { ctrlKey: true, code: 'Digit0' });
    press('c', { ctrlKey: true });
    press('v', { metaKey: true });
    press('ArrowLeft', { altKey: true });
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('sends Group, Join, the booleans, Convert to Path, Outline Stroke and Create Symbol too (T5.2)', () => {
    const events = [
      press('g', { ctrlKey: true }),
      press('G', { ctrlKey: true, shiftKey: true }),
      press('j', { metaKey: true }),
      press('U', { ctrlKey: true, shiftKey: true }),
      press('D', { ctrlKey: true, shiftKey: true }),
      press('P', { metaKey: true, shiftKey: true }),
      press('O', { ctrlKey: true, shiftKey: true }),
      press('K', { ctrlKey: true, shiftKey: true }),
    ];
    expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
      'g',
      'G',
      'j',
      'U',
      'D',
      'P',
      'O',
      'K',
    ]);
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it('leaves keys typed in a field, a dialog, a menu or a place with keys of its own', () => {
    const field = document.createElement('input');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const button = document.createElement('button');
    dialog.append(button);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const presentation = document.createElement('div');
    presentation.setAttribute('data-own-keys', '');
    document.body.append(field, editable, dialog, menu, presentation);

    for (const target of [field, editable, button, menu, presentation]) {
      press('Delete', {}, target);
      press('a', { ctrlKey: true }, target);
    }
    // Something already took it
    const taken = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    taken.preventDefault();
    place.dispatchEvent(taken);

    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('leaves every key while a modal dialog is open', () => {
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    press('Delete');
    press('d', { ctrlKey: true });
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('lets the timeline keep Delete and the arrows for its keyframes and sounds, but not Ctrl+D', () => {
    const timeline = document.createElement('div');
    timeline.setAttribute('data-own-edit-keys', '');
    const keyframe = document.createElement('button');
    timeline.append(keyframe);
    document.body.append(timeline);

    press('Delete', {}, keyframe);
    press('ArrowRight', {}, keyframe);
    press('d', { ctrlKey: true }, keyframe);

    expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(['d']);
  });

  describe('Escape and Enter reach the canvas from anywhere (T6.25)', () => {
    it('from a panel: the canvas has them, the browser not', () => {
      const events = [press('Escape'), press('Enter')];
      expect(onKeyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual([
        'Escape',
        'Enter',
      ]);
      expect(events.every((event) => event.defaultPrevented)).toBe(true);
    });

    it('Enter stays on what it presses (a button, a link, a row), Escape doesn’t', () => {
      const button = document.createElement('button');
      const link = document.createElement('a');
      link.href = '#x';
      const row = document.createElement('div');
      row.tabIndex = 0;
      const tab = document.createElement('span');
      tab.setAttribute('role', 'tab');
      document.body.append(button, link, row, tab);
      for (const target of [button, link, row, tab]) {
        expect(press('Enter', {}, target).defaultPrevented).toBe(false);
      }
      expect(onKeyDown).not.toHaveBeenCalled();
      press('Escape', {}, button);
      press('Escape', {}, row);
      expect(onKeyDown).toHaveBeenCalledTimes(2);
    });

    it('Escape closes an open popover, menu or list instead, wherever the focus is', () => {
      for (const role of ['dialog', 'menu', 'listbox']) {
        const open = document.createElement('div');
        open.setAttribute('role', role);
        document.body.append(open);
        press('Escape');
        open.remove();
      }
      expect(onKeyDown).not.toHaveBeenCalled();
    });

    it('but not a window kept open beside the canvas (the guide, the Animation Sequence)', () => {
      const window = document.createElement('div');
      window.setAttribute('role', 'dialog');
      window.setAttribute('data-floating-window', '');
      document.body.append(window);
      press('Escape');
      expect(onKeyDown).toHaveBeenCalledTimes(1);
    });
  });
});
