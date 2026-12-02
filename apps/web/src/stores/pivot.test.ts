/**
 * Moving a layer's pivot keeps it where it is (T7.4, S23): its origin goes to
 * the point and what it draws shifts back, its keyframes with it, so every
 * frame looks as it did, and a turn then goes about the new point.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph, createGroupNode, getNodeLocalBounds, mat3 } from '@quar/core';
import { addKeyframe, evaluateTrack, getOrCreateTrack } from '@quar/animation';
import type {
  EllipseNode,
  Matrix3,
  Node,
  PathNode,
  PathPoint,
  RectangleNode,
  Timeline,
  Transform,
  Vector2,
} from '@quar/types';
import { canMovePivot, movePivot } from './pivot';
import { useEditorStore } from './editorStore';

function transform(overrides: Partial<Transform> = {}): Transform {
  return {
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    anchor: { x: 0.5, y: 0.5 },
    skew: { x: 0, y: 0 },
    ...overrides,
  };
}

const base = (id: string, t: Partial<Transform> = {}) => ({
  id,
  name: id,
  parent: null,
  children: [],
  transform: transform(t),
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal' as const,
});

function rect(id: string, t: Partial<Transform> = {}, w = 200, h = 100): RectangleNode {
  return {
    ...base(id, t),
    type: 'rectangle',
    width: w,
    height: h,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  };
}

const corner = (x: number, y: number): PathPoint => ({
  position: { x, y },
  handleIn: null,
  handleOut: null,
  type: 'corner',
});

function path(id: string, t: Partial<Transform>, points: PathPoint[]): PathNode {
  return { ...base(id, t), type: 'path', points, closed: true, fills: [], strokes: [] };
}

/** Where the layer's box corners are on the page. */
function boxOnPage(sg: SceneGraph, id: string): Vector2[] {
  // (core's export: min x, min y, max x, max y)
  const [x0, y0, x1, y1] = getNodeLocalBounds(sg.getNode(id)!);
  const m = sg.getWorldTransform(id);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ].map((p) => mat3.transformPoint(m, p));
}

function expectSamePoints(actual: Vector2[], expected: Vector2[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((p, i) => {
    expect(p.x).toBeCloseTo(expected[i]!.x, 6);
    expect(p.y).toBeCloseTo(expected[i]!.y, 6);
  });
}

function expectSameMatrix(actual: Matrix3, expected: Matrix3) {
  for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
    expect(actual[key]).toBeCloseTo(expected[key], 6);
  }
}

const emptyTimeline = (): Timeline => ({
  id: 't',
  name: 'Main',
  duration: 60,
  frameRate: 30,
  tracks: [],
  markers: [],
});

let sg: SceneGraph;
let timeline: Timeline;

beforeEach(() => {
  sg = new SceneGraph();
  timeline = emptyTimeline();
});

