/**
 * DirectSelectionOverlay - Renders control points and bezier handles for path editing.
 * It draws each point where Direct Selection tests it (T3.4): through the
 * same path hit-tester, its points from the same vertex source.
 */

import type { PathNode, PathPoint, Vector2, Matrix3, ImageNode } from '@quar/types';
import {
  type Camera,
  type HandleTarget,
  type PathSkinPose,
  type PointTarget,
  type SceneGraph,
  PathHitTester,
  getAllPoints,
  getImagePoints,
  getSubpathBoundaries,
  mat3,
  posedSegmentPoints,
} from '@quar/core';
import styles from './DirectSelectionOverlay.module.css';

// ============================================================================
// Types
// ============================================================================

export interface DirectSelectionOverlayProps {
  pathNodes: PathNode[];
  imageNodes?: ImageNode[];
  selectedPoints: Array<{ nodeId: string; pointIndex: number }>;
  camera: Camera | null;
  sceneGraph: SceneGraph | null;
  /** A bound layer's skinning now, so its points show where its bones draw them */
  getSkinPose?: (nodeId: string) => PathSkinPose | null;
  /** The point or handle a press would take hold of: lit (T6.22). */
  hover?: PointTarget | HandleTarget | null;
}

/** Whether `hover` is this point (`point`) or one of its handles. */
function isLit(
  hover: PointTarget | HandleTarget | null | undefined,
  nodeId: string,
  pointIndex: number,
  type: (PointTarget | HandleTarget)['type']
): boolean {
  return hover?.type === type && hover.nodeId === nodeId && hover.pointIndex === pointIndex;
}

/** Split a path's points into its contours. */
function getContours(node: PathNode): PathPoint[][] {
  const allPts = getAllPoints(node);
  const boundaries = getSubpathBoundaries(node);
  const contours: PathPoint[][] = [];
  for (let c = 0; c < boundaries.length - 1; c++) {
    contours.push(allPts.slice(boundaries[c], boundaries[c + 1]));
  }
  return contours;
}

// ============================================================================
// Helpers
// ============================================================================

function isPointSelected(
  selectedPoints: Array<{ nodeId: string; pointIndex: number }>,
  nodeId: string,
  pointIndex: number
): boolean {
  return selectedPoints.some((sp) => sp.nodeId === nodeId && sp.pointIndex === pointIndex);
}

/**
 * Where a point's handle (an offset from it, in local space) is on screen:
 * the handle's end goes through the same matrices as the point, so the
 * camera decides how it maps (zoom, flip and any rotation).
 */
function handleScreenPos(
  frame: Matrix3,
  point: PathPoint,
  handle: Vector2,
  toScreen: (pos: Vector2) => Vector2
): Vector2 {
  return toScreen(
    mat3.transformPoint(frame, {
      x: point.position.x + handle.x,
      y: point.position.y + handle.y,
    })
  );
}

/** A point: a diamond, filled when picked, its outline heavier when a press would take it. */
function PointMark({ at, selected, lit }: { at: Vector2; selected: boolean; lit: boolean }) {
  const size = lit ? 10 : 8;
  return (
    <rect
      className={`${selected ? styles.pointSelected : styles.point}${lit ? ` ${styles.lit}` : ''}`}
      data-hover={lit || undefined}
      x={at.x - size / 2}
      y={at.y - size / 2}
      width={size}
      height={size}
      transform={`rotate(45 ${at.x} ${at.y})`}
    />
  );
}

/** A handle's end, larger and filled when a press would take it. */
function HandleEnd({ x, y, lit }: { x: number; y: number; lit: boolean }) {
  return (
    <circle
      className={`${styles.handle}${lit ? ` ${styles.handleLit}` : ''}`}
      data-hover={lit || undefined}
      cx={x}
      cy={y}
      r={lit ? 5 : 4}
    />
  );
}

// ============================================================================
// Component
// ============================================================================

