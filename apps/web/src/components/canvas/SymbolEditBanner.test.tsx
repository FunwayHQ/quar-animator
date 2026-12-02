/**
 * The banner over the canvas while a symbol is edited (T5.2, C21): out of
 * Canvas.tsx, where it read the store as the canvas drew, so it now follows
 * the symbol being edited on its own.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SceneGraph } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';
import { SymbolEditBanner } from './SymbolEditBanner';

let sceneGraph: SceneGraph;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
});

const editing = (id: string | null) =>
  act(() =>
    useEditorStore.setState({
      symbols: [{ id: 'star', name: 'Star' }] as never,
      editingSymbolId: id,
    })
  );

describe('SymbolEditBanner', () => {
  it('says which symbol is edited, and goes when it isn’t', () => {
    render(<SymbolEditBanner sceneGraph={sceneGraph} />);
    expect(screen.queryByTestId('symbol-editing-banner')).toBeNull();
    editing('star');
    expect(screen.getByTestId('symbol-editing-banner')).toHaveTextContent('Editing Symbol: Star');
    editing('gone');
    expect(screen.getByTestId('symbol-editing-banner')).toHaveTextContent('Unknown');
    editing(null);
    expect(screen.queryByTestId('symbol-editing-banner')).toBeNull();
  });

  it('leaves the symbol on a click, Enter or Space', () => {
    const exit = vi.spyOn(useEditorStore.getState(), 'exitSymbolEdit').mockImplementation(() => {});
    editing('star');
    render(<SymbolEditBanner sceneGraph={sceneGraph} />);
    const banner = screen.getByRole('button', { name: /Editing Symbol/ });
    fireEvent.click(banner);
    fireEvent.keyDown(banner, { key: 'Enter' });
    fireEvent.keyDown(banner, { key: ' ' });
    fireEvent.keyDown(banner, { key: 'a' });
    expect(exit).toHaveBeenCalledTimes(3);
    expect(exit).toHaveBeenCalledWith(sceneGraph);
    exit.mockRestore();
  });
});
