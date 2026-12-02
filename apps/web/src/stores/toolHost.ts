/**
 * The editor as the canvas's tools see it (T5.3, C22, C23): the one place
 * the ToolManager's options are made from the store. Each reads the store
 * when a tool asks, so a tool never sees a value a render behind (the hook
 * kept six refs of the store fresh with a subscription and render-time
 * assignments).
 *
 * A tool's change, from the store's side:
 * - `onTransformStart` begins it: one undo step, which Escape can put back;
 * - `revertChange` (Escape mid-gesture) puts it back, with its step;
 * - `onTransformComplete` ends it: the keyframes it makes, in one write (T4.2).
 */

import { getAllPoints, pathShapeOf, resizeKeyedProperties } from '@quar/core';
import type {
  Camera,
  ErasedLayer,
  PathPointsChange,
  SceneGraph,
  SmartGuide,
  ToolManagerOptions,
  TransformType,
} from '@quar/core';
import { findTrack, getProperty } from '@quar/animation';
import { getBoneVisibility } from '@quar/rigging';
import type {
  Matrix3,
  Node,
  PathNode,
  PathPoint,
  Rect,
  Timeline,
  ToolType,
  Vector2,
} from '@quar/types';
import { useEditorStore } from './editorStore';
import { useHoveredLayer } from './hoveredLayer';
import type { EditorStore, KeyframeEntry } from './editorStore';
import { remapVertexTracks } from './vertexTracks';
import { tracksAfterErase } from './eraseTracks';
import { backdropColorAt, fillAgainst, strokeAgainst } from '../components/canvas/backdrop';

/** What the canvas measures for the tools, asked when they need it. */
export interface ToolHostCanvas {
  getTessellatedVertices?: (nodeId: string) => Float32Array | null;
  getDeformedVertices?: (nodeId: string) => Float32Array | null;
  getVertexSkinMatrices?: (nodeId: string) => Float32Array | null;
  /** A selected layer's box as its bones pose it (bound meshes): see `ToolContext.posedBounds`. */
  getPosedBounds?: (nodeId: string) => Rect | null;
}

export interface ToolHostOptions {
  /** The scene the tools work on (they keep it: a new scene, a new host). */
  sceneGraph: SceneGraph;
  camera: Camera;
  /** The canvas's measures, as they are when the tools ask. */
  getCanvas: () => ToolHostCanvas;
  /** A tool picked another (a shape drawn hands over to Selection): after the store's told. */
  onToolChange?: (tool: ToolType) => void;
  onSmartGuidesChange?: (guides: SmartGuide[]) => void;
}

export interface ToolHost {
  options: ToolManagerOptions;
  /** Forget the change under way (another scene replaced the one it began on). */
  forgetChange: () => void;
}

/** The grid the canvas draws at this zoom, as a tool snaps to it: its minor spacing. */
export function snapGridSize(zoom: number): number {
  // As Grid's adaptive spacing: 100 apart, doubled or halved to stay 50–200 px
  let spacing = 100;
  while (spacing * zoom < 50) spacing *= 2;
  while (spacing * zoom > 200) spacing /= 2;
  return spacing / 5;
}

/** A point's position, corner radius and handles, keyed under `prefix` (`points.3`). */
function keyPoint(entries: KeyframeEntry[], nodeId: string, prefix: string, point: PathPoint) {
  const key = (property: string, value: unknown) =>
    entries.push({ nodeId, property: `${prefix}.${property}`, value });
  key('position.x', point.position.x);
  key('position.y', point.position.y);
  if (point.cornerRadius !== undefined) key('cornerRadius', point.cornerRadius);
  if (point.handleIn) {
    key('handleIn.x', point.handleIn.x);
    key('handleIn.y', point.handleIn.y);
  }
  if (point.handleOut) {
    key('handleOut.x', point.handleOut.x);
    key('handleOut.y', point.handleOut.y);
  }
}

const isVertexProperty = (property: string) =>
  property.startsWith('points.') ||
  property.startsWith('subpaths.') ||
  property.startsWith('vertexOffsets.');

/**
 * The keyframes a canvas edit makes on one layer: what it changed, where
 * auto-keyframe is on or the property is keyed already. A property its
 * Animation Sequence steps animate isn't keyed (the edit shifts its rest pose).
 */