export function DirectSelectionOverlay({
  pathNodes,
  imageNodes,
  selectedPoints,
  camera,
  sceneGraph,
  getSkinPose,
  hover,
}: DirectSelectionOverlayProps) {
  if (
    !camera ||
    !sceneGraph ||
    (pathNodes.length === 0 && (!imageNodes || imageNodes.length === 0))
  ) {
    return null;
  }

  const toScreen = (pos: Vector2): Vector2 => camera.worldToScreen(pos);
  // Where the tool tests each point: its world matrix, or its bones' pose
  const tester = new PathHitTester(sceneGraph, (node) => getSkinPose?.(node.id) ?? null);

  return (
    <svg className={styles.overlay}>
      {pathNodes.map((node) => {
        const allPts = getAllPoints(node);
        const contours = getContours(node);
        const starts = getSubpathBoundaries(node);
        const pose = tester.pose(node);
        const frame = tester.frames(node);

        return (
          <g key={node.id}>
            {/* Path outline connecting points — one <path> per contour */}
            {contours.map((contour, ci) =>
              contour.length >= 2 ? (
                <path
                  key={`outline-${ci}`}
                  className={styles.pathOutline}
                  d={buildContourD(contour, starts[ci]!, node.closed, toScreen, frame, pose)}
                />
              ) : null
            )}

            {/* Bezier handle lines and circles for selected points */}
            {allPts.map((point: PathPoint, index: number) => {
              const selected = isPointSelected(selectedPoints, node.id, index);
              if (!selected) return null;

              const screenPos = toScreen(mat3.transformPoint(frame(index), point.position));

              return (
                <g key={`handles-${index}`}>
                  {point.handleIn &&
                    (() => {
                      const { x: hx, y: hy } = handleScreenPos(
                        frame(index),
                        point,
                        point.handleIn,
                        toScreen
                      );
                      return (
                        <>
                          <line
                            className={styles.handleLine}
                            x1={screenPos.x}
                            y1={screenPos.y}
                            x2={hx}
                            y2={hy}
                          />
                          <HandleEnd
                            x={hx}
                            y={hy}
                            lit={isLit(hover, node.id, index, 'handle-in')}
                          />
                        </>
                      );
                    })()}
                  {point.handleOut &&
                    (() => {
                      const { x: hx, y: hy } = handleScreenPos(
                        frame(index),
                        point,
                        point.handleOut,
                        toScreen
                      );
                      return (
                        <>
                          <line
                            className={styles.handleLine}
                            x1={screenPos.x}
                            y1={screenPos.y}
                            x2={hx}
                            y2={hy}
                          />
                          <HandleEnd
                            x={hx}
                            y={hy}
                            lit={isLit(hover, node.id, index, 'handle-out')}
                          />
                        </>
                      );
                    })()}
                </g>
              );
            })}

            {/* Control points (rendered on top of handles) */}
            {allPts.map((point: PathPoint, index: number) => {
              const selected = isPointSelected(selectedPoints, node.id, index);
              const screenPos = toScreen(mat3.transformPoint(frame(index), point.position));

              return (
                <PointMark
                  key={`point-${index}`}
                  at={screenPos}
                  selected={selected}
                  lit={isLit(hover, node.id, index, 'point')}
                />
              );
            })}
          </g>
        );
      })}

      {/* Image node vertices — 4 corner control points */}
      {imageNodes?.map((node) => {
        const pts = getImagePoints(node);
        const frame = tester.frames(node);

        return (
          <g key={node.id}>
            {/* Quad outline */}
            {(() => {
              const transformPt = (index: number) =>
                toScreen(mat3.transformPoint(frame(index), pts[index]!.position));
              const bl = transformPt(0);
              const br = transformPt(1);
              const tl = transformPt(2);
              const tr = transformPt(3);
              return (
                <path
                  className={styles.pathOutline}
                  d={`M ${bl.x} ${bl.y} L ${br.x} ${br.y} L ${tr.x} ${tr.y} L ${tl.x} ${tl.y} Z`}
                />
              );
            })()}

            {/* Corner control points */}
            {pts.map((point, index) => {
              const selected = isPointSelected(selectedPoints, node.id, index);
              const screenPos = toScreen(mat3.transformPoint(frame(index), point.position));
              return (
                <PointMark
                  key={`img-point-${index}`}
                  at={screenPos}
                  selected={selected}
                  lit={isLit(hover, node.id, index, 'point')}
                />
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Build SVG path d attribute for a single contour (for visual reference).
 * `start` is its first point's flat index, for where each point is drawn.
 */
function buildContourD(
  contour: PathPoint[],
  start: number,
  closed: boolean,
  toScreen: (pos: Vector2) => Vector2,
  frame: (index: number) => Matrix3,
  pose: PathSkinPose | null
): string {
  if (contour.length < 2) return '';

  const screenOf = (i: number) =>
    toScreen(mat3.transformPoint(frame(start + i), contour[i]!.position));
  /** The curve from point i to point j, or a line when neither has a handle. */
  const segment = (i: number, j: number, end: Vector2): string => {
    const from = contour[i]!;
    const to = contour[j]!;
    // A bound path's segments bend with its bones: drawn through points along them
    const posed = pose ? posedSegmentPoints(from, to, pose) : null;
    if (posed) {
      return posed
        .slice(1)
        .map((point) => toScreen(point))
        .map(({ x, y }) => `L ${x} ${y}`)
        .join(' ');
    }
    if (!from.handleOut && !to.handleIn) return `L ${end.x} ${end.y}`;
    // Cubic bezier — the control points go through the same mapping
    const cp1 = from.handleOut
      ? handleScreenPos(frame(start + i), from, from.handleOut, toScreen)
      : screenOf(i);
    const cp2 = to.handleIn ? handleScreenPos(frame(start + j), to, to.handleIn, toScreen) : end;
    return `C ${cp1.x} ${cp1.y} ${cp2.x} ${cp2.y} ${end.x} ${end.y}`;
  };

  const first = screenOf(0);
  const parts: string[] = [`M ${first.x} ${first.y}`];
  for (let i = 1; i < contour.length; i++) parts.push(segment(i - 1, i, screenOf(i)));

  // Close path if needed
  if (closed && contour.length >= 3) {
    const last = contour.length - 1;
    // A straight closing segment is a Z, unless the bones bend it
    const curved = pose || contour[last]!.handleOut || contour[0]!.handleIn;
    parts.push(curved ? segment(last, 0, first) : 'Z');
  }

  return parts.join(' ');
}

export default DirectSelectionOverlay;
