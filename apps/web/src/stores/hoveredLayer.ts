/**
 * The layer under the pointer (T6.3, S19): the one a click on the canvas
 * would select, or the layer of a hovered Layers row. The canvas outlines it
 * and its row lights up. A store of its own, outside the editor's: a hover
 * changes nothing in the scene, so it redraws neither the canvas nor the
 * panels that read the editor's state.
 */

import { create } from 'zustand';

export interface HoveredLayer {
  id: string | null;
  set: (id: string | null) => void;
}

export const useHoveredLayer = create<HoveredLayer>((set, get) => ({
  id: null,
  set: (id) => {
    if (get().id !== id) set({ id });
  },
}));
