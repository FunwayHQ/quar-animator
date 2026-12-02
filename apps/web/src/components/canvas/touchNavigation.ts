/**
 * Fingers on the canvas (T7.2, C17): one finger is the pointer, and the
 * tools have it as they have a mouse's press. A second finger gives up what
 * the first was doing (the tool's drag goes back, as with Escape) and the
 * two move the view: the point between them pans it, their spread zooms it
 * about that point. Fingers lifted, the ones still down do nothing until
 * they're lifted too, so the drag doesn't start again under one of them.
 * While a pen (an Apple Pencil, a stylus) is down, touches are a hand
 * resting on the screen: they do nothing at all, and a hand that landed
 * first gives up what it was doing when the pen comes down.
 *
 * React-free: the canvas gives it each press (in the capture phase, before
 * the tools) and it follows the pointers on the document.
 */

import type { Vector2 } from '@quar/types';

export interface TouchNavigationOptions {
  /** The canvas's top-left on the page, to put the pinch's middle in the canvas's pixels. */
  origin(): { left: number; top: number };
  /** Move the scene on screen (Camera.pan). */
  pan(screenDelta: Vector2): void;
  /** Zoom by a factor about a point in the canvas's pixels (Camera.zoomBy). */
  zoomBy(factor: number, at: Vector2): void;
  /** A second finger came down: give up the first one's press (the tool's drag). */
  giveUpPress(): void;
  /** Whether fingers move the view now (the store's gestureActive). */
  activeChange?(active: boolean): void;
}

interface PointerLike {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
}

export class TouchNavigation {
  /** Fingers down on the canvas, where they are now. */
  private readonly touches = new Map<number, Vector2>();
  /** Fingers that belong to the view: none of them reaches a tool until lifted. */
  private readonly spent = new Set<number>();
  private pinch: { middle: Vector2; spread: number } | null = null;
  private pens = new Set<number>();
  private readonly unlisten: Array<() => void> = [];

  constructor(
    private readonly options: TouchNavigationOptions,
    private readonly doc: Document = document
  ) {}

  /** Whether the fingers are the view's now (a pinch, or fingers left from one). */
  get active(): boolean {
    return this.spent.size > 0;
  }

  /**
   * A pointer pressed on the canvas. True when it's not the tools': a
   * second finger, a third, one left from a pinch, or a hand under a pen.
   */
  press(event: PointerLike): boolean {
    if (event.pointerType === 'pen') {
      this.pens.add(event.pointerId);
      this.follow();
      // A hand that landed first had the tools: its press is given up, the pen's goes on
      if (this.touches.size > 0 && this.spent.size === 0) {
        this.options.giveUpPress();
        this.options.activeChange?.(true);
      }
      for (const id of this.touches.keys()) this.spent.add(id);
      this.pinch = null;
      return false;
    }
    if (event.pointerType !== 'touch') return false;
    // A hand resting while the pen draws
    if (this.pens.size > 0) return true;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.follow();
    if (this.touches.size === 1 && this.spent.size === 0) return false;
    if (this.spent.size === 0) {
      // The second finger: the first one's press is given up, both are the view's
      this.options.giveUpPress();
      this.options.activeChange?.(true);
    }
    for (const id of this.touches.keys()) this.spent.add(id);
    this.startPinch();
    return true;
  }

  /** Stop following, for good (the canvas is going). */
  dispose(): void {
    for (const off of this.unlisten.splice(0)) off();
    this.touches.clear();
    this.spent.clear();
    this.pens.clear();
    this.pinch = null;
  }

  /** The two fingers the pinch follows: the first two down. */
  private pair(): [Vector2, Vector2] | null {
    const [a, b] = [...this.touches.values()];
    return a && b ? [a, b] : null;
  }

  private startPinch(): void {
    const pair = this.pair();
    this.pinch = pair ? { middle: midpoint(pair), spread: distance(pair) } : null;
  }

  private follow(): void {
    if (this.unlisten.length > 0) return;
    const on = (type: string, handle: (event: PointerEvent) => void) => {
      const listener = (event: Event) => handle(event as PointerEvent);
      this.doc.addEventListener(type, listener);
      this.unlisten.push(() => this.doc.removeEventListener(type, listener));
    };
    on('pointermove', (event) => this.move(event));
    on('pointerup', (event) => this.lift(event));
    on('pointercancel', (event) => this.lift(event));
  }

  private move(event: PointerLike): void {
    if (!this.touches.has(event.pointerId)) return;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const pair = this.pair();
    if (!this.pinch || !pair) return;
    const middle = midpoint(pair);
    const spread = distance(pair);
    const { left, top } = this.options.origin();
    this.options.pan({ x: middle.x - this.pinch.middle.x, y: middle.y - this.pinch.middle.y });
    if (this.pinch.spread > 0 && spread > 0) {
      this.options.zoomBy(spread / this.pinch.spread, { x: middle.x - left, y: middle.y - top });
    }
    this.pinch = { middle, spread };
  }

  private lift(event: PointerLike): void {
    this.pens.delete(event.pointerId);
    this.touches.delete(event.pointerId);
    const wasActive = this.spent.size > 0;
    this.spent.delete(event.pointerId);
    // Two still down (of three): the pinch goes on with them, unless a pen is down
    if (this.pens.size === 0) this.startPinch();
    else this.pinch = null;
    if (wasActive && this.spent.size === 0) this.options.activeChange?.(false);
    if (this.touches.size === 0 && this.pens.size === 0) {
      for (const off of this.unlisten.splice(0)) off();
    }
  }
}

function midpoint([a, b]: [Vector2, Vector2]): Vector2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance([a, b]: [Vector2, Vector2]): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}
