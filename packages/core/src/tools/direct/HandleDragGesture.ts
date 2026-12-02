/**
 * Dragging a point's Bézier handle (T2.6): the handle follows the pointer,
 * and its twin turns with it (a smooth point keeps its line). Alt, or Ctrl
 * (on a Mac Ctrl-click is a right-click), breaks it free, as in Illustrator
 * and Figma: only this handle moves, and the point becomes a corner.
 */

import type { Matrix3, Node, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { mat3, vec2 } from '../../math';
import { getAllPoints, setAllPoints } from '../../path/pathUtils';
import { constrainTo45, updateHandleWithSymmetry } from '../../path/pointUtils';
import { PointsEdit, localOffset, offsetToLocal } from './DirectGesture';
import { editablePoints } from '../../path/vertexSource';

export class HandleDragGesture extends PointsEdit {
  readonly kind = 'handle';

  /** `frame` is where the point is drawn from at the press (its bones' pose on a bound path). */
  constructor(
    context: ToolContext,
    beginChange: (edited: Set<string>) => void,
    private readonly hit: { nodeId: string; pointIndex: number; type: 'handle-in' | 'handle-out' },
    private readonly frame: Matrix3
  ) {
    super(context, beginChange);
    const node = context.sceneGraph.getNode(hit.nodeId);
    if (node) this.remember(node);
  }

  protected get edited(): Set<string> {
    return new Set([this.hit.nodeId]);
  }

  update(world: Vector2, free: boolean, constrain = false): void {
    // A shape's handle: it becomes a path as the drag begins (T6.20)
    if (!editablePoints(this.context.sceneGraph.getNode(this.hit.nodeId))) return;
    this.start();
    const node = this.context.sceneGraph.getNode(this.hit.nodeId) as Node | undefined;
    if (node?.type !== 'path') return;
    const points = [...getAllPoints(node)];
    const point = points[this.hit.pointIndex];
    if (!point) return;

    // The pointer's offset from the point, on the page and then in its space
    const pointOnPage = mat3.transformPoint(this.frame, point.position);
    // Shift: at 45° steps round the point, on the page
    const end = constrain ? constrainTo45(pointOnPage, world) : world;
    const handle = localOffset(offsetToLocal(this.frame), vec2.subtract(end, pointOnPage));
    const side = this.hit.type === 'handle-out' ? 'out' : 'in';

    points[this.hit.pointIndex] = free
      ? {
          ...point,
          ...(side === 'out' ? { handleOut: handle } : { handleIn: handle }),
          type: 'corner',
        }
      : updateHandleWithSymmetry(point, side, handle);
    const split = setAllPoints(node, points);
    this.write(node.id, { points: split.points, subpaths: split.subpaths } as Partial<Node>);
  }
}
