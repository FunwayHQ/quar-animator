/**
 * A tool driven as the canvas drives it (T2.0): press, move, release, click
 * and type at world points, at a zoom, and the events carry what the canvas
 * gives a tool — the screen point for that world point, the buttons held
 * (1 while pressed, 0 hovering), the pressure, the click count and a time
 * that moves on 16 ms an event (no wall clock).
 *
 *   const h = toolHarness((context) => new SelectionTool(context), { zoom: 2 });
 *   h.context.sceneGraph.addNode(…);
 *   h.drag({ x: 0, y: 0 }, { x: 30, y: 10 });
 *
 * `driveTool(managerTarget(manager), camera)` drives a ToolManager the same way.
 */

import type { CanvasPointerEvent, Vector2 } from '@quar/types';
import type { ToolContext } from '../tools/BaseTool';
import { ToolManager, type ToolManagerOptions } from '../tools/ToolManager';
import { SceneGraph } from '../SceneGraph';
import { Camera } from '../Camera';
import {
  createMockToolContext,
  mockDefaultFill,
  mockDefaultStroke,
  moveKeepingPosition,
} from './setup';

/** What takes the events: a tool, or a ToolManager through managerTarget. */
export interface ToolTarget {
  onPointerDown(event: CanvasPointerEvent): void;
  onPointerMove(event: CanvasPointerEvent): void;
  onPointerUp(event: CanvasPointerEvent): void;
  onKeyDown?(event: KeyboardEvent): void;
  onKeyUp?(event: KeyboardEvent): void;
}

