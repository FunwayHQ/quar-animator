/**
 * How each kind of layer resizes (S25). One table serves the Selection tool's
 * resize — what a layer keeps as the drag begins, its change for the box
 * scaled, what Escape puts back — and the app's keyframes after it, so the
 * four can't drift apart again (S11 came from that).
 */

import type { ImageNode, Node, TextNode, TextResize, Vector2 } from '@quar/types';
import type { HandlePosition } from '../../selection/types';
import { getTextNodeBounds } from '../../font/textMetrics';
import { mat3 } from '../../math';

/**
 * How a kind of layer resizes. `S` is what it keeps as the drag begins.
 * `scale` is below zero on an axis where the box turned inside out (S22):
 * the layer flips there, by its transform's scale.
 */
export interface ResizeAdapter<S = unknown> {
  capture(node: Node): S;
  /** Its change for its box scaled by `scale`, placed at `position`. */
  apply(
    node: Node,
    start: S,
    scale: Vector2,
    handle: HandlePosition,
    position: Vector2
  ): Partial<Node>;
  /** Its change back to `start`, at `position` (Escape). */
  revert(node: Node, start: S, position: Vector2): Partial<Node>;
  /** What a resize changes besides its position, for keyframes. */
  keyed(node: Node): string[];
}

/**
 * A scale resized by `factor`: a flipped layer (scale −1) stays flipped as
 * it grows or shrinks, a factor below zero flips it (S22), and it never
 * gets thinner than 0.01.
 */
export function resizedScale(scale: number, factor: number): number {
  const sign = (scale < 0 ? -1 : 1) * (factor < 0 ? -1 : 1);
  return sign * Math.max(0.01, Math.abs(scale * factor));
}

/** Its scale at the press, flipped on each axis `scale` is below zero on. */
function flippedScale(start: Vector2, scale: Vector2): Vector2 {
  return { x: scale.x < 0 ? -start.x : start.x, y: scale.y < 0 ? -start.y : start.y };
}

/** Its transform at `position`, with its scale at the press flipped as `scale` says. */
const flippedAt = (node: Node, start: Vector2, scale: Vector2, position: Vector2) => ({
  ...node.transform,
  position,
  scale: flippedScale(start, scale),
});

/** A picture's corner warp, stretched with it. */
function scaleOffsets(
  offsets: NonNullable<ImageNode['vertexOffsets']>,
  sx: number,
  sy: number
): NonNullable<ImageNode['vertexOffsets']> {
  const scale = (o: Vector2): Vector2 => ({ x: o.x * sx, y: o.y * sy });
  return [scale(offsets[0]), scale(offsets[1]), scale(offsets[2]), scale(offsets[3])];
}

/**
 * How text sizes after a handle drag, as in Figma: a side handle gives auto
 * width text a width to wrap at (auto height); any handle that changes the
 * height makes it a fixed size box.
 */
export function textResizeAfterHandle(
  current: TextResize | undefined,
  handle: HandlePosition
): TextResize {
  if (handle === 'left' || handle === 'right') {
    return current === 'fixed' ? 'fixed' : 'auto-height';
  }
  return 'fixed';
}

/**
 * Live text resized by a handle: its box changes and the words rewrap, the
 * glyphs never stretch. Auto height text keeps its top where the box's was.
 */
