/**
 * useToolShortcuts Hook
 * Global keyboard shortcuts for tool switching
 */

import { useEffect, useCallback } from 'react';
import { useEditorStore } from '../stores/editorStore';
import { keyStaysThere } from './useEditShortcuts';
import { canvasToolBusy } from '../services/canvasTool';
import { POINT_MAGNET_KEYS, toolForKey } from '@quar/core';
import type { ToolType } from '@quar/types';

// ============================================================================
// Shortcut Mapping
// ============================================================================

// Keys a tool uses itself while it's active, which then switch no tool (the
// canvas's tool manager hands them to the tool)
const TOOL_OWN_KEYS: Partial<Record<ToolType, readonly string[]>> = {
  'point-magnet': POINT_MAGNET_KEYS,
};

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Hook that listens for global keyboard shortcuts to switch tools: every key
 * in core's TOOL_SHORTCUTS (V Selection, R Rectangle…), which the toolbar and
 * the menus show, so each works wherever focus is (not only on the canvas,
 * whose tool manager knows them too)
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
      const tool = toolForKey(event.key);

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
