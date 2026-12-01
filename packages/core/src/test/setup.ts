import { vi } from 'vitest';
import { SceneGraph, createDefaultTransform } from '../SceneGraph';
import { Camera } from '../Camera';
import type { Fill, Stroke, VideoNode } from '@quar/types';
import type { ToolContext } from '../tools/BaseTool';
import { mat3 } from '../math';

/**
 * Mock WebGL2RenderingContext for testing
 * Provides a minimal implementation sufficient for testing WebGLRenderer and Grid
 */
export function createMockWebGL2Context(): WebGL2RenderingContext {
  const mockProgram = { __isProgram: true } as unknown as WebGLProgram;
  const mockShader = { __isShader: true } as unknown as WebGLShader;
  const mockBuffer = { __isBuffer: true } as unknown as WebGLBuffer;
  const mockVAO = { __isVAO: true } as unknown as WebGLVertexArrayObject;
  const mockUniformLocation = { __isUniform: true } as unknown as WebGLUniformLocation;

  // Textures and framebuffers get unique handles per call so tests can tell
  // which specific object was deleted.
  let textureId = 0;
  let framebufferId = 0;

  return {
    // Constants
    ARRAY_BUFFER: 34962,
    ELEMENT_ARRAY_BUFFER: 34963,
    STATIC_DRAW: 35044,
    DYNAMIC_DRAW: 35048,
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    COLOR_BUFFER_BIT: 16384,
    DEPTH_BUFFER_BIT: 256,
    BLEND: 3042,
    DEPTH_TEST: 2929,
    SRC_ALPHA: 770,
    ONE_MINUS_SRC_ALPHA: 771,
    ONE: 1,
    LEQUAL: 515,
    FLOAT: 5126,
    UNSIGNED_SHORT: 5123,
    UNSIGNED_INT: 5125,
    LINES: 1,
    TRIANGLES: 4,
    TRIANGLE_STRIP: 5,
    TRIANGLE_FAN: 6,

    // State management
    enable: vi.fn(),
    disable: vi.fn(),
    isEnabled: vi.fn().mockReturnValue(false),
    getParameter: vi.fn().mockReturnValue(null),
    blendFunc: vi.fn(),
    blendFuncSeparate: vi.fn(),
    depthFunc: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    scissor: vi.fn(),

    // Shader operations
    createShader: vi.fn().mockReturnValue(mockShader),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn().mockReturnValue(true),
    getShaderInfoLog: vi.fn().mockReturnValue(''),
    deleteShader: vi.fn(),

    // Program operations
    createProgram: vi.fn().mockReturnValue(mockProgram),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn().mockReturnValue(true),
    getProgramInfoLog: vi.fn().mockReturnValue(''),
    useProgram: vi.fn(),
    deleteProgram: vi.fn(),
    getAttribLocation: vi.fn().mockReturnValue(0),
    getUniformLocation: vi.fn().mockReturnValue(mockUniformLocation),

    // Buffer operations
    createBuffer: vi.fn().mockReturnValue(mockBuffer),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    bufferSubData: vi.fn(),
    deleteBuffer: vi.fn(),

    // VAO operations
    createVertexArray: vi.fn().mockReturnValue(mockVAO),
    bindVertexArray: vi.fn(),
    deleteVertexArray: vi.fn(),

    // Attribute operations
    enableVertexAttribArray: vi.fn(),
    disableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),

    // Uniform operations
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform2fv: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    uniform3fv: vi.fn(),
    uniform4fv: vi.fn(),
    uniformMatrix3fv: vi.fn(),
    uniformMatrix4fv: vi.fn(),

    // Draw operations
    drawArrays: vi.fn(),
    drawElements: vi.fn(),
    lineWidth: vi.fn(),

    // Texture / framebuffer constants
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    RGBA: 6408,
    RGBA8: 32856,
    UNSIGNED_BYTE: 5121,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    LINEAR: 9729,
    CLAMP_TO_EDGE: 33071,
    FRAMEBUFFER: 36160,
    COLOR_ATTACHMENT0: 36064,
    FRAMEBUFFER_COMPLETE: 36053,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,

    // Texture operations (unique handle per createTexture call)
    createTexture: vi.fn(() => ({ __isTexture: true, id: ++textureId }) as unknown as WebGLTexture),
    bindTexture: vi.fn(),
    activeTexture: vi.fn(),
    texImage2D: vi.fn(),
    texSubImage2D: vi.fn(),
    pixelStorei: vi.fn(),
    texParameteri: vi.fn(),
    deleteTexture: vi.fn(),

    // Framebuffer operations (unique handle per createFramebuffer call)
    createFramebuffer: vi.fn(
      () => ({ __isFramebuffer: true, id: ++framebufferId }) as unknown as WebGLFramebuffer
    ),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 36053), // FRAMEBUFFER_COMPLETE
    deleteFramebuffer: vi.fn(),

    // Canvas reference
    canvas: document.createElement('canvas'),
    drawingBufferWidth: 100,
    drawingBufferHeight: 100,
  } as unknown as WebGL2RenderingContext;
}

