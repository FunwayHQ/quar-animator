/**
 * Fingers on the canvas (T7.2, C17): one finger works the tools as a mouse
 * does; a second gives up the first's drag (the layer goes back, a shape
 * being drawn isn't made) and the two move the view, the scene staying
 * under them; a hand resting while the pen draws does nothing.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { createDefaultTransform } from '@quar/core';
import type { Node, Vector2 } from '@quar/types';
import { act } from '../../test/utils';
import { renderCanvasHarness } from '../../test/canvasHarness';
import { useEditorStore } from '../../stores/editorStore';

const rectangle = (id: string, at: Vector2): Node =>
  ({
    id,
    name: id,
    type: 'rectangle',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: at, anchor: { x: 0.5, y: 0.5 } },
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
    snapToGuides: false,
  });
});

/**
 * Another finger, its own pointer: down on the canvas, then on the document.
 * Its points are world points where the view is now, or window points.
 */
function finger(h: ReturnType<typeof renderCanvasHarness>, pointerId: number) {
  type At = Vector2 | { clientX: number; clientY: number };
  const fire = (target: EventTarget, type: string, at: At) => {
    const client = 'clientX' in at ? at : h.toClient(at);
    act(() => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          ...client,
          pointerId,
          pointerType: 'touch',
          isPrimary: false,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          pressure: type === 'pointerup' ? 0 : 0.5,
        })
      );
    });
  };
  return {
    down: (at: At) => fire(h.canvas, 'pointerdown', at),
    move: (at: At) => fire(document, 'pointermove', at),
    up: (at: At) => fire(document, 'pointerup', at),
  };
}

describe('two fingers move the view (T7.2)', () => {
  it('a second finger gives up the first one’s drag, and the two pan, the scene staying under them', () => {
    const h = renderCanvasHarness();
    act(() => h.sceneGraph.addNode(rectangle('r', { x: 0, y: 0 })));
    const stepsBefore = useEditorStore.getState().undoStack.length;

    // One finger drags the rectangle
    h.press({ x: 0, y: 0 }, { pointerType: 'touch' });
    h.move({ x: 30, y: 0 }, { pointerType: 'touch' });
    h.move({ x: 60, y: 0 }, { pointerType: 'touch' });
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBeCloseTo(60);

    // A second: the drag goes back, nothing to undo
    const second = finger(h, 2);
    second.down({ x: 160, y: 0 });
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBeCloseTo(0);

    // Both move 50 px right on screen: the scene goes with them
    const under = { x: 110, y: 0 };
    const middleBefore = h.toScreen(under);
    const step = (world: Vector2, dx: number) => {
      const s = h.toScreen(world);
      return h.toWorld({ x: s.x + dx, y: s.y });
    };
    const firstTo = step({ x: 60, y: 0 }, 50);
    // Where the second goes on screen, before the first's move moves the view
    const secondTo = h.toClient(step({ x: 160, y: 0 }, 50));
    h.move(firstTo, { pointerType: 'touch' });
    second.move(secondTo);
    const middleAfter = { x: middleBefore.x + 50, y: middleBefore.y };
    const now = h.toWorld(middleAfter);
    expect(now.x).toBeCloseTo(under.x, 0);
    expect(now.y).toBeCloseTo(under.y, 0);

    h.release(undefined, { pointerType: 'touch' });
    second.up(secondTo);
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBeCloseTo(0);
    expect(useEditorStore.getState().undoStack.length).toBe(stepsBefore);
  });

  it('spread apart, they zoom in about the point between them', () => {
    const h = renderCanvasHarness();
    h.press({ x: -50, y: 0 }, { pointerType: 'touch' });
    const second = finger(h, 2);
    second.down({ x: 50, y: 0 });
    const zoom = h.camera.zoom;
    // Twice as far apart, about the middle (0, 0): where the second goes on
    // screen, before the first's move zooms the view
    const secondTo = h.toClient({ x: 100, y: 0 });
    const middle0 = h.toClient({ x: 0, y: 0 });
    h.move({ x: -100, y: 0 }, { pointerType: 'touch' });
    second.move(secondTo);
    expect(h.camera.zoom).toBeCloseTo(zoom * 2);
    // The scene's middle is still under the fingers' middle
    const middle = h.toClient({ x: 0, y: 0 });
    expect(middle.clientX).toBeCloseTo(middle0.clientX);
    expect(middle.clientY).toBeCloseTo(middle0.clientY);
    h.release(undefined, { pointerType: 'touch' });
    second.up(secondTo);
  });

  it('a shape being drawn with one finger isn’t made when a second comes down', () => {
    const h = renderCanvasHarness({ tool: 'rectangle' });
    h.press({ x: 0, y: 0 }, { pointerType: 'touch' });
    h.move({ x: 80, y: -60 }, { pointerType: 'touch' });
    const second = finger(h, 2);
    second.down({ x: 200, y: 0 });
    h.move({ x: 120, y: -90 }, { pointerType: 'touch' });
    h.release(undefined, { pointerType: 'touch' });
    second.up({ x: 200, y: 0 });
    expect(h.sceneGraph.getRootNodes()).toHaveLength(0);
  });

  it('a hand resting on the screen while the pen draws does nothing', () => {
    const h = renderCanvasHarness();
    act(() => h.sceneGraph.addNode(rectangle('r', { x: 0, y: 0 })));
    h.press({ x: 0, y: 0 }, { pointerType: 'pen' });
    h.move({ x: 40, y: 0 }, { pointerType: 'pen' });
    const palm = finger(h, 2);
    palm.down({ x: 300, y: 200 });
    palm.move({ x: 320, y: 220 });
    h.move({ x: 80, y: 0 }, { pointerType: 'pen' });
    h.release(undefined, { pointerType: 'pen' });
    palm.up({ x: 320, y: 220 });
    // The pen's drag went on to the end; the view didn't move
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBeCloseTo(80);
    expect(h.camera.position.x).toBeCloseTo(0);
    expect(h.camera.zoom).toBe(1);
  });
});

