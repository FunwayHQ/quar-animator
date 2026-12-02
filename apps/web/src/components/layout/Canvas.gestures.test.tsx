/**
 * Canvas gestures driven as a browser drives them (canvasHarness): how a drag
 * starts and ends, and what keys do while it lasts.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDefaultTransform, ToolManager } from '@quar/core';
import type { Node, Vector2 } from '@quar/types';
import { screen } from '@testing-library/react';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { useEditorStore, DEFAULT_STROKE } from '../../stores/editorStore';

const rectangle = (id: string): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), anchor: { x: 0.5, y: 0.5 } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    width: 100,
    height: 100,
    cornerRadius: [0, 0, 0, 0],
    fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  }) as Node;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set(),
    snapToGrid: false,
  });
});

describe('keys mid-drag (T2.1)', () => {
  it('a tool key switches nothing: the brush stroke goes on and lands', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 10 });
    h.move({ x: 60, y: 20 });

    h.key('v');
    expect(useEditorStore.getState().activeTool).toBe('brush');
    h.move({ x: 90, y: 30 });
    h.release();

    const drawn = h.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.type).toBe('path');
  });

  it('Escape drops the shape being drawn, and the tool stays', () => {
    const h = renderCanvasHarness({ tool: 'rectangle' });
    h.press({ x: 0, y: 0 });
    h.move({ x: 80, y: -60 });

    h.key('Escape');
    h.release();

    expect(h.sceneGraph.getRootNodes()).toEqual([]);
    expect(useEditorStore.getState().activeTool).toBe('rectangle');
    expect(useEditorStore.getState().undoStack).toHaveLength(0);
  });
});

describe('Escape and Enter from anywhere (T6.25)', () => {
  /** A row of a panel, focused, as after a click on it. */
  function focusRow() {
    const row = document.createElement('div');
    row.tabIndex = 0;
    document.body.append(row);
    row.focus();
    return row;
  }

  it('Enter finishes the Pen’s path with the focus out of the canvas', () => {
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.click({ x: 100, y: 100 });
    expect(h.sceneGraph.getRootNodes()).toHaveLength(0);
    (document.activeElement as HTMLElement | null)?.blur();

    h.key('Enter', { target: document.body });
    const [path] = h.sceneGraph.getRootNodes();
    expect(path?.type).toBe('path');
    expect(path?.type === 'path' && path.points).toHaveLength(3);
  });

  it('Escape too, from a focused row in a panel; and with nothing drawn, it clears the selection', () => {
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    const row = focusRow();
    h.key('Escape', { target: row });
    expect(h.sceneGraph.getRootNodes()).toHaveLength(1);

    useEditorStore.setState({ activeTool: 'selection' });
    h.sceneGraph.addNode(rectangle('r'));
    useEditorStore.setState({ selectedNodeIds: new Set(['r']) });
    h.key('Escape', { target: row });
    expect(useEditorStore.getState().selectedNodeIds.size).toBe(0);
    row.remove();
  });
});

describe('the undo step comes with the first change (T2.2)', () => {
  /** A selected square, and an edit undone, so there's a redo to keep. */
  function withRedo() {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.click({ x: 0, y: 0 });
    const store = useEditorStore.getState();
    store.pushUndo(h.sceneGraph);
    h.sceneGraph.updateNode('r', { opacity: 0.5 });
    useEditorStore.getState().undo(h.sceneGraph);
    expect(useEditorStore.getState().redoStack).toHaveLength(1);
    return h;
  }
  const history = () => {
    const { undoStack, redoStack, canRedo } = useEditorStore.getState();
    return { undo: undoStack.length, redo: redoStack.length, canRedo };
  };

  it('a click on a resize handle leaves undo and redo alone', () => {
    const h = withRedo();
    h.click({ x: 50, y: -50 }, { on: h.handle('bottom-right') });
    expect(history()).toEqual({ undo: 0, redo: 1, canRedo: true });
  });

  it('a resize Escape cancels leaves them as they were, and redo still works', () => {
    const h = withRedo();
    const corner = h.handle('bottom-right');
    h.press({ x: 50, y: -50 }, { on: corner });
    h.move({ x: 80, y: -80 }, { on: corner });
    expect(history().undo).toBe(1);

    h.key('Escape');
    h.release({ x: 80, y: -80 }, { on: corner });

    expect(history()).toEqual({ undo: 0, redo: 1, canRedo: true });
    const square = h.sceneGraph.getNode('r') as Node & { width: number };
    expect(square.width).toBe(100);
    useEditorStore.getState().redo(h.sceneGraph);
    expect(h.sceneGraph.getNode('r')?.opacity).toBe(0.5);
  });
});

