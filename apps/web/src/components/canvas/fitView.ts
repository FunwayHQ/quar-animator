/**
 * Fit to Window: frame everything a page draws. Zoom to Selection (Shift+2,
 * T6.24): frame the selection's box.
 */

import type { SymbolDefinition } from '@quar/types';
import type { Camera, SceneGraph } from '@quar/core';
import { SelectionManager, getArtworkBounds, padRect } from '@quar/core';

/** Screen pixels left around the artwork. */
const FIT_MARGIN = 48;

/**
 * Zoom and pan so all the visible artwork (strokes included) fills the view;
 * an empty page goes back to 100% at the origin.
 */
export function fitViewToArtwork(
  camera: Camera,
  sceneGraph: SceneGraph,
  symbols: SymbolDefinition[]
): void {
  const artwork = getArtworkBounds(sceneGraph, symbols);
  if (!artwork || !(artwork.rect.width > 0) || !(artwork.rect.height > 0)) {
    camera.reset();
    return;
  }
  camera.fitBounds(padRect(artwork.rect, artwork.strokePadding), FIT_MARGIN);
}

/**
 * Zoom and pan so the selection's box (its strokes included) fills the view;
 * false, and the view as it was, with nothing selected.
 */
export function fitViewToSelection(
  camera: Camera,
  sceneGraph: SceneGraph,
  selectedIds: ReadonlySet<string>,
  symbols: SymbolDefinition[]
): boolean {
  const selection = new SelectionManager();
  selection.setSymbolDefinitions(symbols);
  const ids = new Set([...selectedIds].filter((id) => sceneGraph.getNode(id)));
  const rect = ids.size > 0 ? selection.getSelectionBounds(ids, sceneGraph)?.rect : undefined;
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return false;
  let strokePadding = 0;
  for (const id of ids) {
    const node = sceneGraph.getNode(id);
    if (!node || !('strokes' in node) || !Array.isArray(node.strokes)) continue;
    for (const stroke of node.strokes) {
      if (stroke.visible && stroke.width > 0)
        strokePadding = Math.max(strokePadding, stroke.width / 2);
    }
  }
  camera.fitBounds(padRect(rect, strokePadding), FIT_MARGIN);
  return true;
}