export interface Modifiers {
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export interface ToolPointerOptions extends Modifiers {
  /** 0 the main button (default), 1 the middle, 2 the right. */
  button?: number;
  /** A pen's pressure while pressed (a mouse presses at 0.5). */
  pressure?: number;
  /** The press's click count (2 for a double-click's second press). */
  clickCount?: number;
}

export interface ToolKeyOptions extends Modifiers {
  code?: string;
  repeat?: boolean;
}

export interface ToolDriver<T extends ToolTarget> {
  tool: T;
  camera: Camera;
  toScreen(world: Vector2): Vector2;
  toWorld(screenPoint: Vector2): Vector2;
  /** Look somewhere else: a zoom, and the world point in the middle (0, 0). */
  view(zoom: number, center?: Vector2): void;
  press(at: Vector2, options?: ToolPointerOptions): CanvasPointerEvent;
  /** A move: dragging while pressed, hovering otherwise. */
  move(to: Vector2, options?: ToolPointerOptions): CanvasPointerEvent;
  /** Let go where the pointer is, or at a point. */
  release(at?: Vector2, options?: ToolPointerOptions): CanvasPointerEvent;
  /** Press, move there in steps (4), release. */
  drag(from: Vector2, to: Vector2, options?: ToolPointerOptions & { steps?: number }): void;
  click(at: Vector2, options?: ToolPointerOptions): void;
  doubleClick(at: Vector2, options?: ToolPointerOptions): void;
  keyDown(key: string, options?: ToolKeyOptions): KeyboardEvent;
  keyUp(key: string, options?: ToolKeyOptions): KeyboardEvent;
  /** Down and up. */
  key(key: string, options?: ToolKeyOptions): void;
  /** Every pointer event sent so far. */
  readonly events: CanvasPointerEvent[];
  readonly pressed: boolean;
}

/** A ToolManager as a target, so its tool switching and key handling come with it. */
export function managerTarget(manager: ToolManager): ToolTarget {
  return {
    onPointerDown: (event) => manager.handlePointerDown(event),
    onPointerMove: (event) => manager.handlePointerMove(event),
    onPointerUp: (event) => manager.handlePointerUp(event),
    onKeyDown: (event) => manager.handleKeyDown(event),
    onKeyUp: (event) => manager.handleKeyUp(event),
  };
}

const codeFor = (key: string) =>
  key === ' '
    ? 'Space'
    : /^[a-z]$/i.test(key)
      ? `Key${key.toUpperCase()}`
      : /^\d$/.test(key)
        ? `Digit${key}`
        : key;

/** Drive a tool (or a manager) whose context looks through this camera. */
export function driveTool<T extends ToolTarget>(tool: T, camera: Camera): ToolDriver<T> {
  const events: CanvasPointerEvent[] = [];
  let at: Vector2 = { x: 0, y: 0 };
  let pressed = false;
  let buttons = 0;
  let pressure = 0.5;
  let clickCount = 1;
  let time = 1000;

  const event = (button: number, o: ToolPointerOptions): CanvasPointerEvent => {
    const e: CanvasPointerEvent = {
      worldPosition: { ...at },
      screenPosition: camera.worldToScreen(at),
      button,
      buttons,
      shiftKey: o.shiftKey ?? false,
      altKey: o.altKey ?? false,
      ctrlKey: o.ctrlKey ?? false,
      metaKey: o.metaKey ?? false,
      pressure: buttons === 0 ? 0 : pressure,
      timestamp: (time += 16),
      clickCount,
    };
    events.push(e);
    return e;
  };

  const press = (point: Vector2, o: ToolPointerOptions = {}) => {
    if (pressed) throw new Error('already pressed: release first');
    at = point;
    pressed = true;
    const button = o.button ?? 0;
    buttons = button === 1 ? 4 : button === 2 ? 2 : 1;
    pressure = o.pressure ?? 0.5;
    clickCount = o.clickCount ?? 1;
    const e = event(button, o);
    tool.onPointerDown(e);
    return e;
  };

  const move = (point: Vector2, o: ToolPointerOptions = {}) => {
    at = point;
    if (pressed && o.pressure !== undefined) pressure = o.pressure;
    const e = event(-1, o);
    tool.onPointerMove(e);
    return e;
  };

  const release = (point?: Vector2, o: ToolPointerOptions = {}) => {
    if (!pressed) throw new Error('not pressed');
    if (point) at = point;
    const button = o.button ?? (buttons === 4 ? 1 : buttons === 2 ? 2 : 0);
    buttons = 0;
    pressed = false;
    const e = event(button, o);
    tool.onPointerUp(e);
    clickCount = 1;
    return e;
  };

  const keyEvent = (type: 'keydown' | 'keyup', key: string, o: ToolKeyOptions = {}) =>
    new KeyboardEvent(type, {
      key,
      code: o.code ?? codeFor(key),
      repeat: o.repeat ?? false,
      bubbles: true,
      cancelable: true,
      shiftKey: o.shiftKey ?? false,
      altKey: o.altKey ?? false,
      ctrlKey: o.ctrlKey ?? false,
      metaKey: o.metaKey ?? false,
    });

  const keyDown = (key: string, o?: ToolKeyOptions) => {
    const e = keyEvent('keydown', key, o);
    tool.onKeyDown?.(e);
    return e;
  };
  const keyUp = (key: string, o?: ToolKeyOptions) => {
    const e = keyEvent('keyup', key, o);
    tool.onKeyUp?.(e);
    return e;
  };

  return {
    tool,
    camera,
    toScreen: (world) => camera.worldToScreen(world),
    toWorld: (screenPoint) => camera.screenToWorld(screenPoint),
    view: (zoom, center = { x: 0, y: 0 }) => {
      camera.zoom = zoom;
      camera.position = center;
    },
    press,
    move,
    release,
    drag: (from, to, o = {}) => {
      const steps = Math.max(1, o.steps ?? 4);
      press(from, o);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        move({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, o);
      }
      release(to, o);
    },
    click: (point, o = {}) => {
      press(point, o);
      release(point, o);
    },
    doubleClick: (point, o = {}) => {
      press(point, { ...o, clickCount: 1 });
      release(point, o);
      press(point, { ...o, clickCount: 2 });
      release(point, o);
    },
    keyDown,
    keyUp,
    key: (key, o) => {
      keyDown(key, o);
      keyUp(key, o);
    },
    events,
    get pressed() {
      return pressed;
    },
  };
}

export interface ToolHarnessOptions {
  /** The context to give the tool (a mock one by default). */
  context?: ToolContext;
  zoom?: number;
  center?: Vector2;
}

/** A tool on a context of its own, activated, at a zoom. */
export function toolHarness<T extends ToolTarget & { onActivate?(): void }>(
  make: (context: ToolContext) => T,
  options: ToolHarnessOptions = {}
): ToolDriver<T> & { context: ToolContext } {
  const context = options.context ?? createMockToolContext();
  const tool = make(context);
  tool.onActivate?.();
  const driver = driveTool(tool, context.camera);
  driver.view(options.zoom ?? 1, options.center);
  return Object.assign(driver, { context });
}

/** A ToolManager on a scene, camera and selection of its own, driven as the canvas drives it. */
export function managerHarness(
  overrides: Partial<ToolManagerOptions> = {}
): ToolDriver<ToolTarget> & {
  manager: ToolManager;
  sceneGraph: SceneGraph;
  selected: Set<string>;
} {
  const selected = new Set<string>();
  const sceneGraph = overrides.sceneGraph ?? new SceneGraph();
  const camera = overrides.camera ?? new Camera();
  const manager = new ToolManager({
    sceneGraph,
    camera,
    getSelectedIds: () => selected,
    setSelectedIds: (ids) => {
      selected.clear();
      ids.forEach((id) => selected.add(id));
    },
    addToSelection: (id) => selected.add(id),
    clearSelection: () => selected.clear(),
    getDefaultFill: () => mockDefaultFill,
    getDefaultStroke: () => mockDefaultStroke,
    moveNodeKeepingPlacement: (id, parentId, index) =>
      moveKeepingPosition(sceneGraph, id, parentId, index),
    ...overrides,
  });
  const driver = driveTool(managerTarget(manager), camera);
  return Object.assign(driver, { manager, sceneGraph, selected });
}