describe('the canvas gesture (T2.3)', () => {
  const xOf = (h: ReturnType<typeof renderCanvasHarness>) =>
    h.sceneGraph.getNode('r')?.transform.position.x;

  /** The square, selected, on the Selection tool. */
  function square() {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.click({ x: 0, y: 0 });
    useEditorStore.getState().clearHistory();
    return h;
  }

  it('ignores undo mid-drag: the release makes one step, which puts the start back', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });
    h.move({ x: 50, y: 0 });
    h.key('z', { ctrlKey: true });
    h.move({ x: 100, y: 0 });
    h.release();

    expect(xOf(h)).toBeCloseTo(100);
    expect(useEditorStore.getState().undoStack).toHaveLength(1);
    useEditorStore.getState().undo(h.sceneGraph);
    expect(xOf(h)).toBeCloseTo(0);
  });

  it('ends the drag when the window loses focus, as a release; the next move drags nothing', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });

    h.blur();
    expect(useEditorStore.getState().gestureActive).toBe(false);
    h.letGoUnseen();
    h.move({ x: 80, y: 0 });

    expect(xOf(h)).toBeCloseTo(30);
    expect(useEditorStore.getState().undoStack).toHaveLength(1);
  });

  it('ends the drag on pointercancel, as a release', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });
    h.cancelPointer();
    h.move({ x: 80, y: 0 });
    expect(xOf(h)).toBeCloseTo(30);
    expect(useEditorStore.getState().gestureActive).toBe(false);
  });

  it('ends the drag at a move with the button up, its release unheard', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });
    h.letGoUnseen();
    h.move({ x: 80, y: 0 });
    h.move({ x: 120, y: 0 });
    expect(xOf(h)).toBeLessThan(81);
    expect(useEditorStore.getState().gestureActive).toBe(false);
  });

  it('stops a drag whose scene is replaced, putting nothing back', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });

    // An update from elsewhere: the square is at 200 now
    const json = h.sceneGraph.toJSON();
    h.sceneGraph.fromJSON(json);
    h.sceneGraph.updateNode('r', {
      transform: { ...h.sceneGraph.getNode('r')!.transform, position: { x: 200, y: 0 } },
    });
    h.move({ x: 60, y: 0 });
    h.release();

    expect(xOf(h)).toBeCloseTo(200);
    expect(useEditorStore.getState().gestureActive).toBe(false);
  });

  it('records the move’s keyframes though a tool key came mid-drag', () => {
    const h = square();
    useEditorStore.setState({ autoKeyframe: true });
    h.press({ x: 0, y: 0 });
    h.move({ x: 30, y: 0 });
    h.key('r');
    h.move({ x: 60, y: 0 });
    h.release();

    expect(useEditorStore.getState().activeTool).toBe('selection');
    const track = useEditorStore
      .getState()
      .timeline.tracks.find((t) => t.nodeId === 'r' && t.property === 'transform.position.x');
    expect(track?.keyframes.length).toBeGreaterThan(0);
  });

  it('tells the tool of each press once, released once', () => {
    const downs = vi.spyOn(ToolManager.prototype, 'handlePointerDown');
    const ups = vi.spyOn(ToolManager.prototype, 'handlePointerUp');
    const h = square();
    downs.mockClear();
    ups.mockClear();

    h.click({ x: 300, y: 300 });

    expect(downs).toHaveBeenCalledTimes(1);
    expect(ups).toHaveBeenCalledTimes(1);
    downs.mockRestore();
    ups.mockRestore();
  });

  it('gives a pen’s first sample its pressure, and counts a double-click', () => {
    const downs = vi.spyOn(ToolManager.prototype, 'handlePointerDown');
    const h = renderCanvasHarness({ tool: 'brush' });
    h.press({ x: 0, y: 0 }, { pointerType: 'pen', pressure: 0.8 });
    expect(downs.mock.calls[0]?.[0].pressure).toBeCloseTo(0.8);
    h.release();

    useEditorStore.setState({ activeTool: 'selection' });
    downs.mockClear();
    h.doubleClick({ x: 300, y: 300 });
    expect(downs.mock.calls.map(([e]) => e.clickCount)).toEqual([1, 2]);
    downs.mockRestore();
  });

  it('is active while a press is held', () => {
    const h = square();
    h.press({ x: 0, y: 0 });
    expect(useEditorStore.getState().gestureActive).toBe(true);
    h.release();
    expect(useEditorStore.getState().gestureActive).toBe(false);
  });

  it('in a symbol, Escape gives up the Pen’s path and stays in the symbol', () => {
    const h = square();
    const symbolId = useEditorStore.getState().createSymbol(h.sceneGraph)!;
    useEditorStore.getState().enterSymbolEdit(symbolId, h.sceneGraph);
    const inside = h.sceneGraph.getRootNodes().length;
    useEditorStore.setState({ activeTool: 'pen' });

    h.click({ x: 200, y: 200 });
    h.click({ x: 260, y: 200 });
    h.key('Escape');

    expect(useEditorStore.getState().editingSymbolId).toBe(symbolId);
    expect(h.sceneGraph.getRootNodes()).toHaveLength(inside);
    // A second Escape, with nothing drawn, leaves the symbol
    h.key('Escape');
    expect(useEditorStore.getState().editingSymbolId).toBeNull();
  });
});

