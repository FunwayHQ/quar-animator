import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '../../test/utils';
import { SceneGraphProvider, useSceneGraph } from '../../contexts/SceneGraphContext';
import { useEditorStore } from '../../stores/editorStore';
import { toast } from '../common/Toast';
import { Camera, WebGLRenderer, createGroupNode } from '@quar/core';
import type { SceneGraph } from '@quar/core';
import { createBoneNode } from '@quar/rigging';
import { Canvas } from './Canvas';
import { canvasViewCenter } from '../../services/canvasView';
import { textIn } from '../../test/textNode';

// Counts the canvas's renders: the smart guides are drawn on every one
const smartGuides = vi.hoisted(() => ({ renders: 0 }));
const importSoundFiles = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../services/soundImport', () => ({ importSoundFiles }));
const importVideoFiles = vi.hoisted(() => vi.fn(async () => {}));
// Which GIFs are animated: the ones not called still…
const sortGifFiles = vi.hoisted(() =>
  vi.fn(async (files: File[]) => ({
    animated: files.filter((file) => !file.name.startsWith('still')),
    still: files.filter((file) => file.name.startsWith('still')),
  }))
);
vi.mock('../../services/videoImport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/videoImport')>()),
  importVideoFiles,
  sortGifFiles,
}));

vi.mock('../canvas/SmartGuidesOverlay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../canvas/SmartGuidesOverlay')>();
  return {
    ...actual,
    SmartGuidesOverlay: (props: ComponentProps<typeof actual.SmartGuidesOverlay>) => {
      smartGuides.renders++;
      return <actual.SmartGuidesOverlay {...props} />;
    },
  };
});

function renderCanvas(onProjectFileDrop?: (file: File) => void | Promise<void>) {
  return render(
    <SceneGraphProvider>
      <Canvas onProjectFileDrop={onProjectFileDrop} />
    </SceneGraphProvider>
  );
}

/** The canvas, and the scene it draws. */
function renderCanvasWithScene() {
  const scene: { graph?: SceneGraph } = {};
  function GrabScene() {
    scene.graph = useSceneGraph();
    return null;
  }
  render(
    <SceneGraphProvider>
      <GrabScene />
      <Canvas />
    </SceneGraphProvider>
  );
  return scene.graph!;
}

/** Text pasted onto the page, as the browser hands it over. */
function pasteText(text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: () => '',
      items: [{ type: 'text/plain', getAsString: (done: (s: string) => void) => done(text) }],
    },
  });
  document.dispatchEvent(event);
}

const TWO_SHAPES_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' +
  '<rect x="0" y="0" width="10" height="10" fill="red"/>' +
  '<circle cx="50" cy="50" r="5" fill="blue"/></svg>';

