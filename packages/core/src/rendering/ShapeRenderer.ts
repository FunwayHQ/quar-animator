/**
 * Shape Renderer for Quar Animator
 * Renders rectangles, ellipses, and paths using WebGL 2
 */

import type {
  Matrix3,
  RectangleNode,
  EllipseNode,
  PolygonNode,
  PathNode,
  TextNode,
  ImageNode,
  VideoNode,
  GroupNode,
  BoneNode,
  ArtboardNode,
  SymbolDefinition,
  SymbolInstanceNode,
  Node,
  MaskMode,
  Fill,
  Stroke,
  Color,
  Gradient,
  BooleanOp,
  SkinData,
  Vector2,
} from '@quar/types';
import {
  MAX_SYMBOL_DEPTH,
  SYMBOL_NODES_AT_MOST,
  resolveSymbolInstance,
  getResolvedRootNodes,
} from '../symbols/symbolResolver';
import {
  WebGLRenderer,
  attributeLocation,
  setNormalBlending,
  type ShaderProgram,
} from './WebGLRenderer';
import { EffectRenderer, effectScaleOf, type PixelRect } from './EffectRenderer';
import { FramebufferManager } from './FramebufferManager';
import { createGhostComposite, type GhostComposite } from './PostProcessShaders';
import type { FramebufferEntry } from './FramebufferManager';
import {
  computeBounds,
  normalizeGradientStops,
  linearGradientFromAngle,
  clampFocalPoint,
  getNodeLocalBounds,
} from '../gradient/gradientUtils';
import { SceneGraph } from '../SceneGraph';
import { mat3 } from '../math';
import { nodeToPolygon, performBoolean } from '../boolean/booleanOps';
import type { MultiPolygon } from 'polygon-clipping';
import {
  tessellatePathToVertices,
  createRectanglePath,
  createEllipsePath,
  createPolygonPath,
  createStarPath,
  generateStrokeOutlineVertices,
  applyCornerRadius,
} from '../path/pathUtils';
import { trimPathToProgress } from '../path/pathReveal';
import { isDocumentImage } from './imageSource';
import type { VideoFrameImage, VideoFrameProvider } from './videoFrames';
import { clockwiseFrom, dashPolyline, pieceAlign } from '../path/dashes';
import earcut from 'earcut';
import {
  triangulateContours,
  triangulateGlyphContours,
  type ContourTriangulation,
} from './contourTriangulation';
import {
  bendGeometry,
  imageBindMesh,
  layerShape,
  readAlphaMask,
  type AlphaMask,
  type LayerShape,
} from './bindVertices';
import { getFontManager } from '../font/FontManager';
import { textToSubpaths, type GlyphSubpathGroup } from '../font/glyphConverter';
import { getTextNodeBounds } from '../font/textMetrics';
import { getTextLocalBounds } from '../font/textPlacement';
import { getTextBox } from '../font/textLayout';
import { getVisibleTextContent } from '../font/textReveal';
import { hexToRgbNormalized } from '../color/colorHex';
import {
  deformVertices,
  MAX_BONES_GPU,
  buildBoneIdToIndex,
  packSkinnedVertices,
  computeBoneMatrixUniforms,
  placeSkinData,
  fitSkinToVertices,
  skinLinearMatrices,
} from '@quar/rigging';
import type { AffineTransform2D } from '@quar/rigging';

// ============================================================================
// Shaders
// ============================================================================

const MASK_FRAGMENT_FUNCTIONS = `
uniform sampler2D u_maskTexture;
uniform int u_maskMode; // 0=clip, 1=alpha, 2=luminance
uniform int u_maskPass; // Writes a solid silhouette while creating a clip mask
uniform int u_useMask;
uniform vec2 u_maskOrigin; // where the canvas starts, drawing into an effect's region

float sampleMaskCoverage() {
  if (u_useMask == 0) return 1.0;
  vec2 uv = (gl_FragCoord.xy + u_maskOrigin) / vec2(textureSize(u_maskTexture, 0));
  vec4 maskColor = texture(u_maskTexture, uv);
  if (u_maskMode == 1) return maskColor.a;
  if (u_maskMode == 2) return dot(maskColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  return smoothstep(0.2, 0.8, maskColor.a);
}

vec4 applyNodeMask(vec4 color) {
  float parentCoverage = sampleMaskCoverage();
  // Clip silhouettes ignore fill opacity, but transparent pixels (e.g. in a
  // PNG used as the mask) stay outside the clip.
  if (u_maskPass != 0) return vec4(1.0, 1.0, 1.0, step(0.004, color.a) * parentCoverage);
  color.a *= parentCoverage;
  return color;
}
`;
const MASK_UNIFORM_NAMES = [
  'u_maskTexture',
  'u_maskMode',
  'u_maskPass',
  'u_useMask',
  'u_maskOrigin',
];
/** Texture unit reserved for the active mask (images and effects use 0-1). */
const MASK_TEXTURE_UNIT = 3;

type ActiveMask = { entry: FramebufferEntry; mode: MaskMode };

const SHAPE_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;

uniform mat3 u_viewProjection;
uniform mat3 u_model;

void main() {
  vec3 worldPos = u_model * vec3(a_position, 1.0);
  vec3 clipPos = u_viewProjection * worldPos;
  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
}
`;

const SHAPE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec4 u_color;
${MASK_FRAGMENT_FUNCTIONS}

out vec4 outColor;

void main() {
  outColor = applyNodeMask(u_color);
}
`;

// Gradient shaders
const GRADIENT_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;

uniform mat3 u_viewProjection;
uniform mat3 u_model;

out vec2 v_localPos;

void main() {
  v_localPos = a_position;
  vec3 worldPos = u_model * vec3(a_position, 1.0);
  vec3 clipPos = u_viewProjection * worldPos;
  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
}
`;

const MAX_GRADIENT_STOPS = 16;

const GRADIENT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_localPos;

uniform int u_gradientType;    // 0=linear, 1=radial, 2=conic
uniform vec4 u_stops[${MAX_GRADIENT_STOPS}];
uniform float u_offsets[${MAX_GRADIENT_STOPS}];
uniform int u_stopCount;
uniform vec4 u_bounds;         // minX, minY, maxX, maxY
uniform float u_angle;         // linear: angle, conic: startAngle
uniform vec2 u_center;         // radial/conic center (normalized 0-1)
uniform float u_radius;        // radial radius (normalized)
uniform vec2 u_focal;          // radial focal point (normalized 0-1, inside the circle)
uniform float u_opacity;       // fill/stroke opacity multiplier
uniform vec2 u_gradStart;      // linear gradient start (normalized 0-1)
uniform vec2 u_gradEnd;        // linear gradient end (normalized 0-1)
${MASK_FRAGMENT_FUNCTIONS}

out vec4 outColor;

void main() {
  vec2 size = u_bounds.zw - u_bounds.xy;
  vec2 npos = size.x > 0.0 && size.y > 0.0
    ? (v_localPos - u_bounds.xy) / size
    : vec2(0.5);

  float t;
  if (u_gradientType == 0) {
    vec2 gradDir = u_gradEnd - u_gradStart;
    float gradLen = length(gradDir);
    vec2 normDir = gradDir / max(gradLen, 0.001);
    t = dot(npos - u_gradStart, normDir) / max(gradLen, 0.001);
  } else if (u_gradientType == 1) {
    // The ring through npos grows from the focal point to the circle
    // (radialGradientT in gradientUtils)
    vec2 d = npos - u_focal;
    vec2 c = u_center - u_focal;
    float r = max(u_radius, 0.001);
    float a = dot(c, c) - r * r;
    float b = dot(d, c);
    t = (b - sqrt(max(b * b - a * dot(d, d), 0.0))) / a;
  } else {
    vec2 d = npos - u_center;
    float a = atan(d.y, d.x) + 3.14159265;
    float startRad = u_angle * 3.14159265 / 180.0;
    t = mod(a - startRad, 6.28318530) / 6.28318530;
  }
  t = clamp(t, 0.0, 1.0);

  vec4 color = u_stops[0];
  for (int i = 1; i < ${MAX_GRADIENT_STOPS}; i++) {
    if (i >= u_stopCount) break;
    if (t <= u_offsets[i]) {
      float denom = u_offsets[i] - u_offsets[i-1];
      float st = denom > 0.0 ? (t - u_offsets[i-1]) / denom : 0.0;
      color = mix(u_stops[i-1], u_stops[i], clamp(st, 0.0, 1.0));
      break;
    }
    if (i == u_stopCount - 1) color = u_stops[i];
  }
  color.a *= u_opacity;
  outColor = applyNodeMask(color);
}
`;

// Texture shaders for image rendering
const TEXTURE_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;
in vec2 a_texCoord;

uniform mat3 u_viewProjection;
uniform mat3 u_model;

out vec2 v_texCoord;

void main() {
  v_texCoord = a_texCoord;
  vec3 worldPos = u_model * vec3(a_position, 1.0);
  vec3 clipPos = u_viewProjection * worldPos;
  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
}
`;

const TEXTURE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_texCoord;

uniform sampler2D u_texture;
uniform float u_opacity;
uniform vec4 u_tintColor;   // rgb = tint, a = mix factor (0 = no tint)
uniform float u_brightness; // -1 to 1
uniform float u_contrast;   // -1 to 1
uniform float u_saturation; // -1 to 1
uniform float u_hue;        // radians
uniform float u_exposure;   // -1 to 1
uniform float u_temperature; // -1 to 1
uniform vec2 u_rectSize;       // (width, height) for SDF masking
uniform vec4 u_cornerRadius;   // (TL, TR, BR, BL)
uniform int u_premultiplied;   // 1: the texture's colours are premultiplied by its alpha (a video's)
${MASK_FRAGMENT_FUNCTIONS}

out vec4 outColor;

float roundedBoxSDF(vec2 p, vec2 halfSize, vec4 radii) {
  float r = (p.x > 0.0)
    ? ((p.y > 0.0) ? radii.z : radii.y)   // BR : TR
    : ((p.y > 0.0) ? radii.w : radii.x);   // BL : TL
  vec2 q = abs(p) - halfSize + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec3 adjustHue(vec3 color, float hueShift) {
  float cosH = cos(hueShift);
  float sinH = sin(hueShift);
  mat3 hueMatrix = mat3(
    0.299 + 0.701 * cosH + 0.168 * sinH,
    0.299 - 0.299 * cosH - 0.328 * sinH,
    0.299 - 0.299 * cosH + 1.250 * sinH,
    0.587 - 0.587 * cosH + 0.330 * sinH,
    0.587 + 0.413 * cosH + 0.035 * sinH,
    0.587 - 0.587 * cosH - 1.050 * sinH,
    0.114 - 0.114 * cosH - 0.497 * sinH,
    0.114 - 0.114 * cosH + 0.292 * sinH,
    0.114 + 0.886 * cosH - 0.203 * sinH
  );
  return clamp(hueMatrix * color, 0.0, 1.0);
}

void main() {
  vec4 texColor = texture(u_texture, v_texCoord);

  // Premultiplied, a picture's see-through edges filter without dark fringes;
  // its colour is had back before it's adjusted
  vec3 c = u_premultiplied == 1 && texColor.a > 0.0 ? texColor.rgb / texColor.a : texColor.rgb;

  // Exposure
  c *= pow(2.0, u_exposure);

  // Brightness
  c += u_brightness;

  // Contrast
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;

  // Saturation
  float gray = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(gray), c, 1.0 + u_saturation);

  // Hue shift
  if (abs(u_hue) > 0.001) {
    c = adjustHue(c, u_hue);
  }

  // Temperature (warm/cool shift)
  if (abs(u_temperature) > 0.001) {
    c.r += u_temperature * 0.1;
    c.b -= u_temperature * 0.1;
  }

  c = clamp(c, 0.0, 1.0);

  // Tint mix (for ghost/onion skin rendering)
  if (u_tintColor.a > 0.0) {
    c = mix(c, u_tintColor.rgb, u_tintColor.a);
  }

  // Corner radius SDF masking
  vec2 pixelPos = v_texCoord * u_rectSize - u_rectSize * 0.5;
  float dist = roundedBoxSDF(pixelPos, u_rectSize * 0.5, u_cornerRadius);
  float aa = 1.0 - smoothstep(-0.5, 0.5, dist);

  outColor = applyNodeMask(vec4(c, texColor.a * u_opacity * aa));
}
`;

// Weight visualization shaders — vertex color heat map for weight painting
const WEIGHT_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;
in vec3 a_color;

uniform mat3 u_viewProjection;
uniform mat3 u_model;

out vec3 v_color;

void main() {
  v_color = a_color;
  vec3 worldPos = u_model * vec3(a_position, 1.0);
  vec3 clipPos = u_viewProjection * worldPos;
  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
}
`;

const WEIGHT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_color;
out vec4 fragColor;
uniform float u_alpha;
${MASK_FRAGMENT_FUNCTIONS}

void main() {
  fragColor = applyNodeMask(vec4(v_color, u_alpha));
}
`;

// GPU-skinned flat-color vertex shader: LBS in vertex shader
const SKINNED_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;
in vec4 a_boneIndices;
in vec4 a_boneWeights;

const int MAX_BONES = ${MAX_BONES_GPU};
uniform mat3 u_boneMatrices[MAX_BONES];
// Where the mesh sits unbent: unweighted vertices stay there, as on the CPU
uniform mat3 u_meshBind;
uniform mat3 u_viewProjection;

void main() {
  vec3 pos = vec3(a_position, 1.0);
  vec3 skinned = vec3(0.0);
  float totalWeight = 0.0;
  for (int i = 0; i < 4; i++) {
    float w = a_boneWeights[i];
    if (w <= 0.0) continue;
    int idx = int(a_boneIndices[i]);
    if (idx < 0 || idx >= MAX_BONES) continue;
    skinned += w * (u_boneMatrices[idx] * pos);
    totalWeight += w;
  }
  if (totalWeight <= 0.0) skinned = u_meshBind * pos;
  else if (abs(totalWeight - 1.0) > 0.001) skinned /= totalWeight;
  gl_Position = vec4((u_viewProjection * skinned).xy, 0.0, 1.0);
}
`;

// GPU-skinned gradient vertex shader: LBS + pass bind-pose coords for gradient interpolation
const SKINNED_GRADIENT_VERTEX_SHADER = `#version 300 es
precision highp float;

in vec2 a_position;
in vec4 a_boneIndices;
in vec4 a_boneWeights;

const int MAX_BONES = ${MAX_BONES_GPU};
uniform mat3 u_boneMatrices[MAX_BONES];
// Where the mesh sits unbent: unweighted vertices stay there, as on the CPU
uniform mat3 u_meshBind;
uniform mat3 u_viewProjection;

out vec2 v_localPos;