describe('Space-pan (T2.4)', () => {
  const xOf = (h: ReturnType<typeof renderCanvasHarness>) =>
    h.sceneGraph.getNode('r')?.transform.position.x;
  /** A screen point (from the canvas's top left), as a world point now. */
  const screenAt = (h: ReturnType<typeof renderCanvasHarness>, x: number, y: number) =>
    h.toWorld({ x, y });

  function square() {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.click({ x: 0, y: 0 });
    useEditorStore.getState().clearHistory();
    return h;
  }

  it('forgets Space when the window loses focus: the next drag moves, it doesn’t pan', () => {
    const h = square();
    h.keyDown(' ');
    h.blur();
    const view = { ...h.camera.position };

    h.drag({ x: 0, y: 0 }, { x: 30, y: 0 });

    expect(h.camera.position).toEqual(view);
    expect(xOf(h)).toBeCloseTo(30);
  });

  it('pans on while the pointer crosses a ruler and leaves the canvas', () => {
    const h = square();
    h.keyDown(' ');
    const view = { ...h.camera.position };

    h.press(screenAt(h, 400, 300));
    h.move(screenAt(h, 430, 300));
    h.move(screenAt(h, 460, 300), { on: screen.getByTestId('canvas-ruler-v') });
    h.move(screenAt(h, 490, 300), { on: 'outside' });
    h.release(undefined, { on: 'outside' });
    h.keyUp(' ');

    expect(Math.abs(h.camera.position.x - view.x)).toBeCloseTo(90);
    expect(h.camera.position.y).toBeCloseTo(view.y);
    expect(xOf(h)).toBeCloseTo(0);
  });

  it('pans from a handle, the selection left as it was', () => {
    const h = square();
    h.keyDown(' ');
    const view = { ...h.camera.position };
    const corner = h.handle('bottom-right');
    const at = h.toScreen({ x: 50, y: -50 });

    h.press({ x: 50, y: -50 }, { on: corner });
    h.move(screenAt(h, at.x + 30, at.y), { on: corner });
    h.release(undefined, { on: corner });
    h.keyUp(' ');

    expect(Math.abs(h.camera.position.x - view.x)).toBeCloseTo(30);
    expect((h.sceneGraph.getNode('r') as Node & { width: number }).width).toBe(100);
  });

  it('pans with the pointer over the canvas while focus is elsewhere', () => {
    const h = square();
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    h.move(screenAt(h, 400, 300));
    h.keyDown(' ');
    const view = { ...h.camera.position };

    h.press(screenAt(h, 400, 300));
    h.move(screenAt(h, 440, 300));
    h.release();
    h.keyUp(' ');

    expect(Math.abs(h.camera.position.x - view.x)).toBeCloseTo(40);
    expect(xOf(h)).toBeCloseTo(0);
    // The pan kept focus where it was
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});

describe('a resize keys what it changed (T2.5)', () => {
  const keyed = (id: string) =>
    useEditorStore
      .getState()
      .timeline.tracks.filter((t) => t.nodeId === id && t.keyframes.length > 0)
      .map((t) => t.property)
      .sort();
  const warp: [Vector2, Vector2, Vector2, Vector2] = [
    { x: 4, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: -6 },
    { x: 0, y: 0 },
  ];
  const picture = (): Node =>
    ({
      ...rectangle('p'),
      type: 'image',
      src: 'data:image/png;base64,',
      naturalWidth: 100,
      naturalHeight: 100,
      vertexOffsets: warp,
    }) as Node;

  it.each([
    ['a rectangle', () => rectangle('r'), 'r', ['width', 'height']],
    [
      'a picture, its corner warp with it',
      picture,
      'p',
      [
        'width',
        'height',
        ...[0, 1, 2, 3].flatMap((i) => [`vertexOffsets.${i}.x`, `vertexOffsets.${i}.y`]),
      ],
    ],
  ])('keys %s: its place and size', (_what, make, id, size) => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(make());
    h.click({ x: 0, y: 0 });
    useEditorStore.setState({ autoKeyframe: true });
    const corner = h.handle('bottom-right');
    h.press({ x: 50, y: -50 }, { on: corner });
    h.move({ x: 100, y: -100 }, { on: corner });
    h.release({ x: 100, y: -100 }, { on: corner });

    expect(keyed(id)).toEqual(['transform.position.x', 'transform.position.y', ...size].sort());
    // Keyed as it now is: the warp stretched with the picture
    const track = useEditorStore
      .getState()
      .timeline.tracks.find((t) => t.nodeId === id && t.property === 'width');
    expect(track?.keyframes[0]?.value).toBeCloseTo(150);
    if (id === 'p') {
      const x = useEditorStore
        .getState()
        .timeline.tracks.find((t) => t.nodeId === 'p' && t.property === 'vertexOffsets.0.x');
      expect(x?.keyframes[0]?.value).toBeCloseTo(6);
    }
  });
});

describe('Alt-drag moves a copy (T6.2)', () => {
  const ids = (h: { sceneGraph: { getRootNodes(): Node[] } }) =>
    h.sceneGraph.getRootNodes().map((node) => node.id);

  it('the copy lands where it’s dropped, the layer stays, and one undo takes the copy away', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.drag({ x: 0, y: 0 }, { x: 150, y: 0 }, { altKey: true });

    const [original, copy] = ids(h);
    expect(original).toBe('r');
    expect(copy).toBeDefined();
    expect(h.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
    expect(h.sceneGraph.getNode(copy!)!.transform.position).toEqual({ x: 150, y: 0 });
    expect([...useEditorStore.getState().selectedNodeIds]).toEqual([copy]);
    expect(useEditorStore.getState().undoStack).toHaveLength(1);
    expect(useEditorStore.getState().clipboard).toBeNull();

    useEditorStore.getState().undo(h.sceneGraph);
    expect(ids(h)).toEqual(['r']);
    expect(h.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
  });

  it('Escape mid-drag takes the copy away, with no undo step left', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.press({ x: 0, y: 0 }, { altKey: true });
    h.move({ x: 80, y: 0 }, { altKey: true });
    expect(ids(h)).toHaveLength(2);

    h.key('Escape');
    h.release();
    expect(ids(h)).toEqual(['r']);
    expect(h.sceneGraph.getNode('r')!.transform.position).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().undoStack).toHaveLength(0);
  });
});

