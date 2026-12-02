/**
 * What the canvas's tool shows over it, each part read from the tool's
 * overlay (T5.3, C22). Canvas.overlayRenders.test.tsx checks the canvas isn't
 * drawn again as they change; useCanvasTools.test.ts what the tools put there.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { Camera, SceneGraph } from '@quar/core';
import type { PathNode, PathPoint } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { createToolOverlay, type ToolOverlay } from '../../stores/toolOverlay';
import {
  ToolMarquee,
  ToolPenPath,
  ToolPivotDrag,
  ToolPoints,
  ToolSmartGuides,
} from './ToolOverlays';

const shown = vi.hoisted(() => ({ points: [] as unknown[], guides: [] as unknown[] }));

// What the points and guides overlays are given
vi.mock('./DirectSelectionOverlay', () => ({
  DirectSelectionOverlay: (props: unknown) => {
    shown.points.push(props);
    return <div data-testid="points" />;
  },
}));
vi.mock('./SmartGuidesOverlay', () => ({
  SmartGuidesOverlay: (props: { guides: unknown[] }) => {
    shown.guides.push(props.guides);
    return null;
  },
}));

const corner = (x: number, y: number): PathPoint =>
  ({ position: { x, y }, handleIn: null, handleOut: null, type: 'corner' }) as PathPoint;

let overlay: ToolOverlay;
let camera: Camera;

beforeEach(() => {
  useEditorStore.getState().resetProject();
  overlay = createToolOverlay();
  camera = new Camera();
  camera.setViewport(800, 600);
  shown.points = [];
  shown.guides = [];
});

const set = (change: Parameters<ToolOverlay['set']>[0]) => act(() => overlay.set(change));

describe('ToolMarquee', () => {
  it('draws the marquee on screen while it has an area', () => {
    const view = render(<ToolMarquee overlay={overlay} camera={camera} className="m" />);
    expect(view.queryByTestId('marquee')).toBeNull();

    set({ marquee: { x: 0, y: 0, width: 50, height: 30 } });
    const box = view.getByTestId('marquee');
    expect(box.getAttribute('class')).toBe('m');
    const rect = box.querySelector('rect');
    expect(Number(rect?.getAttribute('width'))).toBeCloseTo(50);
    expect(Number(rect?.getAttribute('height'))).toBeCloseTo(30);
    // Its top-left corner on screen: the page's Y points up
    const top = camera.worldToScreen({ x: 0, y: 30 });
    expect(Number(rect?.getAttribute('y'))).toBeCloseTo(top.y);

    set({ marquee: { x: 0, y: 0, width: 50, height: 0 } });
    expect(view.queryByTestId('marquee')).toBeNull();
  });

  it('draws nothing without a camera', () => {
    overlay.set({ marquee: { x: 0, y: 0, width: 50, height: 30 } });
    const view = render(<ToolMarquee overlay={overlay} camera={null} />);
    expect(view.queryByTestId('marquee')).toBeNull();
  });
});

describe('ToolPivotDrag', () => {
  it('draws a dragged pivot where it is now, on screen, and nothing otherwise (T7.4)', () => {
    const view = render(<ToolPivotDrag overlay={overlay} camera={camera} className="p" />);
    expect(view.queryByTestId('pivot-drag')).toBeNull();

    set({ pivotDrag: { x: 40, y: 25 } });
    const ring = view.getByTestId('pivot-drag').querySelector('circle');
    const at = camera.worldToScreen({ x: 40, y: 25 });
    expect(Number(ring?.getAttribute('cx'))).toBeCloseTo(at.x);
    expect(Number(ring?.getAttribute('cy'))).toBeCloseTo(at.y);

    set({ pivotDrag: null });
    expect(view.queryByTestId('pivot-drag')).toBeNull();
  });
});

describe('ToolPenPath', () => {
  it('shows the Pen’s path and its line to the pointer only while it draws', () => {
    const view = render(<ToolPenPath overlay={overlay} camera={camera} />);
    set({ penPath: [corner(0, 0), corner(100, 0)] });
    expect(view.queryByTestId('pen-path-preview')).toBeNull();

    set({ penDrawing: true, penRubberBand: { to: { x: 100, y: 50 }, closing: false } });
    expect(view.getByTestId('pen-path-preview')).toBeTruthy();
    const band = view.getByTestId('pen-rubber-band').getAttribute('d');
    set({ penRubberBand: { to: { x: 100, y: 80 }, closing: false } });
    expect(view.getByTestId('pen-rubber-band').getAttribute('d')).not.toBe(band);

    set({ penDrawing: false });
    expect(view.queryByTestId('pen-path-preview')).toBeNull();
  });
});

describe('ToolPoints', () => {
  it('shows the layers’ points while Direct Selection is the tool, the store’s picked ones lit', () => {
    const sceneGraph = new SceneGraph();
    const path = { id: 'p', type: 'path' } as PathNode;
    const view = render(
      <ToolPoints
        overlay={overlay}
        camera={camera}
        sceneGraph={sceneGraph}
        getSkinPose={() => null}
      />
    );
    set({ pointPaths: [path] });
    expect(view.queryByTestId('points')).toBeNull();

    set({ pointsTool: true });
    expect(view.getByTestId('points')).toBeTruthy();
    act(() => useEditorStore.getState().setDirectSelectionPoints([{ nodeId: 'p', pointIndex: 2 }]));
    expect(shown.points[shown.points.length - 1]).toMatchObject({
      pathNodes: [path],
      imageNodes: [],
      selectedPoints: [{ nodeId: 'p', pointIndex: 2 }],
      sceneGraph,
    });
  });
});

describe('ToolSmartGuides', () => {
  it('draws the guides the tool shows', () => {
    render(
      <ToolSmartGuides overlay={overlay} camera={camera} viewportWidth={800} viewportHeight={600} />
    );
    const guide = { axis: 'x', position: 40, start: 0, end: 10, type: 'align' };
    set({ smartGuides: [guide] as never });
    expect(shown.guides[shown.guides.length - 1]).toEqual([guide]);
  });
});
