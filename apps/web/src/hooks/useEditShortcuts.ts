/**
 * The canvas's keys from anywhere in the editor, not only while the canvas
 * has focus: after a click in the Layers panel, say, Delete, the arrows
 * (nudge), Ctrl/Cmd+D, Ctrl/Cmd+A and Ctrl/Cmd+[ / ] (order) did nothing —
 * Chrome took Ctrl+D for a bookmark — and the brush keys of Weight Paint
 * ([ ] X), the Point Magnet ([ ] F Esc) and the Eraser ([ ]) waited for a
 * first stroke on the canvas. Group, Join, the booleans, Convert to Path,
 * Outline Stroke and Create Symbol work from anywhere too.
 *
 * Which keys: the canvas's keymap says (`canvasTakesKey`, T5.2). They go to
 * the canvas's own key handler, to do what they do there; with the canvas
 * focused it has them already, so nothing happens twice. Keys stay where
 * they're typed into a field, in a dialog or menu, or a place with keys of
 * its own (the presentation); the timeline keeps Delete and the arrows for
 * its keyframes and sound clips.
 *
 * Space goes to the canvas while its tool draws (it moves the shape, D14),
 * and its release always does, from anywhere but a field (useTimelineShortcuts
 * keeps a focused button from taking it as a click).
 *
 * Shift and Alt, down and up, go to the canvas from anywhere, a field too:
 * a drag on the canvas follows them at once (S24, D15), and a press there
 * leaves the focus where it was. The browser keeps them as well (nothing
 * else of theirs is stopped), and no tool does anything with them unless
 * it's dragging.
 */

import { useEffect, type RefObject } from 'react';
import { useEditorStore } from '../stores/editorStore';
import { ARROWS, canvasTakesKey } from '../components/canvas/canvasKeys';
import { canvasToolBusy } from '../services/canvasTool';
import { takesSpace } from './useTimelineShortcuts';

/** Shift or Alt itself, pressed or let go. */
const isModifier = (event: KeyboardEvent) => event.key === 'Shift' || event.key === 'Alt';

/** Space, but not typed into a field. */
const isSpace = (event: KeyboardEvent) => event.code === 'Space' && !takesSpace(event.target);

/** Delete and the arrows: the keys that remove or move what's picked. */
function editsPicked(event: KeyboardEvent): boolean {
  return event.key === 'Delete' || event.key === 'Backspace' || ARROWS.has(event.key);
}

/**
 * What's open and closes on Escape: a popover or card (not the windows kept
 * open beside the canvas, `data-floating-window`), a menu, a list.
 */
const OPEN_POPOVERS =
  '[role="dialog"]:not([data-floating-window]), [role="menu"], [role="listbox"]';

/** What Enter presses when it has the focus. */
const PRESSED_BY_ENTER = [
  'button',
  'a[href]',
  'summary',
  '[tabindex]',
  ...['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'switch', 'radio', 'treeitem'].map(
    (role) => `[role="${role}"]`
  ),
].join(', ');

/** Whether a key is for where it was pressed (or something has taken it already). */
export function keyStaysThere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  if (document.querySelector('[aria-modal="true"]')) return true;
  // Escape closes an open popover, menu or list, wherever the focus is,
  // rather than leaving a symbol or clearing the selection too (T6.25)
  if (event.key === 'Escape' && document.querySelector(OPEN_POPOVERS)) return true;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  // Enter presses what has the focus: a button, a link, a row
  if (event.key === 'Enter' && target !== document.body && target.closest(PRESSED_BY_ENTER)) {
    return true;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
    return true;
  }
  const ownKeys = [
    '[contenteditable]:not([contenteditable="false"])',
    '[data-own-keys]',
    '[role="dialog"]',
    '[role="menu"]',
    '[role="listbox"]',
  ];
  if (target.closest(ownKeys.join(', '))) return true;
  return editsPicked(event) && target.closest('[data-own-edit-keys]') !== null;
}

interface EditShortcutsOptions {
  /** The canvas: its own key handler has the keys pressed on it */
  canvasRef: RefObject<HTMLElement>;
  /** The canvas's key handlers */
  onKeyDown: (event: KeyboardEvent) => void;
  onKeyUp: (event: KeyboardEvent) => void;
}

export function useEditShortcuts({ canvasRef, onKeyDown, onKeyUp }: EditShortcutsOptions): void {
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.target === canvasRef.current) return;
      if (isModifier(event)) return onKeyDown(event);
      if (isSpace(event)) {
        if (!canvasToolBusy()) return;
        // Nor does a focused button take it as a click
        event.preventDefault();
        return onKeyDown(event);
      }
      if (!canvasTakesKey(event, useEditorStore.getState().activeTool)) return;
      if (keyStaysThere(event)) return;
      // Nor does the browser bookmark the page, or scroll a list with the arrows
      event.preventDefault();
      onKeyDown(event);
    };
    // A run of arrow nudges ends, as one undo step, when the key is let go
    const up = (event: KeyboardEvent) => {
      if (event.target === canvasRef.current) return;
      if (isModifier(event) || isSpace(event)) return onKeyUp(event);
      if (!ARROWS.has(event.key)) return;
      if (keyStaysThere(event)) return;
      onKeyUp(event);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [canvasRef, onKeyDown, onKeyUp]);
}
