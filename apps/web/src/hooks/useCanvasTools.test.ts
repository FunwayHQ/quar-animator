/**
 * Tests for useCanvasTools hook
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useCanvasTools } from './useCanvasTools';
import { useEditorStore, DEFAULT_FILL, DEFAULT_STROKE } from '../stores/editorStore';
import { Camera, SceneGraph } from '@quar/core';
import { createKeyframe, createTimeline, createTrack } from '@quar/animation';
import { toast } from '../components/common/Toast';
import { videoLayer } from '../test/videoLayer';
import { canvasToolBusy, undoEdit } from '../services/canvasTool';
import type React from 'react';
import type { Node } from '@quar/types';

// ============================================================================
// Test Helpers
// ============================================================================

function resetStore() {
  useEditorStore.setState({
    activeTool: 'selection',
    selectedNodeIds: new Set<string>(),
    defaultFill: DEFAULT_FILL,
    defaultStroke: DEFAULT_STROKE,
    gestureActive: false,
  });
}

function createMockPointerEvent(overrides: Partial<React.PointerEvent> = {}): React.PointerEvent {
  return {
    button: 0,
    buttons: 1,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    pressure: 0.5,
    timeStamp: Date.now(),
    ...overrides,
  } as React.PointerEvent;
}

function createMockKeyboardEvent(
  key: string,
  overrides: Partial<React.KeyboardEvent> = {}
): React.KeyboardEvent {
  return {
    key,
    code: key,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    nativeEvent: new KeyboardEvent('keydown', { key }),
    ...overrides,
  } as React.KeyboardEvent;
}

// ============================================================================
// Tests
// ============================================================================

describe('useCanvasTools', () => {
  let camera: Camera;
  let sceneGraph: SceneGraph;

  beforeEach(() => {
    resetStore();
    camera = new Camera();
    camera.setViewport(800, 600);
    sceneGraph = new SceneGraph();
  });

  // ==========================================================================
  // Initialization
  // ==========================================================================

  describe('initialization', () => {
    it('should initialize with null toolManager when camera is null', () => {
      const { result } = renderHook(() => useCanvasTools({ camera: null, sceneGraph }));

      expect(result.current.toolManagerRef.current).toBeNull();
    });

    it('should initialize toolManager when camera is provided', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(result.current.toolManagerRef.current).not.toBeNull();
    });

    it('should initialize sceneGraph', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(result.current.sceneGraphRef.current).toBeDefined();
    });

    it('should return default cursor', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(result.current.overlay.get().cursor).toBe('default');
    });

    it('should have null previewNode initially', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(result.current.overlay.get().preview).toBeNull();
    });
  });

  // ==========================================================================
  // Tool Synchronization
  // ==========================================================================

  describe('tool synchronization', () => {
    it('should sync active tool from store', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('rectangle');
      });

      expect(result.current.toolManagerRef.current?.getActiveToolType()).toBe('rectangle');
    });

    it('should update cursor when tool changes', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('rectangle');
      });

      expect(result.current.overlay.get().cursor).toBe('crosshair');
    });

    it('should sync pen tool', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('pen');
      });

      expect(result.current.toolManagerRef.current?.getActiveToolType()).toBe('pen');
    });
  });

  // ==========================================================================
  // Pointer Events
  // ==========================================================================

  describe('pointer events', () => {
    it('should handle pointer down', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        result.current.handlePointerDown(
          { x: 100, y: 100 },
          { x: 50, y: 50 },
          createMockPointerEvent()
        );
      });

      // The tool has the press (a box select begins); the canvas's gesture,
      // not this hook, says a press is held (gestureActive, T2.3)
      expect(result.current.toolManagerRef.current?.isBusy()).toBe(true);
    });

    it('should handle pointer up', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        result.current.handlePointerDown(
          { x: 100, y: 100 },
          { x: 50, y: 50 },
          createMockPointerEvent()
        );
      });

      act(() => {
        result.current.handlePointerUp(
          { x: 200, y: 200 },
          { x: 100, y: 100 },
          createMockPointerEvent()
        );
      });

      expect(result.current.toolManagerRef.current?.isBusy()).toBe(false);
    });

    it('should handle pointer move without error', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(() => {
        act(() => {
          result.current.handlePointerMove(
            { x: 150, y: 150 },
            { x: 75, y: 75 },
            createMockPointerEvent()
          );
        });
      }).not.toThrow();
    });

    it('should create preview node when drawing rectangle', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('rectangle');
      });

      act(() => {
        result.current.handlePointerDown(
          { x: 100, y: 100 },
          { x: 0, y: 0 },
          createMockPointerEvent()
        );
      });

      act(() => {
        result.current.handlePointerMove(
          { x: 200, y: 200 },
          { x: 100, y: 100 },
          createMockPointerEvent()
        );
      });

      expect(result.current.overlay.get().preview).not.toBeNull();
      expect(result.current.overlay.get().preview?.type).toBe('rectangle');
    });

    it('should clear preview node on pointer up', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('rectangle');
      });

      act(() => {
        result.current.handlePointerDown(
          { x: 100, y: 100 },
          { x: 0, y: 0 },
          createMockPointerEvent()
        );
      });

      act(() => {
        result.current.handlePointerMove(
          { x: 200, y: 200 },
          { x: 100, y: 100 },
          createMockPointerEvent()
        );
      });

      act(() => {
        result.current.handlePointerUp(
          { x: 200, y: 200 },
          { x: 100, y: 100 },
          createMockPointerEvent()
        );
      });

      expect(result.current.overlay.get().preview).toBeNull();
    });
  });

  // ==========================================================================
  // Keyboard Events
  // ==========================================================================

  describe('keyboard events', () => {
    it('should handle key down without error', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(() => {
        act(() => {
          result.current.handleKeyDown(createMockKeyboardEvent('Delete'));
        });
      }).not.toThrow();
    });

    it('should handle key up without error', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      expect(() => {
        act(() => {
          result.current.handleKeyUp(createMockKeyboardEvent('Shift'));
        });
      }).not.toThrow();
    });
  });

  // ==========================================================================
  // Cleanup
  // ==========================================================================

  describe('cleanup', () => {
    it('should dispose toolManager on unmount', () => {
      const { result, unmount } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      const manager = result.current.toolManagerRef.current;
      const disposeSpy = vi.spyOn(manager!, 'dispose');

      unmount();

      expect(disposeSpy).toHaveBeenCalled();
    });

    it('should set toolManagerRef to null on unmount', () => {
      const { result, unmount } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      unmount();

      // After unmount, the ref should be cleaned up
      // Note: In practice, the ref may still hold the value but the manager is disposed
      expect(result.current.toolManagerRef.current).toBeNull();
    });
  });

  // ==========================================================================
  // No Camera
  // ==========================================================================

  describe('no camera', () => {
    it('should not throw when handling events without camera', () => {
      const { result } = renderHook(() => useCanvasTools({ camera: null, sceneGraph }));

      expect(() => {
        act(() => {
          result.current.handlePointerDown(
            { x: 100, y: 100 },
            { x: 50, y: 50 },
            createMockPointerEvent()
          );
        });
      }).not.toThrow();
    });

    it('should not throw on key events without camera', () => {
      const { result } = renderHook(() => useCanvasTools({ camera: null, sceneGraph }));

      expect(() => {
        act(() => {
          result.current.handleKeyDown(createMockKeyboardEvent('r'));
        });
      }).not.toThrow();
    });
  });

  // ==========================================================================
  // SceneGraph Access
  // ==========================================================================

  describe('sceneGraph access', () => {
    it('should allow adding nodes to sceneGraph', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setActiveTool('rectangle');
      });

      // Draw a rectangle
      act(() => {
        result.current.handlePointerDown(
          { x: 100, y: 100 },
          { x: 0, y: 0 },
          createMockPointerEvent()
        );
      });

      act(() => {
        result.current.handlePointerUp(
          { x: 200, y: 200 },
          { x: 100, y: 100 },
          createMockPointerEvent()
        );
      });

      // Check that a node was added
      expect(result.current.sceneGraphRef.current.getNodeCount()).toBe(1);
    });
  });

  describe('resizing a symbol instance', () => {
    it('keys its scale when auto-keyframe is on', () => {
      useEditorStore.setState({
        symbols: [
          {
            id: 'sym',
            name: 'Square',
            sceneGraphJSON: {
              nodes: [
                {
                  id: 'square',
                  name: 'square',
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
                },
              ],
              rootNodeIds: ['square'],
            },
          },
        ],
        autoKeyframe: true,
        currentFrame: 0,
        selectedNodeIds: new Set(['inst']),
      });
      sceneGraph.addNode({
        id: 'inst',
        name: 'Square 1',
        type: 'symbol-instance',
        parent: null,
        children: [],
        transform: {
          position: { x: 200, y: 100 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0.5, y: 0.5 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        symbolId: 'sym',
        overrides: [],
      });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // Drag the (250, 150) corner of its 150..250 x 50..150 box out by 50
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(250, 150), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(300, 200), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(300, 200), createMockPointerEvent()));

      const { timeline } = useEditorStore.getState();
      const scaleX = timeline?.tracks.find(
        (t) => t.nodeId === 'inst' && t.property === 'transform.scale.x'
      );
      expect(scaleX?.keyframes[0]?.value).toBeCloseTo(1.5, 5);
      useEditorStore.setState({ symbols: [], autoKeyframe: false });
    });
  });

  describe('rotating a group', () => {
    it('keys its rotation and, as it turns about its content, its position', () => {
      useEditorStore.setState({
        autoKeyframe: true,
        currentFrame: 0,
        timeline: createTimeline(),
        selectedNodeIds: new Set(['g']),
      });
      // A group as Ctrl+G makes it (origin at the page corner) round a
      // 40×40 square at (200, 100)
      sceneGraph.addNode({
        id: 'g',
        name: 'Group',
        type: 'group',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
      });
      sceneGraph.addNode(
        {
          id: 'sq',
          name: 'Square',
          type: 'rectangle',
          parent: null,
          children: [],
          transform: {
            position: { x: 200, y: 100 },
            rotation: 0,
            scale: { x: 1, y: 1 },
            anchor: { x: 0.5, y: 0.5 },
            skew: { x: 0, y: 0 },
          },
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          width: 40,
          height: 40,
          cornerRadius: [0, 0, 0, 0],
          fills: [],
          strokes: [],
        },
        'g'
      );
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // Press just outside the box's top-left corner (180, 120), then go a
      // quarter turn round its middle (200, 100)
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(170, 130), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(170, 70), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(170, 70), createMockPointerEvent()));

      // The square stays where it was, and the group's turn and shift are keyed
      const square = sceneGraph.getWorldPosition('sq');
      expect(square.x).toBeCloseTo(200, 6);
      expect(square.y).toBeCloseTo(100, 6);
      const { timeline } = useEditorStore.getState();
      const keyed = (property: string) =>
        timeline?.tracks.find((t) => t.nodeId === 'g' && t.property === property)?.keyframes[0]
          ?.value as number | undefined;
      expect(keyed('transform.rotation')).toBeCloseTo(90, 6);
      expect(keyed('transform.position.x')).toBeCloseTo(300, 6);
      expect(keyed('transform.position.y')).toBeCloseTo(-100, 6);
      useEditorStore.setState({ autoKeyframe: false });
    });
  });

  describe('resizing an artboard by a side', () => {
    it('keeps an animated layer on it where it plays, in one undo step', () => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
      useEditorStore.setState({ selectedNodeIds: new Set(['board']), currentFrame: 0 });
      sceneGraph.addNode({
        id: 'board',
        name: 'Board',
        type: 'artboard',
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
        width: 200,
        height: 100,
        fills: [],
        clipContent: true,
      });
      sceneGraph.addNode(
        {
          id: 'ball',
          name: 'Ball',
          type: 'ellipse',
          parent: null,
          children: [],
          transform: {
            position: { x: 60, y: 20 },
            rotation: 0,
            scale: { x: 1, y: 1 },
            anchor: { x: 0.5, y: 0.5 },
            skew: { x: 0, y: 0 },
          },
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          radiusX: 10,
          radiusY: 10,
          fills: [],
          strokes: [],
        },
        'board'
      );
      // The ball slides from x 60 to 90 on the board
      const timeline = createTimeline();
      const x = createTrack<number>('ball', 'transform.position.x');
      x.keyframes = [createKeyframe(0, 60), createKeyframe(10, 90)];
      timeline.tracks = [x];
      useEditorStore.setState({ timeline });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // The board's right side, from x 100 out to 200: its middle moves 50 right
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(100, 0), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(200, 0), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(200, 0), createMockPointerEvent()));

      // The ball is where it was, and slides along the same stretch of page
      expect(sceneGraph.getWorldPosition('ball').x).toBeCloseTo(60, 6);
      const keyed = () =>
        useEditorStore
          .getState()
          .timeline.tracks.find((t) => t.nodeId === 'ball' && t.property === 'transform.position.x')
          ?.keyframes.map((kf) => kf.value as number);
      expect(keyed()).toEqual([10, 40]);

      // One undo puts the board, the ball and its keyframes back
      act(() => useEditorStore.getState().undo(sceneGraph));
      expect((sceneGraph.getNode('board') as { width: number }).width).toBe(200);
      expect(sceneGraph.getNode('ball')!.transform.position.x).toBe(60);
      expect(keyed()).toEqual([60, 90]);
    });
  });

  describe('resizing a video layer', () => {
    it('keys its size, as a picture’s, when auto-keyframe is on', () => {
      useEditorStore.setState({
        autoKeyframe: true,
        currentFrame: 0,
        timeline: createTimeline(),
        selectedNodeIds: new Set(['video']),
      });
      sceneGraph.addNode(videoLayer('video', 'film', {}, { width: 100, height: 100 }));
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // Drag the (100, 100) corner of its 0..100 box out by 50
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(100, 100), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(150, 150), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(150, 150), createMockPointerEvent()));

      const { timeline } = useEditorStore.getState();
      const keyed = (property: string) =>
        timeline?.tracks.find((t) => t.nodeId === 'video' && t.property === property)?.keyframes[0]
          ?.value;
      expect(keyed('width')).toBe(150);
      expect(keyed('height')).toBe(150);
      useEditorStore.setState({ autoKeyframe: false });
    });
  });

  describe('erasing an animated shape', () => {
    it('keeps its animation, but not its size keyframes, and the piece cut off gets it too', () => {
      sceneGraph.addNode({
        id: 'card',
        name: 'Card',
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
        width: 200,
        height: 100,
        cornerRadius: [0, 0, 0, 0],
        fills: [],
        strokes: [],
      });
      useEditorStore.setState({
        activeTool: 'eraser',
        eraserMode: 'stroke',
        eraserSize: 10,
        timeline: {
          ...createTimeline(),
          tracks: [
            createTrack('card', 'transform.position.x', [createKeyframe(0, 0)]),
            createTrack('card', 'width', [createKeyframe(0, 200)]),
          ],
        },
      });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // Across it, left of its middle
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(-40, -100), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(-40, 100), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(-40, 100), createMockPointerEvent()));

      const [kept, copy] = sceneGraph.getRootNodes();
      expect(kept!.id).toBe('card');
      expect(kept!.type).toBe('path');
      const tracksOf = (id: string) =>
        useEditorStore
          .getState()
          .timeline.tracks.filter((track) => track.nodeId === id)
          .map((track) => track.property);
      expect(tracksOf('card')).toEqual(['transform.position.x']);
      expect(tracksOf(copy!.id)).toEqual(['transform.position.x']);
      useEditorStore.setState({ activeTool: 'selection', timeline: createTimeline() });
    });

    it('deleting points: their keyframes go, and the others stay on their points', () => {
      const corner = (x: number) => ({
        position: { x, y: 0 },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      sceneGraph.addNode({
        id: 'line',
        name: 'Line',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [corner(0), corner(100), corner(200)],
        closed: false,
        fills: [],
        strokes: [],
      });
      useEditorStore.setState({
        activeTool: 'eraser',
        eraserMode: 'point',
        eraserSize: 10,
        timeline: {
          ...createTimeline(),
          tracks: [
            createTrack('line', 'points.1.position', [createKeyframe(0, { x: 100, y: 0 })]),
            createTrack('line', 'points.2.position', [createKeyframe(0, { x: 200, y: 40 })]),
          ],
        },
      });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      // A click on the middle point
      const at = [camera.worldToScreen({ x: 100, y: 0 }), { x: 100, y: 0 }] as const;
      act(() => result.current.handlePointerDown(...at, createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at, createMockPointerEvent()));

      const line = sceneGraph.getNode('line') as { points: Array<{ position: { x: number } }> };
      expect(line.points.map((p) => p.position.x)).toEqual([0, 200]);
      // The last point's keyframe is now the second point's
      expect(
        useEditorStore
          .getState()
          .timeline.tracks.filter((track) => track.nodeId === 'line')
          .map((track) => track.property)
      ).toEqual(['points.1.position']);
      useEditorStore.setState({
        activeTool: 'selection',
        eraserMode: 'stroke',
        timeline: createTimeline(),
      });
    });
  });

  describe('weight paint', () => {
    function boundRect(id: string, boneIds: string[]) {
      sceneGraph.addNode({
        id,
        name: id,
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
        width: 10,
        height: 10,
        cornerRadius: [0, 0, 0, 0],
        fills: [],
        strokes: [],
        skinData: {
          vertices: [],
          inverseBindMatrices: Object.fromEntries(boneIds.map((b) => [b, [1, 0, 0, 1, 0, 0]])),
          meshBindMatrix: [1, 0, 0, 1, 0, 0],
          vertexCount: 0,
        },
      } as never);
    }
    const paintTool = (result: { current: ReturnType<typeof useCanvasTools> }) =>
      result.current.toolManagerRef.current!.getActiveTool() as unknown as {
        getActiveBoneId(): string | null;
        getBrushRadius(): number;
        getBrushStrength(): number;
        getPaintMode(): string;
      };

    it('paints with the bone, brush and mode chosen in the panel', () => {
      boundRect('arm', ['upper', 'lower']);
      useEditorStore.setState({ selectedNodeIds: new Set(['arm']) });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setWeightPaintBoneId('lower');
        useEditorStore.getState().setActiveTool('weight-paint');
      });
      expect(paintTool(result).getActiveBoneId()).toBe('lower');

      act(() => {
        useEditorStore.getState().setWeightPaintBoneId('upper');
        useEditorStore.getState().setWeightPaintBrushSize(80);
        useEditorStore.getState().setWeightPaintBrushStrength(0.6);
        useEditorStore.getState().setWeightPaintMode('subtract');
      });
      const tool = paintTool(result);
      expect(tool.getActiveBoneId()).toBe('upper');
      expect(tool.getBrushRadius()).toBe(80);
      expect(tool.getBrushStrength()).toBeCloseTo(0.6);
      expect(tool.getPaintMode()).toBe('subtract');

      // The brush keys show in the panel
      act(() => result.current.handleKeyDown(createMockKeyboardEvent(']')));
      expect(useEditorStore.getState().weightPaintBrushSize).toBe(85);
    });

    it('goes back to selection, and says why, with nothing bound selected', () => {
      const info = vi.spyOn(toast, 'info');
      renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('weight-paint'));
      expect(useEditorStore.getState().activeTool).toBe('selection');
      expect(info).toHaveBeenCalledWith(expect.stringContaining('Select a layer bound to bones'));
      info.mockRestore();
    });
  });

  describe('brush and eraser settings', () => {
    const optionsOf = (result: { current: ReturnType<typeof useCanvasTools> }, tool: string) =>
      (
        result.current.toolManagerRef.current!.getTool(tool as never) as unknown as {
          getOptions(): Record<string, unknown>;
        }
      ).getOptions();

    beforeEach(() => {
      useEditorStore.setState({
        brushSize: 5,
        brushSmoothing: 50,
        eraserSize: 10,
        eraserMode: 'stroke',
      });
    });

    it('draws with the Brush size and smoothing set in the panel', () => {
      useEditorStore.setState({ brushSize: 24 });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      expect(optionsOf(result, 'brush')).toMatchObject({ size: 24, smoothing: 50 });

      act(() => {
        useEditorStore.getState().setBrushSize(40);
        useEditorStore.getState().setBrushSmoothing(85);
      });
      expect(optionsOf(result, 'brush')).toMatchObject({ size: 40, smoothing: 85 });
    });

    it('erases with the Eraser size and mode set in the panel', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));

      act(() => {
        useEditorStore.getState().setEraserSize(30);
        useEditorStore.getState().setEraserMode('point');
      });
      expect(optionsOf(result, 'eraser')).toMatchObject({ size: 30, mode: 'point' });
    });

    it('shows in the panel the size [ and ] give the Eraser', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('eraser'));

      act(() => result.current.handleKeyDown(createMockKeyboardEvent(']')));
      expect(useEditorStore.getState().eraserSize).toBe(15);
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('[')));
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('[')));
      expect(useEditorStore.getState().eraserSize).toBe(5);
      expect(optionsOf(result, 'eraser')).toMatchObject({ size: 5 });
    });
  });

  describe('a Smart Bone recording', () => {
    it('finishes, keeping its work, when another tool is picked', async () => {
      const { createBoneNode } = await import('@quar/rigging');
      sceneGraph.addNode(createBoneNode('arm', 'Arm', { x: 0, y: 0 }, 100));
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      const store = useEditorStore.getState();
      store.createSmartBoneAction(sceneGraph, 'arm');
      const actionId = useEditorStore.getState().smartBoneActions.at(-1)!.id;
      store.addMorphTarget(sceneGraph, actionId, 45);
      const targetId = useEditorStore.getState().smartBoneActions.at(-1)!.targets[0]!.id;

      act(() => useEditorStore.getState().startSmartBoneRecording(actionId, targetId, sceneGraph));
      expect(sceneGraph.getNode('arm')!.transform.rotation).toBe(45);
      const magnet = result.current.toolManagerRef.current!.getTool('point-magnet') as unknown as {
        setWorkingOffsets(offsets: Map<string, unknown[]>): void;
      };
      magnet.setWorkingOffsets(new Map([['mesh', [{ vertexIndex: 0, dx: 4, dy: 0 }]]]));

      act(() => useEditorStore.getState().setActiveTool('selection'));
      const state = useEditorStore.getState();
      expect(state.smartBoneRecordingActionId).toBeNull();
      expect(state.activeTool).toBe('selection');
      expect(sceneGraph.getNode('arm')!.transform.rotation).toBe(0);
      expect(state.smartBoneActions.at(-1)!.targets[0]!.offsets).toEqual({
        mesh: [{ vertexIndex: 0, dx: 4, dy: 0 }],
      });
    });
  });
  describe('picked points (T1.6)', () => {
    const square = (id: string, x: number) => {
      const transform = {
        position: { x, y: 0 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        anchor: { x: 0, y: 0 },
        skew: { x: 0, y: 0 },
      };
      const corner = (px: number, py: number) => ({
        position: { x: px, y: py },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      sceneGraph.addNode({
        id,
        name: id,
        type: 'path',
        parent: null,
        children: [],
        transform,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)],
        closed: true,
        fills: [],
        strokes: [],
      } as never);
    };
    const clickAt = (
      result: { current: ReturnType<typeof useCanvasTools> },
      world: { x: number; y: number }
    ) => {
      const screen = camera.worldToScreen(world);
      act(() => {
        result.current.handlePointerDown(screen, world, createMockPointerEvent());
        result.current.handlePointerUp(screen, world, createMockPointerEvent({ buttons: 0 }));
      });
    };

    it('are let go when another page or project replaces the graph', () => {
      square('a', 0);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['a']);
      });
      // Once the tool is on (switching to it lets go of points)
      act(() =>
        useEditorStore.getState().setDirectSelectionPoints([{ nodeId: 'a', pointIndex: 1 }])
      );
      expect(useEditorStore.getState().directSelectionPoints).toHaveLength(1);
      act(() => sceneGraph.fromJSON(sceneGraph.toJSON()));
      expect(useEditorStore.getState().directSelectionPoints).toEqual([]);
      const tool = result.current.toolManagerRef.current!.getActiveTool() as unknown as {
        getSelectedPoints(): unknown[];
      };
      expect(tool.getSelectedPoints()).toEqual([]);
    });

    it('keep the points a box picks on layers it selects', () => {
      square('a', 0);
      square('b', 500);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['a']);
      });
      // A box round the bottom points of both
      const from = { x: -50, y: -50 };
      const to = { x: 650, y: 50 };
      act(() => {
        result.current.handlePointerDown(
          camera.worldToScreen(from),
          from,
          createMockPointerEvent()
        );
        result.current.handlePointerMove(camera.worldToScreen(to), to, createMockPointerEvent());
        result.current.handlePointerUp(
          camera.worldToScreen(to),
          to,
          createMockPointerEvent({ buttons: 0 })
        );
      });
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['a', 'b']));
      expect(useEditorStore.getState().directSelectionPoints).toEqual([
        { nodeId: 'a', pointIndex: 0 },
        { nodeId: 'a', pointIndex: 1 },
        { nodeId: 'b', pointIndex: 0 },
        { nodeId: 'b', pointIndex: 1 },
      ]);
    });

    it('keep the point a click picked, and drop it when another layer is selected', () => {
      square('a', 0);
      square('b', 500);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['a', 'b']);
      });

      // a's first point is picked; a click on b's picks that instead, and
      // both stay selected, their points shown to pick from (T6.22)
      act(() =>
        useEditorStore.getState().setDirectSelectionPoints([{ nodeId: 'a', pointIndex: 0 }])
      );
      clickAt(result, { x: 500, y: 0 });
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['a', 'b']));
      expect(useEditorStore.getState().directSelectionPoints).toEqual([
        { nodeId: 'b', pointIndex: 0 },
      ]);

      // a is selected in the Layers panel: b's point goes, and Delete deletes nothing
      act(() => useEditorStore.getState().setSelection(['a']));
      expect(useEditorStore.getState().directSelectionPoints).toEqual([]);
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('Delete')));
      expect((sceneGraph.getNode('a') as { points: unknown[] }).points).toHaveLength(4);
      expect((sceneGraph.getNode('b') as { points: unknown[] }).points).toHaveLength(4);
    });

    it('are the store’s alone: undo and redo leave none picked to act on (T3.5)', () => {
      square('a', 0);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['a']);
      });
      const tool = () =>
        result.current.toolManagerRef.current!.getActiveTool() as unknown as {
          getSelectedPoints(): unknown[];
        };

      // a's second point, picked and dragged: an undo step
      const from = { x: 100, y: 0 };
      const to = { x: 140, y: 20 };
      act(() => {
        result.current.handlePointerDown(
          camera.worldToScreen(from),
          from,
          createMockPointerEvent()
        );
        result.current.handlePointerMove(camera.worldToScreen(to), to, createMockPointerEvent());
        result.current.handlePointerUp(
          camera.worldToScreen(to),
          to,
          createMockPointerEvent({ buttons: 0 })
        );
      });
      expect(useEditorStore.getState().directSelectionPoints).toEqual([
        { nodeId: 'a', pointIndex: 1 },
      ]);

      for (const step of ['undo', 'redo'] as const) {
        act(() => useEditorStore.getState()[step](sceneGraph));
        expect(useEditorStore.getState().directSelectionPoints).toEqual([]);
        expect(tool().getSelectedPoints()).toEqual([]);
        act(() => result.current.handleKeyDown(createMockKeyboardEvent('Delete')));
        expect((sceneGraph.getNode('a') as { points: unknown[] }).points).toHaveLength(4);
      }
    });

    it('show the points a panel picks, and act on them (T3.5)', () => {
      square('a', 0);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['a']);
      });
      act(() =>
        useEditorStore.getState().setDirectSelectionPoints([{ nodeId: 'a', pointIndex: 3 }])
      );
      // (The points overlay reads them from the store: ToolOverlays.test.tsx)
      expect(result.current.overlay.get().pointsTool).toBe(true);
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('Delete')));
      expect((sceneGraph.getNode('a') as { points: unknown[] }).points).toHaveLength(3);
      expect(useEditorStore.getState().directSelectionPoints).toEqual([]);
    });
  });
  describe('a shape under Direct Selection (T6.20)', () => {
    it('shows its points as the path it would become, and stays a shape until they’re dragged', () => {
      sceneGraph.addNode({
        id: 'box',
        name: 'box',
        type: 'rectangle',
        parent: null,
        children: [],
        transform: {
          position: { x: 400, y: 300 },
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
        height: 60,
        cornerRadius: [10, 10, 10, 10],
        fills: [],
        strokes: [],
      } as never);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['box']);
      });
      const at = { x: 400, y: 300 };
      act(() =>
        result.current.handlePointerMove(camera.worldToScreen(at), at, createMockPointerEvent())
      );
      const shown = result.current.overlay.get().pointPaths;
      expect(shown.map((n) => n.id)).toEqual(['box']);
      // Rounded corners: two points each
      expect(shown[0]?.points).toHaveLength(8);
      expect(sceneGraph.getNode('box')?.type).toBe('rectangle');
      const steps = useEditorStore.getState().undoStack.length;

      // A drag of a point: a path, one undo step
      const corner = shown[0]!.points[0]!.position;
      const from = { x: 400 + corner.x, y: 300 + corner.y };
      const to = { x: from.x - 20, y: from.y };
      act(() =>
        result.current.handlePointerDown(camera.worldToScreen(from), from, createMockPointerEvent())
      );
      act(() =>
        result.current.handlePointerMove(
          camera.worldToScreen(to),
          to,
          createMockPointerEvent({ buttons: 1 })
        )
      );
      act(() =>
        result.current.handlePointerUp(camera.worldToScreen(to), to, createMockPointerEvent())
      );
      expect(sceneGraph.getNode('box')?.type).toBe('path');
      expect(useEditorStore.getState().undoStack).toHaveLength(steps + 1);
      expect([...useEditorStore.getState().selectedNodeIds]).toEqual(['box']);
    });
  });

  describe('Direct Selection lights what a press would take (T6.22)', () => {
    it('puts the point under the pointer in the overlay, the same while it stays', () => {
      sceneGraph.addNode({
        id: 'tri',
        name: 'tri',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [
          { position: { x: 0, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
          { position: { x: 100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
        ],
        closed: false,
        fills: [],
        strokes: [],
      } as never);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['tri']);
      });
      const move = (at: { x: number; y: number }) =>
        act(() =>
          result.current.handlePointerMove(camera.worldToScreen(at), at, createMockPointerEvent())
        );
      move({ x: 101, y: 1 });
      const first = result.current.overlay.get().pointsHover;
      expect(first).toEqual({ type: 'point', nodeId: 'tri', pointIndex: 1 });
      move({ x: 100, y: 2 });
      expect(result.current.overlay.get().pointsHover).toBe(first);
      move({ x: 300, y: 300 });
      expect(result.current.overlay.get().pointsHover).toBeNull();
    });
  });

  describe('Direct Selection hover (T4.3)', () => {
    it('draws nothing again for 20 moves over empty canvas', () => {
      sceneGraph.addNode({
        id: 'tri',
        name: 'tri',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [
          { position: { x: 0, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
          { position: { x: 100, y: 0 }, handleIn: null, handleOut: null, type: 'corner' },
          { position: { x: 50, y: 80 }, handleIn: null, handleOut: null, type: 'corner' },
        ],
        closed: true,
        fills: [],
        strokes: [],
      } as never);
      let renders = 0;
      const { result } = renderHook(() => {
        renders++;
        return useCanvasTools({ camera, sceneGraph });
      });
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['tri']);
      });
      // The overlay has the path to show
      const first = { x: 400, y: 300 };
      act(() =>
        result.current.handlePointerMove(
          camera.worldToScreen(first),
          first,
          createMockPointerEvent()
        )
      );
      expect(result.current.overlay.get().pointPaths.map((n) => n.id)).toEqual(['tri']);

      const before = renders;
      // Each move its own event, as a browser sends them
      for (let i = 1; i <= 20; i++) {
        const at = { x: 400 + i * 3, y: 300 - i * 2 };
        act(() =>
          result.current.handlePointerMove(camera.worldToScreen(at), at, createMockPointerEvent())
        );
      }
      expect(renders - before).toBe(0);
    });
  });

  describe('auto-key after a point drag (T4.2)', () => {
    it('keys 300 dragged points in one write of the timeline', () => {
      const smooth = (i: number) => ({
        position: { x: i * 10, y: (i % 2) * 40 },
        handleIn: { x: -3, y: 0 },
        handleOut: { x: 3, y: 0 },
        type: 'smooth' as const,
      });
      sceneGraph.addNode({
        id: 'long',
        name: 'long',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: Array.from({ length: 300 }, (_, i) => smooth(i)),
        closed: false,
        fills: [],
        strokes: [],
      } as never);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.setState({ autoKeyframe: true, currentFrame: 12 });
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['long']);
      });
      // Once the tool is on (switching to it lets go of points): all 300 picked
      act(() =>
        useEditorStore
          .getState()
          .setDirectSelectionPoints(
            Array.from({ length: 300 }, (_, i) => ({ nodeId: 'long', pointIndex: i }))
          )
      );

      const from = { x: 0, y: 0 };
      const to = { x: 5, y: 7 };
      act(() => {
        result.current.handlePointerDown(
          camera.worldToScreen(from),
          from,
          createMockPointerEvent()
        );
        result.current.handlePointerMove(camera.worldToScreen(to), to, createMockPointerEvent());
      });
      let writes = 0;
      const off = useEditorStore.subscribe((state, prev) => {
        if (state.timeline !== prev.timeline) writes++;
      });
      act(() =>
        result.current.handlePointerUp(
          camera.worldToScreen(to),
          to,
          createMockPointerEvent({ buttons: 0 })
        )
      );
      off();

      expect(writes).toBe(1);
      const tracks = useEditorStore.getState().timeline.tracks.filter((t) => t.nodeId === 'long');
      // Each point's position and both handles, x and y
      expect(tracks).toHaveLength(1800);
      const x299 = tracks.find((t) => t.property === 'points.299.position.x');
      // Keyed where the drag left it
      const moved = (sceneGraph.getNode('long') as { points: Array<{ position: { x: number } }> })
        .points[299]!.position.x;
      expect(moved).not.toBe(2990);
      expect(x299?.keyframes.map((k) => [k.time, k.value])).toEqual([[12, moved]]);
    });
  });

  describe('layers a tool removes whole (T1.7)', () => {
    const transform = (x: number) => ({
      position: { x, y: 0 },
      rotation: 0,
      scale: { x: 1, y: 1 },
      anchor: { x: 0, y: 0 },
      skew: { x: 0, y: 0 },
    });
    const base = (id: string, x: number) => ({
      id,
      name: id,
      parent: null,
      children: [],
      transform: transform(x),
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
      strokes: [],
    });
    /** Hand-made keyframes and a sequence step: animation the layer takes with it. */
    const animate = (id: string) => {
      const store = useEditorStore.getState();
      store.addKeyframeAtFrame(id, 'opacity', 0, 1);
      store.addKeyframeAtFrame(id, 'opacity', 10, 0.5);
      store.addSequenceSteps(sceneGraph, [id], 'fade-in', { duration: 20 });
    };
    const animationOf = (id: string) => ({
      tracks: useEditorStore.getState().timeline.tracks.filter((t) => t.nodeId === id).length,
      steps: useEditorStore.getState().animationSequence.steps.filter((s) => s.nodeId === id)
        .length,
    });

    beforeEach(() => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
    });

    it('a path Direct Selection leaves one point goes with its animation', () => {
      const corner = (x: number, y: number) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      sceneGraph.addNode({
        ...base('p', 0),
        type: 'path',
        points: [corner(0, 0), corner(100, 0), corner(100, 100)],
        closed: false,
      } as never);
      animate('p');
      expect(animationOf('p').tracks).toBeGreaterThan(0);
      expect(animationOf('p').steps).toBe(1);

      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('direct-selection');
        useEditorStore.getState().setSelection(['p']);
      });
      act(() =>
        useEditorStore.getState().setDirectSelectionPoints([
          { nodeId: 'p', pointIndex: 0 },
          { nodeId: 'p', pointIndex: 1 },
        ])
      );
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('Delete')));

      expect(sceneGraph.getNode('p')).toBeUndefined();
      expect(animationOf('p')).toEqual({ tracks: 0, steps: 0 });
      expect(useEditorStore.getState().selectedNodeIds.size).toBe(0);

      // One undo brings it back, animation and all
      act(() => useEditorStore.getState().undo(sceneGraph));
      expect(sceneGraph.getNode('p')).toBeDefined();
      expect(animationOf('p').steps).toBe(1);
    });

    it('a shape the Eraser takes whole goes with its animation; the rest stays selected', () => {
      sceneGraph.addNode({
        ...base('r', 0),
        type: 'rectangle',
        width: 4,
        height: 4,
        cornerRadius: [0, 0, 0, 0],
      } as never);
      sceneGraph.addNode({
        ...base('keep', 500),
        type: 'rectangle',
        width: 40,
        height: 40,
        cornerRadius: [0, 0, 0, 0],
      } as never);
      animate('r');

      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('eraser');
        useEditorStore.getState().setEraserMode('stroke');
        useEditorStore.getState().setEraserSize(50);
        useEditorStore.getState().setSelection(['r', 'keep']);
      });
      const at = { x: 0, y: 0 };
      act(() => {
        result.current.handlePointerDown(camera.worldToScreen(at), at, createMockPointerEvent());
        result.current.handlePointerUp(
          camera.worldToScreen(at),
          at,
          createMockPointerEvent({ buttons: 0 })
        );
      });

      expect(sceneGraph.getNode('r')).toBeUndefined();
      expect(animationOf('r')).toEqual({ tracks: 0, steps: 0 });
      expect(useEditorStore.getState().selectedNodeIds).toEqual(new Set(['keep']));
    });
  });
  describe('point-mode erasing a closed path (T1.8c)', () => {
    beforeEach(() => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
    });

    it('opens it where the point was, its keyframes following their points', () => {
      const corner = (x: number, y: number) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      sceneGraph.addNode({
        id: 'sq',
        name: 'sq',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)],
        closed: true,
        fills: [],
        strokes: [],
      } as never);
      // D's x is keyed; so is the whole Shape
      const store = useEditorStore.getState();
      store.addKeyframeAtFrame('sq', 'points.3.position.x', 0, 0);
      store.addKeyframeAtFrame('sq', 'points.3.position.x', 10, -20);

      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('eraser');
        useEditorStore.getState().setEraserMode('point');
        useEditorStore.getState().setEraserSize(10);
      });
      const at = { x: 100, y: 100 };
      act(() => {
        result.current.handlePointerDown(camera.worldToScreen(at), at, createMockPointerEvent());
        result.current.handlePointerUp(
          camera.worldToScreen(at),
          at,
          createMockPointerEvent({ buttons: 0 })
        );
      });

      const node = sceneGraph.getNode('sq') as {
        points: { position: { x: number; y: number } }[];
        closed: boolean;
      };
      expect(node.closed).toBe(false);
      expect(node.points.map((p) => [p.position.x, p.position.y])).toEqual([
        [0, 100],
        [0, 0],
        [100, 0],
      ]);
      // D is the first point now, and its keyframes went with it
      const tracks = useEditorStore.getState().timeline.tracks.filter((t) => t.nodeId === 'sq');
      expect(tracks.map((t) => t.property)).toEqual(['points.0.position.x']);
      expect(tracks[0]!.keyframes.map((k) => k.value)).toEqual([0, -20]);
    });
  });
  describe('creating text (T1.9)', () => {
    beforeEach(() => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
    });

    const clickWithText = (result: { current: ReturnType<typeof useCanvasTools> }) => {
      act(() => useEditorStore.getState().setActiveTool('text'));
      const at = { x: 10, y: 10 };
      act(() => {
        result.current.handlePointerDown(camera.worldToScreen(at), at, createMockPointerEvent());
        result.current.handlePointerUp(
          camera.worldToScreen(at),
          at,
          createMockPointerEvent({ buttons: 0 })
        );
      });
    };
    const textLayers = () => sceneGraph.getRootNodes().filter((n) => n.type === 'text');

    it('is one undo step: undone, no text layer is left', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      clickWithText(result);
      expect(textLayers()).toHaveLength(1);
      expect(useEditorStore.getState().editingTextNodeId).toBe(textLayers()[0]!.id);

      act(() => useEditorStore.getState().commitTextEdit(sceneGraph, 'Hello'));
      expect(useEditorStore.getState().undoStack).toHaveLength(1);
      act(() => useEditorStore.getState().undo(sceneGraph));
      expect(textLayers()).toHaveLength(0);
    });

    it('a click and nothing typed leaves nothing to undo', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      clickWithText(result);
      act(() => useEditorStore.getState().commitTextEdit(sceneGraph, ''));
      expect(textLayers()).toHaveLength(0);
      expect(useEditorStore.getState().undoStack).toHaveLength(0);
    });
  });
  describe('auto-key keys only what moved (T1.12)', () => {
    afterEach(() => useEditorStore.setState({ autoKeyframe: false }));

    it('a nudge keys the free layer, not a locked one beside it', () => {
      const square = (id: string, x: number, locked: boolean) =>
        ({
          id,
          name: id,
          type: 'rectangle',
          parent: null,
          children: [],
          transform: {
            position: { x, y: 0 },
            rotation: 0,
            scale: { x: 1, y: 1 },
            anchor: { x: 0.5, y: 0.5 },
            skew: { x: 0, y: 0 },
          },
          visible: true,
          locked,
          opacity: 1,
          blendMode: 'normal',
          width: 100,
          height: 100,
          cornerRadius: [0, 0, 0, 0],
          fills: [],
          strokes: [],
        }) as Node;
      sceneGraph.addNode(square('free', 0, false));
      sceneGraph.addNode(square('locked', 300, true));
      useEditorStore.setState({
        autoKeyframe: true,
        currentFrame: 0,
        selectedNodeIds: new Set(['free', 'locked']),
      });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => result.current.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' })));
      act(() => result.current.handleKeyUp(new KeyboardEvent('keyup', { key: 'ArrowRight' })));

      const keyed = new Set(useEditorStore.getState().timeline?.tracks.map((t) => t.nodeId));
      expect(keyed.has('free')).toBe(true);
      expect(keyed.has('locked')).toBe(false);
    });
  });
  describe('a warped picture resized (T1.14)', () => {
    afterEach(() => useEditorStore.setState({ autoKeyframe: false }));

    it('keys its corner warp with its size, auto-key on', () => {
      const zero = { x: 0, y: 0 };
      sceneGraph.addNode({
        id: 'pic',
        name: 'Picture',
        type: 'image',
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
        src: 'data:image/png;base64,test',
        width: 200,
        height: 200,
        naturalWidth: 200,
        naturalHeight: 200,
        cornerRadius: [0, 0, 0, 0],
        vertexOffsets: [zero, zero, zero, { x: -20, y: -10 }],
      } as Node);
      useEditorStore.setState({
        autoKeyframe: true,
        currentFrame: 0,
        selectedNodeIds: new Set(['pic']),
      });
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      const at = (x: number, y: number) => [camera.worldToScreen({ x, y }), { x, y }] as const;
      act(() => result.current.handlePointerDown(...at(100, 100), createMockPointerEvent()));
      act(() => result.current.handlePointerMove(...at(300, 300), createMockPointerEvent()));
      act(() => result.current.handlePointerUp(...at(300, 300), createMockPointerEvent()));

      const track = useEditorStore
        .getState()
        .timeline?.tracks.find((t) => t.nodeId === 'pic' && t.property === 'vertexOffsets.3.x');
      expect(track?.keyframes[0]?.value).toBeCloseTo(-40, 5);
    });
  });
  describe('the Pen closing a keyed path it draws on (T1.15)', () => {
    beforeEach(() => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
    });

    it('closes its Shape keyframes too', () => {
      const corner = (x: number, y: number) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      const points = [corner(0, 0), corner(100, 0), corner(50, 80)];
      sceneGraph.addNode({
        id: 'line',
        name: 'line',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points,
        closed: false,
        fills: [],
        strokes: [],
      } as never);
      useEditorStore.getState().addKeyframeAtFrame('line', 'points', 0, structuredClone(points));
      useEditorStore.getState().setSelection(['line']);

      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('pen'));
      // From its end (50, 80) back to its start: closed
      for (const at of [
        { x: 50, y: 80 },
        { x: 0, y: 0 },
      ]) {
        act(() => {
          result.current.handlePointerDown(camera.worldToScreen(at), at, createMockPointerEvent());
          result.current.handlePointerUp(
            camera.worldToScreen(at),
            at,
            createMockPointerEvent({ buttons: 0 })
          );
        });
      }

      expect((sceneGraph.getNode('line') as { closed: boolean }).closed).toBe(true);
      const shape = useEditorStore
        .getState()
        .timeline?.tracks.find((t) => t.nodeId === 'line' && t.property === 'points')?.keyframes[0]
        ?.value as { closed?: boolean } | undefined;
      expect(shape?.closed).toBe(true);
    });
  });

  describe('the tool lifecycle (T2.1)', () => {
    beforeEach(() => {
      useEditorStore.getState().resetProject();
      useEditorStore.getState().clearHistory();
    });
    const down = (
      result: { current: ReturnType<typeof useCanvasTools> },
      at: { x: number; y: number }
    ) =>
      act(() =>
        result.current.handlePointerDown(camera.worldToScreen(at), at, createMockPointerEvent())
      );
    const move = (
      result: { current: ReturnType<typeof useCanvasTools> },
      at: { x: number; y: number }
    ) =>
      act(() =>
        result.current.handlePointerMove(camera.worldToScreen(at), at, createMockPointerEvent())
      );
    const up = (
      result: { current: ReturnType<typeof useCanvasTools> },
      at: { x: number; y: number }
    ) =>
      act(() =>
        result.current.handlePointerUp(
          camera.worldToScreen(at),
          at,
          createMockPointerEvent({ buttons: 0 })
        )
      );
    const escape = (result: { current: ReturnType<typeof useCanvasTools> }) =>
      act(() => result.current.handleKeyDown(createMockKeyboardEvent('Escape')));

    it('drops the preview at once on Escape, not at the next pointer move', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('rectangle'));
      down(result, { x: 0, y: 0 });
      move(result, { x: 80, y: -60 });
      expect(result.current.overlay.get().preview).not.toBeNull();

      escape(result);

      expect(result.current.overlay.get().preview).toBeNull();
    });

    it('says the tool is busy while a drag is live, for keys handled elsewhere', () => {
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('brush'));
      expect(canvasToolBusy()).toBe(false);
      down(result, { x: 0, y: 0 });
      expect(canvasToolBusy()).toBe(true);
      up(result, { x: 0, y: 0 });
      expect(canvasToolBusy()).toBe(false);
    });

    it('takes back the Pen’s last point on undo, leaving the last edit be', () => {
      sceneGraph.addNode({ ...videoLayer('kept'), name: 'kept' } as Node);
      useEditorStore.getState().pushUndo(sceneGraph);
      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => useEditorStore.getState().setActiveTool('pen'));
      for (const at of [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 50 },
      ]) {
        down(result, at);
        up(result, at);
      }
      const steps = useEditorStore.getState().undoStack.length;

      act(() => undoEdit(sceneGraph));

      const preview = result.current.overlay.get().preview as { points: unknown[] } | null;
      expect(preview?.points).toHaveLength(2);
      expect(useEditorStore.getState().undoStack).toHaveLength(steps);
      expect(sceneGraph.getNode('kept')).toBeDefined();
    });

    it('puts erased points back on Escape, with their keyframes, and leaves no undo step', () => {
      const corner = (x: number, y: number) => ({
        position: { x, y },
        handleIn: null,
        handleOut: null,
        type: 'corner' as const,
      });
      sceneGraph.addNode({
        id: 'sq',
        name: 'sq',
        type: 'path',
        parent: null,
        children: [],
        transform: {
          position: { x: 0, y: 0 },
          rotation: 0,
          scale: { x: 1, y: 1 },
          anchor: { x: 0, y: 0 },
          skew: { x: 0, y: 0 },
        },
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        points: [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)],
        closed: true,
        fills: [],
        strokes: [],
      } as never);
      const store = useEditorStore.getState();
      store.addKeyframeAtFrame('sq', 'points.3.position.x', 0, 0);
      store.addKeyframeAtFrame('sq', 'points.3.position.x', 10, -20);
      const scene = JSON.stringify(sceneGraph.getNode('sq'));
      const tracks = JSON.stringify(useEditorStore.getState().timeline.tracks);
      const steps = useEditorStore.getState().undoStack.length;

      const { result } = renderHook(() => useCanvasTools({ camera, sceneGraph }));
      act(() => {
        useEditorStore.getState().setActiveTool('eraser');
        useEditorStore.getState().setEraserMode('point');
        useEditorStore.getState().setEraserSize(10);
      });
      down(result, { x: 100, y: 100 });
      expect((sceneGraph.getNode('sq') as { points: unknown[] }).points).toHaveLength(3);

      escape(result);
      up(result, { x: 100, y: 100 });

      expect(JSON.stringify(sceneGraph.getNode('sq'))).toBe(scene);
      expect(JSON.stringify(useEditorStore.getState().timeline.tracks)).toBe(tracks);
      expect(useEditorStore.getState().undoStack).toHaveLength(steps);
    });
  });
});
