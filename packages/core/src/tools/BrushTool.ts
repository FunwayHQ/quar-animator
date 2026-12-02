/**
 * Brush Tool for Quar Animator
 *
 * Creates freehand paths with Schneider curve fitting and Kalman-filtered
 * input stabilization. Supports per-point variable width from pressure.
 */

import type { CanvasPointerEvent, PathNode, PathPoint, Vector2 } from '@quar/types';
import { BaseTool, type ToolContext, TOOL_PREVIEW_ID } from './BaseTool';
import { createDefaultTransform } from '../SceneGraph';
import { vec2 } from '../math';
import { schneiderFitCurve, curvesToPathPoints, type CubicSegment } from '../path/schneider';
import { KalmanFilter2D, smoothingToKalmanParams } from '../path/kalmanFilter';
import { generateBrushOutline, widthsAlongStroke } from '../path/brushOutline';
import { centerPathNodeGeometry } from '../path/pathUtils';

// ============================================================================
// Types
// ============================================================================

interface BrushPoint {
  position: Vector2;
  pressure: number;
  timestamp: number;
  width: number; // size * mappedPressure at capture time
}

export interface BrushToolOptions {
  /** Brush size in pixels (default: 5) */
  size: number;
  /** Smoothing amount 0-100 (default: 50) */
  smoothing: number;
  /** Whether to use pressure sensitivity (default: true) */
  pressureEnabled: boolean;
  /** Minimum pressure multiplier (default: 0.1) */
  pressureMin: number;
  /** Maximum pressure multiplier (default: 1.0) */
  pressureMax: number;
}

// ============================================================================
// Constants
// ============================================================================

/** How far the fitted curves may stray from the points drawn, in screen pixels (D3) */
const FIT_ERROR_PX = 2;

/** Points closer than this to the last one, in screen pixels, are left out */
const MIN_SPACING_PX = 2;

/** Minimum number of floating points before committing a batch */
const COMMIT_THRESHOLD = 12;

/** Points kept floating after a commit (the first is shared with the committed curves) */
const COMMIT_OVERLAP = 3;

// ============================================================================
// BrushTool Class
// ============================================================================

export class BrushTool extends BaseTool {
  readonly type = 'brush' as const;
  readonly cursor = 'crosshair';

  private options: BrushToolOptions = {
    size: 5,
    smoothing: 50,
    pressureEnabled: true,
    pressureMin: 0.1,
    pressureMax: 1.0,
  };

  private previewNode: PathNode | null = null;

  // Pipeline state
  private kalman: KalmanFilter2D | null = null;
  private lastTimestamp: number = 0;
  /**
   * The zoom the stroke is drawn at: its smoothing and fitting are measured
   * on screen (D3), so the same gesture keeps the same detail at any zoom.
   */
  private strokeZoom = 1;
  private committedCurves: CubicSegment[] = [];
  private floatingPoints: BrushPoint[] = [];
  private allPoints: BrushPoint[] = [];

  constructor(context: ToolContext) {
    super(context);
  }

  // --------------------------------------------------------------------------
  // Options
  // --------------------------------------------------------------------------

  getOptions(): Readonly<BrushToolOptions> {
    return { ...this.options };
  }

  setOptions(options: Partial<BrushToolOptions>): void {
    this.options = { ...this.options, ...options };
  }

  setSize(size: number): void {
    this.options.size = Math.max(1, Math.min(100, size));
  }

  setSmoothing(smoothing: number): void {
    this.options.smoothing = Math.max(0, Math.min(100, smoothing));
  }

  // --------------------------------------------------------------------------
  // Pointer Events
  // --------------------------------------------------------------------------

  onPointerDown(event: CanvasPointerEvent): void {
    if (event.button !== 0) return;

    this.state.isDragging = true;

    const zoom = this.context.camera.zoom;
    this.strokeZoom = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;

    // Initialize Kalman filter (it smooths screen pixels: see capturePoint)
    const params = smoothingToKalmanParams(this.options.smoothing);
    this.kalman = new KalmanFilter2D(params.processNoise, params.measurementNoise);
    this.lastTimestamp = event.timestamp;

    // Reset pipeline
    this.committedCurves = [];
    this.floatingPoints = [];
    this.allPoints = [];

    // Capture first point (no Kalman on first point — initialize)
    this.capturePoint(event);
    this.updatePreviewNode();
  }

