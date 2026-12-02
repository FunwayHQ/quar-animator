/**
 * Auto-pan (T6.24, C18): a drag that nears the canvas's edge, or goes past
 * it, scrolls the view that way, faster the further in, and tells the tool
 * the pointer moved over the scene. Only toward the edge the drag went to:
 * a press in the edge's band dragged inward scrolls nothing.
 */

import { describe, it, expect, vi } from 'vitest';
import { EDGE_PAN_MAX_SPEED, EDGE_PAN_SPEED, EDGE_ZONE, EdgePan, edgePanVelocity } from './edgePan';

const size = { width: 800, height: 600 };

describe('edgePanVelocity', () => {
  it('is still away from the edges', () => {
    expect(edgePanVelocity({ x: 400, y: 300 }, { x: 200, y: 200 }, size)).toEqual({ x: 0, y: 0 });
  });

  it('scrolls toward the edge the pointer is near, faster the nearer', () => {
    const from = { x: 400, y: 300 };
    const near = edgePanVelocity({ x: 800 - EDGE_ZONE / 2, y: 300 }, from, size);
    expect(near.x).toBeCloseTo(EDGE_PAN_SPEED / 2);
    expect(near.y).toBe(0);
    expect(edgePanVelocity({ x: 800, y: 300 }, from, size).x).toBeCloseTo(EDGE_PAN_SPEED);
    // Up and left are negative, in screen terms (Y down)
    const corner = edgePanVelocity({ x: 0, y: 0 }, from, size);
    expect(corner.x).toBeCloseTo(-EDGE_PAN_SPEED);
    expect(corner.y).toBeCloseTo(-EDGE_PAN_SPEED);
  });

  it('goes on past the edge, faster, up to a cap', () => {
    const from = { x: 400, y: 300 };
    expect(edgePanVelocity({ x: 800 + EDGE_ZONE, y: 300 }, from, size).x).toBeCloseTo(
      EDGE_PAN_SPEED * 2
    );
    expect(edgePanVelocity({ x: 5000, y: 300 }, from, size).x).toBe(EDGE_PAN_MAX_SPEED);
  });

  it('only toward the edge the drag went: a press in the band dragged inward scrolls nothing', () => {
    expect(edgePanVelocity({ x: 15, y: 300 }, { x: 5, y: 300 }, size)).toEqual({ x: 0, y: 0 });
    // Nor a jiggle of a pixel or two
    expect(edgePanVelocity({ x: 4, y: 300 }, { x: 5, y: 300 }, size)).toEqual({ x: 0, y: 0 });
    expect(edgePanVelocity({ x: 1, y: 300 }, { x: 10, y: 300 }, size).x).toBeLessThan(0);
  });
});

function loop(dragging = () => true) {
  const frames: Array<(now: number) => void> = [];
  const pan = vi.fn();
  const moved = vi.fn();
  const cancelFrame = vi.fn();
  const edge = new EdgePan({
    size: () => size,
    dragging,
    pan,
    moved,
    requestFrame: (callback) => frames.push(callback),
    cancelFrame,
  });
  /** Run the frame asked for, at `now` ms. */
  const frame = (now: number) => {
    const next = frames.splice(0);
    for (const callback of next) callback(now);
    return next.length;
  };
  return { edge, pan, moved, frames, frame, cancelFrame };
}

describe('EdgePan', () => {
  it('scrolls each frame while the pointer stays at the edge, by the time gone by', () => {
    const { edge, pan, moved, frames, frame } = loop();
    edge.begin({ x: 400, y: 300 });
    edge.follow({ x: 800, y: 300 });
    expect(frames).toHaveLength(1);

    frame(1000);
    // A first frame counts as a sixtieth of a second; the view moves right,
    // so the scene moves left on screen
    expect(pan.mock.lastCall![0].x).toBeCloseTo(-EDGE_PAN_SPEED / 60);
    expect(pan.mock.lastCall![0].y).toBeCloseTo(0);
    expect(moved).toHaveBeenCalledTimes(1);

    frame(1040);
    expect(pan.mock.lastCall![0].x).toBeCloseTo(-EDGE_PAN_SPEED * 0.04);
    expect(moved).toHaveBeenCalledTimes(2);

    // Back inside: the next frame does nothing and asks for no other
    edge.follow({ x: 400, y: 300 });
    expect(frame(1056)).toBe(1);
    expect(pan).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(0);
  });

  it('a long frame scrolls no more than a twentieth of a second’s worth', () => {
    const { edge, pan, frame } = loop();
    edge.begin({ x: 400, y: 300 });
    edge.follow({ x: 800, y: 300 });
    frame(1000);
    frame(3000);
    expect(pan.mock.lastCall![0].x).toBeCloseTo(-EDGE_PAN_SPEED * 0.05);
  });

  it('starts again when the pointer comes back to an edge', () => {
    const { edge, frames, frame } = loop();
    edge.begin({ x: 400, y: 300 });
    edge.follow({ x: 800, y: 300 });
    frame(1000);
    edge.follow({ x: 400, y: 300 });
    frame(1016);
    edge.follow({ x: 400, y: 600 });
    expect(frames).toHaveLength(1);
  });

  it('stops once the tool no longer drags (Escape), and on release', () => {
    let dragging = true;
    const { edge, pan, frames, frame, cancelFrame } = loop(() => dragging);
    edge.begin({ x: 400, y: 300 });
    edge.follow({ x: 0, y: 300 });
    dragging = false;
    frame(1000);
    expect(pan).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);

    dragging = true;
    edge.follow({ x: 0, y: 290 });
    expect(frames).toHaveLength(1);
    edge.end();
    expect(cancelFrame).toHaveBeenCalled();
    // After the release, moves scroll nothing
    edge.follow({ x: 0, y: 280 });
    expect(frames).toHaveLength(1);
  });
});