void main() {
  v_localPos = a_position;
  vec3 pos = vec3(a_position, 1.0);
  vec3 skinned = vec3(0.0);
  float totalWeight = 0.0;
  for (int i = 0; i < 4; i++) {
    float w = a_boneWeights[i];
    if (w <= 0.0) continue;
    int idx = int(a_boneIndices[i]);
    if (idx < 0 || idx >= MAX_BONES) continue;
    skinned += w * (u_boneMatrices[idx] * pos);
    totalWeight += w;
  }
  if (totalWeight <= 0.0) skinned = u_meshBind * pos;
  else if (abs(totalWeight - 1.0) > 0.001) skinned /= totalWeight;
  gl_Position = vec4((u_viewProjection * skinned).xy, 0.0, 1.0);
}
`;

// ============================================================================
// Configuration
// ============================================================================

// Ellipse segments constant reserved for future use
// const _DEFAULT_ELLIPSE_SEGMENTS = 64;
const MAX_VERTICES = 10000;
/** How long an image that failed to load waits before it's tried again (ms) */
const IMAGE_RETRY_MS = 10_000;
const DEFAULT_TESSELLATION_TOLERANCE = 1.0;

/** Each glyph's contours as vertices, and all of them in order (for strokes). */
function tessellateGlyphs(glyphs: GlyphSubpathGroup[]): {
  glyphContours: Float32Array[][];
  contourArrays: Float32Array[];
} {
  const glyphContours: Float32Array[][] = [];
  const contourArrays: Float32Array[] = [];
  for (const glyph of glyphs) {
    const own: Float32Array[] = [];
    for (const sp of glyph.subpaths) {
      if (sp.length < 2) continue;
      const verts = tessellatePathToVertices(sp, true, DEFAULT_TESSELLATION_TOLERANCE);
      if (verts.length >= 6) own.push(verts); // at least 3 points
    }
    if (own.length > 0) {
      glyphContours.push(own);
      contourArrays.push(...own);
    }
  }
  return { glyphContours, contourArrays };
}
const ELLIPSE_TESSELLATION_TOLERANCE = 0.5;

// ============================================================================
// ShapeRenderer Class
// ============================================================================

// ============================================================================
// Tessellation Cache Types
// ============================================================================

interface TessellationCacheEntry {
  /** Geometry key — changes when shape geometry changes */
  geoKey: string;
  /** Cached tessellated vertices (from tessellatePathToVertices) */
  vertices: Float32Array;
  /** Cached earcut fill indices */
  fillIndices: number[];
  /** Texture coordinates per vertex (image meshes) */
  uvs?: Float32Array;
  /** Bending meshes: the first this many vertices are the outline strokes follow */
  outlineVertexCount?: number;
  /** Cached stroke outline vertices per stroke key (contour, width, align, profile) */
  strokeCache: Map<string, Float32Array>;
  /** Original per-contour vertex arrays (text and compound paths stroke each one) */
  contours?: Float32Array[];
  /** Number of tessellated vertices per contour (for compound path skinned stroke rendering) */
  contourVertexCounts?: number[];
  /** Packed [pos, boneIdx, boneWt] interleaved data for GPU skinning */
  skinnedVertexData?: Float32Array;
  /** Bone ID → uniform array index mapping for GPU skinning */
  boneIdToIndex?: Map<string, number>;
  /** Last morph offsets reference used to pack skinnedVertexData (for invalidation) */
  lastMorphOffsets?: Float32Array;
  /** Last skinData reference used to pack skinnedVertexData (for weight paint invalidation) */
  lastSkinData?: unknown;
  /** A binding made on other geometry, fitted to this geometry's vertices */
  fittedSkin?: { source: SkinData; skin: SkinData };
  /** The last poses worked out on the CPU for these vertices (T4.4), by kind */
  poses?: Map<PoseKind, PoseMemo>;
}

/** The CPU poses kept: vertices with and without Smart Bone morphs, and skin matrices. */
type PoseKind = 'morphed' | 'unmorphed' | 'linear';

/** A pose, and what it was worked out from. */
interface PoseMemo {
  vertices: Float32Array;
  skin: SkinData;
  morphs: Float32Array | undefined;
  /** The node's local matrix, then each bone's: present (1) and its world matrix, or 0 */
  key: number[];
  result: Float32Array;
}

function samePoseKey(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** A piece of geometry's own vertex (and index) buffer, bound by its own VAO. */
interface StaticGeometry {
  vao: WebGLVertexArrayObject;
  vertexBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer | null;
  /** The frame it was last drawn in */
  lastUsed: number;
  /** Where it's filed, to take it out when it's freed */
  owner: Map<Uint32Array | null, StaticGeometry>;
  key: Uint32Array | null;
}

/** How often unused static geometry is freed, and after how long unused (in frames) */
const STATIC_SWEEP_EVERY = 120;
const STATIC_UNUSED_AFTER = 240;

/** A video layer's texture, and which of its pictures is in it. */
interface VideoTexture {
  texture: WebGLTexture;
  /** The key of the picture uploaded (null: none yet, or its upload failed) */
  key: string | number | null;
  width: number;
  height: number;
  /** The frame it was last drawn in (textures not drawn for a while are freed) */
  lastUsed: number;
}

/** The size of a picture WebGL uploads, in pixels. */
function textureSourceSize(source: TexImageSource): { width: number; height: number } {
  if ('displayWidth' in source) return { width: source.displayWidth, height: source.displayHeight };
  if ('videoWidth' in source) return { width: source.videoWidth, height: source.videoHeight };
  if ('naturalWidth' in source) return { width: source.naturalWidth, height: source.naturalHeight };
  return { width: source.width, height: source.height };
}

/**
 * Index arrays as the GPU takes them, converted once per array: cached
 * geometry keeps its index array, so drawing it again needs no new copy.
 */
const indexArrays = new WeakMap<readonly number[], Uint32Array>();
function indexData(indices: readonly number[]): Uint32Array {
  let data = indexArrays.get(indices);
  if (!data) {
    data = new Uint32Array(indices);
    indexArrays.set(indices, data);
  }
  return data;
}

/** A path's geometry key, kept with its points array (see pathGeometryKey) */
interface PathKeyEntry {
  key: string;
  subpaths: PathNode['subpaths'];
  closed: boolean;
  fillRule: PathNode['fillRule'];
  length: number;
  x: number;
  y: number;
}
const pathKeys = new WeakMap<PathNode['points'], PathKeyEntry>();

/**
 * A path's key without reading every point each frame: edits replace the
 * points array (or the subpaths), so the same arrays with the same first point
 * mean the same geometry. Spelling it out from every point of a traced picture
 * (hundreds of thousands) took most of each frame.
 */
function pathGeometryKey(node: PathNode): string {
  const first = node.points[0]?.position;
  const known = pathKeys.get(node.points);
  if (
    known &&
    known.subpaths === node.subpaths &&
    known.closed === node.closed &&
    known.fillRule === node.fillRule &&
    known.length === node.points.length &&
    known.x === (first?.x ?? 0) &&
    known.y === (first?.y ?? 0)
  ) {
    return known.key;
  }
  const key = spellPathKey(node);
  pathKeys.set(node.points, {
    key,
    subpaths: node.subpaths,
    closed: node.closed,
    fillRule: node.fillRule,
    length: node.points.length,
    x: first?.x ?? 0,
    y: first?.y ?? 0,
  });
  return key;
}

/** A path's key from all of its point positions and handles. */
function spellPathKey(node: PathNode): string {
  const parts: string[] = ['X', String(node.closed), String(node.fillRule ?? 'nonzero')];
  const pushPoints = (pts: import('@quar/types').PathPoint[]) => {
    for (const pt of pts) {
      parts.push(`${pt.position.x}:${pt.position.y}:${pt.type}`);
      if (pt.handleIn) parts.push(`i${pt.handleIn.x}:${pt.handleIn.y}`);
      if (pt.handleOut) parts.push(`o${pt.handleOut.x}:${pt.handleOut.y}`);
      if (pt.cornerRadius) parts.push(`cr${pt.cornerRadius}`);
    }
  };
  pushPoints(node.points);
  if (node.subpaths) {
    for (const sp of node.subpaths) {
      parts.push('|');
      pushPoints(sp);
    }
  }
  return parts.join(',');
}

/** Build a cache key string from node geometry properties */
function buildGeometryKey(node: Node): string {
  switch (node.type) {
    case 'rectangle':
      return `R:${String(node.width)}:${String(node.height)}:${String(node.transform.anchor.x)}:${String(node.transform.anchor.y)}:${String(node.cornerRadius ?? 0)}`;
    case 'ellipse':
      return `E:${node.radiusX}:${node.radiusY}`;
    case 'polygon':
      return `P:${node.radius}:${node.sides}:${node.innerRadius ?? ''}:${node.cornerRadius ?? 0}`;
    case 'path':
      return pathGeometryKey(node);
    case 'text':
      return `T:${node.content}:${node.fontFamily}:${node.fontSize}:${node.fontWeight}:${node.fontStyle}:${node.textAlign}:${node.lineHeight}:${node.letterSpacing}:${getTextBox(node)?.width ?? ''}`;
    case 'image': {
      const vo = node.vertexOffsets;
      const voStr = vo
        ? `:${vo[0].x},${vo[0].y}:${vo[1].x},${vo[1].y}:${vo[2].x},${vo[2].y}:${vo[3].x},${vo[3].y}`
        : '';
      return `I:${node.width}:${node.height}:${node.transform.anchor.x}:${node.transform.anchor.y}${voStr}`;
    }
    case 'video':
      return `V:${node.width}:${node.height}:${node.transform.anchor.x}:${node.transform.anchor.y}`;
    case 'bone':
      return `B:${node.length}:${node.boneStyle}`;
    case 'artboard':
      return `A:${node.width}:${node.height}:${node.transform.anchor.x}:${node.transform.anchor.y}`;
    case 'symbol-instance':
      return ''; // No own geometry — resolved nodes are rendered individually
    default:
      return '';
  }
}

/**
 * The pieces a dashed stroke draws, as SVG's stroke-dasharray has them; null
 * when it's drawn whole (no pattern, or one too fine to see). A round or
 * square cap reaches half the width past each dash's ends (the canvas draws
 * both as square), so a dotted line of zero-length dashes shows its dots.
 */
function dashPieces(
  vertices: Float32Array,
  stroke: Stroke,
  closed: boolean
): Float32Array[] | null {
  if (!stroke.dashArray?.length) return null;
  const capReach = stroke.cap === 'butt' ? 0 : stroke.width / 2;
  return dashPolyline(vertices, closed, stroke.dashArray, stroke.dashOffset, capReach);
}

/** How each dash of a stroke is drawn: on the side the whole stroke would be, its own width. */
function dashStroke(vertices: Float32Array, stroke: Stroke, closed: boolean): Stroke {
  return {
    ...stroke,
    align: pieceAlign(vertices, closed, stroke.align ?? 'center'),
    dashArray: undefined,
    widthProfile: undefined,
  };
}

export class ShapeRenderer {
  private renderer: WebGLRenderer;
  private program: ShaderProgram | null = null;
  private gradientProgram: ShaderProgram | null = null;
  private textureProgram: ShaderProgram | null = null;
  private weightProgram: ShaderProgram | null = null;
  private weightVAO: WebGLVertexArrayObject | null = null;
  private weightVertexBuffer: WebGLBuffer | null = null;
  private weightColorBuffer: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vertexBuffer: WebGLBuffer | null = null;
  private indexBuffer: WebGLBuffer | null = null;

  /**
   * Geometry drawn from GPU buffers of its own, uploaded once (see drawGeometry),
   * by vertex array and then index array (null: drawn without indices).
   */
  private staticGeometry = new WeakMap<Float32Array, Map<Uint32Array | null, StaticGeometry>>();
  /** Every StaticGeometry made, to free the ones no longer drawn */
  private staticGeometryList: StaticGeometry[] = [];
  /** The frame each array was last drawn in, while it's still on the shared buffers */
  private drawnInFrame = new WeakMap<ArrayBufferView, number>();
  /** Counts render() calls: when geometry was drawn, and when to free unused buffers */
  private frame = 0;
  /** What symbols may still draw this frame (SYMBOL_NODES_AT_MOST a frame). */
  private symbolNodesLeft = SYMBOL_NODES_AT_MOST;
  /** Nodes that couldn't be drawn (broken fields from a damaged file), each reported once */
  private readonly undrawable = new Set<string>();
  /** Triangle strips of cached stroke outlines, open and closed */
  private stripCache = new WeakMap<Float32Array, { open?: Float32Array; closed?: Float32Array }>();

  // GPU skinning
  private skinnedProgram: ShaderProgram | null = null;
  private skinnedGradientProgram: ShaderProgram | null = null;
  private skinnedVAO: WebGLVertexArrayObject | null = null;
  private skinnedVertexBuffer: WebGLBuffer | null = null;

  // Texture rendering
  private textureVAO: WebGLVertexArrayObject | null = null;
  private textureVertexBuffer: WebGLBuffer | null = null;
  /** Triangle indices of the bound image being drawn */
  private imageMeshIndexBuffer: WebGLBuffer | null = null;
  private textureCache: Map<string, WebGLTexture> = new Map();
  /** Decoded images by src, so binding can read their opacity (see bindShape) */
  private loadedImages = new Map<string, HTMLImageElement>();
  /** Opacity masks of images that were bound, by src */
  private alphaMasks = new Map<string, AlphaMask | null>();
  private pendingImages: Map<string, Promise<HTMLImageElement>> = new Map();
  /** A frame drew something not ready yet (a picture loading, a video): see takeIncomplete */
  private incomplete = false;
  /** When each image that failed to load last failed (it's tried again after a pause) */
  private failedImages = new Map<string, number>();
  /** Set by dispose(): images that finish loading afterwards make no textures. */
  private disposed = false;
  /** The picture each video layer shows now (set by whoever decodes the videos) */
  private videoFrames: VideoFrameProvider | null = null;
  /**
   * A texture per video layer, by node id: two layers of one video show
   * different moments, and one texture between them would be uploaded twice
   * a frame.
   */
  private videoTextures = new Map<string, VideoTexture>();
  private currentVPArray: Float32Array | null = null;
  private currentMorphOffsets: Map<string, Float32Array> | undefined = undefined;

  // Pre-allocated arrays to avoid GC
  private vertices: Float32Array;
  private indices: Uint32Array;

  // Cached matrices for gradient program switching
  private currentModelMatrix: Float32Array | null = null;
  /** Effective opacity for the node currently being rendered (includes parent group opacity) */
  private currentEffectiveOpacity: number = 1;

  // Tessellation cache — avoids re-tessellating and re-earcut-ing unchanged geometry
  private geometryCache: Map<string, TessellationCacheEntry> = new Map();

  // Per-ring vertex arrays for boolean groups — needed for per-ring stroke rendering

  // Effect renderer for drop shadows, blur, blend modes
  private effectRenderer: EffectRenderer;
  private maskFramebufferManager: FramebufferManager;
  private activeMask: ActiveMask | null = null;
  private maskStack: Array<{
    groupId: string;
    maskNodeId: string;
    entry: FramebufferEntry;
    previous: ActiveMask | null;
  }> = [];
  private maskSourceNodeIds = new Set<string>();
  private maskPassMode = 0;
  // Bumped on every mask state change so each program only re-uploads its
  // mask uniforms when they are stale, not on every useProgram call.
  private maskStateVersion = 0;
  private maskUniformVersions = new WeakMap<ShaderProgram, number>();
  /** The canvas's origin in the framebuffer drawn into (an effect's region: see EffectRenderer) */
  private maskOrigin = { x: 0, y: 0 };
  private readonly programUseHook = (program: ShaderProgram) => this.applyMaskUniforms(program);

  // Symbol definitions registry (set by Canvas component)
  private symbolDefinitions: Map<string, SymbolDefinition> = new Map();
  private drawRigHelpers = true;
  private hiddenBones: Set<string> | null = null;
  /** Onion-skin ghost passes (made on first use) */
  private ghostFramebuffers: FramebufferManager | null = null;
  private ghostComposite: GhostComposite | null = null;
  /**
   * The onion-skin ghosts gathered into one layer (beginGhostLayer): being
   * drawn into, or `ready` to lay over each artboard's background in the
   * next render, then let go
   */
  private ghostLayer: {
    entry: FramebufferEntry;
    previous: WebGLFramebuffer | null;
    ready: boolean;
  } | null = null;
  /** Drawing a ghost scene: artboards' backgrounds are left out of it */
  private drawingGhost = false;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    this.vertices = new Float32Array(MAX_VERTICES * 2);
    this.indices = new Uint32Array(MAX_VERTICES * 3); // Triangulated indices

    this.initializeShaders();
    this.initializeBuffers();
    this.initializeSkinnedBuffers();
    this.initializeWeightBuffers();
    this.initializeTextureBuffers();
    this.maskFramebufferManager = new FramebufferManager(renderer.context);
    this.effectRenderer = new EffectRenderer(renderer);
    this.effectRenderer.onDrawOrigin = (x, y) => {
      this.maskOrigin = { x, y };
      this.maskStateVersion++;
    };
    this.renderer.setProgramUseHook(this.programUseHook);
  }

  /** Bytes each buffer can hold, so uploads know when to grow it. */
  private bufferCapacity = new WeakMap<WebGLBuffer, number>();

  /**
   * Upload data to the start of a buffer, growing the buffer first when the
   * data doesn't fit: a paragraph of text outlines runs past the vertices the
   * shared buffers start with, and was silently not drawn. Growing keeps the
   * buffer object, so vertex arrays bound to it still are.
   */
  private uploadToBuffer(target: number, buffer: WebGLBuffer | null, data: ArrayBufferView): void {
    const gl = this.renderer.context;
    gl.bindBuffer(target, buffer);
    if (!buffer) return;
    // Buffers made elsewhere size themselves on their first upload
    const capacity = this.bufferCapacity.get(buffer) ?? 0;
    if (data.byteLength > capacity) {
      const grown = Math.max(data.byteLength, capacity * 2);
      gl.bufferData(target, grown, gl.DYNAMIC_DRAW);
      this.bufferCapacity.set(buffer, grown);
    }
    gl.bufferSubData(target, 0, data);
  }

  /**
   * Draw vertices (as indexed triangles when indices are given) with the flat or
   * gradient program in use. Geometry that comes back unchanged in a later frame
   * (cached tessellations, their indices, stroke strips: the same arrays) is
   * drawn from buffers of its own, uploaded once. Uploading every shape into the
   * one shared buffer each frame made the GPU finish each draw before the next
   * upload, about a millisecond a shape: a traced picture of a thousand shapes
   * drew at 1 fps. Arrays made afresh each frame (posed meshes, ghosts) still go
   * through the shared buffers.
   */
  private drawGeometry(
    mode: number,
    vertices: Float32Array,
    indices: Uint32Array | null,
    count: number
  ): void {
    const gl = this.renderer.context;
    const geometry = this.staticGeometryFor(vertices, indices);
    if (geometry) {
      this.renderer.bindVAO(geometry.vao);
      if (indices) gl.drawElements(mode, count, gl.UNSIGNED_INT, 0);
      else gl.drawArrays(mode, 0, count);
      this.renderer.bindVAO(this.vao);
      return;
    }
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.vertexBuffer, vertices);
    if (indices) {
      this.uploadToBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer, indices);
      gl.drawElements(mode, count, gl.UNSIGNED_INT, 0);
    } else {
      gl.drawArrays(mode, 0, count);
    }
  }

  /** The geometry's own buffers: made when its arrays are drawn again in a later frame. */
  private staticGeometryFor(
    vertices: Float32Array,
    indices: Uint32Array | null
  ): StaticGeometry | null {
    const owner = this.staticGeometry.get(vertices);
    const existing = owner?.get(indices);
    if (existing) {
      existing.lastUsed = this.frame;
      return existing;
    }
    const seenBefore = (data: ArrayBufferView) => {
      const at = this.drawnInFrame.get(data);
      this.drawnInFrame.set(data, this.frame);
      return at !== undefined && at < this.frame;
    };
    const vertsBefore = seenBefore(vertices);
    const indicesBefore = indices ? seenBefore(indices) : true;
    if (!vertsBefore || !indicesBefore || !this.program) return null;

    const gl = this.renderer.context;
    const vao = this.renderer.createVAO();
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = indices ? gl.createBuffer() : null;
    if (!vertexBuffer || (indices && !indexBuffer)) {
      gl.deleteVertexArray(vao);
      if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
      return null;
    }
    this.renderer.bindVAO(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    // The flat and gradient programs share a_position's location (they share this.vao too)
    const location = attributeLocation(this.program, 'a_position');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    if (indices && indexBuffer) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }
    this.renderer.bindVAO(this.vao);

    const map = owner ?? new Map<Uint32Array | null, StaticGeometry>();
    if (!owner) this.staticGeometry.set(vertices, map);
    const geometry: StaticGeometry = {
      vao,
      vertexBuffer,
      indexBuffer,
      lastUsed: this.frame,
      owner: map,
      key: indices,
    };
    map.set(indices, geometry);
    this.staticGeometryList.push(geometry);
    return geometry;
  }

  /** Free the buffers of geometry not drawn for a while (shapes edited, deleted, hidden). */
  private sweepStaticGeometry(all = false): void {
    const gl = this.renderer.context;
    const keep: StaticGeometry[] = [];
    for (const geometry of this.staticGeometryList) {
      if (!all && this.frame - geometry.lastUsed < STATIC_UNUSED_AFTER) {
        keep.push(geometry);
        continue;
      }
      gl.deleteVertexArray(geometry.vao);
      gl.deleteBuffer(geometry.vertexBuffer);
      if (geometry.indexBuffer) gl.deleteBuffer(geometry.indexBuffer);
      geometry.owner.delete(geometry.key);
    }
    this.staticGeometryList = keep;
  }

  /** Set the symbol definitions registry so instances can be resolved during rendering. */
  setSymbolDefinitions(defs: Map<string, SymbolDefinition>): void {
    this.symbolDefinitions = defs;
  }

  /**
   * A node's skin data with weights for the geometry being drawn, which the
   * shape may have changed since it was bound (see fitSkinToVertices).
   */
  private fittedSkin(cached: TessellationCacheEntry, skinData: SkinData): SkinData {
    if (skinData.vertices.length === cached.vertices.length / 2) return skinData;
    if (cached.fittedSkin?.source !== skinData) {
      cached.fittedSkin = { source: skinData, skin: fitSkinToVertices(skinData, cached.vertices) };
    }
    return cached.fittedSkin.skin;
  }

  /** A node's skin data placed at its current transform (see placeSkinData). */
  private placedSkin(node: Node, skinData: SkinData): SkinData {
    // The local matrix as the scene graph builds it (geometry applies the anchor)
    const { position, rotation, scale } = node.transform;
    const local = mat3.compose(position, rotation, scale);
    return placeSkinData(skinData, [local.a, local.b, local.c, local.d, local.tx, local.ty]);
  }

  /** Whether bones are drawn. Exports leave rig helpers out of the artwork. */
  setDrawRigHelpers(draw: boolean): void {
    this.drawRigHelpers = draw;
  }

  /**
   * Draw a whole scene as an onion-skin ghost: rendered as it looks —
   * groups, child bones, masks, bound meshes, but not artboards' backgrounds
   * — into an off-screen buffer, then laid over what's drawn so far (the
   * ghost layer, between beginGhostLayer and endGhostLayer), tinted and faded.
   */
  renderGhostScene(
    sceneGraph: SceneGraph,
    viewProjectionMatrix: Matrix3,
    alpha: number,
    tintColor: [number, number, number]
  ): void {
    if (!this.program || !this.vao) return;
    this.symbolNodesLeft = SYMBOL_NODES_AT_MOST;
    const gl = this.renderer.context;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    this.ghostFramebuffers ??= new FramebufferManager(gl);

    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const entry = this.ghostFramebuffers.acquire(width, height);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // Alpha builds up as coverage, so the pass can be laid over cleanly
      setNormalBlending(gl);
      this.drawingGhost = true;
      this.render(sceneGraph, viewProjectionMatrix);
    } finally {
      this.drawingGhost = false;
      setNormalBlending(gl);
      gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
      gl.viewport(0, 0, width, height);
    }

    this.layGhostPass(entry.texture, tintColor, 0.5, alpha);
    this.ghostFramebuffers.release(entry);
  }

  /**
   * Gather the onion-skin ghosts drawn next (renderGhostScene) into one
   * layer, until endGhostLayer.
   */
  beginGhostLayer(): void {
    if (!this.program || !this.vao) return;
    const gl = this.renderer.context;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    this.ghostFramebuffers ??= new FramebufferManager(gl);
    this.releaseGhostLayer();

    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const entry = this.ghostFramebuffers.acquire(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.ghostLayer = { entry, previous, ready: false };
  }

  /**
   * The ghosts gathered: laid over what's drawn so far (the page), and kept
   * to lay over each artboard's background in the next render too — under
   * what's on it — so an artboard with a background doesn't hide them.
   */
  endGhostLayer(): void {
    const layer = this.ghostLayer;
    if (!layer || layer.ready) return;
    const gl = this.renderer.context;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.previous);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    layer.ready = true;
    this.layGhostPass(layer.entry.texture, [0, 0, 0], 0, 1);
  }

  private releaseGhostLayer(): void {
    if (this.ghostLayer) this.ghostFramebuffers?.release(this.ghostLayer.entry);
    this.ghostLayer = null;
  }

  /** Lay an off-screen ghost pass over what's drawn so far, its colours `tintAmount` to the tint. */
  private layGhostPass(
    texture: WebGLTexture,
    tintColor: [number, number, number],
    tintAmount: number,
    alpha: number
  ): void {
    if (!this.program || !this.vao) return;
    const gl = this.renderer.context;
    this.ghostComposite ??= createGhostComposite(this.renderer);
    const { program, quadVAO } = this.ghostComposite;
    const depthWasEnabled = gl.isEnabled(gl.DEPTH_TEST);
    if (depthWasEnabled) gl.disable(gl.DEPTH_TEST);
    this.renderer.useProgram(program);
    this.renderer.bindVAO(quadVAO);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.uniforms.u_texture ?? null, 0);
    gl.uniform3f(program.uniforms.u_tint ?? null, tintColor[0], tintColor[1], tintColor[2]);
    gl.uniform1f(program.uniforms.u_tintAmount ?? null, tintAmount);
    gl.uniform1f(program.uniforms.u_alpha ?? null, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (depthWasEnabled) gl.enable(gl.DEPTH_TEST);

    // Back to the shape program for what's drawn next
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);
  }

  /** Bones not drawn: those outside their Vitruvian controller's active group. */
  setHiddenBones(boneIds: Set<string> | null): void {
    this.hiddenBones = boneIds;
  }

  /**
   * Where a node is on the canvas, in device pixels the GL way up, grown by
   * its strokes: its effects are worked out round it (EffectRenderer). None
   * when its box doesn't say (skinned or distorted geometry, groups, symbols):
   * they're worked out over the whole canvas.
   */
  private effectBounds(
    node: Node,
    world: Matrix3,
    viewProjection: Matrix3,
    canvasWidth: number,
    canvasHeight: number
  ): PixelRect | undefined {
    if ('skinData' in node && node.skinData) return undefined;
    let box: [number, number, number, number];
    switch (node.type) {
      case 'rectangle':
      case 'ellipse':
      case 'polygon':
      case 'path':
        box = getNodeLocalBounds(node);
        break;
      case 'image':
      case 'video': {
        if (node.type === 'image' && node.vertexOffsets) return undefined;
        const { x: ax, y: ay } = node.transform.anchor;
        box = [-node.width * ax, -node.height * ay, node.width * (1 - ax), node.height * (1 - ay)];
        break;
      }
      case 'text': {
        const b = getTextLocalBounds(node);
        // Glyphs reach past their advance box: italics, accents, swashes
        const over = node.fontSize * 0.3;
        box = [b.x - over, b.y - over, b.x + b.width + over, b.y + b.height + over];
        break;
      }
      default:
        return undefined;
    }
    // A stroke reaches out to its width, a miter at a sharp corner further
    let stroke = 0;
    for (const s of node.type === 'image' || node.type === 'video' ? [] : node.strokes) {
      if (s.visible) stroke = Math.max(stroke, s.width * 2);
    }
    const [bx0, by0, bx1, by1] = [
      box[0] - stroke,
      box[1] - stroke,
      box[2] + stroke,
      box[3] + stroke,
    ];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of [
      [bx0, by0],
      [bx1, by0],
      [bx1, by1],
      [bx0, by1],
    ] as const) {
      const ndc = mat3.transformPoint(viewProjection, mat3.transformPoint(world, { x, y }));
      const px = (ndc.x * 0.5 + 0.5) * canvasWidth;
      const py = (ndc.y * 0.5 + 0.5) * canvasHeight;
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return undefined;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  private applyMaskUniforms(program: ShaderProgram): void {
    // Programs without mask support (effects, grid, overlays) carry no mask state.
    if (!program.uniforms.u_useMask) return;
    if (this.maskUniformVersions.get(program) === this.maskStateVersion) return;
    this.maskUniformVersions.set(program, this.maskStateVersion);

    const gl = this.renderer.context;
    const mask = this.activeMask;
    gl.uniform1i(program.uniforms.u_useMask, mask ? 1 : 0);
    gl.uniform1i(
      program.uniforms.u_maskMode ?? null,
      mask?.mode === 'alpha' ? 1 : mask?.mode === 'luminance' ? 2 : 0
    );
    gl.uniform1i(program.uniforms.u_maskPass ?? null, this.maskPassMode);
    gl.uniform1i(program.uniforms.u_maskTexture ?? null, MASK_TEXTURE_UNIT);
    gl.uniform2f(program.uniforms.u_maskOrigin ?? null, this.maskOrigin.x, this.maskOrigin.y);
  }

  /** Switch the mask sampled by subsequent draws, and whether they write a clip silhouette. */
  private setMaskState(mask: ActiveMask | null, passMode: number): void {
    this.activeMask = mask;
    this.maskPassMode = passMode;
    this.maskStateVersion++;

    // The mask unit is reserved for the current mask; image and post-process
    // shaders continue using their existing texture units.
    const gl = this.renderer.context;
    gl.activeTexture(gl.TEXTURE0 + MASK_TEXTURE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, mask?.entry.texture ?? null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * The direct child a group masks with, or null when the group is unmasked.
   * Hiding the mask source disables the mask (as in Figma) rather than hiding
   * all of the group's content.
   */
  private getMaskSource(group: GroupNode, getNode: (id: string) => Node | undefined): Node | null {
    if (!group.maskNodeId || !group.maskMode || group.booleanOp) return null;
    const maskNode = getNode(group.maskNodeId);
    if (!maskNode || maskNode.parent !== group.id || !maskNode.visible) return null;
    return maskNode;
  }

  /**
   * Render a mask source into an offscreen coverage texture and make it the
   * active mask for subsequent draws until the matching popMask().
   */
  private pushMask(
    groupId: string,
    maskNodeId: string,
    mode: MaskMode,
    drawMaskSource: () => void
  ): void {
    const gl = this.renderer.context;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const previous = this.activeMask;
    const savedOpacity = this.currentEffectiveOpacity;
    // A mask can begin inside an effect pass (e.g. a symbol with a drop
    // shadow), so restore that target instead of assuming the canvas.
    const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const scissorWasEnabled = gl.isEnabled(gl.SCISSOR_TEST);
    if (scissorWasEnabled) gl.disable(gl.SCISSOR_TEST);
    const entry = this.maskFramebufferManager.acquire(width, height);

    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (scissorWasEnabled) gl.enable(gl.SCISSOR_TEST);

      // Separate alpha blending keeps the mask texture's alpha channel correct.
      setNormalBlending(gl);
      // A nested mask source is itself limited by the enclosing mask.
      this.setMaskState(previous, mode === 'clip' ? 1 : 0);
      drawMaskSource();
    } finally {
      this.currentEffectiveOpacity = savedOpacity;
      setNormalBlending(gl);
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
      gl.viewport(0, 0, width, height);
    }

    this.maskStack.push({ groupId, maskNodeId, entry, previous });
    this.maskSourceNodeIds.add(maskNodeId);
    this.setMaskState({ entry, mode }, 0);
    if (this.program) {
      this.renderer.useProgram(this.program);
      this.renderer.bindVAO(this.vao);
      if (this.currentVPArray) {
        gl.uniformMatrix3fv(
          this.program.uniforms.u_viewProjection ?? null,
          false,
          this.currentVPArray
        );
      }
    }
  }

  private popMask(groupId: string): void {
    const frame = this.maskStack[this.maskStack.length - 1];
    if (!frame || frame.groupId !== groupId) return;
    this.maskStack.pop();
    this.maskSourceNodeIds.delete(frame.maskNodeId);
    this.setMaskState(frame.previous, 0);
    this.maskFramebufferManager.release(frame.entry);
    if (this.program) this.renderer.useProgram(this.program);
  }

  private beginSceneMask(group: GroupNode, sceneGraph: SceneGraph): void {
    const maskNode = this.getMaskSource(group, (id) => sceneGraph.getNode(id));
    if (!maskNode || !group.maskMode) return;
    this.pushMask(group.id, maskNode.id, group.maskMode, () => {
      // Coverage comes from the mask's own opacity: the group's (and its
      // ancestors') opacity already applies to the masked content itself.
      this.currentEffectiveOpacity = maskNode.opacity;
      this.renderNodeGeometry(maskNode, sceneGraph.getWorldTransform(maskNode.id), sceneGraph);
    });
  }

  private renderNodeGeometry(node: Node, worldTransform: Matrix3, sceneGraph: SceneGraph): void {
    if (
      node.type !== 'bone' &&
      node.type !== 'group' &&
      node.type !== 'text' &&
      'skinData' in node &&
      node.skinData
    ) {
      if (node.type === 'image') this.renderSkinnedImage(node, sceneGraph);
      else this.renderSkinnedNode(node, sceneGraph);
      return;
    }

    switch (node.type) {
      case 'rectangle':
        this.renderRectangle(node, worldTransform);
        break;
      case 'ellipse':
        this.renderEllipse(node, worldTransform);
        break;
      case 'polygon':
        this.renderPolygon(node, worldTransform);
        break;
      case 'path':
        this.renderPath(node, worldTransform);
        break;
      case 'text':
        this.renderText(node, worldTransform);
        break;
      case 'image':
        this.renderImage(node, worldTransform);
        break;
      case 'video':
        this.renderVideo(node, worldTransform);
        break;
      case 'bone':
        this.renderBone(node, worldTransform);
        break;
    }
  }

  // --------------------------------------------------------------------------
  // Initialization
  // --------------------------------------------------------------------------

  private initializeShaders(): void {
    this.program = this.renderer.createShaderProgram(
      'shape',
      SHAPE_VERTEX_SHADER,
      SHAPE_FRAGMENT_SHADER,
      ['a_position'],
      ['u_viewProjection', 'u_model', 'u_color', ...MASK_UNIFORM_NAMES]
    );

    this.gradientProgram = this.renderer.createShaderProgram(
      'shape-gradient',
      GRADIENT_VERTEX_SHADER,
      GRADIENT_FRAGMENT_SHADER,
      ['a_position'],
      [
        'u_viewProjection',
        'u_model',
        'u_gradientType',
        'u_stopCount',
        'u_bounds',
        'u_angle',
        'u_center',
        'u_radius',
        'u_focal',
        'u_opacity',
        'u_gradStart',
        'u_gradEnd',
        ...MASK_UNIFORM_NAMES,
        ...Array.from({ length: MAX_GRADIENT_STOPS }, (_, i) => `u_stops[${i}]`),
        ...Array.from({ length: MAX_GRADIENT_STOPS }, (_, i) => `u_offsets[${i}]`),
      ]
    );

    this.weightProgram = this.renderer.createShaderProgram(
      'shape-weight',
      WEIGHT_VERTEX_SHADER,
      WEIGHT_FRAGMENT_SHADER,
      ['a_position', 'a_color'],
      ['u_viewProjection', 'u_model', 'u_alpha', ...MASK_UNIFORM_NAMES]
    );

    this.textureProgram = this.renderer.createShaderProgram(
      'shape-texture',
      TEXTURE_VERTEX_SHADER,
      TEXTURE_FRAGMENT_SHADER,
      ['a_position', 'a_texCoord'],
      [
        'u_viewProjection',
        'u_model',
        'u_texture',
        'u_opacity',
        'u_tintColor',
        'u_brightness',
        'u_contrast',
        'u_saturation',
        'u_hue',
        'u_exposure',
        'u_temperature',
        'u_rectSize',
        'u_cornerRadius',
        'u_premultiplied',
        ...MASK_UNIFORM_NAMES,
      ]
    );

    // GPU skinning shaders
    const boneMatrixUniforms = Array.from(
      { length: MAX_BONES_GPU },
      (_, i) => `u_boneMatrices[${i}]`
    );

    this.skinnedProgram = this.renderer.createShaderProgram(
      'shape-skinned',
      SKINNED_VERTEX_SHADER,
      SHAPE_FRAGMENT_SHADER,
      ['a_position', 'a_boneIndices', 'a_boneWeights'],
      ['u_viewProjection', 'u_color', ...MASK_UNIFORM_NAMES, ...boneMatrixUniforms]
    );

    this.skinnedGradientProgram = this.renderer.createShaderProgram(
      'shape-skinned-gradient',
      SKINNED_GRADIENT_VERTEX_SHADER,
      GRADIENT_FRAGMENT_SHADER,
      ['a_position', 'a_boneIndices', 'a_boneWeights'],
      [
        'u_viewProjection',
        'u_gradientType',
        'u_stopCount',
        'u_bounds',
        'u_angle',
        'u_center',
        'u_radius',
        'u_focal',
        'u_opacity',
        'u_gradStart',
        'u_gradEnd',
        ...MASK_UNIFORM_NAMES,
        ...Array.from({ length: MAX_GRADIENT_STOPS }, (_, i) => `u_stops[${i}]`),
        ...Array.from({ length: MAX_GRADIENT_STOPS }, (_, i) => `u_offsets[${i}]`),
        ...boneMatrixUniforms,
      ]
    );
  }

  private initializeBuffers(): void {
    const gl = this.renderer.context;

    // Create VAO
    this.vao = this.renderer.createVAO();
    this.renderer.bindVAO(this.vao);

    // Create vertex buffer
    this.vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW);
    if (this.vertexBuffer) this.bufferCapacity.set(this.vertexBuffer, this.vertices.byteLength);

    // Create index buffer
    this.indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.indices.byteLength, gl.DYNAMIC_DRAW);
    if (this.indexBuffer) this.bufferCapacity.set(this.indexBuffer, this.indices.byteLength);

    if (this.program) {
      gl.enableVertexAttribArray(attributeLocation(this.program, 'a_position'));
      gl.vertexAttribPointer(
        attributeLocation(this.program, 'a_position'),
        2,
        gl.FLOAT,
        false,
        0,
        0
      );
    }

    this.renderer.bindVAO(null);
  }

  private initializeSkinnedBuffers(): void {
    const gl = this.renderer.context;
    if (!this.skinnedProgram) return;

    this.skinnedVAO = this.renderer.createVAO();
    this.renderer.bindVAO(this.skinnedVAO);

    // Interleaved buffer: [position(2f), boneIndices(4f), boneWeights(4f)] = 10 floats/vertex
    // stride = 10 * 4 = 40 bytes
    this.skinnedVertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skinnedVertexBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      MAX_VERTICES * 10 * Float32Array.BYTES_PER_ELEMENT,
      gl.DYNAMIC_DRAW
    );

    const stride = 10 * Float32Array.BYTES_PER_ELEMENT; // 40 bytes

    // a_position at offset 0 (2 floats)
    gl.enableVertexAttribArray(attributeLocation(this.skinnedProgram, 'a_position'));
    gl.vertexAttribPointer(
      attributeLocation(this.skinnedProgram, 'a_position'),
      2,
      gl.FLOAT,
      false,
      stride,
      0
    );

    // a_boneIndices at offset 8 (4 floats)
    gl.enableVertexAttribArray(attributeLocation(this.skinnedProgram, 'a_boneIndices'));
    gl.vertexAttribPointer(
      attributeLocation(this.skinnedProgram, 'a_boneIndices'),
      4,
      gl.FLOAT,
      false,
      stride,
      2 * Float32Array.BYTES_PER_ELEMENT
    );

    // a_boneWeights at offset 24 (4 floats)
    gl.enableVertexAttribArray(attributeLocation(this.skinnedProgram, 'a_boneWeights'));
    gl.vertexAttribPointer(
      attributeLocation(this.skinnedProgram, 'a_boneWeights'),
      4,
      gl.FLOAT,
      false,
      stride,
      6 * Float32Array.BYTES_PER_ELEMENT
    );

    // Share index buffer from main VAO
    if (this.indexBuffer) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    }

    this.renderer.bindVAO(null);
  }

  private initializeWeightBuffers(): void {
    const gl = this.renderer.context;
    if (!this.weightProgram) return;

    this.weightVAO = this.renderer.createVAO();
    this.renderer.bindVAO(this.weightVAO);

    this.weightVertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.weightVertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_VERTICES * 2 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attributeLocation(this.weightProgram, 'a_position'));
    gl.vertexAttribPointer(
      attributeLocation(this.weightProgram, 'a_position'),
      2,
      gl.FLOAT,
      false,
      0,
      0
    );

    this.weightColorBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.weightColorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_VERTICES * 3 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attributeLocation(this.weightProgram, 'a_color'));
    gl.vertexAttribPointer(
      attributeLocation(this.weightProgram, 'a_color'),
      3,
      gl.FLOAT,
      false,
      0,
      0
    );

    this.renderer.bindVAO(null);
  }

  private initializeTextureBuffers(): void {
    const gl = this.renderer.context;
    if (!this.textureProgram) return;

    // Create VAO for texture quad
    this.textureVAO = this.renderer.createVAO();
    this.renderer.bindVAO(this.textureVAO);

    // Interleaved buffer: position (vec2) + texcoord (vec2) = 4 floats per vertex, 4 vertices
    this.textureVertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.textureVertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, 4 * 4 * Float32Array.BYTES_PER_ELEMENT, gl.DYNAMIC_DRAW);

    const stride = 4 * Float32Array.BYTES_PER_ELEMENT; // 4 floats per vertex
    // a_position at location 0
    gl.enableVertexAttribArray(attributeLocation(this.textureProgram, 'a_position'));
    gl.vertexAttribPointer(
      attributeLocation(this.textureProgram, 'a_position'),
      2,
      gl.FLOAT,
      false,
      stride,
      0
    );
    // a_texCoord at location 1
    gl.enableVertexAttribArray(attributeLocation(this.textureProgram, 'a_texCoord'));
    gl.vertexAttribPointer(
      attributeLocation(this.textureProgram, 'a_texCoord'),
      2,
      gl.FLOAT,
      false,
      stride,
      2 * Float32Array.BYTES_PER_ELEMENT
    );

    this.renderer.bindVAO(null);
  }

  // --------------------------------------------------------------------------
  // Texture Cache
  // --------------------------------------------------------------------------

  /**
   * Get or load a WebGL texture from a src (data URI or URL).
   * Returns null if the image is still loading.
   */
  getTexture(src: string): WebGLTexture | null {
    const cached = this.textureCache.get(src);
    if (cached) return cached;
    if (!isDocumentImage(src)) return null;

    // Already loading? The frame shows it once it's here
    if (this.pendingImages.has(src)) {
      this.incomplete = true;
      return null;
    }

    // Failed lately: not tried again on every frame
    const failedAt = this.failedImages.get(src);
    if (failedAt !== undefined && Date.now() - failedAt < IMAGE_RETRY_MS) return null;
    this.failedImages.delete(src);

    // Start async load
    this.incomplete = true;
    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${src.slice(0, 50)}`));
      img.src = src;
    });

    this.pendingImages.set(src, promise);
    // disposeTexture, clearTextures or dispose drop the pending entry; then the
    // image makes no texture (nothing would delete it), and a newer load of the
    // same image keeps its own entry.
    const stillWanted = () => this.pendingImages.get(src) === promise;

    promise
      .then((img) => {
        if (!stillWanted()) return;
        this.pendingImages.delete(src);
        const gl = this.renderer.context;
        const texture = gl.createTexture();
        if (!texture) return;

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_2D, null);

        this.textureCache.set(src, texture);
        this.loadedImages.set(src, img);
      })
      .catch(() => {
        if (!stillWanted()) return;
        this.pendingImages.delete(src);
        this.failedImages.set(src, Date.now());
      });

    return null;
  }

  /**
   * Synchronously load an image and create a WebGL texture.
   * Used by the export pipeline where async loading is not viable.
   */
  loadTextureSync(src: string): WebGLTexture | null {
    const known = this.textureCache.get(src);
    if (known !== undefined) return known;
    if (!isDocumentImage(src)) return null;

    const gl = this.renderer.context;
    const img = new Image();
    // For data URIs this is synchronous in most browsers
    img.src = src;

    // If the image loaded synchronously (data URI), create texture immediately
    if (img.complete && img.naturalWidth > 0) {
      const texture = gl.createTexture();
      if (!texture) return null;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.textureCache.set(src, texture);
      this.loadedImages.set(src, img);
      return texture;
    }

    return null;
  }

  /**
   * Pre-load all image textures for the given nodes (async).
   * Must be awaited before rendering to ensure images are available.
   */
  async preloadTextures(
    nodes: import('@quar/types').Node[],
    sceneGraph: SceneGraph
  ): Promise<void> {
    const imageSrcs = new Set<string>();
    // Symbol instances draw their definition's nodes, images among them
    const seenSymbols = new Set<string>();
    const collect = (node: import('@quar/types').Node) => {
      if (node.type === 'image' && node.src) imageSrcs.add(node.src);
      if (node.type === 'symbol-instance' && !seenSymbols.has(node.symbolId)) {
        seenSymbols.add(node.symbolId);
        for (const inner of this.symbolDefinitions.get(node.symbolId)?.sceneGraphJSON.nodes ?? []) {
          collect(inner);
        }
      }
    };
    for (const node of nodes) {
      collect(node);
      // Also collect from descendants
      for (const desc of sceneGraph.getDescendants(node.id)) collect(desc);
    }

    const gl = this.renderer.context;
    const promises: Promise<void>[] = [];

    for (const src of imageSrcs) {
      if (this.textureCache.has(src) || !isDocumentImage(src)) continue;

      // Try sync first (works for data URIs)
      if (this.loadTextureSync(src)) continue;

      // Fall back to async load
      promises.push(
        new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            // Disposed meanwhile: nothing would delete the texture
            const texture = this.disposed ? null : gl.createTexture();
            if (texture) {
              gl.bindTexture(gl.TEXTURE_2D, texture);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
              gl.generateMipmap(gl.TEXTURE_2D);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.bindTexture(gl.TEXTURE_2D, null);
              this.textureCache.set(src, texture);
              this.loadedImages.set(src, img);
            }
            resolve();
          };
          img.onerror = () => resolve(); // Skip failed images
          img.src = src;
        })
      );
    }

    if (promises.length > 0) {
      await Promise.all(promises);
    }
  }

  /**
   * Dispose a specific texture from cache
   */
  disposeTexture(src: string): void {
    const texture = this.textureCache.get(src);
    if (texture) {
      this.renderer.context.deleteTexture(texture);
      this.textureCache.delete(src);
    }
    this.pendingImages.delete(src);
    this.failedImages.delete(src);
    this.loadedImages.delete(src);
    this.alphaMasks.delete(src);
  }

  /** Delete every cached GPU texture (e.g. when the whole scene is replaced). */
  clearTextures(): void {
    const gl = this.renderer.context;
    for (const texture of this.textureCache.values()) {
      gl.deleteTexture(texture);
    }
    this.textureCache.clear();
    this.pendingImages.clear();
    this.failedImages.clear();
    this.loadedImages.clear();
    this.alphaMasks.clear();
    this.sweepVideoTextures(true);
  }

  // --------------------------------------------------------------------------
  // Video Textures
  // --------------------------------------------------------------------------

  /**
   * Whether a frame drawn since last asked couldn't show everything yet — a
   * picture still loading, a video layer (its picture changes as it plays or
   * is decoded) — and forget it. A canvas that draws on demand draws the next
   * frame too (T4.6).
   */
  takeIncomplete(): boolean {
    const was = this.incomplete;
    this.incomplete = false;
    return was;
  }

  /** Where video layers' pictures come from (null: they draw nothing). */
  setVideoFrames(provider: VideoFrameProvider | null): void {
    this.videoFrames = provider;
  }

  /**
   * The texture holding the picture a video layer shows now, uploaded only
   * when the picture's key changes: into the texture it has when the size is
   * the same, else made again. No mipmaps — they'd be made again for every
   * frame shown; videos are drawn about their own size, linearly filtered.
   * Null when it shows nothing, or its picture couldn't be uploaded (a frame
   * closed meanwhile): it's tried again on the next frame.
   */
  private videoTexture(node: VideoNode): WebGLTexture | null {
    // Its picture changes as it plays or is decoded, unasked: drawn again next frame
    this.incomplete = true;
    let frame: VideoFrameImage | null;
    try {
      frame = this.videoFrames?.(node) ?? null;
    } catch {
      // A layer whose picture can't be had (damaged data) draws nothing, the rest go on
      return null;
    }
    if (!frame) return null;
    let entry = this.videoTextures.get(node.id);
    if (entry?.key === frame.key) {
      entry.lastUsed = this.frame;
      return entry.texture;
    }
    const { width, height } = textureSourceSize(frame.source);
    if (!(width > 0 && height > 0)) return null;

    const gl = this.renderer.context;
    if (!entry) {
      const texture = gl.createTexture();
      if (!texture) return null;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      entry = { texture, key: null, width: 0, height: 0, lastUsed: this.frame };
      this.videoTextures.set(node.id, entry);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    }
    entry.lastUsed = this.frame;
    try {
      // Premultiplied, as a canvas holds it: see-through edges filter without dark
      // fringes (the picture shader takes the colour back)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (entry.width === width && entry.height === height) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame.source);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame.source);
        entry.width = width;
        entry.height = height;
      }
      entry.key = frame.key;
    } catch {
      // What's in the texture now is unknown: uploaded whole next time
      entry.key = null;
      entry.width = 0;
      entry.height = 0;
    } finally {
      // Pictures are uploaded straight
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    return entry.key === null ? null : entry.texture;
  }

  /** Free a video layer's texture (the layer is gone). */
  disposeVideoTexture(nodeId: string): void {
    const entry = this.videoTextures.get(nodeId);
    if (!entry) return;
    this.renderer.context.deleteTexture(entry.texture);
    this.videoTextures.delete(nodeId);
  }

  /** Free the textures of video layers not drawn for a while (hidden, outside their clips), or all. */
  private sweepVideoTextures(all = false): void {
    for (const [nodeId, entry] of this.videoTextures) {
      if (all || this.frame - entry.lastUsed >= STATIC_UNUSED_AFTER) {
        this.disposeVideoTexture(nodeId);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Tessellation Cache
  // --------------------------------------------------------------------------

  /**
   * Get or compute tessellated vertices and earcut fill indices for a node.
   * Returns cached result if geometry hasn't changed.
   */
  private getCachedTessellation(
    nodeId: string,
    node: Node,
    /** The outline's points, built only when the cache can't be used */
    pathPoints: () => import('@quar/types').PathPoint[],
    closed: boolean,
    tolerance: number
  ): { vertices: Float32Array; fillIndices: number[] } {
    const geoKey = buildGeometryKey(node);
    const cached = this.geometryCache.get(nodeId);

    if (cached && cached.geoKey === geoKey) {
      return { vertices: cached.vertices, fillIndices: cached.fillIndices };
    }

    // Compute fresh tessellation
    const vertices = tessellatePathToVertices(pathPoints(), closed, tolerance);
    const numVerts = vertices.length / 2;
    const fillIndices = numVerts >= 3 ? earcut(vertices.subarray(0, numVerts * 2)) : [];

    // Store in cache
    const entry: TessellationCacheEntry = {
      geoKey,
      vertices,
      fillIndices: Array.from(fillIndices),
      strokeCache: new Map<string, Float32Array>(),
    };
    this.geometryCache.set(nodeId, entry);

    return { vertices, fillIndices: entry.fillIndices };
  }

  /**
   * Get or compute the stroke outline for a stroke configuration, kept in the
   * node's cache entry (`part` tells a text's or compound path's contours apart).
   */
  private getCachedStrokeOutline(
    nodeId: string,
    part: string,
    vertices: Float32Array,
    strokeWidth: number,
    closed: boolean,
    align: string,
    widthProfile?: number[]
  ): Float32Array | null {
    const numVertices = vertices.length / 2;
    if (numVertices < 2) return null;

    const profileKey = widthProfile ? `:wp${widthProfile.join(',')}` : '';
    const strokeKey = `${part}|${strokeWidth}:${align}${profileKey}`;
    const cached = this.geometryCache.get(nodeId);

    if (cached) {
      const strokeCached = cached.strokeCache.get(strokeKey);
      if (strokeCached) return strokeCached;
    }

    const outline = generateStrokeOutlineVertices(
      vertices,
      numVertices,
      strokeWidth,
      closed,
      align as 'center' | 'inside' | 'outside',
      widthProfile
    );
    if (outline.length / 2 < 3) return null;

    if (cached) {
      cached.strokeCache.set(strokeKey, outline);
    }

    return outline;
  }

  /**
   * Remove a node's cache entry (call when node is removed from scene)
   */
  invalidateCache(nodeId: string): void {
    this.geometryCache.delete(nodeId);
  }

  /**
   * Clear the entire tessellation cache
   */
  clearCache(): void {
    this.geometryCache.clear();
  }

  // --------------------------------------------------------------------------
  // Rendering
  // --------------------------------------------------------------------------

  /**
   * Render all shapes in the scene graph
   */
  render(
    sceneGraph: SceneGraph,
    viewProjectionMatrix: Matrix3,
    _selectedIds: Set<string> = new Set(),
    skipNodeId?: string | null,
    morphOffsets?: Map<string, Float32Array>,
    exportNodeIds?: string[]
  ): void {
    if (!this.program || !this.vao) return;
    // Checked here; the effect passes below call back into it
    const program = this.program;
    this.frame++;
    this.symbolNodesLeft = SYMBOL_NODES_AT_MOST;
    if (this.frame % STATIC_SWEEP_EVERY === 0) {
      this.sweepStaticGeometry();
      this.sweepVideoTextures();
    }

    const gl = this.renderer.context;

    // Set up shader program
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);

    // Set view-projection matrix
    const vpArray = mat3.toFloat32Array(viewProjectionMatrix);
    gl.uniformMatrix3fv(this.program.uniforms.u_viewProjection ?? null, false, vpArray);

    // Also set on gradient program if available
    if (this.gradientProgram) {
      this.renderer.useProgram(this.gradientProgram);
      gl.uniformMatrix3fv(this.gradientProgram.uniforms.u_viewProjection ?? null, false, vpArray);
      this.renderer.useProgram(this.program);
    }

    // Also set on skinned programs if available
    if (this.skinnedProgram) {
      this.renderer.useProgram(this.skinnedProgram);
      gl.uniformMatrix3fv(this.skinnedProgram.uniforms.u_viewProjection ?? null, false, vpArray);
      this.renderer.useProgram(this.program);
    }
    if (this.skinnedGradientProgram) {
      this.renderer.useProgram(this.skinnedGradientProgram);
      gl.uniformMatrix3fv(
        this.skinnedGradientProgram.uniforms.u_viewProjection ?? null,
        false,
        vpArray
      );
      this.renderer.useProgram(this.program);
    }

    // Cache VP array for texture program
    this.currentVPArray = vpArray;

    // Store morph offsets for skinned node rendering
    this.currentMorphOffsets = morphOffsets;

    // Get canvas dimensions for effect rendering
    const canvasWidth = gl.drawingBufferWidth;
    const canvasHeight = gl.drawingBufferHeight;
    // Effects are sized in document units: this many device pixels to one
    const effectScale = effectScaleOf(viewProjectionMatrix, canvasWidth);

    // Scissor stack for artboard clipping
    const scissorStack: { x: number; y: number; w: number; h: number }[] = [];

    const pushScissor = (sx: number, sy: number, sw: number, sh: number) => {
      if (scissorStack.length > 0) {
        // Intersect with current top
        const top = scissorStack[scissorStack.length - 1]!;
        const ix1 = Math.max(sx, top.x);
        const iy1 = Math.max(sy, top.y);
        const ix2 = Math.min(sx + sw, top.x + top.w);
        const iy2 = Math.min(sy + sh, top.y + top.h);
        sx = ix1;
        sy = iy1;
        sw = Math.max(0, ix2 - ix1);
        sh = Math.max(0, iy2 - iy1);
      }
      scissorStack.push({ x: sx, y: sy, w: sw, h: sh });
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(sx, sy, sw, sh);
    };

    const popScissor = () => {
      scissorStack.pop();
      if (scissorStack.length === 0) {
        gl.disable(gl.SCISSOR_TEST);
      } else {
        const top = scissorStack[scissorStack.length - 1]!;
        gl.scissor(top.x, top.y, top.w, top.h);
      }
    };

    this.maskStack = [];
    this.maskSourceNodeIds.clear();
    this.setMaskState(null, 0);

    // The shape programs, as an effect pass leaves them changed: set again
    // for what it draws and for what's drawn after it
    const setShapePrograms = () => {
      this.renderer.useProgram(program);
      this.renderer.bindVAO(this.vao);
      gl.uniformMatrix3fv(program.uniforms.u_viewProjection ?? null, false, vpArray);
      if (this.gradientProgram) {
        this.renderer.useProgram(this.gradientProgram);
        gl.uniformMatrix3fv(this.gradientProgram.uniforms.u_viewProjection ?? null, false, vpArray);
        this.renderer.useProgram(program);
      }
      this.currentVPArray = vpArray;
    };

    const enterNode = (node: Node): boolean | void => {
      // Skip node being edited (e.g. text node with active overlay)
      if (skipNodeId && node.id === skipNodeId) return;

      // A group's effects and blend mode apply to it as a whole, as a symbol
      // instance's do: its layers (masked, if it masks) are drawn together
      // off screen first. Groups without any are drawn straight through.
      if (
        node.type === 'group' &&
        !node.booleanOp &&
        !this.maskSourceNodeIds.has(node.id) &&
        this.effectRenderer.needsMultiPass(node.effects, node.blendMode)
      ) {
        const group = node;
        this.effectRenderer.renderNodeWithEffects(
          group.effects,
          group.blendMode,
          () => {
            setShapePrograms();
            if (group.maskMode && group.maskNodeId) this.beginSceneMask(group, sceneGraph);
            sceneGraph.traverseVisible(enterNode, exitNode, group.children);
            this.popMask(group.id);
          },
          canvasWidth,
          canvasHeight,
          effectScale
        );
        setShapePrograms();
        return false; // its layers were drawn in the pass
      }

      if (node.type === 'group' && node.maskMode && node.maskNodeId && !node.booleanOp) {
        this.beginSceneMask(node, sceneGraph);
        return;
      }

      // The mask source defines coverage but is not itself part of the output.
      if (this.maskSourceNodeIds.has(node.id)) return false;

      // Skip IK target and vitruvian nodes (no geometry to render)
      if (node.type === 'ik-target' || node.type === 'vitruvian') return;

      const worldTransform = sceneGraph.getWorldTransform(node.id);
      this.currentEffectiveOpacity = sceneGraph.getEffectiveOpacity(node.id);

      // Symbol instance: resolve and render master's children
      if (node.type === 'symbol-instance') {
        const inst = node;
        if (!this.symbolDefinitions.has(inst.symbolId)) return false; // skip if definition missing

        const renderSymbolChildren = () => this.renderSymbolContent(inst, worldTransform);

        if (this.effectRenderer.needsMultiPass(node.effects, node.blendMode)) {
          this.effectRenderer.renderNodeWithEffects(
            node.effects,
            node.blendMode,
            () => {
              setShapePrograms();
              renderSymbolChildren();
            },
            canvasWidth,
            canvasHeight,
            effectScale
          );
          setShapePrograms();
        } else {
          renderSymbolChildren();
        }
        return false; // skip empty children array
      }

      // Artboard: render background and set up scissor clipping
      if (node.type === 'artboard') {
        // A ghost of it would cover the artboard: ghosts are of what's on it
        if (!this.drawingGhost) this.renderArtboardBackground(node, worldTransform);
        // Its screen-space scissor rect, from its bounds
        const pushArtboardScissor = () => {
          const hw = node.width / 2;
          const hh = node.height / 2;
          // Artboard corners in local space (anchor 0.5,0.5)
          const corners = [
            mat3.transformPoint(worldTransform, { x: -hw, y: -hh }),
            mat3.transformPoint(worldTransform, { x: hw, y: -hh }),
            mat3.transformPoint(worldTransform, { x: hw, y: hh }),
            mat3.transformPoint(worldTransform, { x: -hw, y: hh }),
          ];
          // Transform world coords through VP to NDC
          const screenCorners = corners.map((c) => {
            const ndc = mat3.transformPoint(viewProjectionMatrix, c);
            // NDC to screen pixels
            return {
              x: (ndc.x * 0.5 + 0.5) * canvasWidth,
              y: (ndc.y * 0.5 + 0.5) * canvasHeight, // GL scissor Y is bottom-up (matches NDC)
            };
          });
          const minX = Math.min(...screenCorners.map((c) => c.x));
          const minY = Math.min(...screenCorners.map((c) => c.y));
          const maxX = Math.max(...screenCorners.map((c) => c.x));
          const maxY = Math.max(...screenCorners.map((c) => c.y));
          pushScissor(
            Math.floor(minX),
            Math.floor(minY),
            Math.ceil(maxX - minX),
            Math.ceil(maxY - minY)
          );
        };
        // The onion-skin ghosts show over its background, under what's on it
        const layer = this.ghostLayer;
        if (layer?.ready && !this.drawingGhost && node.fills.some((fill) => fill.visible)) {
          pushArtboardScissor();
          this.layGhostPass(layer.entry.texture, [0, 0, 0], 0, 1);
          popScissor();
        }
        if (node.clipContent) pushArtboardScissor();
        return; // continue into children
      }

      // Boolean group: render computed result, skip children
      if (node.type === 'group' && node.booleanOp) {
        const groupNode = node;
        const renderBoolGroup = () => {
          this.renderBooleanGroup(groupNode, worldTransform, sceneGraph);
        };

        if (this.effectRenderer.needsMultiPass(node.effects, node.blendMode)) {
          this.effectRenderer.renderNodeWithEffects(
            node.effects,
            node.blendMode,
            () => {
              setShapePrograms();
              renderBoolGroup();
            },
            canvasWidth,
            canvasHeight,
            effectScale
          );
          setShapePrograms();
        } else {
          renderBoolGroup();
        }
        return false; // skip children — they are rendered as part of the boolean result
      }

      const renderShape = () => {
        // A node it can't draw is left out (reported once); the rest still draws
        try {
          this.renderNodeGeometry(node, worldTransform, sceneGraph);
        } catch (error) {
          if (!this.undrawable.has(node.id)) {
            this.undrawable.add(node.id);
            console.warn(`Couldn't draw ${node.name || node.id}:`, error);
          }
        }
      };

      // Check if node needs multi-pass rendering (effects or blend mode)
      if (this.effectRenderer.needsMultiPass(node.effects, node.blendMode)) {
        this.effectRenderer.renderNodeWithEffects(
          node.effects,
          node.blendMode,
          () => {
            // Re-setup shader state since effect renderer may have changed it
            setShapePrograms();
            renderShape();
          },
          canvasWidth,
          canvasHeight,
          effectScale,
          this.effectBounds(node, worldTransform, viewProjectionMatrix, canvasWidth, canvasHeight)
        );
        // Restore shader state for next node
        setShapePrograms();
      } else {
        // Fast path: no effects, normal blend mode — render directly
        renderShape();
      }
      return; // explicit void return (callback returns boolean | void)
    };
    const exitNode = (node: Node): void => {
      // onExitNode: pop scissor when leaving a clipping artboard
      if (node.type === 'artboard' && node.clipContent) {
        popScissor();
      }
      if (node.type === 'group' && node.maskMode && node.maskNodeId) {
        this.popMask(node.id);
      }
    };

    // Traverse and render visible shapes
    sceneGraph.traverseVisible(enterNode, exitNode, exportNodeIds);

    while (this.maskStack.length > 0) {
      this.popMask(this.maskStack[this.maskStack.length - 1]!.groupId);
    }
    this.setMaskState(null, 0);

    // The gathered ghosts were for this frame
    if (this.ghostLayer?.ready && !this.drawingGhost) this.releaseGhostLayer();

    this.renderer.bindVAO(null);
  }

  /**
   * Render a single node (used for preview during drawing)
   */
  renderNode(node: Node, viewProjectionMatrix: Matrix3): void {
    if (!this.program || !this.vao || !node.visible) return;
    // Standalone node rendering — use the node's own opacity (no parent chain)
    this.currentEffectiveOpacity = node.opacity;

    const gl = this.renderer.context;

    // Set up shader program
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);

    // Set view-projection matrix
    const vpArray = mat3.toFloat32Array(viewProjectionMatrix);
    gl.uniformMatrix3fv(this.program.uniforms.u_viewProjection ?? null, false, vpArray);

    if (this.gradientProgram) {
      this.renderer.useProgram(this.gradientProgram);
      gl.uniformMatrix3fv(this.gradientProgram.uniforms.u_viewProjection ?? null, false, vpArray);
      this.renderer.useProgram(this.program);
    }

    // Cache VP array for texture program
    this.currentVPArray = vpArray;

    // Create world matrix from node transform (geometry applies the anchor)
    const worldMatrix = mat3.compose(
      node.transform.position,
      node.transform.rotation,
      node.transform.scale
    );

    switch (node.type) {
      case 'rectangle':
        this.renderRectangle(node, worldMatrix);
        break;
      case 'ellipse':
        this.renderEllipse(node, worldMatrix);
        break;
      case 'polygon':
        this.renderPolygon(node, worldMatrix);
        break;
      case 'path':
        this.renderPath(node, worldMatrix);
        break;
      case 'text':
        this.renderText(node, worldMatrix);
        break;
      case 'image':
        this.renderImage(node, worldMatrix);
        break;
      case 'video':
        this.renderVideo(node, worldMatrix);
        break;
      case 'bone':
        this.renderBone(node, worldMatrix);
        break;
      case 'artboard':
        this.renderArtboardBackground(node, worldMatrix);
        break;
    }

    this.renderer.bindVAO(null);
  }

  /**
   * Render what a symbol instance draws — its symbol's nodes with the
   * instance's overrides — under the instance's world transform. `within`
   * lists the symbols this one is already drawn inside of: an instance of one
   * of those (a symbol placed in itself) draws nothing, rather than forever.
   */
  private renderSymbolContent(
    inst: SymbolInstanceNode,
    worldTransform: Matrix3,
    within: ReadonlySet<string> = new Set()
  ): void {
    // Not in itself, nor deeper than symbols go, nor past the frame's share
    if (within.has(inst.symbolId) || within.size >= MAX_SYMBOL_DEPTH) return;
    if (this.symbolNodesLeft <= 0) return;
    const definition = this.symbolDefinitions.get(inst.symbolId);
    if (!definition) return;

    const resolvedNodes = resolveSymbolInstance(inst, definition);
    const nodeMap = new Map<string, Node>();
    for (const rn of resolvedNodes) nodeMap.set(rn.id, rn);

    const inside = new Set(within).add(inst.symbolId);
    // A node listed twice (or as its own child) draws once
    const drawn = new Set<string>();
    for (const child of getResolvedRootNodes(resolvedNodes, definition)) {
      this.renderResolvedNode(child, worldTransform, nodeMap, inside, drawn);
    }
  }

  /**
   * Render a resolved node from a symbol definition, with a parent transform.
   * Dispatches to existing render methods based on node type. `within` lists
   * the symbols the node is drawn inside of.
   */
  private renderResolvedNode(
    node: Node,
    parentTransform: Matrix3,
    nodeMap: Map<string, Node>,
    within: ReadonlySet<string>,
    drawn: Set<string>
  ): void {
    if (drawn.has(node.id)) return;
    drawn.add(node.id);
    if (this.symbolNodesLeft-- <= 0) return;
    if (!node.visible) return;
    if (node.type === 'ik-target' || node.type === 'vitruvian') return;

    // Compute the node's world transform relative to parent (geometry applies the anchor)
    const localMatrix = mat3.compose(
      node.transform.position,
      node.transform.rotation,
      node.transform.scale
    );
    const worldTransform = mat3.multiply(parentTransform, localMatrix);

    const savedOpacity = this.currentEffectiveOpacity;
    this.currentEffectiveOpacity *= node.opacity;

    switch (node.type) {
      case 'rectangle':
        this.renderRectangle(node, worldTransform);
        break;
      case 'ellipse':
        this.renderEllipse(node, worldTransform);
        break;
      case 'polygon':
        this.renderPolygon(node, worldTransform);
        break;
      case 'path':
        this.renderPath(node, worldTransform);
        break;
      case 'text':
        this.renderText(node, worldTransform);
        break;
      case 'image':
        this.renderImage(node, worldTransform);
        break;
      case 'video':
        this.renderVideo(node, worldTransform);
        break;
      case 'bone':
        this.renderBone(node, worldTransform);
        break;
      case 'artboard':
        this.renderArtboardBackground(node, worldTransform);
        break;
      case 'symbol-instance':
        // A symbol placed inside this one draws its own artwork here
        this.renderSymbolContent(node, worldTransform, within);
        break;
    }

    // Render children if this is a group
    if (node.children && node.children.length > 0) {
      const maskSource =
        node.type === 'group' ? this.getMaskSource(node, (id) => nodeMap.get(id)) : null;
      if (maskSource && node.type === 'group' && node.maskMode) {
        this.pushMask(node.id, maskSource.id, node.maskMode, () => {
          // renderResolvedNode multiplies in the source's own opacity.
          this.currentEffectiveOpacity = 1;
          this.renderResolvedNode(maskSource, worldTransform, nodeMap, within, drawn);
        });
      }
      for (const childId of node.children) {
        if (childId === maskSource?.id) continue;
        const child = nodeMap.get(childId);
        if (child) {
          this.renderResolvedNode(child, worldTransform, nodeMap, within, drawn);
        }
      }
      if (maskSource) this.popMask(node.id);
    }

    this.currentEffectiveOpacity = savedOpacity;
  }

  /**
   * Render fills and strokes from arrays, using cached tessellation data
   */
  private renderFillsAndStrokes(
    nodeId: string,
    tessellated: Float32Array,
    fillIndices: number[],
    fills: Fill[],
    strokes: Stroke[],
    closed: boolean,
    nodeOpacity: number = 1,
    dashStart?: Vector2
  ): void {
    for (const fill of fills) {
      if (fill.visible && fill.type !== 'none') {
        this.renderFill(tessellated, fillIndices, fill, nodeOpacity);
      }
    }
    for (const stroke of strokes) {
      if (stroke.visible && stroke.width > 0) {
        this.renderStroke(nodeId, tessellated, stroke, closed, nodeOpacity, '', dashStart);
      }
    }
  }

  /**
   * Render fills and strokes as ghosts with tint/alpha.
   * Ghost rendering uses inline earcut since ghost nodes are transient (different frames).
   */
  private renderFillsAndStrokesGhost(
    tessellated: Float32Array,
    fills: Fill[],
    strokes: Stroke[],
    closed: boolean,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    // Compute earcut once for all ghost fills
    const numVerts = tessellated.length / 2;
    const ghostFillIndices = numVerts >= 3 ? earcut(tessellated.subarray(0, numVerts * 2)) : [];

    for (const fill of fills) {
      if (fill.visible && fill.type !== 'none') {
        const color = this.applyTintAndAlpha(
          this.getFillColor(fill),
          colorOverride.tint,
          colorOverride.alpha
        );
        this.renderFillWithColor(tessellated, ghostFillIndices, color);
      }
    }
    for (const stroke of strokes) {
      if (stroke.visible && stroke.width > 0) {
        const color = this.applyTintAndAlpha(
          this.getStrokeColor(stroke),
          colorOverride.tint,
          colorOverride.alpha
        );
        this.renderStrokeWithColor(tessellated, stroke, closed, color);
      }
    }
  }

  /**
   * Render a single rectangle
   */
  renderRectangle(node: RectangleNode, worldMatrix: Matrix3): void {
    if (!this.program) return;

    const gl = this.renderer.context;

    // Generate rectangle path and get cached tessellation
    const pathPoints = () =>
      createRectanglePath(
        -node.width * node.transform.anchor.x,
        -node.height * node.transform.anchor.y,
        node.width,
        node.height,
        node.cornerRadius
      );
    const { vertices: tessellated, fillIndices } = this.getCachedTessellation(
      node.id,
      node,
      pathPoints,
      true,
      DEFAULT_TESSELLATION_TOLERANCE
    );

    // Set model matrix
    const modelArray = mat3.toFloat32Array(worldMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    // SVG runs round a rectangle from its top-left corner (past its rounding)
    const left = -node.width * node.transform.anchor.x;
    const top = node.height * (1 - node.transform.anchor.y);
    this.renderFillsAndStrokes(
      node.id,
      tessellated,
      fillIndices,
      node.fills,
      node.strokes,
      true,
      this.currentEffectiveOpacity,
      { x: left + Math.max(0, node.cornerRadius[3] ?? 0), y: top }
    );
  }

  /**
   * Render an artboard background rectangle
   */
  renderArtboardBackground(node: ArtboardNode, worldMatrix: Matrix3): void {
    if (!this.program) return;

    const fills = node.fills;
    if (!fills || fills.length === 0) return;

    const gl = this.renderer.context;

    const anchor = node.transform.anchor;
    const pathPoints = () =>
      createRectanglePath(
        -node.width * anchor.x,
        -node.height * anchor.y,
        node.width,
        node.height,
        [0, 0, 0, 0]
      );
    const { vertices: tessellated, fillIndices } = this.getCachedTessellation(
      node.id + ':bg',
      node,
      pathPoints,
      true,
      DEFAULT_TESSELLATION_TOLERANCE
    );

    const modelArray = mat3.toFloat32Array(worldMatrix);
    this.currentModelMatrix = modelArray;
    this.renderer.useProgram(this.program);
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    this.renderFillsAndStrokes(
      node.id + ':bg',
      tessellated,
      fillIndices,
      fills,
      [],
      true,
      this.currentEffectiveOpacity
    );
  }

  /**
   * Render a single ellipse
   */
  renderEllipse(node: EllipseNode, worldMatrix: Matrix3): void {
    if (!this.program) return;

    const gl = this.renderer.context;

    // Generate ellipse path and get cached tessellation
    const pathPoints = () => createEllipsePath(0, 0, node.radiusX, node.radiusY);
    const { vertices: tessellated, fillIndices } = this.getCachedTessellation(
      node.id,
      node,
      pathPoints,
      true,
      ELLIPSE_TESSELLATION_TOLERANCE
    );

    // Set model matrix
    const modelArray = mat3.toFloat32Array(worldMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    // …and round an ellipse from its rightmost point
    this.renderFillsAndStrokes(
      node.id,
      tessellated,
      fillIndices,
      node.fills,
      node.strokes,
      true,
      this.currentEffectiveOpacity,
      { x: node.radiusX, y: 0 }
    );
  }

  /**
   * Render a single polygon or star
   */
  renderPolygon(node: PolygonNode, worldMatrix: Matrix3): void {
    if (!this.program) return;

    const gl = this.renderer.context;

    // Generate polygon or star path and get cached tessellation
    const pathPoints = () =>
      node.innerRadius !== undefined
        ? createStarPath(
            0,
            0,
            node.radius,
            node.innerRadius,
            node.sides,
            undefined,
            node.cornerRadius
          )
        : createPolygonPath(0, 0, node.radius, node.sides, undefined, node.cornerRadius);
    const { vertices: tessellated, fillIndices } = this.getCachedTessellation(
      node.id,
      node,
      pathPoints,
      true,
      DEFAULT_TESSELLATION_TOLERANCE
    );

    // Set model matrix
    const modelArray = mat3.toFloat32Array(worldMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    this.renderFillsAndStrokes(
      node.id,
      tessellated,
      fillIndices,
      node.fills,
      node.strokes,
      true,
      this.currentEffectiveOpacity
    );
  }

  /**
   * Render an image node as a textured quad
   */
  renderImage(node: ImageNode, worldMatrix: Matrix3): void {
    if (!this.textureProgram) return;

    const texture = this.getTexture(node.src);
    if (!texture) return; // Still loading

    // Cache the image's mesh (what binding weights and getTessellatedVertices return)
    this.ensureBindPoseImageGeometry(node);
    this.drawPicture(node, texture, worldMatrix);
  }

  /**
   * Render a video layer: the picture it shows now, drawn as a picture is
   * (adjustments, corners, opacity, masks; effects and blend modes round it
   * as round any layer). Nothing while it shows none — outside its clip, or
   * before a frame is decoded — nor in onion-skin ghosts, whose frames its
   * picture isn't of.
   */
  renderVideo(node: VideoNode, worldMatrix: Matrix3): void {
    if (!this.textureProgram || this.drawingGhost) return;
    const texture = this.videoTexture(node);
    if (texture) this.drawPicture(node, texture, worldMatrix);
  }

  /** A picture's (or a video's) quad with its texture, adjustments, opacity and corners. */
  private drawPicture(
    node: ImageNode | VideoNode,
    texture: WebGLTexture,
    worldMatrix: Matrix3
  ): void {
    if (!this.textureProgram || !this.textureVAO || !this.textureVertexBuffer) return;

    const gl = this.renderer.context;

    // Switch to texture program + VAO
    this.renderer.useProgram(this.textureProgram);
    this.renderer.bindVAO(this.textureVAO);

    // Set VP matrix
    if (this.currentVPArray) {
      gl.uniformMatrix3fv(
        this.textureProgram.uniforms.u_viewProjection ?? null,
        false,
        this.currentVPArray
      );
    }

    // Set model matrix
    const modelArray = mat3.toFloat32Array(worldMatrix);
    gl.uniformMatrix3fv(this.textureProgram.uniforms.u_model ?? null, false, modelArray);

    // Build quad vertices: position + texcoord (interleaved)
    // Anchor-based local coords (same as rectangle)
    const ax = node.transform.anchor.x;
    const ay = node.transform.anchor.y;
    const x0 = -node.width * ax;
    const y0 = -node.height * ay;
    const x1 = x0 + node.width;
    const y1 = y0 + node.height;

    // Apply vertex offsets for free-form distortion [BL, BR, TL, TR]
    const vo = node.type === 'image' ? node.vertexOffsets : undefined;
    const blX = x0 + (vo?.[0]?.x ?? 0),
      blY = y0 + (vo?.[0]?.y ?? 0);
    const brX = x1 + (vo?.[1]?.x ?? 0),
      brY = y0 + (vo?.[1]?.y ?? 0);
    const tlX = x0 + (vo?.[2]?.x ?? 0),
      tlY = y1 + (vo?.[2]?.y ?? 0);
    const trX = x1 + (vo?.[3]?.x ?? 0),
      trY = y1 + (vo?.[3]?.y ?? 0);

    // UV: Y inverted because texImage2D loads top-to-bottom but world is Y-up
    const quadData = new Float32Array([
      blX,
      blY,
      0,
      1, // bottom-left  → UV (0,1)
      brX,
      brY,
      1,
      1, // bottom-right → UV (1,1)
      tlX,
      tlY,
      0,
      0, // top-left     → UV (0,0)
      trX,
      trY,
      1,
      0, // top-right    → UV (1,0)
    ]);

    this.uploadToBuffer(gl.ARRAY_BUFFER, this.textureVertexBuffer, quadData);

    // Bind texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.textureProgram.uniforms.u_texture ?? null, 0);

    // Set opacity
    gl.uniform1f(this.textureProgram.uniforms.u_opacity ?? null, this.currentEffectiveOpacity);

    // No tint for normal rendering
    gl.uniform4fv(this.textureProgram.uniforms.u_tintColor ?? null, new Float32Array([0, 0, 0, 0]));

    // A video's pictures are uploaded premultiplied (see videoTexture)
    gl.uniform1i(
      this.textureProgram.uniforms.u_premultiplied ?? null,
      node.type === 'video' ? 1 : 0
    );

    // Image adjustments
    const adj = node.adjustments;
    gl.uniform1f(this.textureProgram.uniforms.u_brightness ?? null, (adj?.brightness ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_contrast ?? null, (adj?.contrast ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_saturation ?? null, (adj?.saturation ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_hue ?? null, ((adj?.hue ?? 0) * Math.PI) / 180);
    gl.uniform1f(this.textureProgram.uniforms.u_exposure ?? null, (adj?.exposure ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_temperature ?? null, (adj?.temperature ?? 0) / 100);

    // Corner radius SDF uniforms
    gl.uniform2f(this.textureProgram.uniforms.u_rectSize ?? null, node.width, node.height);
    const cr = node.cornerRadius ?? [0, 0, 0, 0];
    gl.uniform4fv(
      this.textureProgram.uniforms.u_cornerRadius ?? null,
      new Float32Array([cr[0], cr[1], cr[2], cr[3]])
    );

    // Draw as triangle strip (4 vertices)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Unbind texture
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Restore shape program + VAO
    if (this.program && this.vao) {
      this.renderer.useProgram(this.program);
      this.renderer.bindVAO(this.vao);
    }
  }

  /**
   * Render a path node (supports multi-contour paths with subpaths/holes)
   */
  renderPath(node: PathNode, worldMatrix: Matrix3): void {
    if (!this.program || node.points.length < 2) return;

    if (node.strokeProgress !== undefined && node.strokeProgress < 1) {
      const progress = Math.max(0, Math.min(1, node.strokeProgress));
      if (progress <= 0) return;

      const contours = [node.points, ...(node.subpaths ?? [])];
      contours.forEach((points, index) => {
        const partialPoints = trimPathToProgress(points, node.closed, progress);
        if (partialPoints.length < 2) return;
        this.renderPath(
          {
            ...node,
            id: `${node.id}__draw_${index}`,
            points: partialPoints,
            subpaths: undefined,
            closed: false,
            fills: [],
            strokeProgress: undefined,
          },
          worldMatrix
        );
      });
      return;
    }

    const gl = this.renderer.context;

    // Set model matrix
    const modelArray = mat3.toFloat32Array(worldMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    // Multi-contour path (compound path with holes)
    if (node.subpaths && node.subpaths.length > 0 && node.closed) {
      const { vertices, fillIndices, contours } = this.getCachedMultiContourTessellation(
        node.id,
        node
      );
      const fills = node.fills;

      // Render fills with combined vertices+holes
      this.renderFillsAndStrokes(
        node.id,
        vertices,
        fillIndices,
        fills,
        [],
        node.closed,
        this.currentEffectiveOpacity
      );

      // Render strokes for each contour independently, from the cached
      // tessellation (each contour's outline cached too)
      contours.forEach((contourVerts, ci) => {
        for (const stroke of node.strokes) {
          if (stroke.visible && stroke.width > 0) {
            this.renderStroke(
              node.id,
              contourVerts,
              stroke,
              true,
              this.currentEffectiveOpacity,
              `c${ci}`
            );
          }
        }
      });
      return;
    }

    // Simple single-contour path
    const processed = () => applyCornerRadius(node.points, node.closed);
    const { vertices: tessellated, fillIndices } = this.getCachedTessellation(
      node.id,
      node,
      processed,
      node.closed,
      DEFAULT_TESSELLATION_TOLERANCE
    );

    const fills = node.closed ? node.fills : [];
    this.renderFillsAndStrokes(
      node.id,
      tessellated,
      fillIndices,
      fills,
      node.strokes,
      node.closed,
      this.currentEffectiveOpacity
    );
  }

  /**
   * Render a text node by converting glyphs to tessellated paths.
   * Uses the same multi-contour rendering pipeline as compound paths.
   */
  private renderText(node: TextNode, worldMatrix: Matrix3): void {
    const content = getVisibleTextContent(node);
    if (!this.program || !content) return;

    const fm = getFontManager();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const font = fm.getFontOrFallback(node.fontFamily, node.fontWeight);
    if (!font) return; // Font not loaded yet

    const gl = this.renderer.context;

    // Apply anchor offset for non-zero anchors (centers text geometry). The
    // full text sets the anchor so a typewriter reveal types in place instead
    // of re-centering the visible prefix every frame.
    let adjustedMatrix = worldMatrix;
    const ax = node.transform.anchor.x;
    const ay = node.transform.anchor.y;
    if (ax !== 0 || ay !== 0) {
      const rawBounds = getTextNodeBounds(node);
      const offsetX = -(rawBounds.x + rawBounds.width * ax);
      const offsetY = -(rawBounds.y + rawBounds.height * ay);
      adjustedMatrix = mat3.translate(worldMatrix, offsetX, offsetY);
    }

    // Set model matrix
    const modelArray = mat3.toFloat32Array(adjustedMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    // Get cached tessellation for this text
    // Glyph positions depend on the full text (alignment) and the revealed length
    // With the fonts loaded so far: text drawn with a fallback is drawn
    // again once its own font arrives
    const geoKey = `${buildGeometryKey(node)}:${content.length}:f${fm.generation}`;
    const cached = this.geometryCache.get(node.id);

    if (cached && cached.geoKey === geoKey) {
      // Render fills with combined vertices
      this.renderFillsAndStrokes(
        node.id,
        cached.vertices,
        cached.fillIndices,
        node.fills,
        [], // strokes rendered per-contour below
        true,
        this.currentEffectiveOpacity
      );
      // Render strokes per original contour (not from combined earcut triangles)
      if (cached.contours) {
        for (let ci = 0; ci < cached.contours.length; ci++) {
          const contourVerts = cached.contours[ci]!;
          for (const stroke of node.strokes) {
            if (stroke.visible && stroke.width > 0) {
              this.renderStroke(
                node.id,
                contourVerts,
                stroke,
                true,
                this.currentEffectiveOpacity,
                `c${ci}`
              );
            }
          }
        }
      }
      return;
    }

    // Convert text to subpaths
    const result = textToSubpaths(content, font, node.fontSize, {
      textAlign: node.textAlign,
      lineHeight: node.lineHeight,
      letterSpacing: node.letterSpacing,
      width: getTextBox(node)?.width,
      alignmentText: node.content,
    });

    if (result.subpaths.length === 0) return;

    const { glyphContours, contourArrays } = tessellateGlyphs(result.glyphs);
    if (contourArrays.length === 0) return;

    // Glyphs filled by the nonzero rule, as fonts are
    const { vertices: combined, indices: fillIndices } = triangulateGlyphContours(glyphContours);

    // Cache tessellation with original contours for stroke rendering
    this.geometryCache.set(node.id, {
      geoKey,
      vertices: combined,
      fillIndices,
      strokeCache: new Map(),
      contours: contourArrays,
    });

    // Render fills with combined vertices
    this.renderFillsAndStrokes(
      node.id,
      combined,
      fillIndices,
      node.fills,
      [], // strokes rendered per-contour below
      true,
      this.currentEffectiveOpacity
    );

    // Render strokes per original contour outline
    for (let ci = 0; ci < contourArrays.length; ci++) {
      const contourVerts = contourArrays[ci]!;
      for (const stroke of node.strokes) {
        if (stroke.visible && stroke.width > 0) {
          this.renderStroke(
            node.id,
            contourVerts,
            stroke,
            true,
            this.currentEffectiveOpacity,
            `c${ci}`
          );
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Boolean Group Rendering
  // --------------------------------------------------------------------------

  /**
   * Render a boolean group by computing its boolean result dynamically.
   */
  private renderBooleanGroup(
    groupNode: GroupNode,
    _worldMatrix: Matrix3,
    sceneGraph: SceneGraph
  ): void {
    if (!this.program || !this.vao) return;

    const children = sceneGraph.getChildren(groupNode.id).filter((c) => c.visible);
    const op = groupNode.booleanOp;
    if (!op || children.length < 2) return;

    // Compute the boolean result using children's world transforms
    const childTransforms = children.map((c) => sceneGraph.getWorldTransform(c.id));

    // Try to get cached tessellation: one entry per group, current while its
    // children's geometry and placement are as they were
    const cacheKey = this.buildBooleanGroupCacheKey(groupNode, children, childTransforms, op);
    const cached = this.geometryCache.get(groupNode.id);

    let vertices: Float32Array;
    let fillIndices: number[];
    let ringArrays: Float32Array[];

    if (cached?.geoKey === cacheKey && cached.contours) {
      vertices = cached.vertices;
      fillIndices = cached.fillIndices;
      ringArrays = cached.contours;
    } else {
      // Compute boolean result
      try {
        let accum: MultiPolygon | null = null;
        for (let i = 0; i < children.length; i++) {
          const child = children[i]!;
          const childTransform = childTransforms[i]!;
          let poly: MultiPolygon | null;

          // Handle nested boolean groups
          if (child.type === 'group' && child.booleanOp) {
            poly = this.computeNestedBooleanPolygon(child, childTransform, sceneGraph);
          } else {
            poly = nodeToPolygon(child, childTransform);
          }
          if (!poly) continue;

          if (!accum) {
            accum = poly;
          } else {
            accum = performBoolean(accum, poly, op);
          }
        }

        if (!accum || accum.length === 0) return;

        // Tessellate directly from MultiPolygon structure.
        // polygon-clipping returns [Polygon, ...] where each Polygon = [outerRing, ...holeRings].
        // Ring[0] = outer (CCW), Ring[1+] = holes (CW) — use this directly instead of
        // flattening and reconstructing containment.
        const allRingArrays: Float32Array[] = [];
        // For each polygon, store [outerContourIdx, holeContourIdx, ...]
        const polyRingIndices: number[][] = [];

        for (const polygon of accum) {
          if (polygon.length === 0) continue;
          const ringIndices: number[] = [];
          for (const ring of polygon) {
            // polygon-clipping returns closed rings (first==last); remove duplicate
            // Use epsilon comparison — floating-point results may not be exactly equal
            let pts = ring;
            if (pts.length > 1) {
              const f = pts[0]!;
              const l = pts[pts.length - 1]!;
              if (Math.abs(f[0] - l[0]) < 1e-6 && Math.abs(f[1] - l[1]) < 1e-6) {
                pts = pts.slice(0, -1);
              }
            }
            if (pts.length < 3) continue;
            const flat = new Float32Array(pts.length * 2);
            for (let j = 0; j < pts.length; j++) {
              flat[j * 2] = pts[j]![0];
              flat[j * 2 + 1] = pts[j]![1];
            }
            ringIndices.push(allRingArrays.length);
            allRingArrays.push(flat);
          }
          if (ringIndices.length > 0) {
            polyRingIndices.push(ringIndices);
          }
        }

        if (allRingArrays.length === 0) return;

        // Build combined vertex buffer
        const globalVertStarts: number[] = [];
        let totalFloats = 0;
        for (const arr of allRingArrays) {
          globalVertStarts.push(totalFloats / 2);
          totalFloats += arr.length;
        }
        vertices = new Float32Array(totalFloats);
        let writeOffset = 0;
        for (const arr of allRingArrays) {
          vertices.set(arr, writeOffset);
          writeOffset += arr.length;
        }

        // Tessellate each polygon (outer + its holes)
        const allFillIndices: number[] = [];
        for (const ringIdxs of polyRingIndices) {
          let groupFloats = 0;
          for (const ri of ringIdxs) groupFloats += allRingArrays[ri]!.length;

          const groupVerts = new Float32Array(groupFloats);
          const groupHoles: number[] = [];
          const localStarts: number[] = [];
          let lo = 0;
          for (let gi = 0; gi < ringIdxs.length; gi++) {
            const ri = ringIdxs[gi]!;
            localStarts.push(lo / 2);
            if (gi > 0) groupHoles.push(lo / 2); // holes are ring[1+]
            groupVerts.set(allRingArrays[ri]!, lo);
            lo += allRingArrays[ri]!.length;
          }

          if (groupVerts.length / 2 < 3) continue;
          const indices = earcut(groupVerts, groupHoles.length > 0 ? groupHoles : undefined);

          for (const localIdx of indices) {
            let slot = 0;
            for (let gi = ringIdxs.length - 1; gi >= 0; gi--) {
              if (localIdx >= localStarts[gi]!) {
                slot = gi;
                break;
              }
            }
            const ri = ringIdxs[slot]!;
            const within = localIdx - localStarts[slot]!;
            allFillIndices.push(globalVertStarts[ri]! + within);
          }
        }
        fillIndices = allFillIndices;

        // Cache the result, with per-ring arrays for per-ring stroke rendering
        ringArrays = allRingArrays;
        this.geometryCache.set(groupNode.id, {
          geoKey: cacheKey,
          vertices,
          fillIndices,
          contours: ringArrays,
          strokeCache: new Map(),
        });
      } catch (_err) {
        return;
      }
    }

    const gl = this.renderer.context;

    // Ensure correct GL state — flat program + VAO must be active
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);

    // Boolean result is in world space — use identity model matrix
    const identityMatrix = mat3.identity();
    const modelArray = mat3.toFloat32Array(identityMatrix);
    this.currentModelMatrix = modelArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelArray);

    // Render fills using combined buffer + earcut indices (correct — indices skip between rings)
    const fills = groupNode.fills ?? [];
    const strokes = groupNode.strokes ?? [];
    const nodeOpacity = this.currentEffectiveOpacity;

    for (const fill of fills) {
      if (fill.visible && fill.type !== 'none') {
        this.renderFill(vertices, fillIndices, fill, nodeOpacity);
      }
    }

    // Render strokes PER-RING to avoid bridge lines between disjoint contours
    // (each ring's outline cached in the group's entry)
    for (const stroke of strokes) {
      if (stroke.visible && stroke.width > 0) {
        ringArrays.forEach((ringVerts, ri) => {
          this.renderStroke(groupNode.id, ringVerts, stroke, true, nodeOpacity, `r${ri}`);
        });
      }
    }
  }

  /**
   * Recursively compute the polygon for a nested boolean group.
   */
  private computeNestedBooleanPolygon(
    group: GroupNode,
    _groupWorldTransform: Matrix3,
    sceneGraph: SceneGraph,
    depth: number = 0
  ): MultiPolygon | null {
    if (depth > 10) return null;
    const op = group.booleanOp;
    if (!op) return null;

    const children = sceneGraph.getChildren(group.id).filter((c) => c.visible);
    if (children.length < 2) return null;

    let accum: MultiPolygon | null = null;
    for (const child of children) {
      const childTransform = sceneGraph.getWorldTransform(child.id);
      let poly: MultiPolygon | null;

      if (child.type === 'group' && child.booleanOp) {
        poly = this.computeNestedBooleanPolygon(child, childTransform, sceneGraph, depth + 1);
      } else {
        poly = nodeToPolygon(child, childTransform);
      }
      if (!poly) continue;

      if (!accum) {
        accum = poly;
      } else {
        accum = performBoolean(accum, poly, op);
      }
    }

    return accum;
  }

  /**
   * Build a cache key for a boolean group's computed geometry.
   */
  private buildBooleanGroupCacheKey(
    _groupNode: GroupNode,
    children: Node[],
    childTransforms: Matrix3[],
    op: BooleanOp
  ): string {
    const parts: string[] = [`BG:${op}`];
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const t = childTransforms[i]!;
      parts.push(
        `${buildGeometryKey(child)}@${t.a.toFixed(4)},${t.b.toFixed(4)},${t.c.toFixed(4)},${t.d.toFixed(4)},${t.tx.toFixed(2)},${t.ty.toFixed(2)}`
      );
    }
    return parts.join('|');
  }

  /**
   * Get or compute tessellation for multi-contour path with earcut holes.
   * Concatenates all contours' vertices and builds hole index array for earcut.
   */
  private getCachedMultiContourTessellation(
    nodeId: string,
    node: PathNode
  ): { vertices: Float32Array; fillIndices: number[]; contours: Float32Array[] } {
    const geoKey = buildGeometryKey(node);
    const cached = this.geometryCache.get(nodeId);

    if (cached?.geoKey === geoKey && cached.contours) {
      return {
        vertices: cached.vertices,
        fillIndices: cached.fillIndices,
        contours: cached.contours,
      };
    }

    // Tessellate each contour
    const allContours = [node.points, ...(node.subpaths ?? [])];
    const contourArrays: Float32Array[] = [];
    for (const contour of allContours) {
      const processed = applyCornerRadius(contour, true);
      contourArrays.push(tessellatePathToVertices(processed, true, DEFAULT_TESSELLATION_TOLERANCE));
    }

    const { vertices: combined, indices: allFillIndices } = triangulateContours(
      contourArrays,
      node.fillRule ?? 'nonzero'
    );

    // Store per-contour vertex counts for skinned compound path stroke rendering
    const contourVertexCounts = contourArrays.map((arr) => arr.length / 2);

    const entry: TessellationCacheEntry = {
      geoKey,
      vertices: combined,
      fillIndices: allFillIndices,
      strokeCache: new Map(),
      contours: contourArrays,
      contourVertexCounts,
    };
    this.geometryCache.set(nodeId, entry);

    return { vertices: combined, fillIndices: allFillIndices, contours: contourArrays };
  }

  /**
   * Render filled polygon using cached earcut triangulation indices.
   */
  private renderFill(
    vertices: Float32Array,
    fillIndices: number[],
    fill: Fill,
    nodeOpacity: number = 1
  ): void {
    if (fill.type === 'gradient' && fill.gradient) {
      this.renderFillGradient(vertices, fillIndices, fill.gradient, fill.opacity * nodeOpacity);
      return;
    }

    if (!this.program) return;

    const gl = this.renderer.context;

    // Ensure flat-color program is active
    this.renderer.useProgram(this.program);

    // Set fill color
    const color = this.getFillColor(fill, nodeOpacity);
    gl.uniform4fv(this.program.uniforms.u_color ?? null, color);

    const numVertices = vertices.length / 2;
    if (numVertices < 3) return;

    if (fillIndices.length === 0) {
      // Fallback to triangle fan if earcut produced no indices
      this.drawGeometry(gl.TRIANGLE_FAN, vertices, null, numVertices);
      return;
    }

    this.drawGeometry(gl.TRIANGLES, vertices, indexData(fillIndices), fillIndices.length);
  }

  /**
   * Render stroke as a filled outline polygon.
   * WebGL lineWidth is capped at 1px on most browsers, so we expand the stroke
   * into a filled polygon using perpendicular offsets and earcut triangulation.
   * Uses cached stroke outline and indices when available.
   */
  private renderStroke(
    nodeId: string,
    vertices: Float32Array,
    stroke: Stroke,
    closed: boolean,
    nodeOpacity: number = 1,
    part: string = '',
    dashStart?: Vector2
  ): void {
    // A rectangle's or an ellipse's dashes start where SVG's do
    const outline =
      dashStart && stroke.dashArray?.length ? clockwiseFrom(vertices, dashStart) : vertices;
    const dashes = dashPieces(outline, stroke, closed);
    if (dashes) {
      // Each dash its own open piece, with its own cached outline
      const pattern = `${part}|d${stroke.dashArray?.join(',')}@${stroke.dashOffset ?? 0}:${stroke.cap}`;
      const piece = dashStroke(outline, stroke, closed);
      dashes.forEach((dash, i) => {
        this.renderWholeStroke(nodeId, dash, piece, false, nodeOpacity, `${pattern}#${i}`);
      });
      return;
    }
    this.renderWholeStroke(nodeId, vertices, stroke, closed, nodeOpacity, part);
  }

  private renderWholeStroke(
    nodeId: string,
    vertices: Float32Array,
    stroke: Stroke,
    closed: boolean,
    nodeOpacity: number,
    part: string
  ): void {
    const align = stroke.align ?? 'center';
    const outlineVertices = this.getCachedStrokeOutline(
      nodeId,
      part,
      vertices,
      stroke.width,
      closed,
      align,
      stroke.widthProfile
    );
    if (!outlineVertices) return;

    if (stroke.gradient) {
      this.renderStrokeStripGradient(
        outlineVertices,
        stroke.gradient,
        stroke.opacity * nodeOpacity,
        closed
      );
      return;
    }

    // Use triangle strip for solid strokes — avoids earcut artifacts on concave shapes
    const color = this.getStrokeColor(stroke, nodeOpacity);
    this.renderStrokeStrip(outlineVertices, color, closed);
  }

  /**
   * Convert a stroke outline polygon (left forward + right reversed) to
   * triangle strip vertex order (interleaved left/right pairs).
   * This avoids earcut on self-intersecting outlines from concave shapes.
   */
  private outlineToTriangleStrip(outline: Float32Array, closed: boolean): Float32Array | null {
    const totalOutlineVerts = outline.length / 2;
    if (totalOutlineVerts < 4 || totalOutlineVerts % 2 !== 0) return null;

    const N = totalOutlineVerts / 2; // vertices per side
    const stripPairs = closed ? N + 1 : N;
    const strip = new Float32Array(stripPairs * 4); // 2 vertices per pair, 2 coords each

    for (let i = 0; i < N; i++) {
      // left[i]: outline vertex at index i
      strip[i * 4] = outline[i * 2]!;
      strip[i * 4 + 1] = outline[i * 2 + 1]!;
      // right[i]: outline vertex at index (2N - 1 - i) (right side is reversed)
      const ri = 2 * N - 1 - i;
      strip[i * 4 + 2] = outline[ri * 2]!;
      strip[i * 4 + 3] = outline[ri * 2 + 1]!;
    }

    if (closed) {
      // Close the strip by repeating the first pair
      strip[N * 4] = outline[0]!;
      strip[N * 4 + 1] = outline[1]!;
      const ri = 2 * N - 1;
      strip[N * 4 + 2] = outline[ri * 2]!;
      strip[N * 4 + 3] = outline[ri * 2 + 1]!;
    }

    return strip;
  }

  /** An outline's strip, kept with the outline: a cached outline draws the same strip each frame. */
  private stripOf(outline: Float32Array, closed: boolean): Float32Array | null {
    let strips = this.stripCache.get(outline);
    if (!strips) {
      strips = {};
      this.stripCache.set(outline, strips);
    }
    const which = closed ? 'closed' : 'open';
    const strip = strips[which] ?? this.outlineToTriangleStrip(outline, closed);
    if (strip) strips[which] = strip;
    return strip;
  }

  /**
   * Render stroke as a triangle strip from the outline polygon.
   * More robust than earcut for concave shapes where the outline self-intersects.
   */
  private renderStrokeStrip(outline: Float32Array, color: Float32Array, closed: boolean): void {
    if (!this.program) return;
    const strip = this.stripOf(outline, closed);
    if (!strip) return;

    const gl = this.renderer.context;
    this.renderer.useProgram(this.program);
    gl.uniform4fv(this.program.uniforms.u_color ?? null, color);
    this.drawGeometry(gl.TRIANGLE_STRIP, strip, null, strip.length / 2);
  }

  /**
   * Render stroke as a triangle strip with gradient coloring.
   * Uses the same strip generation as solid strokes but renders with the gradient shader.
   */
  private renderStrokeStripGradient(
    outline: Float32Array,
    gradient: Gradient,
    opacity: number,
    closed: boolean
  ): void {
    if (!this.gradientProgram) return;
    const strip = this.stripOf(outline, closed);
    if (!strip) return;

    const gl = this.renderer.context;
    this.renderer.useProgram(this.gradientProgram);
    try {
      if (this.currentModelMatrix) {
        gl.uniformMatrix3fv(
          this.gradientProgram.uniforms.u_model ?? null,
          false,
          this.currentModelMatrix
        );
      }
      this.setGradientUniforms(gradient, computeBounds(outline), opacity);
      this.drawGeometry(gl.TRIANGLE_STRIP, strip, null, strip.length / 2);
    } finally {
      if (this.program) {
        this.renderer.useProgram(this.program);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Gradient Rendering
  // --------------------------------------------------------------------------

  /**
   * Render vertices with a gradient using the gradient shader program.
   * Uses cached triangulation indices.
   */
  private renderFillGradient(
    vertices: Float32Array,
    cachedIndices: number[],
    gradient: Gradient,
    opacity: number
  ): void {
    if (!this.gradientProgram) return;

    const gl = this.renderer.context;
    const numVertices = vertices.length / 2;
    if (numVertices < 3) return;

    // Switch to gradient program
    this.renderer.useProgram(this.gradientProgram);
    try {
      // Re-set viewProjection and model on the gradient program
      if (this.currentModelMatrix) {
        gl.uniformMatrix3fv(
          this.gradientProgram.uniforms.u_model ?? null,
          false,
          this.currentModelMatrix
        );
      }

      // Upload gradient uniforms
      this.setGradientUniforms(gradient, computeBounds(vertices), opacity);

      if (cachedIndices.length === 0) {
        this.drawGeometry(gl.TRIANGLE_FAN, vertices, null, numVertices);
      } else {
        this.drawGeometry(gl.TRIANGLES, vertices, indexData(cachedIndices), cachedIndices.length);
      }
    } finally {
      // Switch back to flat program for subsequent rendering
      if (this.program) {
        this.renderer.useProgram(this.program);
      }
    }
  }

  /**
   * Set all gradient-related uniforms on the gradient shader program.
   */
  private setGradientUniforms(
    gradient: Gradient,
    bounds: [number, number, number, number],
    opacity: number
  ): void {
    if (!this.gradientProgram) return;

    const gl = this.renderer.context;
    const u = this.gradientProgram.uniforms;

    // Gradient type: 0=linear, 1=radial, 2=conic
    const typeMap: Record<string, number> = { linear: 0, radial: 1, conic: 2 };
    gl.uniform1i(u['u_gradientType'] ?? null, typeMap[gradient.type] ?? 0);

    // Normalize stops
    const stops = normalizeGradientStops(gradient.stops);
    const stopCount = Math.min(stops.length, MAX_GRADIENT_STOPS);
    gl.uniform1i(u['u_stopCount'] ?? null, stopCount);

    // Upload individual stop colors and offsets
    for (let i = 0; i < stopCount; i++) {
      const s = stops[i]!;
      const stopUniform = u[`u_stops[${i}]`];
      const offsetUniform = u[`u_offsets[${i}]`];
      if (stopUniform) {
        gl.uniform4fv(
          stopUniform,
          new Float32Array([s.color.r / 255, s.color.g / 255, s.color.b / 255, s.color.a])
        );
      }
      if (offsetUniform) {
        gl.uniform1f(offsetUniform, s.offset);
      }
    }

    // Bounds
    gl.uniform4fv(u['u_bounds'] ?? null, new Float32Array(bounds));

    // Gradient-specific params
    gl.uniform1f(u['u_angle'] ?? null, gradient.angle ?? 0);
    gl.uniform2fv(
      u['u_center'] ?? null,
      new Float32Array([gradient.center?.x ?? 0.5, gradient.center?.y ?? 0.5])
    );
    gl.uniform1f(u['u_radius'] ?? null, gradient.radius ?? 0.5);
    const focal = clampFocalPoint(
      gradient.center ?? { x: 0.5, y: 0.5 },
      gradient.radius ?? 0.5,
      gradient.focal
    );
    gl.uniform2fv(u['u_focal'] ?? null, new Float32Array([focal.x, focal.y]));
    gl.uniform1f(u['u_opacity'] ?? null, opacity);

    // Linear gradient start/end — fall back to angle-based computation
    if (gradient.type === 'linear') {
      const start = gradient.start;
      const end = gradient.end;
      if (start && end) {
        gl.uniform2fv(u['u_gradStart'] ?? null, new Float32Array([start.x, start.y]));
        gl.uniform2fv(u['u_gradEnd'] ?? null, new Float32Array([end.x, end.y]));
      } else {
        const fallback = linearGradientFromAngle(gradient.angle ?? 0);
        gl.uniform2fv(
          u['u_gradStart'] ?? null,
          new Float32Array([fallback.start.x, fallback.start.y])
        );
        gl.uniform2fv(u['u_gradEnd'] ?? null, new Float32Array([fallback.end.x, fallback.end.y]));
      }
    } else {
      // Non-linear gradients: set defaults that won't affect rendering
      gl.uniform2fv(u['u_gradStart'] ?? null, new Float32Array([0, 0.5]));
      gl.uniform2fv(u['u_gradEnd'] ?? null, new Float32Array([1, 0.5]));
    }
  }

  // --------------------------------------------------------------------------
  // Ghost Rendering (for onion skinning)
  // --------------------------------------------------------------------------

  // --------------------------------------------------------------------------
  // Bone Rendering
  // --------------------------------------------------------------------------

  /**
   * Parse a hex color string to [r, g, b, a] float array.
   */
  private parseBoneColor(hex: string): [number, number, number, number] {
    return [...hexToRgbNormalized(hex), 1.0];
  }

  /**
   * Build bone geometry vertices based on style.
   * Stick: thin quad from (0,0) to (length,0)
   * Octahedral: diamond shape
   */
  private buildBoneVertices(length: number, style: string): Float32Array {
    if (style === 'stick') {
      const halfH = Math.max(length * 0.04, 1);
      // Simple quad: 2 triangles
      return new Float32Array([
        0,
        -halfH,
        length,
        -halfH,
        length,
        halfH,
        0,
        -halfH,
        length,
        halfH,
        0,
        halfH,
      ]);
    }

    // Octahedral (diamond) style
    const midX = length * 0.25;
    const halfW = length * 0.1;
    // 4 triangles forming a diamond: root → mid-top → tip, root → mid-bottom → tip
    return new Float32Array([
      // Top half: root → mid-top → tip
      0,
      0,
      midX,
      halfW,
      length,
      0,
      // Bottom half: root → tip → mid-bottom
      0,
      0,
      length,
      0,
      midX,
      -halfW,
    ]);
  }

  /**
   * Render a bone node.
   */
  private renderBone(node: BoneNode, worldTransform: Float32Array | Matrix3): void {
    if (!this.program || !this.drawRigHelpers || this.hiddenBones?.has(node.id)) return;
    const gl = this.renderer.context;

    const modelMatrix =
      worldTransform instanceof Float32Array ? worldTransform : mat3.toFloat32Array(worldTransform);

    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelMatrix);

    const color = this.parseBoneColor(node.boneColor);
    const effectiveOpacity = this.currentEffectiveOpacity ?? node.opacity;
    gl.uniform4fv(
      this.program.uniforms.u_color ?? null,
      new Float32Array([color[0], color[1], color[2], color[3] * effectiveOpacity])
    );

    const vertices = this.buildBoneVertices(node.length, node.boneStyle);
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.vertexBuffer, vertices);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);

    // Draw outline for visibility
    const outlineColor = [color[0] * 0.6, color[1] * 0.6, color[2] * 0.6, effectiveOpacity];
    gl.uniform4fv(this.program.uniforms.u_color ?? null, new Float32Array(outlineColor));

    let outlineVerts: Float32Array;
    if (node.boneStyle === 'stick') {
      const halfH = Math.max(node.length * 0.04, 1);
      outlineVerts = new Float32Array([
        0,
        -halfH,
        node.length,
        -halfH,
        node.length,
        -halfH,
        node.length,
        halfH,
        node.length,
        halfH,
        0,
        halfH,
        0,
        halfH,
        0,
        -halfH,
      ]);
    } else {
      const midX = node.length * 0.25;
      const halfW = node.length * 0.1;
      outlineVerts = new Float32Array([
        0,
        0,
        midX,
        halfW,
        midX,
        halfW,
        node.length,
        0,
        node.length,
        0,
        midX,
        -halfW,
        midX,
        -halfW,
        0,
        0,
      ]);
    }

    this.uploadToBuffer(gl.ARRAY_BUFFER, this.vertexBuffer, outlineVerts);
    gl.drawArrays(gl.LINES, 0, outlineVerts.length / 2);
  }

  /**
   * Render a bone with color override (for ghost/onion skinning).
   */
  private renderBoneWithOverride(
    node: BoneNode,
    worldTransform: Float32Array | Matrix3,
    override: { tint: [number, number, number]; alpha: number }
  ): void {
    if (!this.program) return;
    const gl = this.renderer.context;

    const modelMatrix =
      worldTransform instanceof Float32Array ? worldTransform : mat3.toFloat32Array(worldTransform);

    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, modelMatrix);

    const baseColor = this.parseBoneColor(node.boneColor);
    // Apply tint: 50% mix
    const r = baseColor[0] * 0.5 + override.tint[0] * 0.5;
    const g = baseColor[1] * 0.5 + override.tint[1] * 0.5;
    const b = baseColor[2] * 0.5 + override.tint[2] * 0.5;

    gl.uniform4fv(
      this.program.uniforms.u_color ?? null,
      new Float32Array([r, g, b, override.alpha])
    );

    const vertices = this.buildBoneVertices(node.length, node.boneStyle);
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.vertexBuffer, vertices);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);
  }

  // --------------------------------------------------------------------------
  // Skinned Mesh Rendering
  // --------------------------------------------------------------------------

  /**
   * Collect current bone world transforms from the scene graph for a skinned node.
   */
  private collectBoneTransforms(
    skinData: SkinData,
    sceneGraph: SceneGraph
  ): Record<string, AffineTransform2D> {
    const boneWorldTransforms: Record<string, AffineTransform2D> = {};
    for (const boneId of Object.keys(skinData.inverseBindMatrices)) {
      const boneNode = sceneGraph.getNode(boneId);
      if (!boneNode) continue;
      const bw = sceneGraph.getWorldTransform(boneId);
      boneWorldTransforms[boneId] = { a: bw.a, b: bw.b, c: bw.c, d: bw.d, tx: bw.tx, ty: bw.ty };
    }
    return boneWorldTransforms;
  }

  /**
   * Ensure GPU skin data (packed vertices + bone ID mapping) is cached for a skinned node.
   * Called lazily on first GPU render of a skinned node.
   */
  private ensureSkinnedCacheData(
    cached: TessellationCacheEntry,
    skinData: SkinData,
    morphOffsets?: Float32Array
  ): void {
    // Rebuild if morph offsets or skinData changed (reference identity check) or never built
    const morphChanged = morphOffsets !== cached.lastMorphOffsets;
    const skinChanged = skinData !== cached.lastSkinData;
    if (cached.skinnedVertexData && cached.boneIdToIndex && !morphChanged && !skinChanged) return;
    cached.boneIdToIndex = buildBoneIdToIndex(skinData);
    cached.skinnedVertexData = packSkinnedVertices(
      cached.vertices,
      skinData,
      cached.boneIdToIndex,
      morphOffsets
    );
    cached.lastMorphOffsets = morphOffsets;
    cached.lastSkinData = skinData;
  }

  /**
   * Upload bone matrix uniforms to a skinned shader program.
   */
  private uploadBoneMatrices(
    program: ShaderProgram,
    boneMatrixData: Float32Array,
    meshBind: number[]
  ): void {
    const gl = this.renderer.context;
    const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = meshBind;
    const meshBindLoc = program.uniforms.u_meshBind;
    if (meshBindLoc) {
      gl.uniformMatrix3fv(meshBindLoc, false, new Float32Array([a, b, 0, c, d, 0, tx, ty, 1]));
    }
    const maxBones = boneMatrixData.length / 9;
    for (let i = 0; i < maxBones; i++) {
      const uniformLoc = program.uniforms[`u_boneMatrices[${i}]`];
      if (uniformLoc) {
        gl.uniformMatrix3fv(uniformLoc, false, boneMatrixData.subarray(i * 9, i * 9 + 9));
      }
    }
  }

  /**
   * Render fills of a skinned node via GPU vertex shader LBS.
   * Bind-pose vertices + bone weights are in the skinned VBO; only bone matrices update per frame.
   */
  private renderSkinnedFillsGPU(
    cached: TessellationCacheEntry,
    skinData: SkinData,
    fills: Fill[],
    boneWorldTransforms: Record<string, AffineTransform2D>,
    nodeOpacity: number
  ): void {
    if (!this.skinnedProgram || !this.skinnedVAO || !this.skinnedVertexBuffer) return;
    const { skinnedVertexData, boneIdToIndex } = cached;
    if (!skinnedVertexData || !boneIdToIndex) return;

    const gl = this.renderer.context;
    const fillIndices = cached.fillIndices;

    // Compute bone matrix uniforms
    const boneMatrixData = computeBoneMatrixUniforms(skinData, boneIdToIndex, boneWorldTransforms);

    // Switch to skinned VAO and upload interleaved vertex data
    this.renderer.bindVAO(this.skinnedVAO);
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.skinnedVertexBuffer, skinnedVertexData);

    for (const fill of fills) {
      if (!fill.visible || fill.type === 'none') continue;

      if (fill.type === 'gradient' && fill.gradient && this.skinnedGradientProgram) {
        // Use skinned gradient program
        this.renderer.useProgram(this.skinnedGradientProgram);
        this.uploadBoneMatrices(
          this.skinnedGradientProgram,
          boneMatrixData,
          skinData.meshBindMatrix
        );
        // Set gradient uniforms on the skinned gradient program
        // (setGradientUniforms uses this.gradientProgram, so we temporarily swap)
        const savedGradProg = this.gradientProgram;
        this.gradientProgram = this.skinnedGradientProgram;
        this.setGradientUniforms(
          fill.gradient,
          computeBounds(cached.vertices),
          fill.opacity * nodeOpacity
        );
        this.gradientProgram = savedGradProg;

        // Upload fill indices and draw
        if (fillIndices.length > 0) {
          const indexArray = indexData(fillIndices);
          this.uploadToBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer, indexArray);
          gl.drawElements(gl.TRIANGLES, fillIndices.length, gl.UNSIGNED_INT, 0);
        }
      } else {
        // Use skinned flat-color program
        this.renderer.useProgram(this.skinnedProgram);
        this.uploadBoneMatrices(this.skinnedProgram, boneMatrixData, skinData.meshBindMatrix);

        const color = this.getFillColor(fill, nodeOpacity);
        gl.uniform4fv(this.skinnedProgram.uniforms.u_color ?? null, color);

        // Upload fill indices and draw
        if (fillIndices.length > 0) {
          const indexArray = indexData(fillIndices);
          this.uploadToBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer, indexArray);
          gl.drawElements(gl.TRIANGLES, fillIndices.length, gl.UNSIGNED_INT, 0);
        }
      }
    }

    // Restore standard VAO
    this.renderer.bindVAO(this.vao);

    // Restore the flat program. Subsequent flat nodes upload u_model directly
    // (without a useProgram call), assuming the flat program is bound — if we
    // leave the skinned program bound, that uniform upload targets the wrong
    // program and is dropped, so the next node draws with a stale model matrix.
    if (this.program) this.renderer.useProgram(this.program);
  }

  /**
   * Render strokes for a skinned node via CPU-deformed vertices.
   * Strokes need CPU deformation because outline generation requires actual deformed positions.
   */
  private renderSkinnedStrokes(
    deformedVertices: Float32Array,
    strokes: Stroke[],
    closed: boolean,
    contourVertexCounts: number[] | undefined,
    nodeOpacity: number
  ): void {
    if (strokes.length === 0) return;

    // Ensure flat-color program is active with identity model matrix
    if (!this.program) return;
    this.renderer.useProgram(this.program);
    const identityMatrix = mat3.toFloat32Array(mat3.create());
    this.currentModelMatrix = identityMatrix;
    const gl = this.renderer.context;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, identityMatrix);

    if (contourVertexCounts && contourVertexCounts.length > 1) {
      // Per-contour stroke rendering for compound paths
      let vertOffset = 0;
      for (const contourVCount of contourVertexCounts) {
        if (contourVCount < 2) {
          vertOffset += contourVCount * 2;
          continue;
        }
        const contourDeformed = deformedVertices.subarray(
          vertOffset,
          vertOffset + contourVCount * 2
        );
        for (const stroke of strokes) {
          if (!stroke.visible || stroke.width <= 0) continue;
          const align = stroke.align ?? 'center';
          const outlineVertices = generateStrokeOutlineVertices(
            contourDeformed,
            contourVCount,
            stroke.width,
            true,
            align,
            stroke.widthProfile
          );
          if (outlineVertices.length / 2 < 3) continue;
          if (stroke.gradient) {
            this.renderStrokeStripGradient(
              outlineVertices,
              stroke.gradient,
              stroke.opacity * nodeOpacity,
              true
            );
          } else {
            const color = this.getStrokeColor(stroke, nodeOpacity);
            this.renderStrokeStrip(outlineVertices, color, true);
          }
        }
        vertOffset += contourVCount * 2;
      }
    } else {
      // Single contour
      const numDeformedVerts = deformedVertices.length / 2;
      if (numDeformedVerts >= 2) {
        for (const stroke of strokes) {
          if (!stroke.visible || stroke.width <= 0) continue;
          const align = stroke.align ?? 'center';
          const outlineVertices = generateStrokeOutlineVertices(
            deformedVertices,
            numDeformedVerts,
            stroke.width,
            closed,
            align,
            stroke.widthProfile
          );
          if (outlineVertices.length / 2 < 3) continue;
          if (stroke.gradient) {
            this.renderStrokeStripGradient(
              outlineVertices,
              stroke.gradient,
              stroke.opacity * nodeOpacity,
              closed
            );
          } else {
            const color = this.getStrokeColor(stroke, nodeOpacity);
            this.renderStrokeStrip(outlineVertices, color, closed);
          }
        }
      }
    }
  }

  /**
   * Ensure a skinned node's bind-pose tessellation is present in the geometry
   * cache. Skinned nodes are dispatched straight to the skinned render path and
   * never go through the non-skinned render methods that normally seed the
   * cache, so a freshly loaded or pasted skinned node would otherwise have no
   * cached geometry and be invisible. Returns the entry, or null for a node type
   * this cannot tessellate here (leaving behaviour unchanged for that type).
   */
  private ensureBindPoseGeometry(node: Node): TessellationCacheEntry | null {
    if ((node as { skinData?: SkinData }).skinData?.bendMesh) {
      const geoKey = `${buildGeometryKey(node)}|bend`;
      const existing = this.geometryCache.get(node.id);
      if (existing && existing.geoKey === geoKey) return existing;
      const entry = this.createBendGeometry(node);
      if (entry) {
        const bent = { ...entry, geoKey };
        this.geometryCache.set(node.id, bent);
        return bent;
      }
    }

    const existing = this.geometryCache.get(node.id);
    if (existing && existing.geoKey === buildGeometryKey(node)) return existing;

    switch (node.type) {
      case 'rectangle': {
        const n = node;
        const pathPoints = () =>
          createRectanglePath(
            -n.width * n.transform.anchor.x,
            -n.height * n.transform.anchor.y,
            n.width,
            n.height,
            n.cornerRadius
          );
        this.getCachedTessellation(n.id, n, pathPoints, true, DEFAULT_TESSELLATION_TOLERANCE);
        break;
      }
      case 'ellipse': {
        const n = node;
        const pathPoints = () => createEllipsePath(0, 0, n.radiusX, n.radiusY);
        this.getCachedTessellation(n.id, n, pathPoints, true, ELLIPSE_TESSELLATION_TOLERANCE);
        break;
      }
      case 'polygon': {
        const n = node;
        const pathPoints = () =>
          n.innerRadius !== undefined
            ? createStarPath(0, 0, n.radius, n.innerRadius, n.sides, undefined, n.cornerRadius)
            : createPolygonPath(0, 0, n.radius, n.sides, undefined, n.cornerRadius);
        this.getCachedTessellation(n.id, n, pathPoints, true, DEFAULT_TESSELLATION_TOLERANCE);
        break;
      }
      case 'path': {
        const n = node;
        if (n.points.length < 2) return null;
        if (n.subpaths && n.subpaths.length > 0 && n.closed) {
          this.getCachedMultiContourTessellation(n.id, n);
        } else {
          const processed = () => applyCornerRadius(n.points, n.closed);
          this.getCachedTessellation(n.id, n, processed, n.closed, DEFAULT_TESSELLATION_TOLERANCE);
        }
        break;
      }
      default:
        return null;
    }
    return this.geometryCache.get(node.id) ?? null;
  }

  /**
   * A shape's bending mesh (see bendMesh.ts): its outline subdivided, with
   * points inside for a closed shape. Null for layers without a single outline.
   */
  private createBendGeometry(node: Node): TessellationCacheEntry | null {
    const bend = bendGeometry(node);
    if (!bend) return null;
    return {
      geoKey: '',
      vertices: bend.vertices,
      fillIndices: bend.indices,
      outlineVertexCount: bend.outlineVertexCount,
      strokeCache: new Map(),
    };
  }

  /**
   * The vertices to bind a layer to bones with: a shape's bending mesh
   * (`bendMesh`: true), an image's mesh, or else its tessellation.
   */
  getBindVertices(
    node: Node
  ): { vertices: Float32Array; bendMesh: boolean; shape?: LayerShape | null } | null {
    const bend = this.createBendGeometry(node);
    if (bend) return { vertices: bend.vertices, bendMesh: true, shape: layerShape(node) };
    if (node.type === 'image' && !node.skinData) {
      const mesh = this.ensureBindPoseImageGeometry(node);
      return mesh
        ? { vertices: mesh.vertices, bendMesh: false, shape: this.bindShape(node) }
        : null;
    }
    const vertices = this.getTessellatedVertices(node.id);
    // (A bound image binding again is weighed by its picture too)
    const shape = node.type === 'image' ? this.bindShape(node) : layerShape(node);
    return vertices ? { vertices, bendMesh: false, shape } : null;
  }

  /** Where an image is opaque, from its decoded pixels (null until it's loaded). */
  private bindShape(node: ImageNode): LayerShape | null {
    if (!this.alphaMasks.has(node.src)) {
      const img = this.loadedImages.get(node.src);
      if (!img) return null;
      this.alphaMasks.set(node.src, readAlphaMask(img));
    }
    return layerShape(node, this.alphaMasks.get(node.src));
  }

  /**
   * An image's geometry as a mesh of small cells, so bones can bend it.
   * Bindings made before image meshes (4 weighted vertices) keep the plain
   * quad they were bound with — a 1 × 1 mesh.
   */
  private ensureBindPoseImageGeometry(node: ImageNode): TessellationCacheEntry | null {
    const legacyQuad = node.skinData?.vertexCount === 4;
    const geoKey = `${buildGeometryKey(node)}|${legacyQuad ? 'quad' : 'mesh'}`;
    const existing = this.geometryCache.get(node.id);
    if (existing && existing.geoKey === geoKey) return existing;

    const mesh = imageBindMesh(node);
    const entry: TessellationCacheEntry = {
      geoKey,
      vertices: mesh.vertices,
      uvs: mesh.uvs,
      fillIndices: mesh.indices,
      strokeCache: new Map(),
    };
    this.geometryCache.set(node.id, entry);
    return entry;
  }

  /**
   * Render a skinned node using hybrid GPU/CPU approach:
   * - GPU path for fills (vertex shader LBS) when available and bone count ≤ 32
   * - CPU path for strokes (needs deformed positions for outline generation)
   */
  private renderSkinnedNode(node: Node, sceneGraph: SceneGraph): void {
    if (!this.program) return;

    const boundSkin = (node as any).skinData as SkinData;
    if (!boundSkin) return;

    // Get bind-pose tessellation, computing it on demand when the non-skinned
    // render path never seeded the cache (fresh project load, or paste/duplicate
    // producing a new node id) — otherwise the skinned node is invisible.
    const cached = this.ensureBindPoseGeometry(node);
    if (!cached) return;

    const skinData = this.fittedSkin(cached, boundSkin);
    // Deform from where the mesh is now (the GPU vertex cache keeps the binding)
    const placed = this.placedSkin(node, skinData);

    // Get fills/strokes from node
    const closed = 'closed' in node ? (node as any).closed : true;
    // An open path has no fill, bound or not
    const fills: Fill[] = closed && 'fills' in node ? (node as any).fills : [];
    const strokes: Stroke[] = 'strokes' in node ? (node as any).strokes : [];

    // Collect current bone world transforms
    const boneWorldTransforms = this.collectBoneTransforms(skinData, sceneGraph);

    // Get morph offsets for this node (from Smart Bones evaluation)
    const nodeMorphOffsets = this.currentMorphOffsets?.get(node.id);

    // Determine if GPU path is available
    const boneCount = Object.keys(skinData.inverseBindMatrices).length;
    const canUseGPU =
      this.skinnedProgram != null &&
      this.skinnedVAO != null &&
      this.skinnedVertexBuffer != null &&
      boneCount <= MAX_BONES_GPU;

    // --- Fills ---
    if (fills.length > 0) {
      if (canUseGPU) {
        // Ensure GPU skin data is cached (with morph offsets baked in)
        this.ensureSkinnedCacheData(cached, skinData, nodeMorphOffsets);
        if (cached.skinnedVertexData && cached.boneIdToIndex) {
          this.renderSkinnedFillsGPU(
            cached,
            placed,
            fills,
            boneWorldTransforms,
            this.currentEffectiveOpacity
          );
        }
      } else {
        // CPU fallback for fills (the pose the tools ask for: worked out once, T4.4)
        const deformed = this.posedMesh(cached, node, skinData, nodeMorphOffsets, sceneGraph);
        this.renderer.useProgram(this.program);
        const identityMatrix = mat3.toFloat32Array(mat3.create());
        this.currentModelMatrix = identityMatrix;
        const gl = this.renderer.context;
        gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, identityMatrix);
        for (const fill of fills) {
          if (fill.visible && fill.type !== 'none') {
            this.renderFill(deformed, cached.fillIndices, fill, this.currentEffectiveOpacity);
          }
        }
      }
    }

    // --- Strokes (always CPU — needs deformed positions for outline generation) ---
    if (strokes.length > 0) {
      // Posed again only when the bones or the shape moved, not every frame (T4.4)
      const deformed = this.posedMesh(cached, node, skinData, nodeMorphOffsets, sceneGraph);
      this.renderSkinnedStrokes(
        // A bending mesh's outline comes first; the rest is inside
        cached.outlineVertexCount ? deformed.subarray(0, cached.outlineVertexCount * 2) : deformed,
        strokes,
        closed,
        cached.contourVertexCounts,
        this.currentEffectiveOpacity
      );
    }
  }

  /**
   * Render a skinned image node — deforms the textured quad via CPU skinning.
   */
  private renderSkinnedImage(node: ImageNode, sceneGraph: SceneGraph): void {
    if (!this.textureProgram || !this.textureVAO || !this.textureVertexBuffer) return;

    if (!node.skinData) return;

    const texture = this.getTexture(node.src);
    if (!texture) return;

    // Get bind-pose quad, computing it on demand if the non-skinned image path
    // never seeded the cache (fresh load / paste) — else the node is invisible.
    const cached = this.ensureBindPoseImageGeometry(node);
    if (!cached) return;
    const skinData = this.fittedSkin(cached, node.skinData);

    const gl = this.renderer.context;

    // Get morph offsets for this image node (from Smart Bones evaluation)
    const nodeMorphOffsets = this.currentMorphOffsets?.get(node.id);

    // Deform quad vertices via CPU linear blend skinning — result is in world
    // space; posed again only when the bones or the picture moved (T4.4)
    const deformed = this.posedMesh(cached, node, skinData, nodeMorphOffsets, sceneGraph);

    // Interleave the deformed mesh with its texture coordinates
    const uvs = cached.uvs ?? new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
    const vertexCount = cached.vertices.length / 2;
    const meshData = new Float32Array(vertexCount * 4);
    for (let i = 0; i < vertexCount; i++) {
      meshData[i * 4] = deformed[i * 2]!;
      meshData[i * 4 + 1] = deformed[i * 2 + 1]!;
      meshData[i * 4 + 2] = uvs[i * 2]!;
      meshData[i * 4 + 3] = uvs[i * 2 + 1]!;
    }

    // Switch to texture program
    this.renderer.useProgram(this.textureProgram);
    this.renderer.bindVAO(this.textureVAO);

    if (this.currentVPArray) {
      gl.uniformMatrix3fv(
        this.textureProgram.uniforms.u_viewProjection ?? null,
        false,
        this.currentVPArray
      );
    }

    // Identity model matrix — deformed vertices are already in world space
    const identityMatrix = mat3.toFloat32Array(mat3.create());
    gl.uniformMatrix3fv(this.textureProgram.uniforms.u_model ?? null, false, identityMatrix);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.textureVertexBuffer);
    // Grows the buffer to fit the mesh (plain images upload 4 vertices into it)
    gl.bufferData(gl.ARRAY_BUFFER, meshData, gl.DYNAMIC_DRAW);
    if (!this.imageMeshIndexBuffer) this.imageMeshIndexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.imageMeshIndexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData(cached.fillIndices), gl.DYNAMIC_DRAW);

    // Bind texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.textureProgram.uniforms.u_texture ?? null, 0);

    gl.uniform1f(this.textureProgram.uniforms.u_opacity ?? null, this.currentEffectiveOpacity);
    gl.uniform4fv(this.textureProgram.uniforms.u_tintColor ?? null, new Float32Array([0, 0, 0, 0]));
    gl.uniform1i(this.textureProgram.uniforms.u_premultiplied ?? null, 0);

    // Image adjustments
    const adj = node.adjustments;
    gl.uniform1f(this.textureProgram.uniforms.u_brightness ?? null, (adj?.brightness ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_contrast ?? null, (adj?.contrast ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_saturation ?? null, (adj?.saturation ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_hue ?? null, ((adj?.hue ?? 0) * Math.PI) / 180);
    gl.uniform1f(this.textureProgram.uniforms.u_exposure ?? null, (adj?.exposure ?? 0) / 100);
    gl.uniform1f(this.textureProgram.uniforms.u_temperature ?? null, (adj?.temperature ?? 0) / 100);

    // Rounded corners: the mask works in texture space, so it bends with the mesh
    gl.uniform2f(this.textureProgram.uniforms.u_rectSize ?? null, node.width, node.height);
    gl.uniform4fv(
      this.textureProgram.uniforms.u_cornerRadius ?? null,
      new Float32Array(node.cornerRadius)
    );

    gl.drawElements(gl.TRIANGLES, cached.fillIndices.length, gl.UNSIGNED_INT, 0);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Restore shape program + VAO
    if (this.program && this.vao) {
      this.renderer.useProgram(this.program);
      this.renderer.bindVAO(this.vao);
    }
  }

  /**
   * Get tessellated vertex positions for a node (from the geometry cache).
   * Returns world-space Float32Array of xy pairs, or null if not cached.
   */
  getTessellatedVertices(nodeId: string): Float32Array | null {
    const cached = this.geometryCache.get(nodeId);
    if (!cached) return null;
    return cached.vertices;
  }

  /**
   * A skinned node's vertices where its bones have them now, in world space
   * (indexed like getTessellatedVertices). Smart Bone morphs are included
   * unless `withMorphs` is false. Null without skin data or cached geometry.
   */
  getDeformedVertices(node: Node, sceneGraph: SceneGraph, withMorphs = true): Float32Array | null {
    const boundSkin = (node as any).skinData as SkinData | undefined;
    if (!boundSkin) return null;

    const cached = this.geometryCache.get(node.id);
    if (!cached) return null;
    const skinData = this.fittedSkin(cached, boundSkin);
    if (!withMorphs) {
      return this.posed(
        'unmorphed',
        cached,
        node,
        skinData,
        undefined,
        sceneGraph,
        (placed, bones) => deformVertices(cached.vertices, placed, bones)
      );
    }
    return this.posedMesh(
      cached,
      node,
      skinData,
      this.currentMorphOffsets?.get(node.id),
      sceneGraph
    );
  }

  /** A bound mesh's vertices as drawn, morphs included: shared by drawing and the tools. */
  private posedMesh(
    cached: TessellationCacheEntry,
    node: Node,
    skinData: SkinData,
    morphs: Float32Array | undefined,
    sceneGraph: SceneGraph
  ): Float32Array {
    return this.posed('morphed', cached, node, skinData, morphs, sceneGraph, (placed, bones) =>
      deformVertices(cached.vertices, placed, bones, morphs)
    );
  }

  /**
   * How a skinned node's skinning maps each vertex's bind-space offsets to
   * world space now: [a, b, c, d] per vertex (indexed like getTessellatedVertices).
   */
  getVertexSkinMatrices(node: Node, sceneGraph: SceneGraph): Float32Array | null {
    const boundSkin = (node as any).skinData as SkinData | undefined;
    if (!boundSkin) return null;
    const cached = this.geometryCache.get(node.id);
    if (!cached) return null;
    const skinData = this.fittedSkin(cached, boundSkin);
    return this.posed('linear', cached, node, skinData, undefined, sceneGraph, (placed, bones) =>
      skinLinearMatrices(cached.vertices.length / 2, placed, bones)
    );
  }

  /**
   * A pose of a bound node's mesh, worked out on the CPU only when what it
   * hangs on changed since last asked (T4.4, P17): its vertices, skinning
   * and morphs (by identity: each is replaced when it changes), its local
   * matrix and its bones' world matrices. The tool, its overlay and the
   * selection box all ask, often for the same pose in one pointer move.
   * The result is shared: callers only read it.
   */
  private posed(
    kind: PoseKind,
    cached: TessellationCacheEntry,
    node: Node,
    skinData: SkinData,
    morphs: Float32Array | undefined,
    sceneGraph: SceneGraph,
    compute: (placed: SkinData, bones: Record<string, AffineTransform2D>) => Float32Array
  ): Float32Array {
    const { position, rotation, scale } = node.transform;
    const local = mat3.compose(position, rotation, scale);
    const key = [local.a, local.b, local.c, local.d, local.tx, local.ty];
    const bones: Record<string, AffineTransform2D> = {};
    for (const boneId of Object.keys(skinData.inverseBindMatrices)) {
      if (!sceneGraph.getNode(boneId)) {
        key.push(0);
        continue;
      }
      const bw = sceneGraph.getWorldTransform(boneId);
      bones[boneId] = { a: bw.a, b: bw.b, c: bw.c, d: bw.d, tx: bw.tx, ty: bw.ty };
      key.push(1, bw.a, bw.b, bw.c, bw.d, bw.tx, bw.ty);
    }
    const memo = cached.poses?.get(kind);
    if (
      memo &&
      memo.vertices === cached.vertices &&
      memo.skin === skinData &&
      memo.morphs === morphs &&
      samePoseKey(memo.key, key)
    ) {
      return memo.result;
    }
    const result = compute(this.placedSkin(node, skinData), bones);
    cached.poses ??= new Map();
    cached.poses.set(kind, { vertices: cached.vertices, skin: skinData, morphs, key, result });
    return result;
  }

  /**
   * Get the axis-aligned bounding box of a skinned node's deformed vertices in world space.
   * Returns {x, y, width, height} or null if the node has no skinData or no cached geometry.
   */
  getDeformedBounds(
    node: Node,
    sceneGraph: SceneGraph
  ): { x: number; y: number; width: number; height: number } | null {
    const deformed = this.getDeformedVertices(node, sceneGraph, false);
    if (!deformed || deformed.length < 2) return null;

    let minX = deformed[0]!;
    let minY = deformed[1]!;
    let maxX = deformed[0]!;
    let maxY = deformed[1]!;
    for (let i = 2; i < deformed.length; i += 2) {
      const x = deformed[i]!;
      const y = deformed[i + 1]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }

    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  /**
   * Render weight visualization overlay — heat map showing bone influence per vertex.
   * Call this after normal rendering when weight paint tool is active.
   */
  renderWeightVisualization(
    node: Node,
    activeBoneId: string,
    viewProjectionMatrix: Matrix3,
    sceneGraph: SceneGraph
  ): void {
    if (
      !this.weightProgram ||
      !this.weightVAO ||
      !this.weightVertexBuffer ||
      !this.weightColorBuffer
    )
      return;

    const boundSkin = (node as any).skinData as SkinData;
    if (!boundSkin) return;

    const gl = this.renderer.context;

    // Get tessellation
    const cached = this.geometryCache.get(node.id);
    if (!cached) return;
    const skinData = this.fittedSkin(cached, boundSkin);

    const vertices = cached.vertices;
    const fillIndices = cached.fillIndices;
    const numVertices = vertices.length / 2;
    if (numVertices === 0 || fillIndices.length === 0) return;

    // Build vertex colors based on weights for activeBoneId
    const colors = new Float32Array(numVertices * 3);
    for (let i = 0; i < numVertices; i++) {
      const entry = i < skinData.vertices.length ? skinData.vertices[i] : null;
      const weight = entry
        ? (entry.influences.find((inf) => inf.boneId === activeBoneId)?.weight ?? 0)
        : 0;

      // Heat map: 0=blue, 0.5=green, 1.0=red
      let r: number, g: number, b: number;
      if (weight <= 0.5) {
        const t = weight * 2;
        r = 0;
        g = t;
        b = 1 - t;
      } else {
        const t = (weight - 0.5) * 2;
        r = t;
        g = 1 - t;
        b = 0;
      }
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    // Get world-space vertex positions (may be deformed)
    let worldVertices: Float32Array;
    if (Object.keys(skinData.inverseBindMatrices).length > 0) {
      const boneWorldTransforms: Record<string, AffineTransform2D> = {};
      for (const boneId of Object.keys(skinData.inverseBindMatrices)) {
        const bw = sceneGraph.getWorldTransform(boneId);
        boneWorldTransforms[boneId] = { a: bw.a, b: bw.b, c: bw.c, d: bw.d, tx: bw.tx, ty: bw.ty };
      }
      worldVertices = deformVertices(
        vertices,
        this.placedSkin(node, skinData),
        boneWorldTransforms
      );
    } else {
      worldVertices = vertices;
    }

    // Setup weight shader
    this.renderer.useProgram(this.weightProgram);
    this.renderer.bindVAO(this.weightVAO);

    const vpArray = mat3.toFloat32Array(viewProjectionMatrix);
    gl.uniformMatrix3fv(this.weightProgram.uniforms.u_viewProjection ?? null, false, vpArray);

    const identityMatrix = mat3.toFloat32Array(mat3.create());
    gl.uniformMatrix3fv(this.weightProgram.uniforms.u_model ?? null, false, identityMatrix);
    gl.uniform1f(this.weightProgram.uniforms.u_alpha ?? null, 0.6);

    // Upload positions
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.weightVertexBuffer, worldVertices);

    // Upload colors
    this.uploadToBuffer(gl.ARRAY_BUFFER, this.weightColorBuffer, colors);

    // Draw using fill indices
    if (fillIndices.length > 0) {
      const indexArray = indexData(fillIndices);
      this.uploadToBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer, indexArray);
      gl.drawElements(gl.TRIANGLES, fillIndices.length, gl.UNSIGNED_INT, 0);
    }

    // Restore normal shader state
    if (this.program) this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);
  }

  /**
   * Render a single node as a ghost frame with tint color and alpha override.
   * Used by OnionSkinRenderer for onion skinning.
   */
  renderGhostNode(
    node: Node,
    viewProjectionMatrix: Matrix3,
    alpha: number,
    tintColor: [number, number, number]
  ): void {
    if (!this.program || !this.vao || !node.visible) return;

    const gl = this.renderer.context;

    // Set up shader program
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);

    // Set view-projection matrix
    const vpArray = mat3.toFloat32Array(viewProjectionMatrix);
    this.currentVPArray = vpArray;
    gl.uniformMatrix3fv(this.program.uniforms.u_viewProjection ?? null, false, vpArray);

    // Create world matrix from node transform (the anchor is a normalized
    // fraction and positions shapes itself — never part of the matrix)
    const worldMatrix = mat3.compose(
      node.transform.position,
      node.transform.rotation,
      node.transform.scale
    );

    // Multiply ghost alpha by node's own opacity for correct visual representation
    const effectiveAlpha = alpha * (node.opacity ?? 1);
    const colorOverride = { tint: tintColor, alpha: effectiveAlpha };

    switch (node.type) {
      case 'rectangle':
        this.renderRectangleWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'ellipse':
        this.renderEllipseWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'polygon':
        this.renderPolygonWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'path':
        this.renderPathWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'text':
        this.renderTextWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'image':
        this.renderImageWithOverride(node, worldMatrix, colorOverride);
        break;
      case 'bone':
        this.renderBoneWithOverride(node, worldMatrix, colorOverride);
        break;
      // A video draws no ghost: its picture is of now, not of the ghost's frame
    }

    this.renderer.bindVAO(null);
  }

  /**
   * Render a ghost boolean group node (for onion skinning).
   * Ghost nodes are transient, so we skip caching.
   */
  renderGhostBooleanGroup(
    groupNode: GroupNode,
    children: Node[],
    childTransforms: Matrix3[],
    viewProjectionMatrix: Matrix3,
    alpha: number,
    tintColor: [number, number, number]
  ): void {
    if (!this.program || !this.vao) return;
    const op = groupNode.booleanOp;
    if (!op || children.length < 2) return;

    // Compute boolean result
    let accum: MultiPolygon | null = null;
    for (let i = 0; i < children.length; i++) {
      const poly = nodeToPolygon(children[i]!, childTransforms[i]!);
      if (!poly) continue;
      if (!accum) {
        accum = poly;
      } else {
        accum = performBoolean(accum, poly, op);
      }
    }
    if (!accum || accum.length === 0) return;

    // Tessellate directly from MultiPolygon ring structure (outer+holes per polygon)
    const allRingArrays: Float32Array[] = [];
    const polyRings: number[][] = [];
    for (const polygon of accum) {
      if (polygon.length === 0) continue;
      const idxs: number[] = [];
      for (const ring of polygon) {
        let pts = ring;
        if (pts.length > 1) {
          const f = pts[0]!;
          const l = pts[pts.length - 1]!;
          if (Math.abs(f[0] - l[0]) < 1e-6 && Math.abs(f[1] - l[1]) < 1e-6) {
            pts = pts.slice(0, -1);
          }
        }
        if (pts.length < 3) continue;
        const flat = new Float32Array(pts.length * 2);
        for (let j = 0; j < pts.length; j++) {
          flat[j * 2] = pts[j]![0];
          flat[j * 2 + 1] = pts[j]![1];
        }
        idxs.push(allRingArrays.length);
        allRingArrays.push(flat);
      }
      if (idxs.length > 0) polyRings.push(idxs);
    }
    if (allRingArrays.length === 0) return;

    // Combine all ring vertices
    let totalFloats = 0;
    const gvStarts: number[] = [];
    for (const arr of allRingArrays) {
      gvStarts.push(totalFloats / 2);
      totalFloats += arr.length;
    }
    const vertices = new Float32Array(totalFloats);
    let wo = 0;
    for (const arr of allRingArrays) {
      vertices.set(arr, wo);
      wo += arr.length;
    }

    // Earcut each polygon with proper holes
    const ghostFillIndices: number[] = [];
    for (const ringIdxs of polyRings) {
      let gf = 0;
      for (const ri of ringIdxs) gf += allRingArrays[ri]!.length;
      const gv = new Float32Array(gf);
      const gh: number[] = [];
      const ls: number[] = [];
      let lo = 0;
      for (let gi = 0; gi < ringIdxs.length; gi++) {
        const ri = ringIdxs[gi]!;
        ls.push(lo / 2);
        if (gi > 0) gh.push(lo / 2);
        gv.set(allRingArrays[ri]!, lo);
        lo += allRingArrays[ri]!.length;
      }
      if (gv.length / 2 < 3) continue;
      const idcs = earcut(gv, gh.length > 0 ? gh : undefined);
      for (const li of idcs) {
        let slot = 0;
        for (let gi = ringIdxs.length - 1; gi >= 0; gi--) {
          if (li >= ls[gi]!) {
            slot = gi;
            break;
          }
        }
        ghostFillIndices.push(gvStarts[ringIdxs[slot]!]! + li - ls[slot]!);
      }
    }

    const gl = this.renderer.context;
    this.renderer.useProgram(this.program);
    this.renderer.bindVAO(this.vao);

    const vpArray = mat3.toFloat32Array(viewProjectionMatrix);
    gl.uniformMatrix3fv(this.program.uniforms.u_viewProjection ?? null, false, vpArray);

    // Use identity model matrix (result is in world space)
    const identityArray = mat3.toFloat32Array(mat3.identity());
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, identityArray);

    const effectiveAlpha = alpha * (groupNode.opacity ?? 1);
    const fills = groupNode.fills ?? [];
    const strokes = groupNode.strokes ?? [];

    for (const fill of fills) {
      if (fill.visible && fill.type !== 'none') {
        const color = this.applyTintAndAlpha(this.getFillColor(fill), tintColor, effectiveAlpha);
        this.renderFillWithColor(vertices, ghostFillIndices, color);
      }
    }
    // Render strokes per-ring to avoid bridge lines between disjoint contours
    for (const stroke of strokes) {
      if (stroke.visible && stroke.width > 0) {
        const color = this.applyTintAndAlpha(
          this.getStrokeColor(stroke),
          tintColor,
          effectiveAlpha
        );
        for (const ringVerts of allRingArrays) {
          this.renderStrokeWithColor(ringVerts, stroke, true, color);
        }
      }
    }
    this.renderer.bindVAO(null);
  }

  /**
   * Apply tint color (50% mix) and multiply alpha.
   */
  applyTintAndAlpha(
    color: Float32Array,
    tint: [number, number, number],
    alpha: number
  ): Float32Array {
    const mix = 0.5;
    return new Float32Array([
      (color[0] ?? 0) * (1 - mix) + tint[0] * mix,
      (color[1] ?? 0) * (1 - mix) + tint[1] * mix,
      (color[2] ?? 0) * (1 - mix) + tint[2] * mix,
      (color[3] ?? 0) * alpha,
    ]);
  }

  /**
   * Shared helper for ghost override methods: sets model matrix uniform and
   * delegates to renderFillsAndStrokesGhost. Each shape-specific override
   * method generates its own tessellated vertices and calls this.
   */
  private renderNodeGhost(
    tessellated: Float32Array,
    fills: Fill[],
    strokes: Stroke[],
    closed: boolean,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    if (!this.program) return;
    const gl = this.renderer.context;
    gl.uniformMatrix3fv(
      this.program.uniforms.u_model ?? null,
      false,
      mat3.toFloat32Array(worldMatrix)
    );
    this.renderFillsAndStrokesGhost(tessellated, fills, strokes, closed, colorOverride);
  }

  private renderRectangleWithOverride(
    node: RectangleNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    const pathPoints = createRectanglePath(
      -node.width * node.transform.anchor.x,
      -node.height * node.transform.anchor.y,
      node.width,
      node.height,
      node.cornerRadius
    );
    const tessellated = tessellatePathToVertices(pathPoints, true, DEFAULT_TESSELLATION_TOLERANCE);
    this.renderNodeGhost(tessellated, node.fills, node.strokes, true, worldMatrix, colorOverride);
  }

  private renderEllipseWithOverride(
    node: EllipseNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    const pathPoints = createEllipsePath(0, 0, node.radiusX, node.radiusY);
    const tessellated = tessellatePathToVertices(pathPoints, true, ELLIPSE_TESSELLATION_TOLERANCE);
    this.renderNodeGhost(tessellated, node.fills, node.strokes, true, worldMatrix, colorOverride);
  }

  private renderPolygonWithOverride(
    node: PolygonNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    const pathPoints =
      node.innerRadius !== undefined
        ? createStarPath(
            0,
            0,
            node.radius,
            node.innerRadius,
            node.sides,
            undefined,
            node.cornerRadius
          )
        : createPolygonPath(0, 0, node.radius, node.sides, undefined, node.cornerRadius);
    const tessellated = tessellatePathToVertices(pathPoints, true, DEFAULT_TESSELLATION_TOLERANCE);
    this.renderNodeGhost(tessellated, node.fills, node.strokes, true, worldMatrix, colorOverride);
  }

  private renderPathWithOverride(
    node: PathNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    if (node.points.length < 2) return;

    // Multi-contour ghost rendering
    if (node.subpaths && node.subpaths.length > 0 && node.closed) {
      const allContours = [node.points, ...node.subpaths];
      const contourArrays: Float32Array[] = [];
      for (const contour of allContours) {
        const processed = applyCornerRadius(contour, true);
        contourArrays.push(
          tessellatePathToVertices(processed, true, DEFAULT_TESSELLATION_TOLERANCE)
        );
      }

      this.renderContoursGhost(
        contourArrays,
        node.fillRule ?? 'nonzero',
        node,
        worldMatrix,
        colorOverride
      );
      return;
    }

    // Simple single-contour ghost
    const processed = applyCornerRadius(node.points, node.closed);
    const tessellated = tessellatePathToVertices(
      processed,
      node.closed,
      DEFAULT_TESSELLATION_TOLERANCE
    );
    const fills = node.closed ? node.fills : [];
    this.renderNodeGhost(tessellated, fills, node.strokes, node.closed, worldMatrix, colorOverride);
  }

  private renderTextWithOverride(
    node: TextNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    const content = getVisibleTextContent(node);
    if (!content) return;

    const fm = getFontManager();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const font = fm.getFontOrFallback(node.fontFamily, node.fontWeight);
    if (!font) return;

    // Apply anchor offset for non-zero anchors (centers text geometry). The
    // full text sets the anchor so a typewriter reveal types in place instead
    // of re-centering the visible prefix every frame.
    let adjustedMatrix = worldMatrix;
    const ax = node.transform.anchor.x;
    const ay = node.transform.anchor.y;
    if (ax !== 0 || ay !== 0) {
      const rawBounds = getTextNodeBounds(node);
      const offsetX = -(rawBounds.x + rawBounds.width * ax);
      const offsetY = -(rawBounds.y + rawBounds.height * ay);
      adjustedMatrix = mat3.translate(worldMatrix, offsetX, offsetY);
    }

    const result = textToSubpaths(content, font, node.fontSize, {
      textAlign: node.textAlign,
      lineHeight: node.lineHeight,
      letterSpacing: node.letterSpacing,
      width: getTextBox(node)?.width,
      alignmentText: node.content,
    });

    if (result.subpaths.length === 0) return;

    const { glyphContours, contourArrays } = tessellateGlyphs(result.glyphs);
    if (contourArrays.length === 0) return;

    // Glyphs filled as renderText fills them
    this.renderContoursGhost(
      contourArrays,
      triangulateGlyphContours(glyphContours),
      node,
      adjustedMatrix,
      colorOverride
    );
  }

  /**
   * A ghost of a shape made of several closed contours (a compound path, a
   * text's glyphs): fills triangulated with their holes, strokes round each
   * contour on its own — never one outline bridging them all.
   */
  private renderContoursGhost(
    contourArrays: Float32Array[],
    fill: 'nonzero' | 'evenodd' | ContourTriangulation,
    paint: { fills: Fill[]; strokes: Stroke[] },
    matrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    if (!this.program) return;
    const { vertices: combined, indices: ghostFillIndices } =
      typeof fill === 'string' ? triangulateContours(contourArrays, fill) : fill;

    const gl = this.renderer.context;
    gl.uniformMatrix3fv(this.program.uniforms.u_model ?? null, false, mat3.toFloat32Array(matrix));

    for (const fill of paint.fills) {
      if (fill.visible && fill.type !== 'none') {
        const color = this.applyTintAndAlpha(
          this.getFillColor(fill),
          colorOverride.tint,
          colorOverride.alpha
        );
        this.renderFillWithColor(combined, ghostFillIndices, color);
      }
    }

    for (const contourVerts of contourArrays) {
      for (const stroke of paint.strokes) {
        if (stroke.visible && stroke.width > 0) {
          const color = this.applyTintAndAlpha(
            this.getStrokeColor(stroke),
            colorOverride.tint,
            colorOverride.alpha
          );
          this.renderStrokeWithColor(contourVerts, stroke, true, color);
        }
      }
    }
  }

  private renderImageWithOverride(
    node: ImageNode,
    worldMatrix: Matrix3,
    colorOverride: { tint: [number, number, number]; alpha: number }
  ): void {
    if (!this.textureProgram || !this.textureVAO || !this.textureVertexBuffer) return;

    const texture = this.getTexture(node.src);
    if (!texture) return;

    const gl = this.renderer.context;

    // Switch to texture program + VAO
    this.renderer.useProgram(this.textureProgram);
    this.renderer.bindVAO(this.textureVAO);

    // Set VP matrix (cached from renderGhostNode)
    if (this.currentVPArray) {
      gl.uniformMatrix3fv(
        this.textureProgram.uniforms.u_viewProjection ?? null,
        false,
        this.currentVPArray
      );
    }

    // Set model matrix
    gl.uniformMatrix3fv(
      this.textureProgram.uniforms.u_model ?? null,
      false,
      mat3.toFloat32Array(worldMatrix)
    );

    // Build quad
    const ax = node.transform.anchor.x;
    const ay = node.transform.anchor.y;
    const x0 = -node.width * ax;
    const y0 = -node.height * ay;
    const x1 = x0 + node.width;
    const y1 = y0 + node.height;

    const quadData = new Float32Array([x0, y0, 0, 1, x1, y0, 1, 1, x0, y1, 0, 0, x1, y1, 1, 0]);

    this.uploadToBuffer(gl.ARRAY_BUFFER, this.textureVertexBuffer, quadData);

    // Bind texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.textureProgram.uniforms.u_texture ?? null, 0);

    // Set opacity with ghost alpha
    gl.uniform1f(this.textureProgram.uniforms.u_opacity ?? null, colorOverride.alpha);

    // Tint color for ghost rendering (0.5 mix)
    gl.uniform4fv(
      this.textureProgram.uniforms.u_tintColor ?? null,
      new Float32Array([colorOverride.tint[0], colorOverride.tint[1], colorOverride.tint[2], 0.5])
    );
    gl.uniform1i(this.textureProgram.uniforms.u_premultiplied ?? null, 0);

    // No adjustments for ghost
    gl.uniform1f(this.textureProgram.uniforms.u_brightness ?? null, 0);
    gl.uniform1f(this.textureProgram.uniforms.u_contrast ?? null, 0);
    gl.uniform1f(this.textureProgram.uniforms.u_saturation ?? null, 0);
    gl.uniform1f(this.textureProgram.uniforms.u_hue ?? null, 0);
    gl.uniform1f(this.textureProgram.uniforms.u_exposure ?? null, 0);
    gl.uniform1f(this.textureProgram.uniforms.u_temperature ?? null, 0);

    // Corner radius SDF uniforms
    gl.uniform2f(this.textureProgram.uniforms.u_rectSize ?? null, node.width, node.height);
    const cr2 = node.cornerRadius ?? [0, 0, 0, 0];
    gl.uniform4fv(
      this.textureProgram.uniforms.u_cornerRadius ?? null,
      new Float32Array([cr2[0], cr2[1], cr2[2], cr2[3]])
    );

    // Draw
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Restore shape program + VAO
    if (this.program && this.vao) {
      this.renderer.useProgram(this.program);
      this.renderer.bindVAO(this.vao);
    }
  }

  /**
   * Render fill with explicit color (bypassing getFillColor).
   * Accepts pre-computed earcut indices.
   */
  private renderFillWithColor(
    vertices: Float32Array,
    cachedIndices: number[],
    color: Float32Array
  ): void {
    if (!this.program) return;
    const gl = this.renderer.context;
    gl.uniform4fv(this.program.uniforms.u_color ?? null, color);
    const numVertices = vertices.length / 2;
    if (numVertices < 3) return;
    if (cachedIndices.length === 0) {
      this.drawGeometry(gl.TRIANGLE_FAN, vertices, null, numVertices);
      return;
    }
    this.drawGeometry(gl.TRIANGLES, vertices, indexData(cachedIndices), cachedIndices.length);
  }

  /**
   * Render stroke with explicit color (bypassing getStrokeColor)
   */
  private renderStrokeWithColor(
    vertices: Float32Array,
    stroke: Stroke,
    closed: boolean,
    color: Float32Array
  ): void {
    if (!this.program) return;
    const dashes = dashPieces(vertices, stroke, closed);
    if (dashes) {
      const piece = dashStroke(vertices, stroke, closed);
      for (const dash of dashes) this.renderStrokeWithColor(dash, piece, false, color);
      return;
    }
    const numVertices = vertices.length / 2;
    if (numVertices < 2) return;
    const outlineVertices = generateStrokeOutlineVertices(
      vertices,
      numVertices,
      stroke.width,
      closed,
      stroke.align ?? 'center'
    );
    if (outlineVertices.length / 2 < 3) return;
    this.renderStrokeStrip(outlineVertices, color, closed);
  }

  // --------------------------------------------------------------------------
  // Color Utilities
  // --------------------------------------------------------------------------

  private getFillColor(fill: Fill, nodeOpacity: number = 1): Float32Array {
    if (fill.type === 'solid' && fill.color) {
      return this.colorToFloat32Array(fill.color, fill.opacity, nodeOpacity);
    }
    if (fill.type === 'gradient' && fill.gradient && fill.gradient.stops.length > 0) {
      // For flat-color contexts (e.g. ghost rendering), use first stop color
      return this.colorToFloat32Array(fill.gradient.stops[0]!.color, fill.opacity, nodeOpacity);
    }
    return new Float32Array([0.5, 0.5, 0.5, fill.opacity * nodeOpacity]);
  }

  private getStrokeColor(stroke: Stroke, nodeOpacity: number = 1): Float32Array {
    return this.colorToFloat32Array(stroke.color, stroke.opacity, nodeOpacity);
  }

  private colorToFloat32Array(
    color: Color,
    opacity: number,
    nodeOpacity: number = 1
  ): Float32Array {
    return new Float32Array([
      color.r / 255,
      color.g / 255,
      color.b / 255,
      color.a * opacity * nodeOpacity,
    ]);
  }

  // --------------------------------------------------------------------------
  // Cleanup
  // --------------------------------------------------------------------------

  dispose(): void {
    const gl = this.renderer.context;
    this.disposed = true;
    this.renderer.clearProgramUseHook(this.programUseHook);
    this.sweepStaticGeometry(true);
    this.maskFramebufferManager.dispose();
    this.ghostLayer = null;
    this.ghostFramebuffers?.dispose();
    this.ghostFramebuffers = null;
    if (this.ghostComposite) {
      gl.deleteProgram(this.ghostComposite.program.program);
      gl.deleteVertexArray(this.ghostComposite.quadVAO);
      gl.deleteBuffer(this.ghostComposite.quadVBO);
      this.ghostComposite = null;
    }
    this.maskStack = [];
    this.maskSourceNodeIds.clear();
    this.activeMask = null;

    if (this.vertexBuffer) {
      gl.deleteBuffer(this.vertexBuffer);
      this.vertexBuffer = null;
    }
    if (this.indexBuffer) {
      gl.deleteBuffer(this.indexBuffer);
      this.indexBuffer = null;
    }
    if (this.vao) {
      gl.deleteVertexArray(this.vao);
      this.vao = null;
    }

    // Texture resources
    if (this.imageMeshIndexBuffer) {
      gl.deleteBuffer(this.imageMeshIndexBuffer);
      this.imageMeshIndexBuffer = null;
    }
    if (this.textureVertexBuffer) {
      gl.deleteBuffer(this.textureVertexBuffer);
      this.textureVertexBuffer = null;
    }
    if (this.textureVAO) {
      gl.deleteVertexArray(this.textureVAO);
      this.textureVAO = null;
    }
    for (const texture of this.textureCache.values()) {
      gl.deleteTexture(texture);
    }
    this.textureCache.clear();
    this.pendingImages.clear();
    this.failedImages.clear();
    this.loadedImages.clear();
    this.alphaMasks.clear();
    this.sweepVideoTextures(true);
    this.videoFrames = null;

    // Weight visualization resources
    if (this.weightVertexBuffer) {
      gl.deleteBuffer(this.weightVertexBuffer);
      this.weightVertexBuffer = null;
    }
    if (this.weightColorBuffer) {
      gl.deleteBuffer(this.weightColorBuffer);
      this.weightColorBuffer = null;
    }
    if (this.weightVAO) {
      gl.deleteVertexArray(this.weightVAO);
      this.weightVAO = null;
    }

    // GPU skinning resources
    if (this.skinnedVertexBuffer) {
      gl.deleteBuffer(this.skinnedVertexBuffer);
      this.skinnedVertexBuffer = null;
    }
    if (this.skinnedVAO) {
      gl.deleteVertexArray(this.skinnedVAO);
      this.skinnedVAO = null;
    }

    // Clean up shader programs from WebGLRenderer
    this.renderer.deleteProgram('shape');
    this.renderer.deleteProgram('shape-gradient');
    this.renderer.deleteProgram('shape-texture');
    this.renderer.deleteProgram('shape-weight');
    this.renderer.deleteProgram('shape-skinned');
    this.renderer.deleteProgram('shape-skinned-gradient');
    this.program = null;
    this.gradientProgram = null;
    this.textureProgram = null;
    this.weightProgram = null;
    this.skinnedProgram = null;
    this.skinnedGradientProgram = null;

    this.geometryCache.clear();

    // Effect renderer cleanup
    this.effectRenderer.dispose();
  }
}
