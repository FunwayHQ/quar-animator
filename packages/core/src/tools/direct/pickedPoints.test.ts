/**
 * Picked points live with the app (T3.5, P1): Direct Selection reads and
 * writes them through its context, and keeps no copy of its own, so what
 * the app shows — the overlay, the Vertex section — is what the tool acts on.
 */

import { describe, expect, it } from 'vitest';
import type { PathNode, PathPoint } from '@quar/types';
import { createDefaultTransform } from '../../SceneGraph';
import { createMockToolContext } from '../../test/setup';
import { toolHarness } from '../../test/toolHarness';
import type { PickedPoint } from '../../path/PathHitTester';
import { DirectSelectionTool } from '../DirectSelectionTool';

function corner(x: number, y: number): PathPoint {
  return { position: { x, y }, handleIn: null, handleOut: null, type: 'corner' };
}

function path(id: string, points: PathPoint[]): PathNode {
  return {
    id,
    name: id,
    type: 'path',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    points,
    closed: false,
    fills: [],
    strokes: [],
  };
}

/** Direct Selection on a context whose app keeps the picked points. */
function withAppPoints() {
  let app: PickedPoint[] = [];
  let writes = 0;
  const context = createMockToolContext();
  context.getPickedPoints = () => app;
  context.setPickedPoints = (points) => {
    app = points;
    writes++;
  };
  const h = toolHarness((c) => new DirectSelectionTool(c), { context });
  context.sceneGraph.addNode(path('p', [corner(0, 0), corner(100, 0), corner(200, 0)]));
  context.setSelectedIds(['p']);
  return {
    h,
    tool: h.tool,
    app: () => app,
    setApp: (points: PickedPoint[]) => (app = points),
    writes: () => writes,
  };
}

describe('Direct Selection keeps its picked points with the app', () => {
  it('writes a point it picks to the app', () => {
    const { h, app } = withAppPoints();
    h.click({ x: 100, y: 0 });
    expect(app()).toEqual([{ nodeId: 'p', pointIndex: 1 }]);
  });

  it('acts on the points the app has, with no step to hand them over', () => {
    const { h, setApp } = withAppPoints();
    setApp([{ nodeId: 'p', pointIndex: 0 }]);

    h.key('Delete');
    const node = h.context.sceneGraph.getNode('p') as PathNode;
    expect(node.points.map((p) => p.position.x)).toEqual([100, 200]);
  });

  it('has none once the app lets go of them', () => {
    const { h, tool, setApp } = withAppPoints();
    h.click({ x: 100, y: 0 });
    setApp([]);
    expect(tool.getSelectedPoints()).toEqual([]);

    // A drag where the point was moves nothing
    h.drag({ x: 300, y: 300 }, { x: 320, y: 300 });
    const node = h.context.sceneGraph.getNode('p') as PathNode;
    expect(node.points[1]!.position).toEqual({ x: 100, y: 0 });
  });

  it('drops the app’s points on a layer no longer selected, in the app', () => {
    const { h, app, setApp } = withAppPoints();
    setApp([{ nodeId: 'p', pointIndex: 2 }]);
    h.context.setSelectedIds([]);

    h.move({ x: 500, y: 500 });
    expect(app()).toEqual([]);
  });

  it('leaves the app’s points alone when nothing changes them', () => {
    const { h, writes, setApp } = withAppPoints();
    setApp([{ nodeId: 'p', pointIndex: 2 }]);
    const before = writes();

    h.move({ x: 500, y: 500 });
    h.move({ x: 510, y: 500 });
    expect(writes()).toBe(before);
  });
});