describe('movePivot', () => {
  it('a rectangle’s anchor moves: it stays put, and turns about the new point', () => {
    sg.addNode(rect('r', { position: { x: 100, y: 50 }, rotation: 30 }));
    const before = boxOnPage(sg, 'r');
    // Its turned frame's top-right corner
    const corner = before[2]!;
    const moved = movePivot(sg, timeline, {}, 'r', corner, true);

    expect(moved).not.toBeNull();
    const r = sg.getNode('r') as RectangleNode;
    expect(r.pivotPlaced).toBe(true);
    expect(r.transform.anchor.x).toBeCloseTo(1);
    expect(r.transform.anchor.y).toBeCloseTo(1);
    expect(r.transform.position.x).toBeCloseTo(corner.x);
    expect(r.transform.position.y).toBeCloseTo(corner.y);
    expectSamePoints(boxOnPage(sg, 'r'), before);
    // Turned further, the corner stays where it is
    sg.updateNode('r', { transform: { ...r.transform, rotation: 120 } });
    expectSamePoints([boxOnPage(sg, 'r')[2]!], [corner]);
  });

  it('its position keyframes shift with it, so every frame looks as it did', () => {
    sg.addNode(rect('r', { position: { x: 100, y: 50 } }));
    const x = getOrCreateTrack<number>(timeline, 'r', 'transform.position.x');
    addKeyframe(x, 0, 100);
    addKeyframe(x, 30, 200);
    // The left side's middle
    const moved = movePivot(sg, timeline, {}, 'r', { x: 0, y: 50 }, true)!;

    const track = moved.timeline.tracks.find((t) => t.property === 'transform.position.x')!;
    expect(track.keyframes.map((k) => k.value)).toEqual([0, 100]);
    // At frame 30 the box still spans 100 to 300
    const r = sg.getNode('r') as RectangleNode;
    sg.updateNode('r', {
      transform: { ...r.transform, position: { x: evaluateTrack(track, 30) as number, y: 50 } },
    });
    const box = boxOnPage(sg, 'r');
    expect(box[0]!.x).toBeCloseTo(100);
    expect(box[1]!.x).toBeCloseTo(300);
    // The timeline it was given is left as it was
    expect(timeline.tracks[0]!.keyframes.map((k) => k.value)).toEqual([100, 200]);
  });

  it('a group’s children shift back, with their keyframes and rest poses', () => {
    sg.addNode(createGroupNode('g', 'g'));
    sg.updateNode('g', { transform: transform({ position: { x: 300, y: 0 }, rotation: 90 }) });
    sg.addNode(rect('a', { position: { x: 10, y: 20 } }, 40, 20), 'g');
    sg.addNode(rect('b', { position: { x: -30, y: 5 } }, 40, 20), 'g');
    const y = getOrCreateTrack<number>(timeline, 'a', 'transform.position.y');
    addKeyframe(y, 0, 20);
    addKeyframe(y, 30, 60);
    const worldA = sg.getWorldTransform('a');
    const worldB = sg.getWorldTransform('b');
    const at = { x: 310, y: 40 };

    const moved = movePivot(
      sg,
      timeline,
      { a: { 'transform.position.y': 20, 'transform.position.x': 10 } },
      'g',
      at,
      true
    )!;

    expect(sg.getWorldTransform('g').tx).toBeCloseTo(at.x);
    expect(sg.getWorldTransform('g').ty).toBeCloseTo(at.y);
    expectSameMatrix(sg.getWorldTransform('a'), worldA);
    expectSameMatrix(sg.getWorldTransform('b'), worldB);
    // (310, 40) is (40, −10) in the group, turned a quarter: the children go back by that
    const keys = moved.timeline.tracks.find((t) => t.nodeId === 'a')!.keyframes;
    expect(keys[0]!.value).toBeCloseTo(30);
    expect(keys[1]!.value).toBeCloseTo(70);
    expect(moved.restPoses.a!['transform.position.x']).toBeCloseTo(-30);
    expect(moved.restPoses.a!['transform.position.y']).toBeCloseTo(30);
  });

  it('a path’s points shift back, with its point and Shape keyframes', () => {
    sg.addNode(
      path('p', { position: { x: 0, y: 0 }, anchor: { x: 0, y: 0 } }, [
        corner(200, 100),
        corner(300, 100),
        corner(300, 200),
      ])
    );
    const px = getOrCreateTrack<number>(timeline, 'p', 'points.0.position.x');
    addKeyframe(px, 0, 200);
    addKeyframe(px, 30, 150);
    const shape = getOrCreateTrack<PathPoint[]>(timeline, 'p', 'points');
    addKeyframe(shape, 0, [corner(200, 100), corner(300, 100), corner(300, 200)]);
    const handle = getOrCreateTrack<number>(timeline, 'p', 'points.1.handleOut.x');
    addKeyframe(handle, 0, 5);
    const pointsBefore = (sg.getNode('p') as PathNode).points.map((p) =>
      mat3.transformPoint(sg.getWorldTransform('p'), p.position)
    );

    const moved = movePivot(sg, timeline, {}, 'p', { x: 250, y: 150 }, true)!;

    const p = sg.getNode('p') as PathNode;
    expect(p.transform.position).toEqual({ x: 250, y: 150 });
    expect(p.points[0]!.position).toEqual({ x: -50, y: -50 });
    expectSamePoints(
      p.points.map((q) => mat3.transformPoint(sg.getWorldTransform('p'), q.position)),
      pointsBefore
    );
    const track = (property: string) => moved.timeline.tracks.find((t) => t.property === property)!;
    expect(track('points.0.position.x').keyframes.map((k) => k.value)).toEqual([-50, -100]);
    expect((track('points').keyframes[0]!.value as PathPoint[])[2]!.position).toEqual({
      x: 50,
      y: 50,
    });
    // Handles are the points' own: they don't shift
    expect(track('points.1.handleOut.x').keyframes[0]!.value).toBe(5);
  });

  it('a brush stroke’s spine and erased parts shift with its outline', () => {
    const stroke = path('s', { anchor: { x: 0, y: 0 } }, [
      corner(10, 0),
      corner(20, 0),
      corner(20, 10),
    ]);
    stroke.brushData = {
      spine: [corner(10, 5), corner(20, 5)],
      widths: [4, 4],
      profileId: null,
      erased: [
        [
          [
            { x: 12, y: 0 },
            { x: 14, y: 0 },
            { x: 14, y: 2 },
          ],
        ],
      ],
    };
    sg.addNode(stroke);
    movePivot(sg, timeline, {}, 's', { x: 15, y: 5 }, true);
    const s = sg.getNode('s') as PathNode;
    expect(s.brushData!.spine[0]!.position).toEqual({ x: -5, y: 0 });
    expect(s.brushData!.erased![0]![0]![0]).toEqual({ x: -3, y: -5 });
  });

  it('back to the middle, the pivot is no longer one placed by hand', () => {
    sg.addNode(rect('r', { position: { x: 0, y: 50 }, anchor: { x: 0, y: 0.5 } }));
    sg.updateNode('r', { pivotPlaced: true });
    movePivot(sg, timeline, {}, 'r', { x: 100, y: 50 }, false);
    const r = sg.getNode('r') as RectangleNode;
    expect(r.pivotPlaced).toBeFalsy();
    expect(r.transform.anchor).toEqual({ x: 0.5, y: 0.5 });
    expect(r.transform.position).toEqual({ x: 100, y: 50 });
  });

  it('refused while its anchor is animated, for text, and for anything rigged or locked', () => {
    sg.addNode(rect('r'));
    const anchor = getOrCreateTrack<number>(timeline, 'r', 'transform.anchor.x');
    addKeyframe(anchor, 0, 0.5);
    expect(canMovePivot(sg, timeline, sg.getNode('r')!)).toBe(false);
    expect(movePivot(sg, timeline, {}, 'r', { x: 10, y: 10 }, true)).toBeNull();

    sg.addNode({ ...rect('locked'), locked: true });
    expect(canMovePivot(sg, timeline, sg.getNode('locked')!)).toBe(false);
    const bound = { ...rect('bound'), skinData: {} } as unknown as Node;
    sg.addNode(bound);
    expect(canMovePivot(sg, timeline, sg.getNode('bound')!)).toBe(false);
    sg.addNode(createGroupNode('rig', 'rig'));
    sg.addNode({ ...base('bone'), type: 'bone', length: 50 } as unknown as Node, 'rig');
    expect(canMovePivot(sg, timeline, sg.getNode('rig')!)).toBe(false);
    sg.addNode({ ...base('t'), type: 'text', content: 'Hi' } as unknown as Node);
    expect(canMovePivot(sg, timeline, sg.getNode('t')!)).toBe(false);
  });
});

