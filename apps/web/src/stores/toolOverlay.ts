/**
 * What the canvas's tool shows over the canvas (T5.3, C22): the shape it's
 * drawing, its cursor, the marquee, the Pen's path, smart guides, and the
 * layers Direct Selection shows points on. Kept here, outside React, and read
 * with `useToolOverlay` by the overlays that draw each, so a hover or a
 * marquee drag redraws only them: before, each was the canvas's own state,
 * and any change redrew the whole canvas and everything on it.
 */

import { useSyncExternalStore } from 'react';
import type { HandleTarget, PenTarget, PointTarget, SmartGuide } from '@quar/core';
import type { ImageNode, Node, PathNode, PathPoint, Rect, Vector2 } from '@quar/types';

export interface ToolOverlayState {
  /** The shape a tool is drawing, before it's added to the scene. */
  preview: Node | null;
  cursor: string;
  /** The marquee being dragged, on the page. */
  marquee: Rect | null;
  /** Alignment and spacing guides while a selection moves. */
  smartGuides: SmartGuide[];
  /** Where a layer's pivot being dragged is, on the page (T7.4). */
  pivotDrag: Readonly<Vector2> | null;
  /** The Pen is drawing a path: its points, its line to the pointer, what a press would take. */
  penDrawing: boolean;
  penPath: PathPoint[];
  penRubberBand: { to: Vector2; closing: boolean } | null;
  penHover: PenTarget | null;
  /** Direct Selection is the tool, and the selected layers it shows points on. */
  pointsTool: boolean;
  pointPaths: PathNode[];
  pointImages: ImageNode[];
  /** The point or handle a press would take hold of, lit (T6.22). */
  pointsHover: PointTarget | HandleTarget | null;
}

export interface ToolOverlay {
  get: () => ToolOverlayState;
  /** Changes what's shown: those reading it hear of it only if something did change. */
  set: (change: Partial<ToolOverlayState>) => void;
  subscribe: (listener: () => void) => () => void;
}

const EMPTY: ToolOverlayState = {
  preview: null,
  cursor: 'default',
  marquee: null,
  smartGuides: [],
  pivotDrag: null,
  penDrawing: false,
  penPath: [],
  penRubberBand: null,
  penHover: null,
  pointsTool: false,
  pointPaths: [],
  pointImages: [],
  pointsHover: null,
};

export function createToolOverlay(): ToolOverlay {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (change) => {
      let changed = false;
      for (const key of Object.keys(change) as (keyof ToolOverlayState)[]) {
        if (!Object.is(change[key], state[key])) changed = true;
      }
      if (!changed) return;
      state = { ...state, ...change };
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * One part of what the tool shows, read in a component: it's drawn again
 * when that part changes, and not for the rest. `pick` returns a part as it
 * is kept (a field, or a yes or no), never a new object each time.
 */
export function useToolOverlay<T>(overlay: ToolOverlay, pick: (state: ToolOverlayState) => T): T {
  const read = () => pick(overlay.get());
  return useSyncExternalStore(overlay.subscribe, read, read);
}
