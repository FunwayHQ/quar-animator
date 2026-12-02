/**
 * The editor as the canvas's tools see it (T5.3, C22, C23): the ToolManager's
 * options made in one place from the store, each read when a tool asks. Before,
 * useCanvasTools built them inline and kept six refs of the store fresh with a
 * subscription and render-time assignments. useCanvasTools.test.ts still checks
 * the edits end to end (resize, rotate, erase, point drags, removed layers).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Camera, SceneGraph, createDefaultTransform } from '@quar/core';
import type { Node, PathPoint, Timeline } from '@quar/types';
import { useEditorStore, DEFAULT_FILL, DEFAULT_STROKE } from './editorStore';
import { createToolHost, editKeyframes, snapGridSize } from './toolHost';

const base = (id: string, type: string, extra: object = {}): Node =>
  ({
    id,
    name: id,
    type,
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x: 5, y: 7 }, rotation: 30 },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    ...extra,
  }) as unknown as Node;

const rectangle = (id: string) =>
  base(id, 'rectangle', {
    width: 10,
    height: 10,
    cornerRadius: [0, 0, 0, 0],
    fills: [],
    strokes: [],
  });

const point = (x: number, y: number, handles = false): PathPoint =>
  ({
    position: { x, y },
    handleIn: handles ? { x: -1, y: 0 } : null,
    handleOut: handles ? { x: 1, y: 0 } : null,
    type: handles ? 'smooth' : 'corner',
  }) as PathPoint;

const timeline = (...tracks: [string, string, { sequence?: boolean }?][]): Timeline => ({
  id: 't',
  name: 'Timeline',
  duration: 100,
  frameRate: 30,
  markers: [],
  tracks: tracks.map(([nodeId, property, o], i) => ({
    id: `track-${i}`,
    nodeId,
    property,
    keyframes: [
      {
        id: `kf-${i}`,
        time: 0,
        value: 0,
        easing: 'linear',
        ...(o?.sequence ? { sequenceStepId: 'step' } : {}),
      },
    ],
  })),
});

const properties = (entries: { property: string }[]) => entries.map((e) => e.property);

let sceneGraph: SceneGraph;
let camera: Camera;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  camera = new Camera();
  camera.setViewport(800, 600);
});

const host = (extra: Partial<Parameters<typeof createToolHost>[0]> = {}) =>
  createToolHost({ sceneGraph, camera, getCanvas: () => ({}), ...extra });

describe('snapGridSize', () => {
  it('is the minor spacing of the grid the canvas draws at this zoom', () => {
    expect(snapGridSize(1)).toBe(20);
    expect(snapGridSize(0.25)).toBe(40);
    expect(snapGridSize(3)).toBe(10);
    expect(snapGridSize(4)).toBe(10);
  });
});

describe('createToolHost', () => {
  it('reads the store when a tool asks, never a render behind', () => {
    const { options } = host();
    const fill = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true } as never;
    const stroke = { color: { r: 0, g: 0, b: 1, a: 1 }, width: 3, visible: true } as never;
    useEditorStore.setState({
      defaultFill: fill,
      defaultStroke: stroke,
      snapToGrid: true,
      snapToGuides: true,
      guides: [{ id: 'g', axis: 'x', position: 40 }],
      enteredGroupId: 'group',
      directSelectionPoints: [{ nodeId: 'p', pointIndex: 2 }],
    });
    expect(options.getDefaultFill()).toBe(fill);
    expect(options.getDefaultStroke()).toBe(stroke);
    expect(options.getSnapToGrid?.()).toBe(true);
    expect(options.getSnapToGuides?.()).toBe(true);
    expect(options.getGuides?.()).toEqual([{ id: 'g', axis: 'x', position: 40 }]);
    expect(options.getEnteredGroupId?.()).toBe('group');
    expect(options.getPickedPoints?.()).toEqual([{ nodeId: 'p', pointIndex: 2 }]);
    // The grid at the zoom now
    camera.zoom = 0.25;
    expect(options.getGridSize?.()).toBe(40);
  });

  it('selects, enters and leaves groups, and picks points through the store', () => {
    const { options } = host();
    sceneGraph.addNode(rectangle('a'));
    sceneGraph.addNode(rectangle('b'));
    options.setSelectedIds(['a']);
    options.addToSelection('b');
    expect([...useEditorStore.getState().selectedNodeIds]).toEqual(['a', 'b']);
    options.clearSelection();
    expect(useEditorStore.getState().selectedNodeIds.size).toBe(0);
    options.setPickedPoints?.([{ nodeId: 'a', pointIndex: 0 }]);
    expect(useEditorStore.getState().directSelectionPoints).toEqual([
      { nodeId: 'a', pointIndex: 0 },
    ]);
  });

  it('tells the store of a tool picked, then the canvas', () => {
    const order: string[] = [];
    const { options } = host({
      onToolChange: (tool) =>
        order.push(`canvas ${tool} (store: ${useEditorStore.getState().activeTool})`),
    });
    options.onToolChange?.('rectangle');
    expect(order).toEqual(['canvas rectangle (store: rectangle)']);
  });

  it('begins a change with one undo step, which Escape puts back', () => {
    const { options } = host();
    sceneGraph.addNode(rectangle('a'));
    const steps = useEditorStore.getState().undoStack.length;

    options.onTransformStart?.();
    expect(useEditorStore.getState().undoStack.length).toBe(steps + 1);
    sceneGraph.updateNode('a', { opacity: 0.2 });
    options.revertChange?.();
    expect(sceneGraph.getNode('a')?.opacity).toBe(1);
    expect(useEditorStore.getState().undoStack.length).toBe(steps);
    // Only once
    sceneGraph.updateNode('a', { opacity: 0.3 });
    options.revertChange?.();
    expect(sceneGraph.getNode('a')?.opacity).toBe(0.3);
  });

  it('a shape made a path as its points are edited: in the edit’s step, the selection kept (T6.20)', () => {
    const { options } = host();
    sceneGraph.addNode(rectangle('a'));
    sceneGraph.addNode(rectangle('b'));
    useEditorStore.getState().setSelection(['a', 'b']);
    const steps = useEditorStore.getState().undoStack.length;

    options.onTransformStart?.();
    expect(options.convertShapeToPath?.('a')).toBe('a');
    expect(sceneGraph.getNode('a')?.type).toBe('path');
    // One step, the edit's, and both still selected
    expect(useEditorStore.getState().undoStack.length).toBe(steps + 1);
    expect([...useEditorStore.getState().selectedNodeIds].sort()).toEqual(['a', 'b']);
    // Escape: a rectangle again, and no step left
    options.revertChange?.();
    expect(sceneGraph.getNode('a')?.type).toBe('rectangle');
    expect(useEditorStore.getState().undoStack.length).toBe(steps);
  });

  it('forgets the change when told (another scene came), and takes no step while a Smart Bone records', () => {
    const tools = host();
    sceneGraph.addNode(rectangle('a'));
    tools.options.onTransformStart?.();
    sceneGraph.updateNode('a', { opacity: 0.2 });
    tools.forgetChange();
    tools.options.revertChange?.();
    expect(sceneGraph.getNode('a')?.opacity).toBe(0.2);

    useEditorStore.setState({ smartBoneRecordingActionId: 'smile' });
    const steps = useEditorStore.getState().undoStack.length;
    tools.options.onTransformStart?.();
    expect(useEditorStore.getState().undoStack.length).toBe(steps);
  });

  it('keys a finished edit at the frame shown now, in one write', () => {
    const { options } = host();
    sceneGraph.addNode(rectangle('a'));
    sceneGraph.addNode(rectangle('b'));
    const write = vi.spyOn(useEditorStore.getState(), 'addKeyframesAtFrame');

    options.onTransformComplete?.(new Set(['a', 'b']), 'move');
    expect(write).toHaveBeenLastCalledWith(0, []);

    useEditorStore.setState({ autoKeyframe: true, currentFrame: 12 });
    options.onTransformComplete?.(new Set(['a', 'b', 'gone']), 'move');
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![0]).toBe(12);
    expect(write.mock.calls[1]![1].map((e) => `${e.nodeId} ${e.property}`)).toEqual([
      'a transform.position.x',
      'a transform.position.y',
      'b transform.position.x',
      'b transform.position.y',
    ]);
    write.mockRestore();
  });

  it('leaves the timeline, and the project, alone when points or cuts change no keyframes', () => {
    const { options } = host();
    useEditorStore.setState({ isDirty: false });
    const before = useEditorStore.getState().timeline;
    options.onErase?.([]);
    expect(useEditorStore.getState().timeline).toBe(before);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('asks the canvas for its measures when a tool needs them', () => {
    let measures = { getTessellatedVertices: () => new Float32Array([1]) };
    const { options } = host({ getCanvas: () => measures });
    expect(options.getTessellatedVertices?.('a')).toEqual(new Float32Array([1]));
    measures = { getTessellatedVertices: () => new Float32Array([2]) };
    expect(options.getTessellatedVertices?.('a')).toEqual(new Float32Array([2]));
    expect(options.getDeformedVertices?.('a')).toBeNull();
    expect(options.posedBounds?.('a')).toBeNull();
    expect(options.isHiddenOnCanvas?.('a')).toBe(false);
  });
});

describe('the paint new layers get (T6.11, D12)', () => {
  const black = { r: 0, g: 0, b: 0, a: 1 };
  beforeEach(() => useEditorStore.getState().resetDefaultPaint());
  afterEach(() => useEditorStore.getState().resetDefaultPaint());

  it('strokes and text black or near white against what’s behind, until chosen', () => {
    const tools = host().options;
    // The default dark canvas: near white
    expect(tools.strokeAt!({ x: 0, y: 0 }).color).not.toEqual(black);
    expect(tools.textFillAt!({ x: 0, y: 0 }).color).toEqual(tools.strokeAt!({ x: 0, y: 0 }).color);
    useEditorStore.setState({ documentBackground: { r: 255, g: 255, b: 255, a: 1 } });
    expect(tools.strokeAt!({ x: 0, y: 0 }).color).toEqual(black);
    expect(tools.textFillAt!({ x: 0, y: 0 }).color).toEqual(black);
    // Shapes keep the fill
    expect(tools.getDefaultFill!()).toEqual(DEFAULT_FILL);
  });

  it('the chosen fill and stroke for every new layer, text too', () => {
    const tools = host().options;
    const red = {
      type: 'solid' as const,
      color: { r: 255, g: 0, b: 0, a: 1 },
      opacity: 1,
      visible: true,
    };
    const green = { ...DEFAULT_STROKE, color: { r: 0, g: 200, b: 0, a: 1 }, width: 6 };
    useEditorStore.getState().setDefaultFill(red);
    useEditorStore.getState().setDefaultStroke(green);
    expect(tools.textFillAt!({ x: 0, y: 0 })).toEqual(red);
    expect(tools.strokeAt!({ x: 0, y: 0 })).toEqual(green);
    useEditorStore.getState().resetDefaultPaint();
    expect(useEditorStore.getState()).toMatchObject({
      defaultFill: DEFAULT_FILL,
      defaultStroke: DEFAULT_STROKE,
      defaultFillChosen: false,
      defaultStrokeChosen: false,
    });
  });
});

describe('editKeyframes', () => {
  it('keys a move with auto-keyframe on, or the properties keyed already', () => {
    const node = rectangle('a');
    expect(editKeyframes(node, 'move', null, false)).toEqual([]);
    expect(editKeyframes(node, 'move', null, true)).toEqual([
      { nodeId: 'a', property: 'transform.position.x', value: 5 },
      { nodeId: 'a', property: 'transform.position.y', value: 7 },
    ]);
    expect(
      properties(editKeyframes(node, 'move', timeline(['a', 'transform.position.y']), false))
    ).toEqual(['transform.position.y']);
  });

  it('keys no property an Animation Sequence step animates: the edit moves its rest pose', () => {
    const steps = timeline(['a', 'transform.position.x', { sequence: true }]);
    expect(properties(editKeyframes(rectangle('a'), 'move', steps, true))).toEqual([
      'transform.position.y',
    ]);
  });

  it('keys a turn, and what a resize changes', () => {
    expect(editKeyframes(rectangle('a'), 'rotate', null, true)).toEqual([
      { nodeId: 'a', property: 'transform.rotation', value: 30 },
    ]);
    expect(properties(editKeyframes(rectangle('a'), 'resize', null, true))).toEqual(
      expect.arrayContaining(['width', 'height'])
    );
  });

  it('keys the scale of a layer a resize flipped, or flipped back with its scale keyed (S22)', () => {
    const flipped = rectangle('a');
    flipped.transform = { ...flipped.transform, scale: { x: -1, y: 1 } };
    expect(properties(editKeyframes(flipped, 'resize', null, true))).toEqual(
      expect.arrayContaining(['width', 'height', 'transform.scale.x', 'transform.scale.y'])
    );
    // Upright, its scale keyed already: the key puts it back the right way
    const keyed = timeline(['a', 'transform.scale.x']);
    expect(properties(editKeyframes(rectangle('a'), 'resize', keyed, false))).toEqual([
      'transform.scale.x',
    ]);
    // Upright and never flipped: a resize keys its size only
    expect(properties(editKeyframes(rectangle('a'), 'resize', null, true))).not.toContain(
      'transform.scale.x'
    );
  });

  it('keys every point of a path whose points moved, its other contours too', () => {
    const path = base('p', 'path', {
      points: [point(0, 0), point(10, 0, true)],
      subpaths: [[point(2, 2)]],
      closed: true,
      fills: [],
      strokes: [],
    });
    expect(editKeyframes(path, 'vertex-move', null, false)).toEqual([]);
    expect(properties(editKeyframes(path, 'vertex-move', null, true))).toEqual([
      'points.0.position.x',
      'points.0.position.y',
      'points.1.position.x',
      'points.1.position.y',
      'points.1.handleIn.x',
      'points.1.handleIn.y',
      'points.1.handleOut.x',
      'points.1.handleOut.y',
      'subpaths.0.0.position.x',
      'subpaths.0.0.position.y',
    ]);
    // Keyed points are keyed again without auto-keyframe
    expect(
      editKeyframes(path, 'vertex-move', timeline(['p', 'subpaths.0.0.position.x']), false)
    ).toHaveLength(10);
  });

  it('keys a path’s whole Shape when that’s what’s keyed, and not its points one by one', () => {
    const path = base('p', 'path', {
      points: [point(0, 0), point(10, 0)],
      closed: false,
      fills: [],
      strokes: [],
    });
    const keyed = editKeyframes(path, 'vertex-move', timeline(['p', 'points']), true);
    expect(properties(keyed)).toEqual(['points']);
  });

  it('keys a bent picture’s four corners', () => {
    const picture = base('i', 'image', {
      width: 10,
      height: 10,
      src: 'x',
      vertexOffsets: [
        { x: 1, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 2 },
        { x: 0, y: 0 },
      ],
    });
    const keyed = editKeyframes(picture, 'vertex-move', null, true);
    expect(keyed).toHaveLength(8);
    expect(keyed[0]).toEqual({ nodeId: 'i', property: 'vertexOffsets.0.x', value: 1 });
    expect(keyed[5]).toEqual({ nodeId: 'i', property: 'vertexOffsets.2.y', value: 2 });
  });
});
