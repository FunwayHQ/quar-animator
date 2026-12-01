import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  LAYERS_PANEL_SIZING,
  PROPERTIES_PANEL_SIZING,
  SidePanel,
  sidePanelMaxWidth,
  type SidePanelSizing,
} from './SidePanel';

const LEFT_KEY = LAYERS_PANEL_SIZING.storageKey;
const RIGHT_KEY = PROPERTIES_PANEL_SIZING.storageKey;

/** The workspace's resize observer, to report a new width as a window resize would */
let observedResize: (() => void) | null = null;
const OriginalObserver = global.ResizeObserver;

beforeEach(() => {
  window.localStorage.removeItem(LEFT_KEY);
  window.localStorage.removeItem(RIGHT_KEY);
  observedResize = null;
  global.ResizeObserver = class {
    constructor(callback: () => void) {
      observedResize = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  global.ResizeObserver = OriginalObserver;
  window.localStorage.removeItem(LEFT_KEY);
  window.localStorage.removeItem(RIGHT_KEY);
  document.body.style.cursor = '';
});

function renderPanel(
  side: 'left' | 'right',
  sizing: SidePanelSizing,
  children: React.ReactNode = 'x'
) {
  render(
    <div data-testid="workspace">
      <SidePanel side={side} name={side === 'left' ? 'Layers' : 'Properties'} sizing={sizing}>
        {children}
      </SidePanel>
    </div>
  );
  const handle = screen.getByTestId(`${side}-panel-resize-handle`);
  return { handle, panel: handle.parentElement! };
}

/** jsdom has no layout: give the workspace a width and tell the panel, as a resize would */
function setWorkspaceWidth(width: number) {
  Object.defineProperty(screen.getByTestId('workspace'), 'clientWidth', {
    configurable: true,
    value: width,
  });
  act(() => observedResize?.());
}

function drag(handle: HTMLElement, fromX: number, toX: number) {
  fireEvent.pointerDown(handle, { button: 0, clientX: fromX, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: toX, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientX: toX, pointerId: 1 });
}

describe('sidePanelMaxWidth', () => {
  it('takes a share of the workspace, between the panel’s least and most', () => {
    expect(sidePanelMaxWidth(LAYERS_PANEL_SIZING, 1000)).toBe(300);
    expect(sidePanelMaxWidth(LAYERS_PANEL_SIZING, 3000)).toBe(480);
    expect(sidePanelMaxWidth(LAYERS_PANEL_SIZING, 400)).toBe(180);
    expect(sidePanelMaxWidth(PROPERTIES_PANEL_SIZING, 1000)).toBe(350);
  });

  it('allows the panel’s most until the workspace is measured', () => {
    expect(sidePanelMaxWidth(PROPERTIES_PANEL_SIZING, 0)).toBe(560);
  });
});

describe('SidePanel', () => {
  it('shows its children and an accessible vertical separator at the default width', () => {
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING, <p>Layers here</p>);

    expect(screen.getByText('Layers here')).toBeInTheDocument();
    expect(handle).toHaveAttribute('role', 'separator');
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle).toHaveAttribute('aria-label', 'Resize the Layers panel');
    expect(handle).toHaveAttribute('aria-valuenow', '220');
    expect(handle).toHaveAttribute('aria-valuemin', '180');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(panel).toHaveStyle({ width: '220px' });
  });

  it('widens the left panel when its right border is dragged right', () => {
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING);

    fireEvent.pointerDown(handle, { button: 0, clientX: 220, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 300, pointerId: 1 });
    expect(panel).toHaveStyle({ width: '300px' });
    fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 });
    expect(panel).toHaveStyle({ width: '200px' });
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });

    // Moves after release no longer resize
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
    expect(panel).toHaveStyle({ width: '200px' });
  });

  it('widens the right panel when its left border is dragged left', () => {
    const { handle, panel } = renderPanel('right', PROPERTIES_PANEL_SIZING);

    drag(handle, 1000, 900);
    expect(panel).toHaveStyle({ width: '360px' });
    drag(handle, 900, 960);
    expect(panel).toHaveStyle({ width: '300px' });
  });

  it('ignores drags with buttons other than the primary one', () => {
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING);

    fireEvent.pointerDown(handle, { button: 2, clientX: 220, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });

    expect(panel).toHaveStyle({ width: '220px' });
  });

  it('stops at its least and most widths', () => {
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING);

    drag(handle, 220, -500);
    expect(panel).toHaveStyle({ width: '180px' });
    drag(handle, 180, 5000);
    expect(panel).toHaveStyle({ width: '480px' });
  });

  it('leaves the canvas room: no wider than its share of the workspace', () => {
    const { handle, panel } = renderPanel('right', PROPERTIES_PANEL_SIZING);
    setWorkspaceWidth(1000);

    drag(handle, 1000, 0);

    expect(panel).toHaveStyle({ width: '350px' });
    expect(handle).toHaveAttribute('aria-valuenow', '350');
    expect(handle).toHaveAttribute('aria-valuemax', '350');
  });

  it('narrows with the window, starts a drag from the width shown, and widens back', () => {
    window.localStorage.setItem(LEFT_KEY, '400');
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING);
    expect(panel).toHaveStyle({ width: '400px' });

    setWorkspaceWidth(1000);
    expect(panel).toHaveStyle({ width: '300px' });
    expect(handle).toHaveAttribute('aria-valuenow', '300');

    // The window grows again: the panel has the width it was given back
    setWorkspaceWidth(2000);
    expect(panel).toHaveStyle({ width: '400px' });

    // A drag in the narrow window moves the border at once, from where it's drawn
    setWorkspaceWidth(1000);
    fireEvent.pointerDown(handle, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 290, pointerId: 1 });
    expect(panel).toHaveStyle({ width: '290px' });
    fireEvent.pointerUp(handle, { pointerId: 1 });
  });

  it('shows the resize cursor everywhere while dragging', () => {
    const { handle } = renderPanel('left', LAYERS_PANEL_SIZING);

    fireEvent.pointerDown(handle, { button: 0, clientX: 220, pointerId: 1 });
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(document.body.style.cursor).toBe('');
  });

  it('resizes with the arrow keys toward and away from the canvas, and resets on double-click', () => {
    const left = renderPanel('left', LAYERS_PANEL_SIZING);

    fireEvent.keyDown(left.handle, { key: 'ArrowRight' });
    expect(left.panel).toHaveStyle({ width: '230px' });
    fireEvent.keyDown(left.handle, { key: 'ArrowRight', shiftKey: true });
    expect(left.panel).toHaveStyle({ width: '280px' });
    fireEvent.keyDown(left.handle, { key: 'ArrowLeft' });
    expect(left.panel).toHaveStyle({ width: '270px' });
    fireEvent.doubleClick(left.handle);
    expect(left.panel).toHaveStyle({ width: '220px' });
  });

  it('widens the right panel with the left arrow', () => {
    const { handle, panel } = renderPanel('right', PROPERTIES_PANEL_SIZING);

    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(panel).toHaveStyle({ width: '270px' });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(panel).toHaveStyle({ width: '220px' });
  });

  it('keeps the arrows it takes from nudging the selection', () => {
    const { handle } = renderPanel('left', LAYERS_PANEL_SIZING);

    // The editor's global keys leave a key alone once its default is prevented
    expect(fireEvent.keyDown(handle, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(handle, { key: 'ArrowUp' })).toBe(true);
    expect(fireEvent.keyDown(handle, { key: 'Delete' })).toBe(true);
  });

  it('remembers each panel’s width for the next session', () => {
    const { handle } = renderPanel('right', PROPERTIES_PANEL_SIZING);

    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });

    expect(window.localStorage.getItem(RIGHT_KEY)).toBe('310');
    expect(window.localStorage.getItem(LEFT_KEY)).toBeNull();
  });

  it('opens at the remembered width', () => {
    window.localStorage.setItem(RIGHT_KEY, '420');
    const { panel } = renderPanel('right', PROPERTIES_PANEL_SIZING);

    expect(panel).toHaveStyle({ width: '420px' });
  });

  it('doesn’t redraw what’s in it while it’s dragged', () => {
    let renders = 0;
    function Contents() {
      renders += 1;
      return <p>contents</p>;
    }
    const { handle, panel } = renderPanel('left', LAYERS_PANEL_SIZING, <Contents />);
    const before = renders;

    fireEvent.pointerDown(handle, { button: 0, clientX: 220, pointerId: 1 });
    for (let x = 230; x <= 320; x += 10) {
      fireEvent.pointerMove(handle, { clientX: x, pointerId: 1 });
    }
    fireEvent.pointerUp(handle, { pointerId: 1 });

    expect(panel).toHaveStyle({ width: '320px' });
    expect(renders).toBe(before);
  });
});
