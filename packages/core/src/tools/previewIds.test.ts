/**
 * A tool's preview keeps one id while it's drawn (T1.10): the renderer keeps
 * a tessellation per id, so a new id per pointer move left an entry each time
 * (tens of MB over a long brush stroke). The layer drawn gets an id of its own.
 */

import { describe, it, expect } from 'vitest';
import type { Node } from '@quar/types';
import { createMockToolContext, createMockPointerEvent } from '../test/setup';
import { TOOL_PREVIEW_ID, type BaseTool, type ToolContext } from './BaseTool';
import { BrushTool } from './BrushTool';
import { RectangleTool } from './RectangleTool';
import { EllipseTool } from './EllipseTool';
import { PolygonTool } from './PolygonTool';
import { ArtboardTool } from './ArtboardTool';

const tools: Array<[string, (context: ToolContext) => BaseTool]> = [
  ['Brush', (context) => new BrushTool(context)],
  ['Rectangle', (context) => new RectangleTool(context)],
  ['Ellipse', (context) => new EllipseTool(context)],
  ['Polygon', (context) => new PolygonTool(context)],
  ['Artboard', (context) => new ArtboardTool(context)],
];

describe.each(tools)('the %s tool’s preview', (_name, make) => {
  it('keeps one id over 40 moves, and the layer drawn gets its own', () => {
    const context = createMockToolContext();
    const tool = make(context);
    const at = (i: number) => ({ x: i * 5, y: Math.sin(i / 3) * 40 + i * 3 });

    tool.onPointerDown(createMockPointerEvent({ worldPosition: at(0), button: 0 }));
    const ids = new Set<string>();
    for (let i = 1; i <= 40; i++) {
      tool.onPointerMove(createMockPointerEvent({ worldPosition: at(i), buttons: 1 }));
      const preview = (tool as unknown as { getPreviewNode(): Node | null }).getPreviewNode();
      if (preview) ids.add(preview.id);
    }
    expect([...ids]).toEqual([TOOL_PREVIEW_ID]);

    tool.onPointerUp(createMockPointerEvent({ worldPosition: at(40), button: 0 }));
    const drawn = context.sceneGraph.getRootNodes();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.id).not.toBe(TOOL_PREVIEW_ID);
  });
});
