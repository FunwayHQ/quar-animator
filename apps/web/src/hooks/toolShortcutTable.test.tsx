/**
 * One tool shortcut table (T5.1, D24): the keys that work wherever focus is,
 * the toolbar's tooltips, the Rigging menu and Help › Keyboard Shortcuts all
 * read core's table, so none can name a key the others don't.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { TOOL_SHORTCUTS } from '@quar/core';
import { render } from '../test/utils';
import { SceneGraphProvider } from '../contexts/SceneGraphContext';
import { Toolbar } from '../components/layout/Toolbar';
import { KEYS, SHORTCUT_GROUPS } from '../components/common/shortcuts';
import { useEditorStore } from '../stores/editorStore';
import { useToolShortcuts } from './useToolShortcuts';

beforeEach(() => {
  useEditorStore.setState({ activeTool: 'selection', gestureActive: false });
});

describe('the tool shortcut table in the editor', () => {
  it('picks each tool in it by its key, wherever focus is', () => {
    renderHook(() => useToolShortcuts());
    for (const { key, tool } of TOOL_SHORTCUTS) {
      useEditorStore.setState({ activeTool: 'selection' });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: key.toLowerCase() }));
      // Weight Paint with nothing bound hands over to Selection: asked for all the same
      expect([tool, 'selection']).toContain(useEditorStore.getState().activeTool);
      if (tool !== 'weight-paint') expect(useEditorStore.getState().activeTool).toBe(tool);
    }
  });

  it('gives the toolbar its tools’ names and keys', () => {
    const { container } = render(
      <SceneGraphProvider>
        <Toolbar />
      </SceneGraphProvider>
    );
    const shown = [...container.querySelectorAll('[data-tool]')].map(
      (button) => `${button.getAttribute('data-tool')} ${button.getAttribute('title')}`
    );
    // Weight Paint is picked from the Rigging menu, with a bound shape selected
    expect(shown).toEqual(
      TOOL_SHORTCUTS.filter(({ tool }) => tool !== 'weight-paint').map(
        ({ tool, label, key }) => `${tool} ${label} (${key})`
      )
    );
  });

  it('is the list Help › Keyboard Shortcuts shows, and the Rigging menu’s keys', () => {
    const tools = SHORTCUT_GROUPS.find((group) => group.title === 'Tools');
    expect(tools?.entries).toEqual(
      TOOL_SHORTCUTS.map(({ key, label }) => ({ keys: [key], label }))
    );
    expect(KEYS.boneTool).toBe(TOOL_SHORTCUTS.find((s) => s.tool === 'bone')?.key);
    expect(KEYS.weightPaintTool).toBe(TOOL_SHORTCUTS.find((s) => s.tool === 'weight-paint')?.key);
  });
});
