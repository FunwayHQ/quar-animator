/**
 * The keys that pick a tool, in one table (T5.1, D24). The canvas's tool
 * manager, the keys that work wherever focus is, the toolbar's tooltips, the
 * Rigging menu and Help › Keyboard Shortcuts all read it, in this order.
 *
 * Each key is a letter pressed on its own: with Shift, Ctrl, Alt or Cmd it's
 * another shortcut (Shift+O onion skin, Ctrl+R…). A tool that uses one of
 * these letters itself while active (the Point Magnet's F) says so with
 * `consumesKey`, and the letter then picks no tool.
 */

import type { ToolType } from '@quar/types';

export interface ToolShortcut {
  tool: ToolType;
  /** The letter, as the toolbar and the list show it ("V"). */
  key: string;
  /** The tool's name, as the toolbar and the list show it. */
  label: string;
}

export const TOOL_SHORTCUTS = [
  { tool: 'selection', key: 'V', label: 'Selection' },
  { tool: 'direct-selection', key: 'A', label: 'Direct Selection' },
  { tool: 'hand', key: 'H', label: 'Hand' },
  { tool: 'rectangle', key: 'R', label: 'Rectangle' },
  { tool: 'ellipse', key: 'O', label: 'Ellipse' },
  { tool: 'polygon', key: 'U', label: 'Polygon' },
  { tool: 'star', key: 'S', label: 'Star' },
  { tool: 'pen', key: 'P', label: 'Pen' },
  { tool: 'brush', key: 'B', label: 'Brush' },
  { tool: 'eraser', key: 'E', label: 'Eraser' },
  { tool: 'text', key: 'T', label: 'Text' },
  { tool: 'artboard', key: 'F', label: 'Artboard' },
  { tool: 'bone', key: 'J', label: 'Bone' },
  { tool: 'weight-paint', key: 'W', label: 'Weight Paint' },
] as const satisfies readonly ToolShortcut[];

/** A tool the table has a key for. */
export type ShortcutTool = (typeof TOOL_SHORTCUTS)[number]['tool'];

const byKey = new Map<string, ToolType>(TOOL_SHORTCUTS.map(({ key, tool }) => [key, tool]));
const byTool = new Map<ToolType, string>(TOOL_SHORTCUTS.map(({ key, tool }) => [tool, key]));

/** The tool a key picks (`event.key`, either case), or null. */
export function toolForKey(key: string): ToolType | null {
  return key.length === 1 ? (byKey.get(key.toUpperCase()) ?? null) : null;
}

/** A tool's key ("V"), or null for a tool without one (the Point Magnet). */
export function toolShortcut(tool: ToolType): string | null {
  return byTool.get(tool) ?? null;
}

/** The key of a tool the table has. */
export function toolKey(tool: ShortcutTool): string {
  return byTool.get(tool) ?? '';
}
