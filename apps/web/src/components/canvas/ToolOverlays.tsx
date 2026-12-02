/**
 * What the canvas's tool shows over it, each part read from the tool's
 * overlay (T5.3, C22): the marquee, smart guides, the Pen's path and the
 * points Direct Selection edits. Each is drawn again when its part changes,
 * and the canvas isn't: before, they were the canvas's own state, and a
 * marquee drag or a Pen hover redrew it and everything on it for each move.
 */

import type { Camera, SceneGraph } from '@quar/core';
import { useEditorStore } from '../../stores/editorStore';
import { useToolOverlay, type ToolOverlay } from '../../stores/toolOverlay';
import { DirectSelectionOverlay, type DirectSelectionOverlayProps } from './DirectSelectionOverlay';
import { PenToolOverlay } from './PenToolOverlay';
import { SmartGuidesOverlay } from './SmartGuidesOverlay';
import { rectOnScreen } from './useSelectionOverlay';
import { PIVOT_RADIUS } from './SelectionOverlay';
import selectionStyles from './SelectionOverlay.module.css';

/** The marquee being dragged, while it has an area. */
export function ToolMarquee({
  overlay,
  camera,
  className,
}: {
  overlay: ToolOverlay;
  /** (Drawn again as the canvas is, so it follows the camera.) */
  camera: Camera | null;
  className?: string;
}) {
  const marquee = useToolOverlay(overlay, (state) => state.marquee);
  if (!marquee || !camera) return null;
  const rect = rectOnScreen(camera, marquee);
  if (rect.width <= 0 || rect.height <= 0) return null;
  return (
    <svg className={className} data-testid="marquee">
      <rect
        x={rect.x}
        y={rect.y}
        width={rect.width}
        height={rect.height}
        fill="rgba(59, 130, 246, 0.1)"
        stroke="#3b82f6"
        strokeWidth="1"
        strokeDasharray="4 4"
      />
    </svg>
  );
}

/**
 * A layer's pivot being dragged (T7.4), where it is now: the selection
 * overlay leaves its own ring out meanwhile, and only this redraws as it moves.
 */
export function ToolPivotDrag({
  overlay,
  camera,
  className,
}: {
  overlay: ToolOverlay;
  camera: Camera | null;
  className?: string;
}) {
  const at = useToolOverlay(overlay, (state) => state.pivotDrag);
  if (!at || !camera) return null;
  const { x, y } = camera.worldToScreen(at);
  return (
    <svg className={className} data-testid="pivot-drag">
      <g className={selectionStyles.pivot}>
        <circle cx={x} cy={y} r={PIVOT_RADIUS} />
        <circle className={selectionStyles.pivotDot} cx={x} cy={y} r={1.25} />
      </g>
    </svg>
  );
}

/** Alignment and spacing guides while a selection moves. */
export function ToolSmartGuides({
  overlay,
  camera,
  viewportWidth,
  viewportHeight,
}: {
  overlay: ToolOverlay;
  camera: Camera | null;
  viewportWidth: number;
  viewportHeight: number;
}) {
  const guides = useToolOverlay(overlay, (state) => state.smartGuides);
  return (
    <SmartGuidesOverlay
      guides={guides}
      camera={camera}
      viewportWidth={viewportWidth}
      viewportHeight={viewportHeight}
    />
  );
}

/** The path the Pen is drawing, its line to the pointer, and what a press would take hold of. */
export function ToolPenPath({ overlay, camera }: { overlay: ToolOverlay; camera: Camera | null }) {
  const drawing = useToolOverlay(overlay, (state) => state.penDrawing);
  const points = useToolOverlay(overlay, (state) => state.penPath);
  const rubberBand = useToolOverlay(overlay, (state) => state.penRubberBand);
  const hover = useToolOverlay(overlay, (state) => state.penHover);
  if (!drawing) return null;
  return <PenToolOverlay points={points} rubberBand={rubberBand} camera={camera} hover={hover} />;
}

/** Direct Selection's points on the selected paths and pictures, the picked ones lit. */
export function ToolPoints({
  overlay,
  camera,
  sceneGraph,
  getSkinPose,
}: {
  overlay: ToolOverlay;
  camera: Camera | null;
  sceneGraph: SceneGraph;
  getSkinPose: DirectSelectionOverlayProps['getSkinPose'];
}) {
  const active = useToolOverlay(overlay, (state) => state.pointsTool);
  const pathNodes = useToolOverlay(overlay, (state) => state.pointPaths);
  const imageNodes = useToolOverlay(overlay, (state) => state.pointImages);
  const hover = useToolOverlay(overlay, (state) => state.pointsHover);
  // The store's picked points (Direct Selection keeps them there, T3.5)
  const picked = useEditorStore((state) => state.directSelectionPoints);
  if (!active) return null;
  return (
    <DirectSelectionOverlay
      pathNodes={pathNodes}
      imageNodes={imageNodes}
      selectedPoints={picked}
      hover={hover}
      camera={camera}
      sceneGraph={sceneGraph}
      getSkinPose={getSkinPose}
    />
  );
}
