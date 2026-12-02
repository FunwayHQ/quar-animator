/**
 * Keyframes in one write (T4.2, C6): an edit that keys many properties at
 * once — a drag of many path points with auto-key — writes the timeline once.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useEditorStore } from './editorStore';

beforeEach(() => {
  useEditorStore.getState().resetProject();
});

const track = (nodeId: string, property: string) =>
  useEditorStore
    .getState()
    .timeline.tracks.find((t) => t.nodeId === nodeId && t.property === property);

describe('addKeyframesAtFrame', () => {
  it('keys every property given, in one write', () => {
    let writes = 0;
    const off = useEditorStore.subscribe((state, prev) => {
      if (state.timeline !== prev.timeline) writes++;
    });
    useEditorStore.getState().addKeyframesAtFrame(12, [
      { nodeId: 'p', property: 'points.0.position.x', value: 1 },
      { nodeId: 'p', property: 'points.0.position.y', value: 2 },
      { nodeId: 'q', property: 'opacity', value: 0.5 },
    ]);
    off();

    expect(writes).toBe(1);
    expect(track('p', 'points.0.position.x')?.keyframes.map((k) => [k.time, k.value])).toEqual([
      [12, 1],
    ]);
    expect(track('p', 'points.0.position.y')?.keyframes[0]?.value).toBe(2);
    expect(track('q', 'opacity')?.keyframes[0]?.value).toBe(0.5);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('keeps a keyframe’s easing when it sets its value, as one at a time does', () => {
    const store = useEditorStore.getState();
    store.addKeyframeAtFrame('p', 'opacity', 5, 1, 'easeInQuad');
    store.addKeyframesAtFrame(5, [{ nodeId: 'p', property: 'opacity', value: 0.25 }]);
    const keys = track('p', 'opacity')?.keyframes;
    expect(keys).toHaveLength(1);
    expect(keys?.[0]?.value).toBe(0.25);
    expect(keys?.[0]?.easing).toBe('easeInQuad');
  });

  it('leaves a sequence step’s keyframe alone', () => {
    const store = useEditorStore.getState();
    store.addKeyframeAtFrame('p', 'opacity', 5, 1);
    const managed = track('p', 'opacity')!.keyframes[0]!;
    managed.sequenceStepId = 'step';
    store.addKeyframesAtFrame(5, [
      { nodeId: 'p', property: 'opacity', value: 0 },
      { nodeId: 'p', property: 'rotation', value: 30 },
    ]);
    expect(track('p', 'opacity')?.keyframes[0]?.value).toBe(1);
    expect(track('p', 'rotation')?.keyframes[0]?.value).toBe(30);
  });

  it('writes nothing when there’s nothing to key', () => {
    let writes = 0;
    const off = useEditorStore.subscribe(() => writes++);
    useEditorStore.getState().addKeyframesAtFrame(0, []);
    off();
    expect(writes).toBe(0);
  });

  it('keys 300 points’ positions and handles quickly (1800 properties)', () => {
    const entries = [];
    for (let i = 0; i < 300; i++) {
      for (const part of ['position', 'handleIn', 'handleOut']) {
        for (const axis of ['x', 'y']) {
          entries.push({ nodeId: 'path', property: `points.${i}.${part}.${axis}`, value: i });
        }
      }
    }
    const store = useEditorStore.getState();
    // Keyed once already: this keying finds 1800 tracks
    store.addKeyframesAtFrame(0, entries);
    const started = performance.now();
    store.addKeyframesAtFrame(10, entries);
    const took = performance.now() - started;
    expect(useEditorStore.getState().timeline.tracks).toHaveLength(1800);
    expect(track('path', 'points.299.handleOut.y')?.keyframes.map((k) => k.time)).toEqual([0, 10]);
    expect(took).toBeLessThan(30);
  });
});