export function editKeyframes(
  node: Node,
  type: TransformType,
  timeline: Timeline | null,
  autoKeyframe: boolean
): KeyframeEntry[] {
  const entries: KeyframeEntry[] = [];
  const nodeId = node.id;
  const key = (property: string, value: unknown) => entries.push({ nodeId, property, value });
  const keys = (property: string): boolean => {
    const track = timeline ? findTrack(timeline, nodeId, property) : undefined;
    if (track?.keyframes.some((kf) => kf.sequenceStepId !== undefined)) return false;
    return autoKeyframe || (track != null && track.keyframes.length > 0);
  };
  const keyedTracks = (match: (property: string) => boolean) =>
    timeline?.tracks.some(
      (t) => t.nodeId === nodeId && t.keyframes.length > 0 && match(t.property)
    ) ?? false;

  switch (type) {
    case 'move':
      if (keys('transform.position.x')) key('transform.position.x', node.transform.position.x);
      if (keys('transform.position.y')) key('transform.position.y', node.transform.position.y);
      break;
    case 'resize':
      // What the resize changed (its position too: a top-left handle moves
      // it), from the tool's own table of how each kind resizes (S25)
      for (const property of resizeKeyedProperties(node)) {
        if (keys(property)) key(property, getProperty(node, property));
      }
      // Its scale, when keyed already: a resize can flip it or flip it back (S22)
      for (const property of ['transform.scale.x', 'transform.scale.y']) {
        if (entries.some((e) => e.property === property)) continue;
        if (keyedTracks((p) => p === property) && keys(property)) {
          key(property, getProperty(node, property));
        }
      }
      break;
    case 'rotate':
      if (keys('transform.rotation')) key('transform.rotation', node.transform.rotation);
      break;
    case 'vertex-move': {
      // A path whose Shape is keyed: the edit keys its whole shape
      const shapeKeyed = node.type === 'path' && keyedTracks((p) => p === 'points');
      if (shapeKeyed) key('points', pathShapeOf(node));
      // Every point keyed, so the ones not moved don't spring back to their
      // rest places between keyframes: with auto-keyframe, or points keyed already
      if (!((autoKeyframe && !shapeKeyed) || keyedTracks(isVertexProperty))) break;
      if (node.type === 'path') {
        const path: PathNode = node;
        const subpaths = path.subpaths ?? [];
        if (subpaths.length === 0) {
          getAllPoints(path).forEach((point, i) => keyPoint(entries, nodeId, `points.${i}`, point));
        } else {
          path.points.forEach((point, i) => keyPoint(entries, nodeId, `points.${i}`, point));
          subpaths.forEach((contour, s) =>
            contour.forEach((point, i) => keyPoint(entries, nodeId, `subpaths.${s}.${i}`, point))
          );
        }
      } else if (node.type === 'image' && node.vertexOffsets) {
        // A picture's four corners
        for (let i = 0; i < 4; i++) {
          const offset = node.vertexOffsets[i]!;
          key(`vertexOffsets.${i}.x`, offset.x);
          key(`vertexOffsets.${i}.y`, offset.y);
        }
      }
      break;
    }
  }
  return entries;
}

