/**
 * Auto-pan (T6.24, C18): while a tool's drag nears the canvas's edge, or
 * goes past it, the view scrolls that way, a little each frame, faster the
 * further in, and the tool is told the pointer moved over the scene, so
 * what it drags (a layer, a handle, a box, a shape being drawn) follows the
 * pointer on. It scrolls only toward an edge the drag went to, so a press
 * in an edge's band dragged inward scrolls nothing, and stops once the drag
 * comes away from the edge, ends, or is given up.
 */

import type { Vector2 } from '@quar/types';

/** The band inside each edge where a drag starts scrolling, in CSS pixels. */
export const EDGE_ZONE = 24;
/** Speed at the edge itself, in CSS pixels a second: from nothing at the band's inner side. */
export const EDGE_PAN_SPEED = 600;
/** The fastest it goes, well past the edge. */
export const EDGE_PAN_MAX_SPEED = 1500;
/** How far toward an edge from the press a drag goes before it can scroll: not a jiggle. */
const TOWARD = 3;
/** The longest frame counted, in seconds: a stalled frame doesn't jump the view. */
const MAX_FRAME = 0.05;

interface Size {
  width: number;
  height: number;
}

/** The speed toward one axis's edges, for a pointer at `p` pressed at `from`, on `length`. */
function axisSpeed(p: number, from: number, length: number): number {
  const speed = (depth: number) =>
    Math.min(EDGE_PAN_MAX_SPEED, (EDGE_PAN_SPEED * depth) / EDGE_ZONE);
  if (p < EDGE_ZONE && p < from - TOWARD) return -speed(EDGE_ZONE - p);
  if (p > length - EDGE_ZONE && p > from + TOWARD) return speed(p - (length - EDGE_ZONE));
  return 0;
}

/**
 * How fast the view scrolls, in CSS pixels a second on screen (Y down), for
 * a drag pressed at `pressedAt` whose pointer is at `pointer`, both on the
 * canvas's own pixels: still away from the edges.
 */
export function edgePanVelocity(pointer: Vector2, pressedAt: Vector2, size: Size): Vector2 {
  return {
    x: axisSpeed(pointer.x, pressedAt.x, size.width),
    y: axisSpeed(pointer.y, pressedAt.y, size.height),
  };
}

export interface EdgePanOptions {
  /** The canvas's size in CSS pixels. */
  size(): Size;
  /** Whether the tool still drags: false once Escape gave the drag up. */
  dragging(): boolean;
  /** Move the scene on screen by this much (Camera.pan). */
  pan(screenDelta: Vector2): void;
  /** The view moved under the pointer: tell the tool, as a move. */
  moved(): void;
  /** The frame clock: requestAnimationFrame, unless a test gives its own. */
  requestFrame?: (callback: (now: number) => void) => number;
  cancelFrame?: (id: number) => void;
}

export class EdgePan {
  private pressedAt: Vector2 | null = null;
  private pointer: Vector2 | null = null;
  private frame: number | null = null;
  private lastTime: number | null = null;

  constructor(private readonly options: EdgePanOptions) {}

  /** A drag starts, pressed here on the canvas. */
  begin(at: Vector2): void {
    this.end();
    this.pressedAt = { ...at };
    this.pointer = { ...at };
  }

  /** The pointer moved, on the canvas's pixels (outside it too): scroll if it's at an edge. */
  follow(at: Vector2): void {
    if (!this.pressedAt) return;
    this.pointer = { ...at };
    if (this.frame === null && this.speed() !== null) this.schedule();
  }

  /** The drag ended: no more scrolling. */
  end(): void {
    if (this.frame !== null) {
      const cancel = this.options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
      cancel(this.frame);
    }
    this.frame = null;
    this.lastTime = null;
    this.pressedAt = null;
    this.pointer = null;
  }

  /** The speed now, or null when it doesn't scroll. */
  private speed(): Vector2 | null {
    if (!this.pressedAt || !this.pointer || !this.options.dragging()) return null;
    const v = edgePanVelocity(this.pointer, this.pressedAt, this.options.size());
    return v.x === 0 && v.y === 0 ? null : v;
  }

  private schedule(): void {
    const request =
      this.options.requestFrame ?? ((cb: FrameRequestCallback) => requestAnimationFrame(cb));
    const id = request((now) => this.tick(id, now));
    this.frame = id;
  }

  private tick(id: number, now: number): void {
    // A frame asked for before the drag ended, or replaced since
    if (this.frame !== id) return;
    this.frame = null;
    const v = this.speed();
    if (!v) {
      this.lastTime = null;
      return;
    }
    const seconds =
      this.lastTime === null
        ? 1 / 60
        : Math.min(MAX_FRAME, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    // Toward the edge: the scene moves the other way on screen
    this.options.pan({ x: -v.x * seconds, y: -v.y * seconds });
    this.options.moved();
    this.schedule();
  }
}
