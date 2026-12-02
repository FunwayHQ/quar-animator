/**
 * One tool shortcut table (T5.1, D24): the keys that pick a tool were written
 * out four times (the tool manager, the keys that work wherever focus is, the
 * toolbar, Help › Keyboard Shortcuts), free to drift apart.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ToolType } from '@quar/types';
import { TOOL_SHORTCUTS, toolForKey, toolKey, toolShortcut } from './toolShortcuts';
import { ToolManager } from './ToolManager';
import { SceneGraph } from '../SceneGraph';
import { Camera } from '../Camera';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');

function manager(): ToolManager {
  const selected = new Set<string>();
  return new ToolManager({
    sceneGraph: new SceneGraph(),
    camera: new Camera(),
    getSelectedIds: () => selected,
    setSelectedIds: (ids) => {
      selected.clear();
      ids.forEach((id) => selected.add(id));
    },
    addToSelection: (id) => selected.add(id),
    clearSelection: () => selected.clear(),
    getDefaultFill: () => ({ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1 }),
    getDefaultStroke: () => ({ color: { r: 0, g: 0, b: 0, a: 1 }, width: 1, opacity: 1 }),
  });
}

describe('the tool shortcut table', () => {
  it('gives each tool one key and each key one tool', () => {
    const keys = TOOL_SHORTCUTS.map((entry) => entry.key);
    const tools = TOOL_SHORTCUTS.map((entry) => entry.tool);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(tools).size).toBe(tools.length);
    // A single letter, as the toolbar and the list show it
    for (const key of keys) expect(key).toMatch(/^[A-Z]$/);
  });

  it('holds the keys the editor has always had', () => {
    expect(TOOL_SHORTCUTS.map(({ key, tool }) => `${key} ${tool}`)).toEqual([
      'V selection',
      'A direct-selection',
      'H hand',
      'R rectangle',
      'O ellipse',
      'U polygon',
      'S star',
      'P pen',
      'B brush',
      'E eraser',
      'T text',
      'F artboard',
      'J bone',
      'W weight-paint',
    ]);
  });

  it('finds the tool for a key, either case, and the key for a tool', () => {
    expect(toolForKey('v')).toBe('selection');
    expect(toolForKey('V')).toBe('selection');
    expect(toolForKey('w')).toBe('weight-paint');
    expect(toolForKey('x')).toBeNull();
    expect(toolForKey('Escape')).toBeNull();
    expect(toolShortcut('bone')).toBe('J');
    expect(toolShortcut('point-magnet')).toBeNull();
    expect(toolKey('artboard')).toBe('F');
  });

  it('is what the tool manager picks tools by: every letter in it, and no other', () => {
    const m = manager();
    const picked = vi.spyOn(m, 'setActiveTool');
    const pickedBy: Record<string, ToolType> = {};
    for (const letter of LETTERS) {
      picked.mockClear();
      m.handleKeyDown({ key: letter } as KeyboardEvent);
      const tool = picked.mock.calls[0]?.[0];
      if (tool) pickedBy[letter.toUpperCase()] = tool;
      // Back to the Selection tool, whose keys pick no tool of their own
      m.setActiveTool('selection');
    }
    expect(pickedBy).toEqual(Object.fromEntries(TOOL_SHORTCUTS.map((s) => [s.key, s.tool])));
  });
});
