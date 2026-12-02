/**
 * @quar/types
 * Shared TypeScript types for Quar Animator
 */

// ============================================================================
// Math Types
// ============================================================================

export interface Vector2 {
  x: number;
  y: number;
}

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Matrix3 {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

// ============================================================================
// Color Types
// ============================================================================

export interface Color {
  r: number; // 0-255
  g: number; // 0-255
  b: number; // 0-255
  a: number; // 0-1
}

export interface Gradient {
  type: 'linear' | 'radial' | 'conic';
  stops: GradientStop[];
  angle?: number; // For linear and conic (startAngle)
  center?: Vector2; // For radial and conic
  radius?: number; // For radial
  /**
   * For radial: where the ramp starts (normalized 0-1 like center, Y up),
   * off-center for a highlight; drawn at most 0.99 of the radius from the
   * center. The center when absent.
   */
  focal?: Vector2;
  start?: Vector2; // Normalized 0-1, relative to shape local bounds (linear)
  end?: Vector2; // Normalized 0-1, relative to shape local bounds (linear)
}

export interface GradientStop {
  offset: number; // 0-1
  color: Color;
}

// ============================================================================
// Fill & Stroke
// ============================================================================

export interface Fill {
  type: 'solid' | 'gradient' | 'none';
  color?: Color;
  gradient?: Gradient;
  opacity: number;
  visible: boolean;
}

export interface Stroke {
  color: Color;
  width: number;
  opacity: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  miterLimit?: number;
  dashArray?: number[];
  dashOffset?: number;
  gradient?: Gradient;
  visible: boolean;
  align?: 'center' | 'inside' | 'outside';
  /** Optional width profile: multipliers [0-1] sampled uniformly along path.
   *  If present, width varies along path as width * profile[t]. */
  widthProfile?: number[];
}

export interface BrushProfile {
  id: string;
  name: string;
  /** Width multipliers sampled at uniform t=0..1 along the path.
   *  Values 0-1, where 1 = full stroke width, 0 = zero width. */
  samples: number[];
}

export interface BrushData {
  spine: PathPoint[]; // The fitted center curve
  widths: number[]; // Per-spine-point width values (world units)
  profileId: string | null; // Currently applied profile ID (null = uniform)
  baseWidth?: number; // Override: uniform width for profile shaping (world units)
  /**
   * What the Eraser took out of the stroke, in its own space: polygons (an
   * outline, then its holes), taken out again when Width or Profile redraws it
   */
  erased?: Vector2[][][];
}

// ============================================================================
// Transform
// ============================================================================

export interface Transform {
  position: Vector2;
  rotation: number; // Degrees
  scale: Vector2;
  anchor: Vector2; // 0-1 normalized
  skew: Vector2;
}

// ============================================================================
// Effect Types
// ============================================================================

export interface DropShadowEffect {
  id: string;
  type: 'drop-shadow';
  visible: boolean;
  color: Color;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
  opacity: number;
}

export interface InnerShadowEffect {
  id: string;
  type: 'inner-shadow';
  visible: boolean;
  color: Color;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
  opacity: number;
}

export interface LayerBlurEffect {
  id: string;
  type: 'layer-blur';
  visible: boolean;
  radius: number;
}

export type Effect = DropShadowEffect | InnerShadowEffect | LayerBlurEffect;
export type EffectType = Effect['type'];

// ============================================================================
// Export Settings
// ============================================================================

export interface ExportSetting {
  format: 'png' | 'svg';
  multiplier: 1 | 2 | 3 | 4; // Only meaningful for PNG
  includeBackground?: boolean; // For artboard export — include artboard background (default true)
}

// ============================================================================
// Node Types
// ============================================================================

export type NodeType =
  | 'group'
  | 'rectangle'
  | 'ellipse'
  | 'polygon'
  | 'path'
  | 'text'
  | 'image'
  | 'video'
  | 'bone'
  | 'ik-target'
  | 'vitruvian'
  | 'artboard'
  | 'symbol-instance';

export interface BaseNode {
  id: string;
  name: string;
  type: NodeType;
  parent: string | null;
  children: string[];
  transform: Transform;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  effects?: Effect[];
  exports?: ExportSetting[];
  /**
   * Its pivot was placed by hand (T7.4): the rotate handle and an Alt-drag
   * of a handle go about its origin wherever that lies. Without it, a layer
   * whose origin is outside it turns about its middle.
   */
  pivotPlaced?: boolean;
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

// ============================================================================
// Shape Nodes
// ============================================================================

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

export interface GroupNode extends BaseNode {
  type: 'group';
  booleanOp?: BooleanOp; // undefined = normal group, set = boolean group
  fills?: Fill[]; // appearance of boolean result
  strokes?: Stroke[]; // appearance of boolean result
  /** Direct child used as a mask for the other children in this group. */
  maskNodeId?: string;
  /** Clip uses the mask silhouette, alpha uses mask opacity, luminance uses mask brightness. */
  maskMode?: MaskMode;
}

export type MaskMode = 'clip' | 'alpha' | 'luminance';

export interface RectangleNode extends BaseNode {
  type: 'rectangle';
  width: number;
  height: number;
  cornerRadius: [number, number, number, number];
  fills: Fill[];
  strokes: Stroke[];
  skinData?: SkinData;
}

export interface EllipseNode extends BaseNode {
  type: 'ellipse';
  radiusX: number;
  radiusY: number;
  fills: Fill[];
  strokes: Stroke[];
  skinData?: SkinData;
}

export interface PolygonNode extends BaseNode {
  type: 'polygon';
  sides: number;
  radius: number;
  innerRadius?: number; // For star shapes
  cornerRadius?: number; // Uniform corner rounding for all vertices
  fills: Fill[];
  strokes: Stroke[];
  skinData?: SkinData;
}

export interface PathPoint {
  position: Vector2;
  handleIn: Vector2 | null;
  handleOut: Vector2 | null;
  type: 'corner' | 'smooth' | 'symmetric';
  cornerRadius?: number; // Per-vertex rounding (only applies to corner points)
}

export interface PathNode extends BaseNode {
  type: 'path';
  points: PathPoint[]; // Primary contour (backward compat)
  subpaths?: PathPoint[][]; // Additional contours (holes or disjoint regions)
  closed: boolean;
  /** Animated 0–1 reveal amount for drawing the path's stroke on. */
  strokeProgress?: number;
  fillRule?: 'nonzero' | 'evenodd'; // Default: 'nonzero'
  fills: Fill[];
  strokes: Stroke[];
  brushData?: BrushData; // Present for brush strokes — stores spine + widths for profile reshaping
  skinData?: SkinData;
}

/**
 * The value of a "Shape" keyframe (a path's `points` track): every contour
 * of the path at that time. `closed` says how to tween it. Older files key
 * the main contour alone, as a PathPoint[], tweened as a closed contour.
 */
export interface PathShape {
  points: PathPoint[];
  subpaths?: PathPoint[][];
  closed: boolean;
}

export interface TextNode extends BaseNode {
  type: 'text';
  content: string;
  /** Animated visible character count used by typewriter reveals. */
  visibleCharacters?: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
  /**
   * How the text box is sized, as in Figma. 'auto-width' (the default, and a
   * click with the Text tool) fits the text and never wraps; 'auto-height'
   * wraps at boxWidth and grows down; 'fixed' (dragging a box) wraps at
   * boxWidth within boxWidth × boxHeight, and text past the bottom still shows.
   */
  textResize?: TextResize;
  /** Width the text wraps at (auto height and fixed size). */
  boxWidth?: number;
  /** Height of the box (fixed size). */
  boxHeight?: number;
  fills: Fill[];
  strokes: Stroke[];
}

export type TextResize = 'auto-width' | 'auto-height' | 'fixed';

export interface ImageAdjustments {
  brightness: number; // -100 to 100, default 0
  contrast: number; // -100 to 100, default 0
  saturation: number; // -100 to 100, default 0
  hue: number; // -180 to 180 degrees, default 0
  exposure: number; // -100 to 100, default 0
  temperature: number; // -100 to 100 (cool to warm), default 0
  tint: number; // -100 to 100 (green to magenta), default 0
  blur: number; // 0 to 100, default 0
}

export interface ImageNode extends BaseNode {
  type: 'image';
  src: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  cornerRadius: [number, number, number, number]; // [TL, TR, BR, BL]
  adjustments?: ImageAdjustments;
  skinData?: SkinData;
  /** Optional per-vertex offsets for free-form distortion [BL, BR, TL, TR] */
  vertexOffsets?: [Vector2, Vector2, Vector2, Vector2];
}

/**
 * A video on the canvas: placed, masked, adjusted and keyframed like a
 * picture, while its clip says when it plays. Its file is in the document's
 * video library (`videoId`); outside its clip the layer shows nothing.
 */
export interface VideoNode extends BaseNode {
  type: 'video';
  /** The video in the library it shows */
  videoId: string;
  width: number;
  height: number;
  /** The video's own size, in pixels */
  naturalWidth: number;
  naturalHeight: number;
  cornerRadius: [number, number, number, number]; // [TL, TR, BR, BL]
  adjustments?: ImageAdjustments;
  clip: VideoClip;
}

/**
 * When a video layer plays, on the timeline its layer is in (the page's or
 * an artboard's): from frame `start`, the part of the video from `offset`
 * for `duration` seconds.
 */
export interface VideoClip {
  /** The frame it starts on */
  start: number;
  /** Where in the video it starts, in seconds (what's trimmed off its beginning) */
  offset: number;
  /** How much of the video it plays from there, in seconds (one pass of it) */
  duration: number;
  /** How fast it plays: 2 twice as fast, its linked sound with it, keeping its pitch (1 when absent) */
  speed?: number;
  /** Whether it starts over when it gets to its end, for as long as `loopFor` */
  loop?: boolean;
  /** A looped clip's length on its timeline, in seconds (one pass when absent) */
  loopFor?: number;
  /** Whether its last picture stays on after it ends (else the layer shows nothing there) */
  holdLastFrame?: boolean;
}

export type BoneStyle = 'stick' | 'octahedral';

export interface BoneNode extends BaseNode {
  type: 'bone';
  length: number; // Extends along local +X axis
  boneStyle: BoneStyle;
  boneColor: string; // Hex color e.g. '#E0E0E0'
  angleMin?: number; // FK rotation constraint (degrees)
  angleMax?: number; // FK rotation constraint (degrees)
}

export interface IKTargetNode extends BaseNode {
  type: 'ik-target';
  ikChainId: string;
  targetType: 'effector' | 'pole';
}

export interface VitruvianNode extends BaseNode {
  type: 'vitruvian';
  controllerId: string;
}

export interface ArtboardNode extends BaseNode {
  type: 'artboard';
  width: number;
  height: number;
  fills: Fill[];
  clipContent: boolean;
}

// ============================================================================
// Symbol Types (Reusable Components)
// ============================================================================

/** Partial property replacement keyed by descendant node ID within a symbol */
export interface SymbolOverride {
  nodeId: string; // ID of descendant within symbol definition
  properties: Record<string, unknown>; // partial properties to override
}

/** Symbol definition stored in EditorStore (global, cross-page) */
export interface SymbolDefinition {
  id: string;
  name: string;
  sceneGraphJSON: { nodes: Node[]; rootNodeIds: string[] };
}

/** Scene graph node representing an instance of a symbol */
export interface SymbolInstanceNode extends BaseNode {
  type: 'symbol-instance';
  symbolId: string; // references SymbolDefinition.id
  overrides: SymbolOverride[];
}

// ============================================================================
// IK Chain Types
// ============================================================================

export interface IKChain {
  id: string;
  name: string;
  rootBoneId: string;
  endEffectorBoneId: string;
  targetNodeId: string;
  poleTargetNodeId?: string;
  maxIterations: number;
  tolerance: number;
  enabled: boolean;
}

// ============================================================================
// Skin Binding Types (Mesh Deformation)
// ============================================================================

/** Per-vertex bone influence (bone ID + weight) */
export interface VertexBoneWeight {
  boneId: string;
  weight: number; // 0..1
}

/** Per-vertex skin entry: up to 4 bone influences */
export interface VertexSkinEntry {
  influences: VertexBoneWeight[]; // max 4, sorted by weight descending
}

/** Skin binding data stored on shape nodes */
export interface SkinData {
  /** Per-vertex weights, indexed by tessellated vertex index */
  vertices: VertexSkinEntry[];
  /** Inverse bind matrices per bone (bone ID → 6-element [a,b,c,d,tx,ty]) */
  inverseBindMatrices: Record<string, number[]>;
  /** World matrix of mesh at bind time (6 elements) */
  meshBindMatrix: number[];
  /** Number of vertices at bind time (for validation) */
  vertexCount: number;
  /**
   * The mesh's own (parent-relative) transform at bind time, 6 elements.
   * Moving, rotating, scaling or animating the mesh afterwards moves it
   * relative to its skeleton. Absent on older bindings until migrated.
   */
  meshBindLocal?: number[];
  /**
   * The mesh-local vertex positions (xy pairs) the weights belong to. When the
   * shape's geometry is edited later, its new vertices take their weights from
   * the nearest of these. Absent on bindings made before it was recorded.
   */
  bindVertices?: number[];
  /**
   * Bound with a bending mesh: the shape's outline subdivided, with points
   * inside, so it bends instead of shearing. Absent on bindings made on the
   * outline alone (before bending meshes), which keep it.
   */
  bendMesh?: boolean;
}

export type Node =
  | GroupNode
  | RectangleNode
  | EllipseNode
  | PolygonNode
  | PathNode
  | TextNode
  | ImageNode
  | VideoNode
  | BoneNode
  | IKTargetNode
  | VitruvianNode
  | ArtboardNode
  | SymbolInstanceNode;

/** Node types that can have skin bindings */
export type SkinnableNode = RectangleNode | EllipseNode | PolygonNode | PathNode | ImageNode;

// ============================================================================
// Smart Bones Types (Corrective Morph Targets)
// ============================================================================

/** Sparse vertex offset for a morph target */
export interface MorphVertexOffset {
  vertexIndex: number; // Tessellated vertex index
  dx: number;
  dy: number;
}

/** A morph target snapshot at a specific driver value */
export interface MorphTarget {
  id: string;
  name: string;
  driverValue: number; // Driver property value where this target is fully active
  offsets: Record<string, MorphVertexOffset[]>; // nodeId → sparse vertex offsets
}

/** Defines which bone property drives a Smart Bone action */
export interface SmartBoneDriver {
  boneId: string;
  property: 'transform.rotation'; // Extensible later
  rangeMin: number; // Blend weight = 0
  rangeMax: number; // Blend weight = 1
}

/** A Smart Bone action with driver and morph targets */
export interface SmartBoneAction {
  id: string;
  name: string;
  driver: SmartBoneDriver;
  targets: MorphTarget[]; // Ordered by driverValue ascending
  enabled: boolean;
}

// ============================================================================
// Vitruvian Bones Types (Bone Group Switching)
// ============================================================================

/** Snapshot of SkinData for a specific node at bone-group capture time */
export interface BoneGroupSkinSnapshot {
  nodeId: string;
  skinData: SkinData;
}

/** A named group of bones for Vitruvian switching */
export interface BoneGroup {
  id: string;
  name: string;
  boneIds: string[];
  skinSnapshots: BoneGroupSkinSnapshot[];
}

/** Controller that manages multiple bone groups for pose topology switching */
export interface VitruvianController {
  id: string;
  name: string;
  groups: BoneGroup[];
  activeGroupId: string;
  enabled: boolean;
}

// ============================================================================
// Dynamic Bone Chain Types (Physics)
// ============================================================================

/** Configuration for a dynamic bone chain with Verlet physics */
export interface DynamicChain {
  id: string;
  name: string;
  rootBoneId: string;
  boneIds: string[];
  enabled: boolean;
  stiffness: number; // 0-1, joint stiffness
  damping: number; // 0-1, velocity damping
  gravity: number; // Gravity strength
  gravityAngle: number; // Gravity direction in degrees (default -90 = downward)
  windInfluence: number; // 0-1, how much wind affects this chain
  elasticity: number; // 0-1, spring-back to rest pose
  collisionRadius: number; // Per-bone collision sphere radius
  freezeAxis?: 'x' | 'y'; // Optional axis lock
}

/** Global wind settings for all dynamic chains */
export interface WindSettings {
  strength: number;
  direction: number; // Degrees
  turbulence: number; // 0-1
  frequency: number; // Oscillation frequency
  enabled: boolean;
}

/** Transient particle state for Verlet simulation (NOT persisted) */
export interface DynamicParticle {
  position: Vector2;
  prevPosition: Vector2;
  restLength: number;
  restAngle: number;
  mass: number;
}

/** Transient chain simulation state (NOT persisted) */
export interface DynamicChainState {
  chainId: string;
  particles: DynamicParticle[];
  initialized: boolean;
  /** Each bone's own (hand-set or animated) local rotation when the simulation started */
  restRotations?: Record<string, number>;
  /** The local rotation the simulation last gave each bone */
  written?: Record<string, number>;
  /** World rotation (radians) of the chain root's parent when the simulation started */
  restParentAngle?: number;
}

// ============================================================================
// Animation Types
// ============================================================================

export type EasingType =
  | 'linear'
  | 'easeInQuad'
  | 'easeOutQuad'
  | 'easeInOutQuad'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeInQuart'
  | 'easeOutQuart'
  | 'easeInOutQuart'
  | 'easeInQuint'
  | 'easeOutQuint'
  | 'easeInOutQuint'
  | 'easeInExpo'
  | 'easeOutExpo'
  | 'easeInOutExpo'
  | 'easeInCirc'
  | 'easeOutCirc'
  | 'easeInOutCirc'
  | 'easeInBack'
  | 'easeOutBack'
  | 'easeInOutBack'
  | 'easeInElastic'
  | 'easeOutElastic'
  | 'easeInOutElastic'
  | 'easeInBounce'
  | 'easeOutBounce'
  | 'easeInOutBounce';

export interface CubicBezierEasing {
  type: 'cubicBezier';
  points: [number, number, number, number];
}

export type EasingFunction = EasingType | CubicBezierEasing;

export type TangentMode = 'auto' | 'smooth' | 'aligned' | 'free' | 'linear';

export interface Keyframe<T = unknown> {
  id: string;
  time: number; // Frame number
  value: T;
  easing: EasingFunction;
  tangentIn?: Vector2;
  tangentOut?: Vector2;
  tangentMode?: TangentMode; // default: 'auto'
  /** Set on keyframes generated by an Animation Sequence step, which owns and regenerates them */
  sequenceStepId?: string;
}

export interface PropertyTrack<T = unknown> {
  id: string;
  nodeId: string;
  property: string; // Dot notation: "transform.position.x"
  keyframes: Keyframe<T>[];
  expression?: string;
}

export interface Marker {
  id: string;
  time: number;
  name: string;
  color: string;
}

/**
 * An artboard's own timeline: its layers play on it, apart from the page's
 * and every other artboard's. Their keyframes stay in the page's tracks
 * (keyed by layer), so a layer moved into another artboard takes its
 * animation along, played on that artboard's timeline.
 */
export interface ArtboardTimeline {
  /** In frames; the page's when an artboard has none yet */
  duration: number;
  /** The sounds on its timeline */
  sounds?: SoundClip[];
  /**
   * How its slide comes on after the one before, when the page's artboards
   * play as slides (none: a cut; the first slide's plays no part)
   */
  transition?: SlideTransition;
}

/**
 * How a slide gives way to the next: a cross-dissolve (`fade`), out to the
 * document background and in again (`fade-through`), both moving (`push`),
 * the incoming one moving over the outgoing (`slide-over`), or the incoming
 * one revealed by a moving edge (`wipe`).
 */
export type SlideTransitionType = 'fade' | 'fade-through' | 'push' | 'slide-over' | 'wipe';

/** The way a push, slide-over or wipe moves on screen (left: the incoming slide comes in from the right). */
export type SlideTransitionDirection = 'left' | 'right' | 'up' | 'down';

/**
 * The transition into a slide. It plays while the outgoing slide holds its
 * last frame and the incoming one its first; then the incoming slide's
 * timeline (and its sounds) starts.
 */
export interface SlideTransition {
  type: SlideTransitionType;
  /** Push, slide-over and wipe: the way they move (left when absent) */
  direction?: SlideTransitionDirection;
  /** In seconds */
  duration: number;
  /** How its progress eases (easeInOutCubic when absent) */
  easing?: EasingType;
}

export interface Timeline {
  id: string;
  name: string;
  /** In frames: the page's own timeline, which layers outside every artboard play on */
  duration: number;
  frameRate: number;
  tracks: PropertyTrack[];
  markers: Marker[];
  /** Each artboard's timeline, by artboard id */
  artboards?: Record<string, ArtboardTimeline>;
  /** The sounds on the page's own timeline (an artboard's are in its `artboards` entry) */
  sounds?: SoundClip[];
}

/**
 * A sound in the document's library, played by the clips that use it on
 * any page's or artboard's timeline.
 */
export interface Sound {
  id: string;
  name: string;
  /** The sound file as a data URI (data:audio/…;base64,…), a binary buffer in a .quar */
  src: string;
  /** Its length, in seconds */
  duration: number;
}

/** A sound placed on a timeline: where it starts, the part of it that plays, how loud. */
export interface SoundClip {
  id: string;
  soundId: string;
  /** The frame it starts on */
  start: number;
  /** Where in the sound it starts, in seconds (what's trimmed off its beginning) */
  offset: number;
  /** How much of the sound it plays from there, in seconds of the sound (one pass of it) */
  duration: number;
  /** 1 plays it as recorded, 0.5 at half the amplitude */
  gain: number;
  muted?: boolean;
  /** Seconds it takes to rise from silence at its start (none when absent) */
  fadeIn?: number;
  /** Seconds it takes to fall to silence at its end (none when absent) */
  fadeOut?: number;
  /**
   * The video layer whose sound it is: moved and trimmed with the layer's
   * clip until it's unlinked (none: a sound of its own)
   */
  linkedTo?: string;
  /** How fast it plays, keeping its pitch: 2 twice as fast (1 when absent) */
  speed?: number;
  /** Whether it starts over when it gets to its end, for as long as `loopFor` */
  loop?: boolean;
  /** A looped clip's length on its timeline, in seconds (one pass when absent) */
  loopFor?: number;
}

/**
 * A video in the document's library, shown by the video layers that use it
 * on any page. Its file isn't in the JSON: in memory it's a Blob (the app's
 * video file registry), in a .quar a buffer, in the browser's storage a
 * record of its own.
 */
export interface Video {
  id: string;
  name: string;
  /** The file's type: video/mp4, video/quicktime, video/webm */
  mimeType: string;
  /** The file's size, in bytes */
  byteLength: number;
  /** Its picture's size, in pixels, as shown (rotation applied) */
  width: number;
  height: number;
  /** Its length, in seconds */
  duration: number;
  /** Its frames a second (on average) */
  frameRate: number;
  /** Whether its pictures may be transparent (WebM with alpha) */
  hasAlpha: boolean;
  /** Small stills taken through it, for the timeline and renders that can't decode it */
  strip: VideoStrip;
}

/**
 * Stills of a video at a steady rate: `frames[i]` is the picture at
 * `i / rate` seconds, `height` pixels high (WebP or JPEG data URIs; PNG
 * where the video has alpha).
 */
export interface VideoStrip {
  /** Stills a second */
  rate: number;
  height: number;
  frames: string[];
}

// ============================================================================
// Project Types
// ============================================================================

export interface Project {
  id: string;
  name: string;
  version: string;
  width: number;
  height: number;
  frameRate: number;
  backgroundColor: Color;
  nodes: Map<string, Node>;
  rootNodeIds: string[];
  timeline: Timeline;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Tool Types
// ============================================================================

export type ToolType =
  | 'selection'
  | 'direct-selection'
  | 'hand'
  | 'rectangle'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'pen'
  | 'brush'
  | 'eraser'
  | 'text'
  | 'bone'
  | 'weight-paint'
  | 'point-magnet'
  | 'camera'
  | 'artboard';

export interface CanvasPointerEvent {
  screenPosition: Vector2;
  worldPosition: Vector2;
  button: number;
  buttons: number;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  pressure: number;
  timestamp: number;
  clickCount?: number;
  /**
   * What pressed: 'mouse', 'pen' or 'touch' (PointerEvent.pointerType). Only
   * a pen's pressure is its own: a mouse's is 0.5 whenever a button is down.
   */
  pointerType?: string;
}

// ============================================================================
// Editor State Types
// ============================================================================

export interface EditorState {
  activeTool: ToolType;
  selectedNodeIds: Set<string>;
  currentTime: number;
  playing: boolean;
  loop: boolean;
  autoKeyframe: boolean;
  onionSkinEnabled: boolean;
  zoom: number;
  panOffset: Vector2;
}