/** The ToolManager's options, made from the store, and the change under way. */
export function createToolHost(host: ToolHostOptions): ToolHost {
  const store = () => useEditorStore.getState();
  const scene = () => host.sceneGraph;
  const canvas = () => host.getCanvas();

  // The undo step the tool's change began with, which Escape can revert (T2.1)
  let changeStep: EditorStore['undoStack'][number] | null = null;

  const options: ToolManagerOptions = {
    sceneGraph: host.sceneGraph,
    camera: host.camera,

    // The store's own selection, so a tool sees at once the layers it just selected
    getSelectedIds: () => store().selectedNodeIds,
    setSelectedIds: (ids: string[]) => store().setSelection(ids),
    addToSelection: (id: string) => store().addToSelection(id),
    clearSelection: () => store().clearSelection(),
    getEnteredGroupId: () => store().enteredGroupId,
    setEnteredGroupId: (id: string | null) => {
      if (id === null) store().exitGroup();
      else store().enterGroup(id);
    },
    getPickedPoints: () => store().directSelectionPoints,
    setPickedPoints: (points) => store().setDirectSelectionPoints(points),

    getDefaultFill: () => store().defaultFill,
    getDefaultStroke: () => store().defaultStroke,
    // The stroke chosen for new layers; until one is, the default in black or
    // near white, whichever shows against what's behind (T6.11)
    strokeAt: (point: Vector2) => {
      const { defaultStroke, defaultStrokeChosen, documentBackground } = store();
      if (defaultStrokeChosen) return { ...defaultStroke };
      return strokeAgainst(defaultStroke, backdropColorAt(scene(), point, documentBackground));
    },
    // New text: the fill chosen for new layers, else black or near white
    textFillAt: (point: Vector2) => {
      const { defaultFill, defaultFillChosen, documentBackground } = store();
      if (defaultFillChosen) return { ...defaultFill };
      return fillAgainst(defaultFill, backdropColorAt(scene(), point, documentBackground));
    },

    getSnapToGrid: () => store().snapToGrid,
    getGridSize: () => snapGridSize(host.camera.zoom),
    getGuides: () => store().guides,
    getSnapToGuides: () => store().snapToGuides,
    getSymbolDefinitions: () => store().symbols,
    onSmartGuidesChange: host.onSmartGuidesChange,

    onToolChange: (tool: ToolType) => {
      store().setActiveTool(tool);
      host.onToolChange?.(tool);
    },
    onEnterTextEdit: (nodeId: string, created?: boolean) =>
      store().setEditingTextNodeId(nodeId, { created }),

    onTransformStart: () => {
      changeStep = null;
      // A Smart Bone recording is one undo step, taken when it started: strokes
      // during it sculpt the brush's working set, which store undo can't revert
      if (store().smartBoneRecordingActionId) return;
      const before = store().undoStack[store().undoStack.length - 1];
      store().pushUndo(scene());
      // Only a step of its own (an undo group may have taken the change in its step)
      const top = store().undoStack[store().undoStack.length - 1];
      if (top && top !== before) changeStep = top;
    },
    revertChange: () => {
      const step = changeStep;
      changeStep = null;
      if (step) store().revertStep(scene(), step);
    },
    // Every property the edit keys, written in one go (T4.2): a drag of 300
    // points keys 1,800, which one write at a time made 1,800 updates
    onTransformComplete: (nodeIds: Set<string>, type: TransformType) => {
      const { timeline, autoKeyframe, currentFrame } = store();
      const graph = scene();
      const entries: KeyframeEntry[] = [];
      for (const id of nodeIds) {
        const node = graph.getNode(id);
        if (node) entries.push(...editKeyframes(node, type, timeline, autoKeyframe));
      }
      store().addKeyframesAtFrame(currentFrame, entries);
    },

    // A path's per-point keyframes stay on their points
    onPathPointsChange: (nodeId: string, before: PathNode, change: PathPointsChange) => {
      const { timeline } = store();
      const next = remapVertexTracks(timeline, nodeId, before, change);
      if (next !== timeline) useEditorStore.setState({ timeline: next, isDirty: true });
    },
    // The cut layers keep their animation, and the pieces cut off get it
    onErase: (cuts: ErasedLayer[]) => {
      const { timeline } = store();
      const next = tracksAfterErase(timeline, cuts);
      if (next !== timeline) useEditorStore.setState({ timeline: next, isDirty: true });
    },
    // Layers a tool took away whole go with their animation and rigging
    removeLayers: (ids: string[]) => store().removeToolLayers(scene(), ids),
    duplicateLayers: (ids: string[]) => store().duplicateLayers(scene(), ids),
    setHoveredLayer: (id: string | null) => useHoveredLayer.getState().set(id),
    // A layer kept in place as its artboard's middle moved: its keyframes follow
    reexpressPlacement: (nodeId: string, m: Matrix3) =>
      store().reexpressPlacement(scene(), nodeId, m),
    convertShapeToPath: (nodeId: string) => store().convertShapeToPath(scene(), nodeId),
    setPivot: (nodeId: string, world: Vector2, placed: boolean) =>
      store().setPivot(scene(), nodeId, world, placed),
    moveNodeKeepingPlacement: (id: string, parentId: string | null, index?: number) =>
      store().moveNodeKeepingPlacement(scene(), id, parentId, index),

    // Bones outside their Vitruvian controller's active group aren't on the canvas
    isHiddenOnCanvas: (nodeId: string) => {
      const { vitruvianControllers } = store();
      return vitruvianControllers.length > 0 && getBoneVisibility(vitruvianControllers).has(nodeId);
    },
    getTessellatedVertices: (nodeId: string) => canvas().getTessellatedVertices?.(nodeId) ?? null,
    getDeformedVertices: (nodeId: string) => canvas().getDeformedVertices?.(nodeId) ?? null,
    getVertexSkinMatrices: (nodeId: string) => canvas().getVertexSkinMatrices?.(nodeId) ?? null,
    posedBounds: (nodeId: string) => canvas().getPosedBounds?.(nodeId) ?? null,
  };

  return {
    options,
    forgetChange: () => {
      changeStep = null;
    },
  };
}
