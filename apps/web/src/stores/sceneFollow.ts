/**
 * Scene Follow
 * How a panel follows the scene (T4.1, C5): it hears each edit, but not
 *
 * - showing the animation (playback, scrubbing, IK and physics posing — see
 *   `isPosingScene`), which changes no name, icon or toggle a panel shows;
 * - each move of a drag on the canvas: while a press is held (the store's
 *   `gestureActive`) the edits are noted, and the panel hears of them once,
 *   when the drag ends (or is given up).
 *
 * So a drag over a scene of many layers redraws the canvas, not the panels.
 */

import type { SceneGraph, SceneGraphEvent, SceneGraphEventType } from '@quar/core';
import { useEditorStore } from './editorStore';
import { isPosingScene } from './scenePosing';

/** The scene's edits a panel follows by default: any change to its layers. */
export const SCENE_EDITS: readonly SceneGraphEventType[] = [
  'nodeAdded',
  'nodeRemoved',
  'nodeChanged',
  'nodeMoved',
  'graphReplaced',
];

/** Followers that heard an edit during the drag, to tell when it ends. */
const waiting = new Set<() => void>();
let watchingGestures = false;

function atDragEnd(update: () => void): void {
  waiting.add(update);
  if (watchingGestures) return;
  watchingGestures = true;
  // One watch for every follower (not one store subscription per row)
  useEditorStore.subscribe((state, prev) => {
    if (state.gestureActive || !prev.gestureActive || waiting.size === 0) return;
    const updates = [...waiting];
    waiting.clear();
    for (const run of updates) run();
  });
}

export interface FollowOptions {
  /** The edits followed (SCENE_EDITS). */
  events?: readonly SceneGraphEventType[];
  /** Only the edits this says concern the follower (a row: its own layer's). */
  concerns?: (event: SceneGraphEvent) => boolean;
}

/**
 * Run `update` when the scene is edited, as a panel follows it: never for
 * showing the animation, once at the end of a drag for its moves. Returns the
 * unsubscribe, so it can be `useSyncExternalStore`'s subscribe.
 */
export function followScene(
  sceneGraph: SceneGraph,
  update: () => void,
  { events = SCENE_EDITS, concerns }: FollowOptions = {}
): () => void {
  const edited = (event: SceneGraphEvent) => {
    if (isPosingScene()) return;
    if (concerns && !concerns(event)) return;
    if (useEditorStore.getState().gestureActive) atDragEnd(update);
    else update();
  };
  const off = events.map((type) => sceneGraph.on(type, edited));
  return () => {
    off.forEach((unsubscribe) => unsubscribe());
    waiting.delete(update);
  };
}
