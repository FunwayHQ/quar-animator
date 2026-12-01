/**
 * useToolShortcuts Hook
 * Global keyboard shortcuts for tool switching
 */

import { useEffect, useCallback } from 'react';
import { useEditorStore } from '../stores/editorStore';
import { keyStaysThere } from './useEditShortcuts';
import { canvasToolBusy } from '../services/canvasTool';
import { POINT_MAGNET_KEYS } from '@quar/core';
import type { ToolType } from '@quar/types';

// ============================================================================
// Shortcut Mapping
// ============================================================================

// Every key the toolbar and menus show, so each works wherever focus is
// (not only on the canvas, whose tool manager knows them too)
const TOOL_SHORTCUTS: Record<string, ToolType> = {
  v: 'selection',
  a: 'direct-selection',
  h: 'hand',
  r: 'rectangle',
  o: 'ellipse',
  u: 'polygon',
  s: 'star',
  p: 'pen',
  b: 'brush',
  e: 'eraser',
  t: 'text',
  f: 'artboard',
  j: 'bone',
  w: 'weight-paint',
};

// Keys a tool uses itself while it's active, which then switch no tool (the
// canvas's tool manager hands them to the tool)
const TOOL_OWN_KEYS: Partial<Record<ToolType, readonly string[]>> = {
  'point-magnet': POINT_MAGNET_KEYS,
};

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Hook that listens for global keyboard shortcuts to switch tools
 *
 * Shortcuts: V selection, A direct selection, H hand, R rectangle, O ellipse,
 * U polygon, S star, P pen, B brush, E eraser, T text, F artboard, J bone,
 * W weight paint
 *
 * Shortcuts are ignored when:
 * - the key stays where it was pressed (`keyStaysThere`): typing, a dialog,
 *   a menu, the presentation
 * - Ctrl, Alt, or Meta modifiers are pressed
 */
export function useToolShortcuts() {
  const setActiveTool = useEditorStore((state) => state.setActiveTool);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Ignore when modifier keys are pressed
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
        return;
      }

      // Not while typing (a dropdown's letters pick its options), nor in a
      // dialog, a menu or the presentation, which have keys of their own (C14)
      if (keyStaysThere(event)) return;

      // Not mid-drag: the switch would drop the stroke, or the move's keyframes (T2.1)
      if (canvasToolBusy()) return;

      // The Point Magnet's F cycles its falloff rather than picking the Artboard tool
      if (TOOL_OWN_KEYS[useEditorStore.getState().activeTool]?.includes(event.key)) {
        return;
      }

      // Check for tool shortcut (case-insensitive)
      const key = event.key.toLowerCase();
      const tool = TOOL_SHORTCUTS[key];

      if (tool) {
        event.preventDefault();
        setActiveTool(tool);
      }
    },
    [setActiveTool]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);
}

/**
 * Get the shortcut key for a tool type
 */
export function getToolShortcut(tool: ToolType): string | null {
  for (const [key, value] of Object.entries(TOOL_SHORTCUTS)) {
    if (value === tool) {
      return key.toUpperCase();
    }
  }
  return null;
}