function resizeTextBox(
  node: TextNode,
  initialBox: { width: number; height: number },
  scaleX: number,
  scaleY: number,
  handle: HandlePosition,
  position: Vector2
): Partial<TextNode> {
  const textResize = textResizeAfterHandle(node.textResize, handle);
  const boxWidth = Math.max(1, initialBox.width * Math.abs(scaleX));
  const boxHeight = Math.max(1, initialBox.height * Math.abs(scaleY));
  const update: Partial<TextNode> = {
    textResize,
    boxWidth,
    boxHeight: textResize === 'fixed' ? boxHeight : undefined,
    transform: { ...node.transform, position },
  };
  if (textResize === 'auto-height') {
    const height = getTextNodeBounds({ ...node, ...update } as TextNode).height;
    const { rotation, scale, anchor } = node.transform;
    // Y-up: an anchored box's top is (1 - anchor.y) of its height above the
    // position; unanchored text hangs from its first line, whatever its height
    const anchored = anchor.x !== 0 || anchor.y !== 0;
    const shift = mat3.transformPoint(mat3.compose({ x: 0, y: 0 }, rotation, scale), {
      x: 0,
      y: anchored ? (boxHeight - height) * (1 - anchor.y) : 0,
    });
    update.transform = {
      ...node.transform,
      position: { x: position.x + shift.x, y: position.y + shift.y },
    };
  }
  return update;
}

const placed = (node: Node, position: Vector2) => ({ ...node.transform, position });

/**
 * Its scale, for keyframes, once it's flipped: a resize that flips a layer
 * sized by its width and height (or radii, or box) changes its scale too.
 */
const flipKeyed = (node: Node): string[] =>
  node.transform.scale.x < 0 || node.transform.scale.y < 0
    ? ['transform.scale.x', 'transform.scale.y']
    : [];

/**
 * Width and height (rectangles; artboards, which never flip: a box dragged
 * inside out lies on the other side, upright).
 */
const sizedBy = (
  flips: boolean
): ResizeAdapter<{ width: number; height: number; scale: Vector2 }> => ({
  capture: (node) => {
    const box = node as Node & { width: number; height: number };
    return { width: box.width, height: box.height, scale: { ...node.transform.scale } };
  },
  apply: (node, start, scale, _handle, position) =>
    ({
      transform: flips ? flippedAt(node, start.scale, scale, position) : placed(node, position),
      width: Math.max(1, start.width * Math.abs(scale.x)),
      height: Math.max(1, start.height * Math.abs(scale.y)),
    }) as Partial<Node>,
  revert: (node, start, position) =>
    ({
      transform: { ...placed(node, position), scale: start.scale },
      width: start.width,
      height: start.height,
    }) as Partial<Node>,
  keyed: (node) => ['width', 'height', ...(flips ? flipKeyed(node) : [])],
});
const sized = sizedBy(true);
const artboardSized = sizedBy(false);

/** Radii (ellipses). */
const radii: ResizeAdapter<{ radiusX: number; radiusY: number; scale: Vector2 }> = {
  capture: (node) => {
    const ellipse = node as Node & { radiusX: number; radiusY: number };
    return {
      radiusX: ellipse.radiusX,
      radiusY: ellipse.radiusY,
      scale: { ...node.transform.scale },
    };
  },
  apply: (node, start, scale, _handle, position) =>
    ({
      transform: flippedAt(node, start.scale, scale, position),
      radiusX: Math.max(1, start.radiusX * Math.abs(scale.x)),
      radiusY: Math.max(1, start.radiusY * Math.abs(scale.y)),
    }) as Partial<Node>,
  revert: (node, start, position) =>
    ({
      transform: { ...placed(node, position), scale: start.scale },
      radiusX: start.radiusX,
      radiusY: start.radiusY,
    }) as Partial<Node>,
  keyed: (node) => ['radiusX', 'radiusY', ...flipKeyed(node)],
};

/** The transform's scale (polygons and stars, paths, groups, symbol instances). */
const scaled: ResizeAdapter<{ scale: Vector2 }> = {
  capture: (node) => ({ scale: { ...node.transform.scale } }),
  apply: (node, start, scale, _handle, position) => ({
    transform: {
      ...node.transform,
      position,
      scale: { x: resizedScale(start.scale.x, scale.x), y: resizedScale(start.scale.y, scale.y) },
    },
  }),
  revert: (node, start, position) => ({
    transform: { ...node.transform, position, scale: start.scale },
  }),
  keyed: () => ['transform.scale.x', 'transform.scale.y'],
};

