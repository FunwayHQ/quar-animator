import { describe, it, expect, vi, afterEach } from 'vitest';
import { watchPixelRatio } from './pixelRatio';

/** A matchMedia whose queries can be told the screen changed. */
function fakeMatchMedia() {
  const queries: Array<{ media: string; listeners: Set<() => void> }> = [];
  const matchMedia = vi.fn((media: string) => {
    const query = { media, listeners: new Set<() => void>() };
    queries.push(query);
    return {
      media,
      matches: true,
      addEventListener: (_type: string, listener: () => void) => query.listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        query.listeners.delete(listener),
    };
  });
  const fire = () => {
    const latest = queries[queries.length - 1]!;
    for (const listener of [...latest.listeners]) listener();
  };
  return { matchMedia, queries, fire };
}

describe('watchPixelRatio (C20)', () => {
  const ratio = window.devicePixelRatio;
  afterEach(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true });
    vi.unstubAllGlobals();
  });

  it('tells of each new pixel ratio, watching for the next one', () => {
    const media = fakeMatchMedia();
    vi.stubGlobal('matchMedia', media.matchMedia);
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    const changed = vi.fn();
    const stop = watchPixelRatio(changed);
    expect(media.queries[0]!.media).toBe('(resolution: 1dppx)');

    // The window moves to a 2× screen
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    media.fire();
    expect(changed).toHaveBeenCalledWith(2);
    expect(media.queries[1]!.media).toBe('(resolution: 2dppx)');
    expect(media.queries[0]!.listeners.size).toBe(0);

    // And back
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
    media.fire();
    expect(changed).toHaveBeenLastCalledWith(1);

    stop();
    expect(media.queries[media.queries.length - 1]!.listeners.size).toBe(0);
  });

  it('does nothing where there is no matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    const stop = watchPixelRatio(vi.fn());
    expect(() => stop()).not.toThrow();
  });
});