/**
 * Create a mock canvas element with WebGL2 support
 */
export function createMockCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const mockGL = createMockWebGL2Context();

  // Override getContext to return our mock
  canvas.getContext = vi.fn().mockImplementation((contextType: string) => {
    if (contextType === 'webgl2') {
      return mockGL;
    }
    return null;
  });

  // Mock style object
  Object.defineProperty(canvas, 'style', {
    value: {
      width: '',
      height: '',
    },
    writable: true,
  });

  return canvas;
}

// Global setup for WebGL mocking
// Note: beforeEach is available via test runner (vitest), not compiled by tsc

/**
 * Canvas pointer event interface for tool testing
 */
export interface CanvasPointerEvent {
  worldPosition: { x: number; y: number };
  screenPosition: { x: number; y: number };
  button: number;
  buttons: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  pressure: number;
  timestamp: number;
}

/**
 * Create a mock canvas pointer event for tool testing
 */
export function createMockPointerEvent(
  overrides: Partial<CanvasPointerEvent> = {}
): CanvasPointerEvent {
  return {
    worldPosition: { x: 0, y: 0 },
    screenPosition: { x: 0, y: 0 },
    button: 0,
    buttons: 1,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    pressure: 0.5,
    timestamp: Date.now(),
    ...overrides,
  };
}

/**
 * Default fill for testing
 */
export const mockDefaultFill: Fill = {
  type: 'solid',
  color: { r: 100, g: 149, b: 237, a: 1 },
  opacity: 1,
  visible: true,
};

/**
 * Default stroke for testing
 */
export const mockDefaultStroke: Stroke = {
  color: { r: 0, g: 0, b: 0, a: 1 },
  width: 2,
  opacity: 1,
  cap: 'round',
  join: 'round',
  visible: true,
  align: 'center',
};

/**
 * A video layer for tests: `width` × `height` centred on (x, y), showing a
 * 1280 × 720 video, its clip the video's first four seconds from frame 0.
 */
export function createTestVideoNode(
  id: string,
  x = 0,
  y = 0,
  width = 160,
  height = 90,
  patch: Partial<VideoNode> = {}
): VideoNode {
  return {
    id,
    name: `Video ${id}`,
    type: 'video',
    parent: null,
    children: [],
    transform: { ...createDefaultTransform(), position: { x, y } },
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    videoId: `file-${id}`,
    width,
    height,
    naturalWidth: 1280,
    naturalHeight: 720,
    cornerRadius: [0, 0, 0, 0],
    clip: { start: 0, offset: 0, duration: 4 },
    ...patch,
  };
}

/**
 * Create a mock tool context for tool testing
 */
/**
 * The editor's move to another parent, as far as the tools' tests need it:
 * the layer keeps its place on the page, its position re-expressed in the new
 * parent's space (the app's re-expresses its turn, scale and keyframes too).
 */
export function moveKeepingPosition(
  sceneGraph: SceneGraph,
  id: string,
  parentId: string | null,
  index?: number
): void {
  const node = sceneGraph.getNode(id);
  if (!node) return;
  const from = node.parent ? sceneGraph.getWorldTransform(node.parent) : mat3.identity();
  const onPage = mat3.transformPoint(from, node.transform.position);
  sceneGraph.moveNode(id, parentId, index);
  const toParent = parentId ? mat3.invert(sceneGraph.getWorldTransform(parentId)) : null;
  const position = toParent ? mat3.transformPoint(toParent, onPage) : onPage;
  const moved = sceneGraph.getNode(id);
  if (moved) sceneGraph.updateNode(id, { transform: { ...moved.transform, position } });
}

export function createMockToolContext(): ToolContext {
  const selectedIds = new Set<string>();
  let idCounter = 0;
  let enteredGroupId: string | null = null;

  const context: ToolContext = {
    sceneGraph: new SceneGraph(),
    camera: new Camera(),
    getSelectedIds: () => selectedIds,
    setSelectedIds: (ids: string[]) => {
      selectedIds.clear();
      ids.forEach((id) => selectedIds.add(id));
    },
    addToSelection: (id: string) => selectedIds.add(id),
    clearSelection: () => selectedIds.clear(),
    defaultFill: mockDefaultFill,
    defaultStroke: mockDefaultStroke,
    generateId: () => `node-${++idCounter}`,
    setActiveTool: () => {},
    getEnteredGroupId: () => enteredGroupId,
    setEnteredGroupId: (id: string | null) => {
      enteredGroupId = id;
    },
    getGuides: () => [],
    getSnapToGuides: () => false,
    moveNodeKeepingPlacement: (id, parentId, index) =>
      moveKeepingPosition(context.sceneGraph, id, parentId, index),
  };
  return context;
}
