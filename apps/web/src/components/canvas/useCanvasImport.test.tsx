/**
 * What comes onto the canvas from elsewhere, pasted or dropped (T5.2, C21):
 * out of Canvas.tsx into a hook of its own. Canvas.test.tsx still checks it
 * through the canvas (Edit › Paste, sounds, videos, GIFs, project files).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Camera, SceneGraph, createDefaultTransform } from '@quar/core';
import type { Node } from '@quar/types';
import { useEditorStore } from '../../stores/editorStore';
import { encodeClipboard } from '../../services/systemClipboard';
import { toast } from '../common/Toast';
import { useCanvasImport } from './useCanvasImport';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">' +
  '<rect x="0" y="0" width="20" height="20" fill="red"/></svg>';

let sceneGraph: SceneGraph;
let camera: Camera;
let canvas: HTMLCanvasElement;
const spies: { mockRestore(): void }[] = [];

beforeEach(() => {
  useEditorStore.getState().resetProject();
  sceneGraph = new SceneGraph();
  camera = new Camera();
  camera.setViewport(800, 600);
  canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 600 }) as DOMRect;
});

afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore());
});

function mount(onProjectFileDrop?: (file: File) => void) {
  return renderHook(() =>
    useCanvasImport({
      sceneGraph,
      cameraRef: { current: camera },
      canvasRef: { current: canvas },
      onProjectFileDrop,
    })
  );
}

/** A paste event, as the browser hands it over. */
function paste(items: { type: string; text?: string }[], data: Record<string, string> = {}) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => data[type] ?? '',
      items: items.map(({ type, text }) => ({
        type,
        getAsString: (done: (s: string) => void) => done(text ?? ''),
        getAsFile: () => null,
      })),
    },
  });
  document.dispatchEvent(event);
  return event;
}

function drop(files: File[], at = { clientX: 500, clientY: 350 }) {
  const event = {
    dataTransfer: { files, types: ['Files'] },
    preventDefault: vi.fn(),
    ...at,
  } as unknown as React.DragEvent;
  return event;
}

describe('useCanvasImport', () => {
  it('pastes an SVG in the middle of the view, as one undo step', () => {
    mount();
    const steps = useEditorStore.getState().undoStack.length;
    const event = paste([{ type: 'text/plain', text: SVG }]);
    expect(event.defaultPrevented).toBe(true);
    const [only] = sceneGraph.getRootNodes();
    expect(only?.type).toBe('rectangle');
    expect(useEditorStore.getState().undoStack.length).toBe(steps + 1);
    expect([...useEditorStore.getState().selectedNodeIds]).toEqual([only?.id]);
  });

  it('pastes layers copied in Quar Animator, from any window', () => {
    mount();
    const layer = {
      id: 'copied',
      name: 'Copied',
      type: 'group',
      parent: null,
      children: [],
      transform: createDefaultTransform(),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
    } as unknown as Node;
    const { text, html } = encodeClipboard({ nodes: [layer], extras: null, symbols: [] });
    const pastePayload = vi.spyOn(useEditorStore.getState(), 'pastePayload');
    spies.push(pastePayload);
    paste([{ type: 'text/plain', text }], { 'text/plain': text, 'text/html': html });
    expect(pastePayload).toHaveBeenCalledWith(
      sceneGraph,
      expect.objectContaining({ nodes: [expect.objectContaining({ name: 'Copied' })] })
    );
  });

  it('pastes the editor’s own clipboard when the system’s holds nothing it takes', () => {
    mount();
    const pasteClipboard = vi.spyOn(useEditorStore.getState(), 'pasteClipboard');
    spies.push(pasteClipboard);
    paste([]);
    expect(pasteClipboard).toHaveBeenCalledWith(sceneGraph);
    paste([{ type: 'text/plain', text: 'just words' }]);
    expect(pasteClipboard).toHaveBeenCalledTimes(2);
  });

  it('says how to copy from Figma, rather than pasting its own format', () => {
    mount();
    const info = vi.spyOn(toast, 'info');
    spies.push(info);
    paste([{ type: 'text/html', text: '<meta charset="utf-8"><span data-buffer="…">' }]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Copy as SVG'), 8000);
    expect(sceneGraph.getRootNodes()).toHaveLength(0);
  });

  it('leaves a paste into a text field alone', () => {
    mount();
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    const event = paste([{ type: 'text/plain', text: SVG }]);
    expect(event.defaultPrevented).toBe(false);
    expect(sceneGraph.getRootNodes()).toHaveLength(0);
    field.remove();
  });

  it('puts a dropped SVG where it was dropped', async () => {
    const { result } = mount();
    const file = new File([SVG], 'logo.svg', { type: 'image/svg+xml' });
    // 400, 300 into the canvas: its middle
    result.current.onDrop(drop([file]));
    await vi.waitFor(() => expect(sceneGraph.getRootNodes()).toHaveLength(1));
    const placed = sceneGraph.getRootNodes()[0]!.transform.position;
    const middle = camera.screenToWorld({ x: 400, y: 300 });
    expect(placed.x).toBeCloseTo(middle.x);
    expect(placed.y).toBeCloseTo(middle.y);
  });

  it('turns down a picture over 10 MB, and says what it takes when nothing dropped fits', () => {
    const { result } = mount();
    const error = vi.spyOn(toast, 'error');
    const info = vi.spyOn(toast, 'info');
    spies.push(error, info);
    const huge = new File(['png'], 'huge.png', { type: 'image/png' });
    Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 });
    result.current.onDrop(drop([huge]));
    expect(error).toHaveBeenCalledWith('Image too large (max 10MB)');

    result.current.onDrop(drop([new File(['?'], 'notes.txt', { type: 'text/plain' })]));
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Drop an image, SVG'));
  });

  it('hands a dropped project file to the project importer', () => {
    const open = vi.fn();
    const { result } = mount(open);
    const file = new File(['{}'], 'scene.quar');
    result.current.onDrop(drop([file]));
    expect(open).toHaveBeenCalledWith(file);
  });

  it('stops listening for pastes when the canvas goes', () => {
    const { unmount } = mount();
    unmount();
    const event = paste([{ type: 'text/plain', text: SVG }]);
    expect(event.defaultPrevented).toBe(false);
    expect(sceneGraph.getRootNodes()).toHaveLength(0);
  });
});
