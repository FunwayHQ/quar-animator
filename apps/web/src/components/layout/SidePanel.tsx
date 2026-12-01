/**
 * A panel beside the canvas (Layers on the left, Properties on the right),
 * resized by dragging its border on the canvas's side, or with the arrow keys
 * while that border has focus. Double-click the border to put the panel's
 * first width back. The width is remembered, and capped at a share of the
 * workspace so the canvas keeps room. The width drawn, the handle's value and
 * where a drag starts from are always the same number. While it's dragged only
 * the panel redraws: its children are elements its parent made, so React
 * leaves them alone.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useRememberedSize } from '../../hooks/useRememberedSize';
import styles from './SidePanel.module.css';

export interface SidePanelSizing {
  /** Where the width is remembered */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** The most of the workspace's width the panel may take, 0 to 1 */
  maxShare: number;
}

export const LAYERS_PANEL_SIZING: SidePanelSizing = {
  storageKey: 'quar-animator-layers-panel-width',
  defaultWidth: 220,
  minWidth: 180,
  maxWidth: 480,
  maxShare: 0.3,
};

export const PROPERTIES_PANEL_SIZING: SidePanelSizing = {
  storageKey: 'quar-animator-properties-panel-width',
  defaultWidth: 260,
  minWidth: 200,
  maxWidth: 560,
  maxShare: 0.35,
};

/** Arrow-key steps, as the timeline's border takes them */
const KEY_STEP = 10;
const SHIFT_KEY_STEP = 50;

/** The widest a panel may be in a workspace this wide (0: not measured yet). */
export function sidePanelMaxWidth(sizing: SidePanelSizing, workspaceWidth: number): number {
  if (workspaceWidth <= 0) return sizing.maxWidth;
  const share = Math.floor(workspaceWidth * sizing.maxShare);
  return Math.max(sizing.minWidth, Math.min(sizing.maxWidth, share));
}

interface SidePanelProps {
  /** Which side of the canvas it's on: its handle is on the border facing the canvas */
  side: 'left' | 'right';
  /** The panel's name, for its handle's label: "Layers", "Properties" */
  name: string;
  sizing: SidePanelSizing;
  className?: string;
  children: ReactNode;
}

export function SidePanel({ side, name, sizing, className, children }: SidePanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [storedWidth, setStoredWidth] = useRememberedSize(
    sizing.storageKey,
    sizing.defaultWidth,
    sizing.minWidth
  );
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [isResizing, setIsResizing] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  // Follow the workspace: a narrower window narrows the panel, and a wider
  // one gives it back the width it was given.
  useLayoutEffect(() => {
    const workspace = panelRef.current?.parentElement;
    if (!workspace) return;
    const measure = () => setWorkspaceWidth(workspace.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(workspace);
    return () => observer.disconnect();
  }, []);

  const maxWidth = sidePanelMaxWidth(sizing, workspaceWidth);
  const width = Math.min(storedWidth, maxWidth);
  const setWidth = useCallback(
    (next: number) => setStoredWidth(Math.min(maxWidth, next)),
    [maxWidth, setStoredWidth]
  );
  // A drag toward the canvas widens the panel
  const towardCanvas = side === 'left' ? 1 : -1;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startWidth: width };
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setIsResizing(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setWidth(drag.startWidth + towardCanvas * (e.clientX - drag.startX));
  };

  const endDrag = () => {
    dragRef.current = null;
    setIsResizing(false);
  };

  // Taken here (default prevented), so the canvas doesn't nudge the selection too
  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const widen = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const narrow = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key !== widen && e.key !== narrow) return;
    e.preventDefault();
    const step = e.shiftKey ? SHIFT_KEY_STEP : KEY_STEP;
    setWidth(width + (e.key === widen ? step : -step));
  };

  // Keep the resize cursor (and no text selection) while dragging over other UI
  useEffect(() => {
    if (!isResizing) return;
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };
  }, [isResizing]);

  const edge = side === 'left' ? styles.onRightEdge : styles.onLeftEdge;

  return (
    <div ref={panelRef} className={className} style={{ width }}>
      {children}
      {/* A focusable separator is the ARIA window-splitter pattern, which
          jsx-a11y doesn't recognize as interactive. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        className={`${styles.handle} ${edge} ${isResizing ? styles.resizing : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize the ${name} panel`}
        aria-valuenow={width}
        aria-valuemin={sizing.minWidth}
        aria-valuemax={maxWidth}
        tabIndex={0}
        title={`Drag to resize the ${name} panel (double-click to reset)`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => setStoredWidth(sizing.defaultWidth)}
        onKeyDown={handleKeyDown}
        data-testid={`${side}-panel-resize-handle`}
      />
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    </div>
  );
}