describe('Space held while drawing moves the shape (T6.9)', () => {
  const drawn = (h: { sceneGraph: { getRootNodes(): Node[] } }) =>
    h.sceneGraph.getRootNodes()[0] as Node & { width: number; height: number };

  it.each([
    ['with the canvas focused', null],
    ['with the focus elsewhere', 'body'],
  ] as const)('moves the box and draws it there, %s', (_, elsewhere) => {
    const h = renderCanvasHarness({ tool: 'rectangle' });
    const target = elsewhere ? { target: document.body } : {};
    h.press({ x: 0, y: 0 });
    h.move({ x: 100, y: 50 });
    h.keyDown(' ', { code: 'Space', ...target });
    h.move({ x: 130, y: 70 });
    h.keyUp(' ', { code: 'Space', ...target });
    h.release();
    const rect = drawn(h);
    expect(rect.width).toBeCloseTo(100, 6);
    expect(rect.height).toBeCloseTo(50, 6);
    expect(rect.transform.position.x).toBeCloseTo(80, 6);
    expect(rect.transform.position.y).toBeCloseTo(45, 6);
  });
});

describe('the paint new layers get (T6.11)', () => {
  const red = {
    type: 'solid' as const,
    color: { r: 255, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true,
  };
  const topNode = (h: { sceneGraph: { getRootNodes(): Node[] } }) =>
    h.sceneGraph.getRootNodes()[0] as Node & { fills: unknown[]; strokes: { color: unknown }[] };
  afterEach(() => {
    useEditorStore.getState().resetDefaultPaint();
    // The text test leaves its text open for typing
    useEditorStore.setState({ editingTextNodeId: null, editingTextCreatedStep: null });
  });

  it('draws shapes and text with the fill and stroke chosen', () => {
    useEditorStore.getState().setDefaultFill(red);
    useEditorStore
      .getState()
      .setDefaultStroke({ ...DEFAULT_STROKE, color: { r: 0, g: 0, b: 255, a: 1 } });
    const h = renderCanvasHarness({ tool: 'rectangle' });
    h.drag({ x: 0, y: 0 }, { x: 100, y: 60 });
    expect(topNode(h).fills).toEqual([red]);
    expect(topNode(h).strokes[0]!.color).toEqual({ r: 0, g: 0, b: 255, a: 1 });
  });

  it('gives new text black or near white against what’s behind, until a fill is chosen', () => {
    const h = renderCanvasHarness({ tool: 'text' });
    h.click({ x: 0, y: 0 });
    const text = topNode(h);
    expect(text.type).toBe('text');
    // The dark canvas: near white, not the shapes' blue
    expect(text.fills).toEqual([
      expect.objectContaining({ color: { r: 244, g: 244, b: 245, a: 1 } }),
    ]);
  });
});

describe('brush feel (T6.16, D20)', () => {
  type Stroke = Node & {
    brushData: { widths: number[]; spine: { position: Vector2 }[] };
    transform: { position: Vector2 };
  };
  const strokeOf = (h: { sceneGraph: { getRootNodes(): Node[] } }) =>
    h.sceneGraph.getRootNodes()[0] as Stroke;
  beforeEach(() =>
    useEditorStore.setState({ brushSize: 10, brushSmoothing: 0, editingTextNodeId: null })
  );

  it('a mouse paints at the full size', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.drag({ x: 0, y: 0 }, { x: 200, y: 0 }, { steps: 10 });
    expect(Math.max(...strokeOf(h).brushData.widths)).toBeCloseTo(10, 6);
  });

  it('a pen by how hard it presses', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.drag({ x: 0, y: 0 }, { x: 200, y: 0 }, { steps: 10, pointerType: 'pen', pressure: 0.2 });
    expect(Math.max(...strokeOf(h).brushData.widths)).toBeCloseTo(10 * (0.1 + 0.2 * 0.9), 6);
  });

  it('a fast move’s in-between samples are painted, not cut across', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.press({ x: 0, y: 0 });
    // One move to (200, 0) that went by (100, 80) on its way
    h.move(
      { x: 200, y: 0 },
      {
        coalesced: [
          { x: 50, y: 60 },
          { x: 100, y: 80 },
          { x: 150, y: 60 },
        ],
      }
    );
    h.release({ x: 200, y: 0 });
    const stroke = strokeOf(h);
    const top = Math.max(
      ...stroke.brushData.spine.map((point) => point.position.y + stroke.transform.position.y)
    );
    // Cut across, it would stay near 0
    expect(top).toBeGreaterThan(40);
  });

  it('[ and ] change its size, shown in Properties', () => {
    const h = renderCanvasHarness({ tool: 'brush' });
    h.keyDown(']');
    expect(useEditorStore.getState().brushSize).toBe(15);
    h.keyDown('[');
    h.keyDown('[');
    expect(useEditorStore.getState().brushSize).toBe(9);
  });
});

