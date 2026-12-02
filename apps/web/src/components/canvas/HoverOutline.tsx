/**
 * The hovered layer's outline on the canvas (T6.3, S19): its box, turned with
 * it, as the selection frame would be drawn round it. Not for a selected
 * layer (its frame is there), nor while a drag, playback or a text edit is
 * on. Drawn again as the canvas is, so it follows the camera and the scene.
 */

import { getSelectionFrame } from '@quar/core';
import type { Camera, SceneGraph } from '@quar/core';
import type { Rect } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { useHoveredLayer } from '../../stores/hoveredLayer';
import { rectOnScreen } from './useSelectionOverlay';
import styles from './SelectionOverlay.module.css';

export function HoverOutline({
  sceneGraph,
  camera,
  posed,
}: {
  sceneGraph: SceneGraph;
  camera: Camera | null;
  /** A bound layer's box as its bones bend it. */
  posed: (id: string) => Rect | null;
}) {
  const hovered = useHoveredLayer((state) => state.id);
  const shown = useEditorStore(
    (state) =>
      hovered !== null &&
      !state.selectedNodeIds.has(hovered) &&
      !state.isPlaying &&
      !state.gestureActive &&
      !state.editingTextNodeId
  );
  const node = hovered ? sceneGraph.getNode(hovered) : undefined;
  if (!shown || !camera || !node?.visible) return null;
  const frame = getSelectionFrame(new Set([node.id]), sceneGraph, {
    symbols: useEditorStore.getState().symbols,
    posed,
  });
  if (!frame) return null;
  const rect = rectOnScreen(camera, frame.bounds.rect);
  const center = camera.worldToScreen(frame.bounds.center);
  // Screen Y points down: the turn goes the other way
  const turn = frame.rotation !== 0 ? `rotate(${-frame.rotation} ${center.x} ${center.y})` : '';
  return (
    <svg className={styles.overlay} data-testid="hover-outline">
      <rect
        className={styles.hoverOutline}
        x={rect.x}
        y={rect.y}
        width={rect.width}
        height={rect.height}
        transform={turn || undefined}
      />
    </svg>
  );
}
