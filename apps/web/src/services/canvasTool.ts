/**
 * The canvas's tool, for what's handled outside the canvas (T2.1): tool keys
 * and undo, from anywhere in the editor and from the Edit menu. The canvas says
 * while it's there.
 *
 * While the tool's gesture is live (a drag, a stroke), a tool key switches
 * nothing and undo or redo don't change the scene under it. While a tool is
 * drawing, undo takes back its own last step first (the Pen's last point).
 */

import type { SceneGraphLike } from '../stores/editorStore';
import { useEditorStore } from '../stores/editorStore';

export interface CanvasTool {
  /** Whether a gesture is live. */
  isBusy(): boolean;
  /** Take back the tool's own last step; true if it had one. */
  undoStep(): boolean;
}

let tool: CanvasTool | null = null;

/** The canvas tells how to reach its tool (null once it's gone). */
export function setCanvasTool(next: CanvasTool | null): void {
  tool = next;
}

/** Whether the canvas's tool is in the middle of a gesture, or a press is held on it (T2.3). */
export function canvasToolBusy(): boolean {
  return (tool?.isBusy() ?? false) || useEditorStore.getState().gestureActive;
}

/** Undo as the editor does it: the tool's last step, nothing mid-gesture, else the last edit. */
export function undoEdit(sceneGraph: SceneGraphLike): void {
  if (tool?.undoStep()) return;
  if (canvasToolBusy()) return;
  useEditorStore.getState().undo(sceneGraph);
}

/** Redo, unless a gesture is live. */
export function redoEdit(sceneGraph: SceneGraphLike): void {
  if (canvasToolBusy()) return;
  useEditorStore.getState().redo(sceneGraph);
}

let overCanvas = false;

/** The pointer is over the canvas, or no longer (T2.4): Space there is the pan key. */
export function setPointerOverCanvas(over: boolean): void {
  overCanvas = over;
}

/** Whether the pointer is over the canvas, whatever has focus. */
export function pointerOverCanvas(): boolean {
  return overCanvas;
}