describe('the Pen keeps the path it finishes (T6.17, P11)', () => {
  const paths = (h: { sceneGraph: { getRootNodes(): Node[] } }) =>
    h.sceneGraph.getRootNodes().filter((node) => node.type === 'path') as Array<
      Node & { points: unknown[] }
    >;

  it('Escape keeps it, open, and the Selection tool takes over', () => {
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.keyDown('Escape');
    expect(paths(h)).toHaveLength(1);
    expect(paths(h)[0]!.points).toHaveLength(2);
    expect(useEditorStore.getState().activeTool).toBe('selection');
  });

  it('a double-click finishes it on its last point', () => {
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.click({ x: 100, y: 0 });
    h.doubleClick({ x: 100, y: 100 });
    expect(paths(h)).toHaveLength(1);
    expect(paths(h)[0]!.points).toHaveLength(3);
  });
});

describe('Space moves the Pen’s point being placed (T6.18, P12)', () => {
  it('goes to the Pen mid-drag, not to playback', () => {
    useEditorStore.setState({ isPlaying: false });
    const h = renderCanvasHarness({ tool: 'pen' });
    h.click({ x: 0, y: 0 });
    h.press({ x: 100, y: 0 });
    h.move({ x: 130, y: 0 });
    h.keyDown(' ', { code: 'Space' });
    h.move({ x: 130, y: 50 });
    h.keyUp(' ', { code: 'Space' });
    h.release({ x: 130, y: 50 });
    h.keyDown('Enter');
    expect(useEditorStore.getState().isPlaying).toBe(false);
    const path = h.sceneGraph.getRootNodes().find((node) => node.type === 'path') as Node & {
      points: { position: Vector2 }[];
    };
    const m = h.sceneGraph.getWorldTransform(path.id);
    const placed = path.points[1]!.position;
    expect(placed.x + m.tx).toBeCloseTo(100, 6);
    expect(placed.y + m.ty).toBeCloseTo(50, 6);
  });
});

describe('a double-click on a shape (T6.20)', () => {
  it('shows its points in Direct Selection, leaving it a shape', () => {
    const h = renderCanvasHarness();
    h.sceneGraph.addNode(rectangle('r'));
    h.doubleClick({ x: 0, y: 0 });
    expect(useEditorStore.getState().activeTool).toBe('direct-selection');
    expect([...useEditorStore.getState().selectedNodeIds]).toEqual(['r']);
    expect(h.sceneGraph.getNode('r')?.type).toBe('rectangle');
  });
});