describe('the store’s setPivot', () => {
  const store = () => useEditorStore.getState();

  beforeEach(() => {
    store().resetProject();
    store().clearHistory();
  });

  it('an ellipse becomes a path with its pivot moved, in one undo step', () => {
    const ellipse: EllipseNode = {
      ...base('e', { position: { x: 100, y: 100 } }),
      type: 'ellipse',
      radiusX: 50,
      radiusY: 30,
      fills: [],
      strokes: [],
    };
    sg.addNode(ellipse);
    const before = boxOnPage(sg, 'e');
    const steps = store().undoStack.length;

    expect(store().setPivot(sg, 'e', { x: 150, y: 100 }, true)).toBe(true);

    const e = sg.getNode('e') as PathNode;
    expect(e.type).toBe('path');
    expect(e.pivotPlaced).toBe(true);
    expect(e.transform.position).toEqual({ x: 150, y: 100 });
    expectSamePoints(boxOnPage(sg, 'e'), before);
    expect(store().undoStack.length).toBe(steps + 1);
    expect(store().isDirty).toBe(true);

    store().undo(sg);
    expect(sg.getNode('e')!.type).toBe('ellipse');
    expect(sg.getNode('e')!.transform.position).toEqual({ x: 100, y: 100 });
  });

  it('nothing to move takes no step', () => {
    sg.addNode(rect('r', { position: { x: 100, y: 50 } }));
    const steps = store().undoStack.length;
    expect(store().setPivot(sg, 'r', { x: 100, y: 50 }, false)).toBe(false);
    expect(store().undoStack.length).toBe(steps);
  });

  it('the position keyframes in the store follow', () => {
    sg.addNode(rect('r', { position: { x: 100, y: 50 } }));
    const timeline = store().timeline;
    const x = getOrCreateTrack<number>(timeline, 'r', 'transform.position.x');
    addKeyframe(x, 0, 100);
    addKeyframe(x, 30, 200);
    useEditorStore.setState({ timeline: { ...timeline } });

    store().setPivot(sg, 'r', { x: 0, y: 50 }, true);
    const keys = store().timeline.tracks.find((t) => t.nodeId === 'r')!.keyframes;
    expect(keys.map((k) => k.value)).toEqual([0, 100]);
    store().undo(sg);
    expect(store().timeline.tracks.find((t) => t.nodeId === 'r')!.keyframes[0]!.value).toBe(100);
  });
});