describe('a hand that lands before the pen (T7.2)', () => {
  it('is given up when the pen comes down: its drag goes back, the pen’s goes on', () => {
    const h = renderCanvasHarness();
    act(() => h.sceneGraph.addNode(rectangle('r', { x: 0, y: 0 })));
    act(() => h.sceneGraph.addNode(rectangle('s', { x: 300, y: 0 })));
    // The hand lands on r and drags it a little
    h.press({ x: 0, y: 0 }, { pointerType: 'touch' });
    h.move({ x: 20, y: 0 }, { pointerType: 'touch' });
    // The pen comes down on s and drags it
    const pen = (type: string, at: Vector2) =>
      act(() => {
        (type === 'pointerdown' ? h.canvas : document).dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            ...h.toClient(at),
            pointerId: 7,
            pointerType: 'pen',
            isPrimary: true,
            button: type === 'pointermove' ? -1 : 0,
            buttons: type === 'pointerup' ? 0 : 1,
            pressure: type === 'pointerup' ? 0 : 0.5,
          })
        );
      });
    pen('pointerdown', { x: 300, y: 0 });
    pen('pointermove', { x: 330, y: 0 });
    pen('pointermove', { x: 360, y: 0 });
    pen('pointerup', { x: 360, y: 0 });
    h.move({ x: 40, y: 0 }, { pointerType: 'touch' });
    h.release(undefined, { pointerType: 'touch' });
    expect(h.sceneGraph.getNode('r')!.transform.position.x).toBeCloseTo(0);
    expect(h.sceneGraph.getNode('s')!.transform.position.x).toBeCloseTo(360);
  });
});

describe('the browser leaves the canvas’s touches to it (T7.2)', () => {
  it('neither scrolls nor zooms the page under fingers on the canvas', () => {
    const css = readFileSync(resolve(__dirname, 'Canvas.module.css'), 'utf8');
    const container = /\.canvasContainer\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(container).toMatch(/touch-action:\s*none/);
  });
});