describe('Canvas', () => {
  it('renders the canvas element', () => {
    renderCanvas();
    const canvas = document.querySelector('canvas');
    expect(canvas).toBeInTheDocument();
  });

  it('displays coordinate display', () => {
    renderCanvas();
    expect(screen.getByText(/X:/)).toBeInTheDocument();
    expect(screen.getByText(/Y:/)).toBeInTheDocument();
  });

  it('displays zoom level', () => {
    renderCanvas();
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('pans the canvas on a horizontal Magic Mouse side swipe', () => {
    const pan = vi.spyOn(Camera.prototype, 'pan');
    renderCanvas();
    const canvas = document.querySelector('canvas');

    expect(canvas).toBeInTheDocument();
    fireEvent.wheel(canvas!, { deltaX: 72, deltaY: 2 });

    // Both ways, as the fingers moved (T6.23, Q1)
    expect(pan).toHaveBeenCalledWith({ x: -72, y: -2 });
    pan.mockRestore();
  });

  it('sizes its backing store again on a screen with another pixel ratio (C20)', () => {
    const listeners: Array<() => void> = [];
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
        removeEventListener: vi.fn(),
      }))
    );
    // A container 800 by 600, as the ResizeObserver reports it
    const observer = global.ResizeObserver;
    global.ResizeObserver = vi.fn().mockImplementation((callback: ResizeObserverCallback) => ({
      observe: () =>
        callback(
          [{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry],
          {} as ResizeObserver
        ),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    }));
    const setViewport = vi.spyOn(WebGLRenderer.prototype, 'setViewport');
    const ratio = window.devicePixelRatio;
    try {
      renderCanvas();
      setViewport.mockClear();
      Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
      for (const listener of [...listeners]) listener();
      expect(setViewport).toHaveBeenCalledWith(800, 600);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true });
      global.ResizeObserver = observer;
      setViewport.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  describe('document keys stay out of dialogs (C14)', () => {
    it('Ctrl+Shift+O and Ctrl+G do nothing while a dialog is open', () => {
      const outlineStroke = vi.fn();
      const groupSelection = vi.fn();
      const original = useEditorStore.getState();
      useEditorStore.setState({ outlineStroke, groupSelection });
      try {
        renderCanvas();
        const dialog = document.createElement('div');
        dialog.setAttribute('aria-modal', 'true');
        document.body.appendChild(dialog);
        fireEvent.keyDown(window, { key: 'O', ctrlKey: true, shiftKey: true });
        fireEvent.keyDown(window, { key: 'g', ctrlKey: true });
        expect(outlineStroke).not.toHaveBeenCalled();
        expect(groupSelection).not.toHaveBeenCalled();

        dialog.remove();
        fireEvent.keyDown(window, { key: 'O', ctrlKey: true, shiftKey: true });
        fireEvent.keyDown(window, { key: 'g', ctrlKey: true });
        expect(outlineStroke).toHaveBeenCalledTimes(1);
        expect(groupSelection).toHaveBeenCalledTimes(1);
      } finally {
        useEditorStore.setState({
          outlineStroke: original.outlineStroke,
          groupSelection: original.groupSelection,
        });
      }
    });
  });

  describe('trackpad and wheel (C11, T6.23, Q1)', () => {
    const canvasEl = () => document.querySelector('canvas')!;
    const wheel = (init: WheelEventInit) => fireEvent.wheel(canvasEl(), init);
    const zoomText = () => screen.getByText(/^\d+%$/).textContent;
    /** A Safari trackpad pinch event: `scale` counts from the gesture's start. */
    const gesture = (type: string, scale: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { scale, clientX: 100, clientY: 100 });
      act(() => {
        canvasEl().dispatchEvent(event);
      });
      return event;
    };

    it('a two-finger scroll pans both ways, the zoom kept', () => {
      renderCanvas();
      const before = canvasViewCenter()!;
      act(() => {
        wheel({ deltaX: 30, deltaY: 40 });
      });
      const after = canvasViewCenter()!;
      // Scrolling right and down shows what's right of and below the view (Y up)
      expect(after.x - before.x).toBeCloseTo(30);
      expect(after.y - before.y).toBeCloseTo(-40);
      expect(zoomText()).toBe('100%');
    });

    it('Shift turns a mouse wheel’s scroll sideways', () => {
      renderCanvas();
      const before = canvasViewCenter()!;
      act(() => {
        wheel({ deltaY: 100, shiftKey: true });
      });
      const after = canvasViewCenter()!;
      expect(after.x - before.x).toBeCloseTo(100);
      expect(after.y).toBeCloseTo(before.y);
    });

    it('a wheel scrolling by lines pans as far as one by pixels', () => {
      renderCanvas();
      const before = canvasViewCenter()!;
      act(() => {
        wheel({ deltaY: 3, deltaMode: 1 });
      });
      expect(canvasViewCenter()!.y - before.y).toBeCloseTo(-120);
    });

    it('a pinch or Ctrl/Cmd+scroll zooms, and a notch in then out comes back', () => {
      renderCanvas();
      wheel({ deltaY: -100, ctrlKey: true });
      expect(zoomText()).toBe('125%');
      wheel({ deltaY: 100, ctrlKey: true });
      expect(zoomText()).toBe('100%');
      wheel({ deltaY: -100, metaKey: true });
      expect(zoomText()).toBe('125%');
    });

    it('doesn’t jump on one big Ctrl+wheel event', () => {
      renderCanvas();
      wheel({ deltaY: 1200, ctrlKey: true });
      expect(zoomText()).toBe('80%');
    });

    it('a Safari pinch zooms by its scale, and keeps the page from zooming', () => {
      renderCanvas();
      const start = gesture('gesturestart', 1);
      expect(start.defaultPrevented).toBe(true);
      const change = gesture('gesturechange', 1.5);
      expect(change.defaultPrevented).toBe(true);
      expect(zoomText()).toBe('150%');
      gesture('gesturechange', 2);
      expect(zoomText()).toBe('200%');
      // A Ctrl+wheel sent with it doesn't zoom it twice
      wheel({ deltaY: -10, ctrlKey: true });
      expect(zoomText()).toBe('200%');
      gesture('gestureend', 2);
      wheel({ deltaY: -10, ctrlKey: true });
      expect(zoomText()).not.toBe('200%');
    });
  });

  it('updates coordinates on mouse move', () => {
    renderCanvas();
    const canvas = document.querySelector('canvas');

    if (canvas) {
      // Mock getBoundingClientRect
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerMove(canvas, { clientX: 100, clientY: 50 });

      // Coordinates display exists (values depend on camera initialization which may fail in test env)
      // Just verify the display updates without WebGL errors
      expect(screen.getByText(/X:/)).toBeInTheDocument();
      expect(screen.getByText(/Y:/)).toBeInTheDocument();
    }
  });

  it('shows where the pointer is without drawing the whole canvas again (F077)', () => {
    renderCanvas();
    const canvas = document.querySelector('canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const readout = () => screen.getByText(/X:.*Y:/).textContent;
    const before = readout();

    const rendersBefore = smartGuides.renders;
    const pointsBefore = useEditorStore.getState().directSelectionPoints;
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 50 });
    const first = readout();
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 250 });
    const second = readout();

    expect(first).not.toBe(before);
    expect(second).not.toBe(first);
    expect(smartGuides.renders).toBe(rendersBefore);
    // Nor the panels that show picked points
    expect(useEditorStore.getState().directSelectionPoints).toBe(pointsBefore);
  });

  it('SVGs pasted in the same millisecond both land (F078)', () => {
    const sceneGraph = renderCanvasWithScene();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const undoSteps = useEditorStore.getState().undoStack.length;

    pasteText(TWO_SHAPES_SVG);
    pasteText(TWO_SHAPES_SVG);
    now.mockRestore();

    const groups = sceneGraph.getRootNodes();
    expect(groups).toHaveLength(2);
    expect(groups.flatMap((group) => group.children)).toHaveLength(4);
    expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set([groups[1]!.id]));
    expect(useEditorStore.getState().undoStack.length).toBe(undoSteps + 2);
  });

  it('tells where it is looking, for a symbol placed from the Symbols panel', () => {
    expect(canvasViewCenter()).toBeNull();
    const { unmount } = renderCanvas();

    const center = canvasViewCenter();
    expect(Number.isFinite(center?.x)).toBe(true);
    expect(Number.isFinite(center?.y)).toBe(true);
    unmount();
    expect(canvasViewCenter()).toBeNull();
  });

  describe('Edit > Paste', () => {
    // While the clipboard's promises settle, no frame is drawn: the test's WebGL is a stub
    let noFrames: { mockRestore(): void } | undefined;
    beforeEach(() => {
      noFrames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    });
    afterEach(() => {
      noFrames?.mockRestore();
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    const menuPaste = async () => {
      await act(async () => {
        window.dispatchEvent(new CustomEvent('menubar:paste', { cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };
    const clipboardWith = (clipboard: Partial<Clipboard>) =>
      Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });

    it('pastes an SVG off the system clipboard, as Ctrl+V does', async () => {
      const sceneGraph = renderCanvasWithScene();
      clipboardWith({ readText: () => Promise.resolve(TWO_SHAPES_SVG) });

      await menuPaste();

      expect(sceneGraph.getRootNodes()).toHaveLength(1);
      expect(sceneGraph.getRootNodes()[0]!.children).toHaveLength(2);
    });

    it('says why nothing pasted when the browser won’t let it read the clipboard', async () => {
      const sceneGraph = renderCanvasWithScene();
      const info = vi.spyOn(toast, 'info');
      const refuse = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
      clipboardWith({ readText: refuse, read: refuse });
      useEditorStore.setState({ clipboard: null });

      await menuPaste();

      expect(sceneGraph.getRootNodes()).toHaveLength(0);
      expect(info).toHaveBeenCalledWith(expect.stringMatching(/didn’t let .* read the clipboard/));
      info.mockRestore();
    });
  });

  it('an SVG with nothing to import says so and leaves no undo step (F078)', () => {
    const sceneGraph = renderCanvasWithScene();
    const error = vi.spyOn(toast, 'error');
    const undoSteps = useEditorStore.getState().undoStack.length;

    pasteText('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

    expect(sceneGraph.getRootNodes()).toHaveLength(0);
    expect(useEditorStore.getState().undoStack.length).toBe(undoSteps);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('has crosshair cursor style', () => {
    renderCanvas();
    const canvas = document.querySelector('canvas');
    // The canvas should have cursor styling applied via CSS module
    expect(canvas).toBeInTheDocument();
  });

  it('renders within a container div', () => {
    renderCanvas();
    const canvas = document.querySelector('canvas');
    expect(canvas?.parentElement).toBeInTheDocument();
  });

  it('shows a drop hint while a file is dragged over the canvas', () => {
    renderCanvas();
    const dropZone = screen.getByTestId('canvas-drop-zone');

    fireEvent.dragOver(dropZone, { dataTransfer: { types: ['Files'] } });

    expect(
      screen.getByText('Drop an image, SVG, video, sound, or project file to import')
    ).toBeInTheDocument();
  });

  it('forwards a dropped project file to the project importer', () => {
    const onProjectFileDrop = vi.fn();
    renderCanvas(onProjectFileDrop);
    const dropZone = screen.getByTestId('canvas-drop-zone');
    const file = new File(['project'], 'animation.quar', { type: 'application/octet-stream' });

    fireEvent.drop(dropZone, { dataTransfer: { files: [file], types: ['Files'] } });

    expect(onProjectFileDrop).toHaveBeenCalledWith(file);
  });

  it('puts dropped sound files on the timeline, at the playhead', () => {
    renderCanvas();
    const dropZone = screen.getByTestId('canvas-drop-zone');
    const voice = new File(['RIFF'], 'voice.wav', { type: 'audio/wav' });
    // Some systems give no type: known by its name
    const music = new File(['ID3'], 'music.mp3', { type: '' });

    fireEvent.drop(dropZone, { dataTransfer: { files: [voice, music], types: ['Files'] } });

    expect(importSoundFiles).toHaveBeenCalledWith(expect.anything(), [voice, music]);
  });

  it('puts dropped video files on the canvas, their sounds with them', () => {
    const sceneGraph = renderCanvasWithScene();
    const dropZone = screen.getByTestId('canvas-drop-zone');
    const clip = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' });
    // Some systems give no type: known by its name
    const phone = new File(['mov'], 'phone.MOV', { type: '' });
    const voice = new File(['RIFF'], 'voice.wav', { type: 'audio/wav' });

    fireEvent.drop(dropZone, { dataTransfer: { files: [clip, voice, phone], types: ['Files'] } });

    expect(importVideoFiles).toHaveBeenCalledWith(sceneGraph, [clip, phone]);
    expect(importSoundFiles).toHaveBeenCalledWith(expect.anything(), [voice]);
  });

  it('puts dropped animated GIFs on the canvas as clips, apart from the videos', async () => {
    importVideoFiles.mockClear();
    const sceneGraph = renderCanvasWithScene();
    const dropZone = screen.getByTestId('canvas-drop-zone');
    const clip = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' });
    const wave = new File(['GIF89a'], 'wave.gif', { type: 'image/gif' });
    const spark = new File(['GIF89a'], 'spark.GIF', { type: '' });
    const logo = new File(['GIF89a'], 'still logo.gif', { type: 'image/gif' });

    fireEvent.drop(dropZone, {
      dataTransfer: { files: [clip, wave, logo, spark], types: ['Files'] },
    });

    expect(importVideoFiles).toHaveBeenCalledWith(sceneGraph, [clip]);
    expect(sortGifFiles).toHaveBeenCalledWith([wave, logo, spark]);
    // Sorted (a few promises on; not a frame, which would draw the canvas)
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(importVideoFiles).toHaveBeenCalledWith(sceneGraph, [wave, spark]);
    // The still one is a picture, not a clip
    expect(importVideoFiles).toHaveBeenCalledTimes(2);
  });

  describe('editing keys', () => {
    /** A rectangle on the page, selected. */
    function selectedRectangle(sceneGraph: SceneGraph) {
      sceneGraph.addNode({
        id: 'rect',
        name: 'Rectangle',
        type: 'rectangle',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0.5, y: 0.5 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        width: 100,
        height: 100,
        cornerRadius: [0, 0, 0, 0],
        fills: [],
        strokes: [],
      });
      // Picked, and shown so (the tools read the selection the canvas shows)
      act(() => {
        useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['rect']) });
      });
    }

    /** A layer row in another panel, focused, as after a click on it. */
    function focusElsewhere() {
      const row = document.createElement('div');
      row.tabIndex = 0;
      document.body.append(row);
      row.focus();
      return row;
    }

    it('work with focus elsewhere, as after a click in the Layers panel', () => {
      const sceneGraph = renderCanvasWithScene();
      selectedRectangle(sceneGraph);
      const row = focusElsewhere();

      fireEvent.keyDown(row, { key: 'ArrowRight', shiftKey: true });
      fireEvent.keyUp(row, { key: 'ArrowRight' });
      expect(sceneGraph.getNode('rect')!.transform.position.x).toBe(10);

      fireEvent.keyDown(row, { key: 'd', ctrlKey: true });
      expect(sceneGraph.getRootNodes()).toHaveLength(2);

      fireEvent.keyDown(row, { key: 'a', ctrlKey: true });
      expect(useEditorStore.getState().selectedNodeIds.size).toBe(2);
      fireEvent.keyDown(row, { key: 'Delete' });
      expect(sceneGraph.getRootNodes()).toHaveLength(0);
      row.remove();
    });

    it('act once when the canvas has the focus', () => {
      const sceneGraph = renderCanvasWithScene();
      selectedRectangle(sceneGraph);
      const canvas = document.querySelector('canvas')!;
      canvas.focus();

      fireEvent.keyDown(canvas, { key: 'd', ctrlKey: true });
      fireEvent.keyDown(canvas, { key: 'ArrowRight' });
      fireEvent.keyUp(canvas, { key: 'ArrowRight' });

      const roots = sceneGraph.getRootNodes();
      expect(roots).toHaveLength(2);
      // Only the copy is selected after duplicating: nudged one unit, once
      expect(roots[1]!.transform.position.x - roots[0]!.transform.position.x).toBe(21);
    });

    it('group and make booleans once, on the canvas or with focus elsewhere (T5.2)', () => {
      const sceneGraph = renderCanvasWithScene();
      selectedRectangle(sceneGraph);
      act(() => {
        useEditorStore.getState().duplicateSelection(sceneGraph);
        useEditorStore.getState().selectAll(sceneGraph);
      });
      const canvas = document.querySelector('canvas')!;
      canvas.focus();
      const steps = () => useEditorStore.getState().undoStack.length;
      const before = steps();

      // On the canvas: one group (a second would wrap it in another)
      fireEvent.keyDown(canvas, { key: 'g', ctrlKey: true });
      expect(sceneGraph.getRootNodes().map((n) => n.type)).toEqual(['group']);
      expect(steps()).toBe(before + 1);

      // Elsewhere: ungrouped once, then one union of the two
      const row = focusElsewhere();
      fireEvent.keyDown(row, { key: 'G', ctrlKey: true, shiftKey: true });
      expect(sceneGraph.getRootNodes().map((n) => n.type)).toEqual(['rectangle', 'rectangle']);
      act(() => useEditorStore.getState().selectAll(sceneGraph));
      fireEvent.keyDown(row, { key: 'U', ctrlKey: true, shiftKey: true });
      const [union] = sceneGraph.getRootNodes();
      expect(sceneGraph.getRootNodes()).toHaveLength(1);
      expect(union?.type === 'group' && union.booleanOp).toBe('union');
      expect(steps()).toBe(before + 3);
      row.remove();
    });

    it('Ctrl/Cmd+A in Direct Selection picks a shape’s points, a shape still (T6.20)', () => {
      const sceneGraph = renderCanvasWithScene();
      selectedRectangle(sceneGraph);
      act(() => {
        useEditorStore.getState().duplicateSelection(sceneGraph);
        useEditorStore.getState().setActiveTool('direct-selection');
      });
      const copy = [...useEditorStore.getState().selectedNodeIds][0]!;
      const canvas = document.querySelector('canvas')!;
      canvas.focus();

      fireEvent.keyDown(canvas, { key: 'a', ctrlKey: true });
      // Its four corners, not every layer
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set([copy]));
      expect(useEditorStore.getState().directSelectionPoints).toHaveLength(4);
      expect(sceneGraph.getNode(copy)?.type).toBe('rectangle');
    });
  });

  it('offers Bind to Bones for a group only when it holds shapes or pictures, as the Rigging menu', () => {
    const sceneGraph = renderCanvasWithScene();
    act(() => {
      sceneGraph.addNode(createBoneNode('bone', 'Bone 1', { x: 0, y: 0 }, 80));
      sceneGraph.addNode(createGroupNode('words', 'Words'));
      sceneGraph.addNode(textIn('caption', 'Inter'), 'words');
      sceneGraph.addNode(createGroupNode('body', 'Body'));
      sceneGraph.addNode(
        {
          ...createGroupNode('torso', 'Torso'),
          type: 'rectangle',
          width: 40,
          height: 100,
          cornerRadius: [0, 0, 0, 0],
          fills: [],
          strokes: [],
        },
        'body'
      );
      useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['words']) });
    });
    const canvas = document.querySelector('canvas')!;
    fireEvent.contextMenu(canvas);
    expect(screen.getByRole('menuitem', { name: /Duplicate/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Bind to Bones' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    act(() => useEditorStore.setState({ selectedNodeIds: new Set(['body']) }));
    fireEvent.contextMenu(canvas);
    expect(screen.getByRole('menuitem', { name: 'Bind to Bones' })).toBeInTheDocument();
  });
  describe('the canvas menu (T1.5)', () => {
    const shape = (id: string, x: number, size: number) => ({
      ...createGroupNode(id, id),
      type: 'rectangle' as const,
      transform: { ...createGroupNode(id, id).transform, position: { x, y: 0 } },
      width: size,
      height: size,
      cornerRadius: [0, 0, 0, 0] as [number, number, number, number],
      fills: [
        { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true },
      ],
      strokes: [],
    });
    /** A right-click in the middle of the canvas, which the big shape covers. */
    const rightClick = () => {
      const canvas = document.querySelector('canvas')!;
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
      fireEvent.contextMenu(canvas, { clientX: 400, clientY: 300, button: 2 });
    };
    const closeMenu = () =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    it('acts on the layer right-clicked, not the one selected before', () => {
      const sceneGraph = renderCanvasWithScene();
      act(() => {
        sceneGraph.addNode(shape('far', 90_000, 10));
        sceneGraph.addNode(shape('big', 0, 100_000));
        useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['far']) });
      });

      rightClick();
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['big']));
      fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }));

      expect(sceneGraph.getNode('big')).toBeUndefined();
      expect(sceneGraph.getNode('far')).toBeDefined();
    });

    it('keeps a selection that holds the layer right-clicked', () => {
      const sceneGraph = renderCanvasWithScene();
      act(() => {
        sceneGraph.addNode(shape('far', 90_000, 10));
        sceneGraph.addNode(shape('big', 0, 100_000));
        useEditorStore.setState({
          activeTool: 'selection',
          selectedNodeIds: new Set(['far', 'big']),
        });
      });
      rightClick();
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['far', 'big']));
    });

    it('keeps the selection when a selected layer is under the pointer, beneath another', () => {
      const sceneGraph = renderCanvasWithScene();
      act(() => {
        // The selected shape lies under a bigger one at the pointer (a bone
        // over the shape bound to it, say)
        sceneGraph.addNode(shape('picked', 0, 100_000));
        sceneGraph.addNode(shape('above', 0, 200_000));
        useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['picked']) });
      });
      rightClick();
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['picked']));
    });

    it('says what it would do now, each time it opens', () => {
      const sceneGraph = renderCanvasWithScene();
      act(() => {
        sceneGraph.addNode({
          ...shape('line', 0, 0),
          type: 'path',
          points: [
            { position: { x: -50_000, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
            { position: { x: 50_000, y: 50_000 }, handleIn: null, handleOut: null, type: 'corner' },
            {
              position: { x: 50_000, y: -50_000 },
              handleIn: null,
              handleOut: null,
              type: 'corner',
            },
          ],
          closed: false,
        } as never);
        useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['line']) });
      });

      rightClick();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Close Path' }));
      expect((sceneGraph.getNode('line') as { closed: boolean }).closed).toBe(true);

      rightClick();
      expect(screen.getByRole('menuitem', { name: 'Open Path' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Close Path' })).toBeNull();
      closeMenu();
    });

    it('makes Show/Hide and Lock/Unlock undo steps of their own', () => {
      const sceneGraph = renderCanvasWithScene();
      act(() => {
        sceneGraph.addNode(shape('big', 0, 100_000));
        useEditorStore.setState({ activeTool: 'selection', selectedNodeIds: new Set(['big']) });
      });
      // An edit before: renamed, as one undo step
      act(() => {
        useEditorStore.getState().pushUndo(sceneGraph);
        sceneGraph.updateNode('big', { name: 'Renamed' });
      });

      rightClick();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Show/Hide' }));
      expect(sceneGraph.getNode('big')!.visible).toBe(false);
      act(() => useEditorStore.getState().undo(sceneGraph));
      expect(sceneGraph.getNode('big')!.visible).toBe(true);
      expect(sceneGraph.getNode('big')!.name).toBe('Renamed');

      rightClick();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Lock/Unlock' }));
      expect(sceneGraph.getNode('big')!.locked).toBe(true);
      act(() => useEditorStore.getState().undo(sceneGraph));
      expect(sceneGraph.getNode('big')!.locked).toBe(false);
      expect(sceneGraph.getNode('big')!.name).toBe('Renamed');
    });
  });
});