/** Live text: its box, never its glyphs; Escape puts back how it sized (S11). */
const textBox: ResizeAdapter<{
  box: { width: number; height: number };
  sizing: Pick<TextNode, 'textResize' | 'boxWidth' | 'boxHeight'>;
  scale: Vector2;
}> = {
  capture: (node) => {
    const text = node as TextNode;
    const box = getTextNodeBounds(text);
    return {
      box: { width: box.width, height: box.height },
      sizing: { textResize: text.textResize, boxWidth: text.boxWidth, boxHeight: text.boxHeight },
      scale: { ...node.transform.scale },
    };
  },
  // Flipped by its scale (the glyphs mirrored, as in a flip), its box sized
  apply: (node, start, scale, handle, position) => {
    const flipped = {
      ...node,
      transform: { ...node.transform, scale: flippedScale(start.scale, scale) },
    };
    return resizeTextBox(
      flipped as TextNode,
      start.box,
      scale.x,
      scale.y,
      handle,
      position
    ) as Partial<Node>;
  },
  revert: (node, start, position) =>
    ({
      transform: { ...placed(node, position), scale: start.scale },
      ...start.sizing,
    }) as Partial<Node>,
  // As the app has always keyed it (the box isn't animatable)
  keyed: () => ['transform.scale.x', 'transform.scale.y'],
};

/** Pictures and videos: width and height, and a picture's corner warp with them (S15). */
const picture: ResizeAdapter<{
  width: number;
  height: number;
  scale: Vector2;
  warp?: ImageNode['vertexOffsets'];
}> = {
  capture: (node) => {
    const box = node as Node & { width: number; height: number };
    const warp = node.type === 'image' ? node.vertexOffsets : undefined;
    return {
      width: box.width,
      height: box.height,
      scale: { ...node.transform.scale },
      ...(warp ? { warp: structuredClone(warp) } : {}),
    };
  },
  apply: (node, start, scale, _handle, position) => {
    const width = Math.max(1, start.width * Math.abs(scale.x));
    const height = Math.max(1, start.height * Math.abs(scale.y));
    const sx = width / Math.max(start.width, 1e-9);
    const sy = height / Math.max(start.height, 1e-9);
    return {
      transform: flippedAt(node, start.scale, scale, position),
      width,
      height,
      ...(start.warp ? { vertexOffsets: scaleOffsets(start.warp, sx, sy) } : {}),
    } as Partial<Node>;
  },
  revert: (node, start, position) =>
    ({
      transform: { ...placed(node, position), scale: start.scale },
      width: start.width,
      height: start.height,
      ...(start.warp ? { vertexOffsets: start.warp } : {}),
    }) as Partial<Node>,
  keyed: (node) => {
    const warp = node.type === 'image' ? node.vertexOffsets : undefined;
    return [
      'width',
      'height',
      ...(warp ?? []).flatMap((_, i) => [`vertexOffsets.${i}.x`, `vertexOffsets.${i}.y`]),
      ...flipKeyed(node),
    ];
  },
};

const ADAPTERS: Partial<Record<Node['type'], ResizeAdapter>> = {
  rectangle: sized as ResizeAdapter,
  artboard: artboardSized as ResizeAdapter,
  ellipse: radii as ResizeAdapter,
  polygon: scaled as ResizeAdapter,
  path: scaled as ResizeAdapter,
  group: scaled as ResizeAdapter,
  'symbol-instance': scaled as ResizeAdapter,
  text: textBox as ResizeAdapter,
  image: picture as ResizeAdapter,
  video: picture as ResizeAdapter,
};

/** How this layer resizes; none for what has no size (bones, IK targets). */
export function resizeAdapterFor(node: Node): ResizeAdapter | null {
  return ADAPTERS[node.type] ?? null;
}

/** What a resize of this layer keys: its position, and its size as it resizes. */
export function resizeKeyedProperties(node: Node): string[] {
  return [
    'transform.position.x',
    'transform.position.y',
    ...(resizeAdapterFor(node)?.keyed(node) ?? []),
  ];
}
