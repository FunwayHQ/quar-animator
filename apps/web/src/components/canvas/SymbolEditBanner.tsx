/**
 * Over the canvas while a symbol is edited: its name, and a way back to the
 * page (a click, Enter or Space; Escape on the canvas does it too). It follows
 * the symbol being edited itself, not only when the canvas draws again.
 */

import type { SceneGraph } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';
import styles from './SymbolEditBanner.module.css';

export function SymbolEditBanner({ sceneGraph }: { sceneGraph: SceneGraph }) {
  const editing = useEditorStore((state) => state.editingSymbolId);
  const name = useEditorStore(
    (state) => state.symbols.find((symbol) => symbol.id === state.editingSymbolId)?.name
  );
  if (!editing) return null;

  const leave = () => useEditorStore.getState().exitSymbolEdit(sceneGraph);
  return (
    <div
      data-testid="symbol-editing-banner"
      className={styles.banner}
      role="button"
      tabIndex={0}
      onClick={leave}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          leave();
        }
      }}
    >
      Editing Symbol: {name ?? 'Unknown'} — Click or press Escape to exit
    </div>
  );
}
