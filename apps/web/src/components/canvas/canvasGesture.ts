/**
 * The canvas's gesture (T2.3): one press of the pointer, from its pointerdown
 * to its end, owned in one place so a drag always ends and ends once.
 *
 *   idle → pressed (begin) → … moves … → idle (end, or abort)
 *
 * The canvas holds the pointer (pointer capture), so the drag goes on over the
 * rulers, panels and outside the window. It ends:
 * - on its pointerup, with that event;
 * - when the pointer is lost — pointercancel, lostpointercapture, the window
 *   losing focus, or a move with the pressed button up (its pointerup went
 *   elsewhere) — as if released where the pointer last was (Q7);
 * - by abort() when the scene under it is replaced: then the tool hears no
 *   release (the app has it forget the drag).
 *
 * The tool hears exactly one release per press. React-free, so it's tested on
 * its own.
 */

/** What a release (real or not) tells the tool. */
export interface GesturePointer {
  clientX: number;
  clientY: number;
  button: number;
  buttons: number;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  pressure: number;
  timeStamp: number;
  pointerType: string;
}

export type GestureEnd = 'up' | 'cancel' | 'lost' | 'blur' | 'released';

export interface GestureSink {
  /** A move while pressed. */
  move(event: PointerEvent): void;
  /** The release: the pointerup, or a stand-in where the pointer last was. */
  up(event: GesturePointer, why: GestureEnd): void;
  /** Pressed, or not any more (the store's gestureActive). */
  activeChange?(active: boolean): void;
}

/** The buttons bit of a button (PointerEvent.button → PointerEvent.buttons). */
const BUTTON_BITS: Record<number, number> = { 0: 1, 1: 4, 2: 2, 3: 8, 4: 16 };

/** A stand-in release where `last` was: nothing pressed, no pressure. */
function releasedAt(last: PointerEvent, button: number): GesturePointer {
  return {
    clientX: last.clientX,
    clientY: last.clientY,
    button,
    buttons: 0,
    shiftKey: last.shiftKey,
    altKey: last.altKey,
    ctrlKey: last.ctrlKey,
    metaKey: last.metaKey,
    pressure: 0,
    timeStamp: last.timeStamp,
    pointerType: last.pointerType,
  };
}

export class CanvasGesture {
  private pointerId: number | null = null;
  private button = 0;
  private last: PointerEvent | null = null;
  private holder: Element | null = null;
  private current: GestureSink;
  private readonly unlisten: Array<() => void> = [];

  /** `sink` hears each press, unless begin() is given another (a pan, T2.4). */
  constructor(private readonly sink: GestureSink) {
    this.current = sink;
  }

  /** Whether a press is held. */
  get active(): boolean {
    return this.pointerId !== null;
  }

  /**
   * A press the tool has had: follow it to its end. `holder` takes the
   * pointer (the canvas), so its moves and release come here wherever they go.
   * A press while one is held (another pointer) ends that one first.
   */
  begin(event: PointerEvent, holder: Element, sink: GestureSink = this.sink): void {
    if (this.active) this.end(null, 'released');
    this.current = sink;
    this.pointerId = event.pointerId;
    this.button = event.button;
    this.last = event;
    this.holder = holder;

    try {
      holder.setPointerCapture(event.pointerId);
    } catch {
      // Not an active pointer (a synthetic event): the document still hears it
    }

    const doc = holder.ownerDocument;
    const win = doc.defaultView;
    const listen = <E extends Event>(
      target: EventTarget | null | undefined,
      type: string,
      handle: (e: E) => void
    ) => {
      if (!target) return;
      const listener = (e: Event) => handle(e as E);
      target.addEventListener(type, listener);
      this.unlisten.push(() => target.removeEventListener(type, listener));
    };

    listen<PointerEvent>(doc, 'pointermove', (e) => {
      if (e.pointerId !== this.pointerId) return;
      // Its button came up where we didn't hear it: released as it was
      if ((e.buttons & (BUTTON_BITS[this.button] ?? 1)) === 0) {
        this.last = e;
        this.end(null, 'released');
        return;
      }
      this.last = e;
      this.current.move(e);
    });
    listen<PointerEvent>(doc, 'pointerup', (e) => {
      if (e.pointerId !== this.pointerId) return;
      this.last = e;
      this.end(e, 'up');
    });
    listen<PointerEvent>(doc, 'pointercancel', (e) => {
      if (e.pointerId === this.pointerId) this.end(null, 'cancel');
    });
    listen<PointerEvent>(holder, 'lostpointercapture', (e) => {
      if (e.pointerId === this.pointerId) this.end(null, 'lost');
    });
    listen<FocusEvent>(win, 'blur', () => this.end(null, 'blur'));

    this.current.activeChange?.(true);
  }

  /** End the press held now, as a release where it last was (before another begins). */
  finish(): void {
    this.end(null, 'released');
  }

  /** The scene under the press was replaced: stop following it, no release. */
  abort(): void {
    if (!this.active) return;
    this.stop();
  }

  /** Stop following, for good (the canvas is going). */
  dispose(): void {
    this.abort();
  }

  private end(up: PointerEvent | null, why: GestureEnd): void {
    const last = this.last;
    const button = this.button;
    if (!this.active || !last) return;
    const sink = this.current;
    this.stop();
    sink.up(up ?? releasedAt(last, button), why);
  }

  private stop(): void {
    const pointerId = this.pointerId;
    const holder = this.holder;
    this.pointerId = null;
    this.last = null;
    this.holder = null;
    for (const unlisten of this.unlisten.splice(0)) unlisten();
    if (holder && pointerId !== null) {
      try {
        if (holder.hasPointerCapture(pointerId)) holder.releasePointerCapture(pointerId);
      } catch {
        // Already gone
      }
    }
    this.current.activeChange?.(false);
  }
}

/** Presses this close in time (ms) and place (px) count as one more click. */
export const MULTI_CLICK_MS = 500;
export const MULTI_CLICK_SLOP = 5;

/**
 * Counts clicks as mousedown's `detail` does, for presses taken from
 * pointerdown, whose detail is 0 (Chrome): a press soon after the last one,
 * near it, with the same button, is its second click (third, …).
 */
export class ClickCounter {
  private lastTime = -Infinity;
  private lastX = 0;
  private lastY = 0;
  private lastButton = -1;
  private count = 0;

  press(event: Pick<PointerEvent, 'timeStamp' | 'clientX' | 'clientY' | 'button'>): number {
    const near =
      event.button === this.lastButton &&
      event.timeStamp - this.lastTime <= MULTI_CLICK_MS &&
      Math.abs(event.clientX - this.lastX) <= MULTI_CLICK_SLOP &&
      Math.abs(event.clientY - this.lastY) <= MULTI_CLICK_SLOP;
    this.count = near ? this.count + 1 : 1;
    this.lastTime = event.timeStamp;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.lastButton = event.button;
    return this.count;
  }
}
