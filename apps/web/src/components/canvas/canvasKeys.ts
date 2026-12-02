/**
 * The canvas's keys in one place (T5.2, C21): what each does, and which work
 * with the focus anywhere in the editor rather than only on the canvas.
 *
 * - On the focused canvas, a key's command runs (`canvasCommand`); a key
 *   with none goes to the active tool (letters, arrows, Escape, Enter…).
 * - Elsewhere (after a click in the Layers panel, say), the window listener
 *   (useEditShortcuts) sends the canvas the keys `canvasTakesKey` names: the
 *   commands that act on the selection wherever you are, Delete and the
 *   arrows, and the active tool's brush keys. It asks `keyStaysThere` first,
 *   the one check of where the key was pressed (a field, a dialog, a menu).
 *
 * Tool letters (V, R…) are core's TOOL_SHORTCUTS (useToolShortcuts); the View
 * menu's zoom keys from elsewhere are useViewShortcuts'.
 */

import { POINT_MAGNET_KEYS } from '@quar/core';
import type { ToolType } from '@quar/types';

export type CanvasCommand =
  /** Space: the pan key, held (the canvas's Space effect), never a tool's */
  | 'pan-key'
  /** Escape while a symbol is edited: give up the tool's drag, else leave the symbol */
  | 'leave-symbol'
  | 'fit'
  /** Shift+2: frame the selection (T6.24) */
  | 'zoom-to-selection'
  | 'zoom-100'
  | 'zoom-in'
  | 'zoom-out'
  | 'bring-to-front'
  | 'bring-forward'
  | 'send-backward'
  | 'send-to-back'
  /** Cut, copy and paste: the browser's own events do them (useSystemClipboard, useCanvasImport) */
  | 'browser'
  | 'group'
  | 'ungroup'
  | 'join'
  | 'duplicate'
  /** All layers; editing a path's points, all its points (the tool's) */
  | 'select-all'
  /** The selection; or the tool's own (a Pen point, picked points) */
  | 'delete'
  | 'union'
  | 'subtract'
  | 'intersect'
  | 'exclude'
  | 'convert-to-path'
  | 'outline-stroke'
  | 'create-symbol';

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/** Ctrl+Shift (Cmd+Shift on a Mac) and a letter: shapes, paths, symbols. */
const SHIFTED: Record<string, CanvasCommand> = {
  u: 'union',
  d: 'subtract',
  i: 'intersect',
  x: 'exclude',
  p: 'convert-to-path',
  o: 'outline-stroke',
  k: 'create-symbol',
};

/** What a key does on the canvas, or null: the active tool's. */
export function canvasCommand(event: KeyPress, editingSymbol: boolean): CanvasCommand | null {
  const { key, code, shiftKey, altKey } = event;
  const ctrl = event.ctrlKey || event.metaKey;

  if (code === 'Space') return 'pan-key';
  if (key === 'Escape' && editingSymbol) return 'leave-symbol';
  if (code === 'Digit2' && shiftKey && !ctrl && !altKey) return 'zoom-to-selection';
  if (ctrl) {
    if (code === 'Digit0') return 'fit';
    if (code === 'Digit1') return 'zoom-100';
    if (code === 'Equal' || code === 'NumpadAdd') return 'zoom-in';
    if (code === 'Minus' || code === 'NumpadSubtract') return 'zoom-out';
    if (key === ']') return shiftKey ? 'bring-to-front' : 'bring-forward';
    if (key === '[') return shiftKey ? 'send-to-back' : 'send-backward';
    if ((key === 'x' || key === 'c') && !shiftKey) return 'browser';
    if (key === 'g' || key === 'G') return shiftKey ? 'ungroup' : 'group';
    if (key === 'v') return 'browser';
    if ((key === 'j' || key === 'J') && !shiftKey && !altKey) return 'join';
    if (key === 'd' && !shiftKey) return 'duplicate';
    if (key === 'a') return 'select-all';
    if (shiftKey) {
      const shifted = SHIFTED[key.toLowerCase()];
      if (shifted) return shifted;
    }
  }
  if (key === 'Delete' || key === 'Backspace') return 'delete';
  return null;
}

/** Keys a tool's brush takes while it's the active tool. */
const BRUSH_KEYS: Partial<Record<ToolType, readonly string[]>> = {
  'weight-paint': ['[', ']', 'x', 'X'],
  'point-magnet': POINT_MAGNET_KEYS,
  eraser: ['[', ']'],
  brush: ['[', ']'],
};

export const ARROWS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/**
 * Whether the canvas takes this key when the focus is elsewhere, with this
 * tool active: the commands that act on the selection (as the menus do),
 * Delete and the arrows, Escape and Enter, Shift+2, and the tool's brush
 * keys. The view's Ctrl
 * zoom keys aren't here (useViewShortcuts), nor cut, copy and paste (the
 * browser's).
 */
export function canvasTakesKey(event: KeyPress, activeTool: ToolType): boolean {
  const ctrl = event.ctrlKey || event.metaKey;
  switch (canvasCommand(event, false)) {
    // With Alt too (Ctrl+Alt is AltGr on some keyboards)
    case 'group':
    case 'ungroup':
    case 'join':
    case 'union':
    case 'subtract':
    case 'intersect':
    case 'exclude':
    case 'convert-to-path':
    case 'outline-stroke':
    case 'create-symbol':
      return true;
    case 'duplicate':
    case 'select-all':
    case 'bring-to-front':
    case 'bring-forward':
    case 'send-backward':
    case 'send-to-back':
      return !event.altKey;
    case 'delete':
      return !ctrl && !event.altKey;
    // Shift+2 frames the selection from anywhere, as Figma's
    case 'zoom-to-selection':
      return true;
    default:
      break;
  }
  if (ctrl || event.altKey) return false;
  if (ARROWS.has(event.key)) return true;
  // Escape (out of a symbol, a group, a drag) and Enter (the Pen's path
  // done), as the symbol banner says, wherever the focus is (T6.25)
  if ((event.key === 'Escape' || event.key === 'Enter') && !event.shiftKey) return true;
  return !event.shiftKey && (BRUSH_KEYS[activeTool]?.includes(event.key) ?? false);
}
