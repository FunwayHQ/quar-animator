/**
 * Alt-dragging a point (T6.21, P14): a pair of handles comes out of it, the
 * one going forward ending at the pointer and the other opposite, as the
 * Pen draws them, and the point becomes smooth. Shift holds them at 45°
 * steps. A press that never goes past a few pixels changes nothing: the
 * tool takes it for an Alt-click, which switches the point's type.
 */

import type { Matrix3, Node, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { mat3, screenTolerance, vec2 } from '../../math';
import { getAllPoints, setAllPoints } from '../../path/pathUtils';
import { constrainTo45 } from '../../path/pointUtils';
import { editablePoints } from '../../path/vertexSource';
import { PointsEdit, localOffset, offsetToLocal } from './DirectGesture';

export class PullHandlesGesture extends PointsEdit {
  readonly kind = 'handle';

  /** The point `nodeId`'s `pointIndex`, pressed at `from` on the page; `frame` is where it's drawn from. */
  constructor(
    context: ToolContext,
    beginChange: (edited: Set<string>) => void,
    readonly nodeId: string,
    readonly pointIndex: number,
    private readonly frame: Matrix3,
    private readonly from: Vector2
  ) {
    super(context, beginChange);
    const node = context.sceneGraph.getNode(nodeId);
    if (node) this.remember(node);
  }

  protected get edited(): Set<string> {
    return new Set([this.nodeId]);
  }

  update(world: Vector2, _free: boolean, constrain: boolean): void {
    const sg = this.context.sceneGraph;
    if (!this.changed) {
      // Still a click, till it goes past a few pixels on screen
      if (vec2.distance(world, this.from) <= screenTolerance(3, this.context.camera.zoom)) return;
      // A shape's point: it becomes a path as the pull begins (T6.20)
      if (!editablePoints(sg.getNode(this.nodeId))?.[this.pointIndex]) return;
    }
    this.start();
    const node = sg.getNode(this.nodeId) as Node | undefined;
    if (node?.type !== 'path') return;
    const points = [...getAllPoints(node)];
    const point = points[this.pointIndex];
    if (!point) return;

    const pointOnPage = mat3.transformPoint(this.frame, point.position);
    const end = constrain ? constrainTo45(pointOnPage, world) : world;
    const out = localOffset(offsetToLocal(this.frame), vec2.subtract(end, pointOnPage));
    points[this.pointIndex] = {
      ...point,
      handleOut: out,
      handleIn: { x: -out.x, y: -out.y },
      type: 'smooth',
    };
    const split = setAllPoints(node, points);
    this.write(node.id, { points: split.points, subpaths: split.subpaths } as Partial<Node>);
  }
}