  onPointerMove(event: CanvasPointerEvent): void {
    if (!this.state.isDragging) return;

    this.capturePoint(event);

    // Commit floating points when buffer is large enough
    if (this.floatingPoints.length >= COMMIT_THRESHOLD) {
      this.commitFloatingPoints();
    }

    this.updatePreviewNode();
  }

  onPointerUp(event: CanvasPointerEvent): void {
    if (!this.state.isDragging) return;

    this.capturePoint(event);
    this.finalizeStroke();
  }

  // --------------------------------------------------------------------------
  // Keyboard Events
  // --------------------------------------------------------------------------

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.cancel();
    else if (event.key === '[') this.stepSize(-1);
    else if (event.key === ']') this.stepSize(1);
  }

  /**
   * [ and ] (D20): smaller or bigger by a step that suits the size, 1 below
   * 10, 5 up to 50, 10 above, as painting apps step theirs.
   */
  private stepSize(direction: 1 | -1): void {
    const size = this.options.size;
    const past = (limit: number) => (direction > 0 ? size >= limit : size > limit);
    const step = past(50) ? 10 : past(10) ? 5 : 1;
    this.setSize(size + direction * step);
  }

  /** Escape mid-stroke: the stroke goes. */
  cancel(): boolean {
    if (!this.state.isDragging) return false;
    this.cancelStroke();
    return true;
  }

  // --------------------------------------------------------------------------
  // Preview
  // --------------------------------------------------------------------------

  getPreviewNode(): PathNode | null {
    return this.previewNode;
  }

  // --------------------------------------------------------------------------
  // Private Methods
  // --------------------------------------------------------------------------

  private capturePoint(event: CanvasPointerEvent): void {
    const rawPos = event.worldPosition;

    // Filter through Kalman
    const dt = Math.max(0.001, (event.timestamp - this.lastTimestamp) / 1000);
    this.lastTimestamp = event.timestamp;
    // The filter's noise is in screen pixels: it smooths the page scaled by
    // the stroke's zoom, so a wiggle is smoothed as it looks
    const zoom = this.strokeZoom;
    const filteredPos = this.kalman
      ? vec2.divide(this.kalman.filter(vec2.multiply(rawPos, zoom), dt), zoom)
      : rawPos;

    // Minimum distance filter
    if (this.allPoints.length > 0) {
      const lastPoint = this.allPoints[this.allPoints.length - 1]!;
      const minDistance = MIN_SPACING_PX / zoom;
      if (vec2.distance(filteredPos, lastPoint.position) < minDistance) {
        return;
      }
    }

    // Compute per-point width. Only a pen presses: a mouse or a finger paints
    // at the full size (D20), as does any input with pressure turned off.
    // A pen's sample may come without pressure (0, or none on a synthetic
    // event): 0.5 then, so widths don't become NaN.
    const rawPressure = event.pressure;
    const pressing = event.pointerType === undefined || event.pointerType === 'pen';
    const pressure =
      !this.options.pressureEnabled || !pressing
        ? 1.0
        : rawPressure != null && rawPressure > 0
          ? rawPressure
          : 0.5;
    const mappedPressure =
      this.options.pressureMin + pressure * (this.options.pressureMax - this.options.pressureMin);
    const pointWidth = this.options.size * mappedPressure;

    const point: BrushPoint = {
      position: { ...filteredPos },
      pressure,
      timestamp: event.timestamp,
      width: pointWidth,
    };

    this.allPoints.push(point);
    this.floatingPoints.push(point);
  }

  /**
   * Fit the front portion of the floating points once and keep the curves,
   * so the preview only refits the few points drawn since.
   */
  private commitFloatingPoints(): void {
    if (this.floatingPoints.length <= COMMIT_OVERLAP) return;

    // The committed curves end on the first point that stays floating, so the
    // next fit starts where they stop
    const toCommit = this.floatingPoints.slice(0, -(COMMIT_OVERLAP - 1));
    const curves = schneiderFitCurve(
      toCommit.map((p) => p.position),
      this.fitError()
    );
    this.committedCurves.push(...curves);

    this.floatingPoints = this.floatingPoints.slice(-COMMIT_OVERLAP);
  }

  private updatePreviewNode(): void {
    if (this.allPoints.length < 2) {
      this.previewNode = null;
      return;
    }

    // For preview: the committed curves plus a fit of the points drawn since
    // (before the first commit that is every point). Refitting the whole
    // stroke on every move made long strokes slow down as they grew.
    const pending = this.committedCurves.length > 0 ? this.floatingPoints : this.allPoints;
    const widths = this.strokeWidths();
    const curves = [
      ...this.committedCurves,
      ...schneiderFitCurve(
        pending.map((p) => p.position),
        this.fitError() * 2 // looser for preview
      ),
    ];
    const pathPoints = curvesToPathPoints(curves);

    if (pathPoints.length < 2) {
      this.previewNode = null;
      return;
    }

    this.previewNode = { ...this.createPathNode(pathPoints, widths), id: TOOL_PREVIEW_ID };
  }

  private finalizeStroke(): void {
    if (this.allPoints.length < 2) {
      this.cancelStroke();
      return;
    }

    // Final Schneider fit on all points
    const positions = this.allPoints.map((p) => p.position);
    const widths = this.strokeWidths();
    const curves = schneiderFitCurve(positions, this.fitError());
    const pathPoints = curvesToPathPoints(curves);

    if (pathPoints.length < 2) {
      this.cancelStroke();
      return;
    }

    const node = this.createPathNode(pathPoints, widths);

    // Center geometry for correct rotation pivot
    const center = centerPathNodeGeometry(node);
    // Also center brushData spine points (same coordinate space as outline)
    const spine: PathPoint[] | undefined = node.brushData?.spine;
    if (spine) {
      for (const p of spine) {
        p.position.x -= center.x;
        p.position.y -= center.y;
      }
    }

    // Add to scene graph
    this.context.onTransformStart?.();
    this.addDrawnNode(node);

    // The new stroke is picked, so Properties shows its fill; the Brush stays
    // for the next stroke, as painters expect (D11, Q3)
    this.context.setSelectedIds([node.id]);

    this.resetBrushState();
  }

  /** The points' widths, spread by distance along the stroke (D5). */
  private strokeWidths(): number[] {
    return widthsAlongStroke(
      this.allPoints.map((p) => p.position),
      this.allPoints.map((p) => p.width)
    );
  }

  /** The fit's error bound (squared, in world units): FIT_ERROR_PX on screen. */
  private fitError(): number {
    return (FIT_ERROR_PX / this.strokeZoom) ** 2;
  }

  private cancelStroke(): void {
    this.resetBrushState();
  }

  private resetBrushState(): void {
    this.previewNode = null;
    this.kalman = null;
    this.committedCurves = [];
    this.floatingPoints = [];
    this.allPoints = [];
    this.resetState();
  }

  /**
   * Create a filled closed outline PathNode from the spine path and per-point widths.
   * Stores brushData (spine + widths) for later profile reshaping.
   */
  private createPathNode(spinePoints: PathPoint[], widths: number[]): PathNode {
    const transform = createDefaultTransform();
    transform.position = { x: 0, y: 0 };
    transform.anchor = { x: 0, y: 0 };

    // Generate variable-width outline using shared utility
    const outlinePoints = generateBrushOutline(spinePoints, widths);

    return {
      id: this.context.generateId(),
      name: 'Brush Stroke',
      type: 'path',
      parent: null,
      children: [],
      transform,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      points: outlinePoints,
      closed: true,
      // A brush stroke is its fill: seen in the fill's color even when new
      // layers are drawn without one (T6.11)
      fills: [{ ...this.context.defaultFill, visible: true }],
      strokes: [],
      brushData: {
        spine: spinePoints.map((p) => ({
          ...p,
          position: { ...p.position },
          handleIn: p.handleIn ? { ...p.handleIn } : null,
          handleOut: p.handleOut ? { ...p.handleOut } : null,
        })),
        widths: [...widths],
        profileId: null,
      },
    };
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  onDeactivate(): void {
    if (this.state.isDragging) {
      this.cancelStroke();
    }
  }
}
