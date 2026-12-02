/**
 * Tests for TextTool: Figma-style click for auto width, drag for a fixed box
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TextTool } from './TextTool';
import { toolHarness } from '../test/toolHarness';
import type { ToolContext } from './BaseTool';
import type { TextNode } from '@quar/types';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { getTextLocalBounds } from '../font/textPlacement';
import { mat3 } from '../math';

describe('TextTool', () => {
  let context: ToolContext;
  let tool: TextTool;

  beforeEach(() => {
    context = createMockToolContext();
    tool = new TextTool(context);
  });

  describe('properties', () => {
    it('should have correct type', () => {
      expect(tool.type).toBe('text');
    });

    it('should have crosshair cursor', () => {
      expect(tool.cursor).toBe('crosshair');
    });
  });

  describe('text node creation', () => {
    it('should create text node with anchor (0.5, 0.5) for center rotation', () => {
      // Click to create a text node
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 200 } }));

      // Find the text node that was added to the scene graph
      const nodes = context.sceneGraph.getRootNodes();
      expect(nodes.length).toBe(1);
      const textNode = nodes[0] as TextNode;
      expect(textNode.type).toBe('text');
      expect(textNode.transform.anchor.x).toBe(0.5);
      expect(textNode.transform.anchor.y).toBe(0.5);
    });

    it('starts auto width text with its top left at the click', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 150, y: 250 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 150, y: 250 } }));

      const textNode = context.sceneGraph.getRootNodes()[0] as TextNode;
      expect(textNode.textResize).toBe('auto-width');
      expect(textNode.boxWidth).toBeUndefined();
      expect(textNode.transform.scale).toEqual({ x: 1, y: 1 });
      const box = getTextLocalBounds(textNode);
      expect(textNode.transform.position.x + box.x).toBeCloseTo(150);
      expect(textNode.transform.position.y + box.y + box.height).toBeCloseTo(250);
    });

    it('treats a tiny drag as a click', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 102, y: 201 } }));
      expect(tool.getPreviewNode()).toBeNull();
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 102, y: 201 } }));

      const textNode = context.sceneGraph.getRootNodes()[0] as TextNode;
      expect(textNode.textResize).toBe('auto-width');
    });

    it('makes a dragged box a fixed size box the text wraps in, without scaling it', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 300 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 300, y: 200 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 300, y: 200 } }));

      const textNode = context.sceneGraph.getRootNodes()[0] as TextNode;
      expect(textNode.textResize).toBe('fixed');
      expect(textNode.boxWidth).toBe(200);
      expect(textNode.boxHeight).toBe(100);
      expect(textNode.transform.scale).toEqual({ x: 1, y: 1 });
      expect(textNode.transform.position).toEqual({ x: 200, y: 250 });
      // The box is exactly the dragged area
      const box = getTextLocalBounds(textNode);
      expect(box).toEqual({ x: -100, y: -50, width: 200, height: 100 });
    });

    it('gives a flat dragged box at least one line of height, hanging from the drag', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 100 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 200, y: 98 } }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 98 } }));

      const textNode = context.sceneGraph.getRootNodes()[0] as TextNode;
      const lineHeight = textNode.fontSize * textNode.lineHeight;
      expect(textNode.boxHeight).toBeCloseTo(lineHeight);
      // The top of the box is at the top of the drag
      expect(textNode.transform.position.y + lineHeight / 2).toBeCloseTo(100);
    });

    it('previews the box being dragged as an outline', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 80, y: -40 } }));

      const preview = tool.getPreviewNode()!;
      expect(preview.type).toBe('rectangle');
      expect(preview.width).toBe(80);
      expect(preview.height).toBe(40);
      expect(preview.transform.position).toEqual({ x: 40, y: -20 });
      expect(preview.fills).toEqual([]);
      expect(preview.strokes[0]!.visible).toBe(true);

      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 80, y: -40 } }));
      expect(tool.getPreviewNode()).toBeNull();
    });

    it('opens the new text for editing', () => {
      const onEnterTextEdit = vi.fn();
      context.onEnterTextEdit = onEnterTextEdit;
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 0, y: 0 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 0, y: 0 } }));

      // As text it just made: its words go into the step it pushed
      expect(onEnterTextEdit).toHaveBeenCalledWith(context.sceneGraph.getRootNodes()[0]!.id, true);
    });

    it('should select the created text node', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 0 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 200 } }));

      const nodes = context.sceneGraph.getRootNodes();
      expect(context.getSelectedIds().has(nodes[0].id)).toBe(true);
    });

    it('should ignore right clicks', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 2 }));
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 2 }));

      const nodes = context.sceneGraph.getRootNodes();
      expect(nodes.length).toBe(0);
    });

    it('should cancel on Escape during drag', () => {
      tool.onPointerDown(createMockPointerEvent({ worldPosition: { x: 100, y: 200 }, button: 0 }));
      tool.onPointerMove(createMockPointerEvent({ worldPosition: { x: 200, y: 300 } }));

      tool.onKeyDown!(new KeyboardEvent('keydown', { key: 'Escape' }));

      // After escape, releasing should not create a node
      tool.onPointerUp(createMockPointerEvent({ worldPosition: { x: 200, y: 300 } }));

      const nodes = context.sceneGraph.getRootNodes();
      expect(nodes.length).toBe(0);
    });
  });
});

describe('the fill new text gets (T6.11)', () => {
  it('asks the editor for it, where the text goes', () => {
    const h = toolHarness((context) => new TextTool(context));
    const ink = {
      type: 'solid' as const,
      color: { r: 0, g: 0, b: 0, a: 1 },
      opacity: 1,
      visible: true,
    };
    const asked: unknown[] = [];
    h.context.textFillAt = (point) => {
      asked.push(point);
      return ink;
    };
    h.click({ x: 40, y: 30 });
    const [text] = h.context.sceneGraph.getRootNodes();
    expect(text).toMatchObject({ type: 'text', fills: [ink] });
    expect(asked).toHaveLength(1);
  });

  it('takes the default fill without it', () => {
    const h = toolHarness((context) => new TextTool(context));
    h.click({ x: 40, y: 30 });
    const [text] = h.context.sceneGraph.getRootNodes();
    expect((text as { fills: unknown[] }).fills).toEqual([h.context.defaultFill]);
  });
});

describe('a click on text edits it (D17)', () => {
  /** Text reading "Hello there" whose box's middle is at `at`, and the harness. */
  function withText(
    at = { x: 200, y: 100 },
    { rotation, ...change }: Partial<TextNode> & { rotation?: number } = {}
  ) {
    const h = toolHarness((context) => new TextTool(context));
    const edits: Array<[string, boolean | undefined]> = [];
    h.context.onEnterTextEdit = (id, created) => edits.push([id, created]);
    h.click({ x: 0, y: 0 });
    const [made] = h.context.sceneGraph.getRootNodes() as TextNode[];
    h.context.sceneGraph.updateNode(made!.id, {
      content: 'Hello there',
      ...change,
      transform: { ...made!.transform, rotation: rotation ?? 0 },
    });
    const text = h.context.sceneGraph.getNode(made!.id) as TextNode;
    const box = getTextLocalBounds(text);
    // Its box's middle where asked, however it's turned
    const middle = mat3.transformPoint(h.context.sceneGraph.getWorldTransform(text.id), {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
    h.context.sceneGraph.updateNode(text.id, {
      transform: {
        ...text.transform,
        position: {
          x: text.transform.position.x + at.x - middle.x,
          y: text.transform.position.y + at.y - middle.y,
        },
      },
    });
    edits.length = 0;
    return { h, edits, id: text.id, box };
  }

  it('opens it for typing, picked, and makes no new layer', () => {
    const { h, edits, id } = withText();
    h.click({ x: 200, y: 100 });
    expect(h.context.sceneGraph.getRootNodes()).toHaveLength(1);
    expect(edits).toEqual([[id, undefined]]);
    expect([...h.context.getSelectedIds()]).toEqual([id]);
  });

  it('turned text, where it’s drawn', () => {
    const { h, edits, id, box } = withText({ x: 200, y: 100 }, { rotation: 90 });
    // Its long side now runs up and down: a point above the middle is on it
    h.click({ x: 200, y: 100 + box.width * 0.4 });
    expect(edits).toEqual([[id, undefined]]);
    expect(h.context.sceneGraph.getRootNodes()).toHaveLength(1);
  });

  it('a click beside it, or a drag over it, still makes new text', () => {
    const { h, edits, box } = withText();
    h.click({ x: 200 + box.width, y: 100 });
    expect(h.context.sceneGraph.getRootNodes()).toHaveLength(2);
    h.drag({ x: 200, y: 100 }, { x: 320, y: 40 });
    expect(h.context.sceneGraph.getRootNodes()).toHaveLength(3);
    expect(edits.every(([, created]) => created === true)).toBe(true);
  });

  it('locked or hidden text is passed by', () => {
    for (const change of [{ locked: true }, { visible: false }]) {
      const { h, edits } = withText({ x: 200, y: 100 }, change);
      h.click({ x: 200, y: 100 });
      expect(h.context.sceneGraph.getRootNodes()).toHaveLength(2);
      expect(edits.every(([, created]) => created === true)).toBe(true);
    }
  });
});
