/**
 * A bound shape posed once per change (T4.4, P17): the tool, its overlay and
 * the selection box all ask the renderer where a bound shape's vertices are
 * now. Each answer was a full deform on the CPU; it's worked out again only
 * when the bones, the shape, its skinning or its morphs changed.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Node, PathNode, PathPoint, SkinData } from '@quar/types';

const counts = vi.hoisted(() => ({ deform: 0, linear: 0 }));

vi.mock('@quar/rigging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@quar/rigging')>();
  return {
    ...actual,
    deformVertices: (...args: Parameters<typeof actual.deformVertices>) => {
      counts.deform++;
      return actual.deformVertices(...args);
    },
    skinLinearMatrices: (...args: Parameters<typeof actual.skinLinearMatrices>) => {
      counts.linear++;
      return actual.skinLinearMatrices(...args);
    },
  };
});

const { ShapeRenderer } = await import('./ShapeRenderer');
const { WebGLRenderer } = await import('./WebGLRenderer');
const { SceneGraph, createDefaultTransform } = await import('../SceneGraph');
const { mat3 } = await import('../math');
const { createMockWebGL2Context } = await import('../test/setup');

function corner(x: number, y: number): PathPoint {
  return { position: { x, y }, handleIn: null, handleOut: null, type: 'corner' };
}

const at = (x: number, y = 0) => ({
  transform: { ...createDefaultTransform(), position: { x, y } },
});

function square(): PathNode {
  return {
    id: 'skin',
    name: 'Skin',
    type: 'path',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    closed: true,
    points: [corner(0, 0), corner(100, 0), corner(100, 100), corner(0, 100)],
    fills: [{ type: 'solid', color: { r: 200, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
    strokes: [],
  };
}

describe('ShapeRenderer poses (T4.4)', () => {
  let shapeRenderer: InstanceType<typeof ShapeRenderer>;
  let sceneGraph: InstanceType<typeof SceneGraph>;

  /** Bound wholly to one bone, at rest where it's drawn. */
  function bind(weight = 1): SkinData {
    const vertices = shapeRenderer.getTessellatedVertices('skin')!;
    return {
      vertices: Array.from({ length: vertices.length / 2 }, () => ({
        influences: [{ boneId: 'bone', weight }],
      })),
      inverseBindMatrices: { bone: [1, 0, 0, 1, 0, 0] },
      meshBindMatrix: [1, 0, 0, 1, 0, 0],
      vertexCount: vertices.length / 2,
    } as SkinData;
  }

  const skin = () => sceneGraph.getNode('skin')!;
  const posed = () => shapeRenderer.getDeformedVertices(skin(), sceneGraph);
  const linear = () => shapeRenderer.getVertexSkinMatrices(skin(), sceneGraph);

  beforeEach(() => {
    const canvas = document.createElement('canvas');
    canvas.getContext = vi.fn().mockReturnValue(createMockWebGL2Context());
    shapeRenderer = new ShapeRenderer(new WebGLRenderer({ canvas }));
    sceneGraph = new SceneGraph();
    sceneGraph.addNode(square());
    sceneGraph.addNode({
      ...square(),
      id: 'bone',
      name: 'Bone',
      type: 'bone',
      length: 100,
      boneColor: '#ff0000',
    } as unknown as Node);
    shapeRenderer.render(sceneGraph, mat3.identity());
    sceneGraph.updateNode('skin', { skinData: bind() } as Partial<Node>);
    counts.deform = 0;
    counts.linear = 0;
  });

  it('poses a bound shape once while nothing it hangs on changes', () => {
    const first = posed();
    expect(first).not.toBeNull();
    for (let i = 0; i < 5; i++) expect(posed()).toBe(first);
    expect(counts.deform).toBe(1);

    const skinning = linear();
    for (let i = 0; i < 5; i++) expect(linear()).toBe(skinning);
    expect(counts.linear).toBe(1);

    // Other layers changing don't matter
    sceneGraph.addNode({ ...square(), id: 'other', name: 'Other' });
    sceneGraph.updateNode('other', at(300));
    expect(posed()).toBe(first);
    expect(counts.deform).toBe(1);
  });

  it('poses it again when its bone moves, and follows the bone', () => {
    const rest = posed()!;
    sceneGraph.updateNode('bone', at(40, 10));
    const moved = posed()!;
    expect(counts.deform).toBe(2);
    expect(moved[0]! - rest[0]!).toBeCloseTo(40);
    expect(moved[1]! - rest[1]!).toBeCloseTo(10);
    // Back where it was: the same pose as at first, worked out again
    sceneGraph.updateNode('bone', at(0));
    expect(Array.from(posed()!)).toEqual(Array.from(rest));
    expect(counts.deform).toBe(3);

    linear();
    sceneGraph.updateNode('bone', { transform: { ...createDefaultTransform(), rotation: 30 } });
    linear();
    expect(counts.linear).toBe(2);
  });

  it('poses it again when the shape moves, its weights change or its outline changes', () => {
    posed();
    sceneGraph.updateNode('skin', at(25));
    posed();
    expect(counts.deform).toBe(2);

    // Weights painted: new skin data
    sceneGraph.updateNode('skin', { skinData: bind(0.5) } as Partial<Node>);
    posed();
    expect(counts.deform).toBe(3);

    // A point moved and drawn: new geometry
    sceneGraph.updateNode('skin', {
      points: [corner(0, 0), corner(120, 0), corner(100, 100), corner(0, 100)],
    } as Partial<Node>);
    shapeRenderer.render(sceneGraph, mat3.identity());
    counts.deform = 0;
    posed();
    posed();
    expect(counts.deform).toBe(1);
  });

  it('draws a still bound shape’s stroke without posing it each frame, and the tools share it', () => {
    sceneGraph.updateNode('skin', {
      strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, width: 2, opacity: 1, visible: true }],
    } as Partial<Node>);
    for (let i = 0; i < 5; i++) shapeRenderer.render(sceneGraph, mat3.identity());
    expect(counts.deform).toBe(1);
    // A tool asking where it's drawn, after the frame: the same pose
    posed();
    expect(counts.deform).toBe(1);

    sceneGraph.updateNode('bone', at(10));
    shapeRenderer.render(sceneGraph, mat3.identity());
    shapeRenderer.render(sceneGraph, mat3.identity());
    expect(counts.deform).toBe(2);
  });

  it('keeps the pose with morphs apart from the one without (the selection box’s)', () => {
    shapeRenderer.getDeformedBounds(skin(), sceneGraph);
    shapeRenderer.getDeformedBounds(skin(), sceneGraph);
    expect(counts.deform).toBe(1);
    posed();
    posed();
    expect(counts.deform).toBe(2);
  });
});
