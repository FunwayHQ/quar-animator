/**
 * Bending a path's segment by dragging it (T2.6): the segment's end handles
 * change so the curve passes under the pointer where it was pressed. Within
 * a few pixels it's still a click (which picks the layer, on release).
 */

import type { Matrix3, Node, PathNode, PathPoint, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { screenTolerance, vec2 } from '../../math';
import { bendSegment, getAllPoints, setAllPoints } from '../../path/pathUtils';
import { segmentEndIndex } from '../../path/pathEditing';
import { PointsEdit, localOffset, offsetToLocal } from './DirectGesture';
import { editablePoints } from '../../path/vertexSource';

export class BendGesture extends PointsEdit {
  readonly kind = 'bend';
  private readonly endIndex: number;
  private readonly startPoint: PathPoint | undefined;
  private readonly endPoint: PathPoint | undefined;
  private readonly toLocal: Matrix3 | null;
  private readonly nodeId: string;

  /**
   * The segment from point `segmentIndex` of `node`, pressed `t` along it at
   * `from` on the page; `frame` is where it's drawn from. `onFirstBend` runs
   * once the drag is a bend (the tool picks the layer).
   */
  constructor(
    context: ToolContext,
    beginChange: (edited: Set<string>) => void,
    node: PathNode,
    private readonly segmentIndex: number,
    private readonly t: number,
    frame: Matrix3,
    private readonly from: Vector2,
    /** Whether a click here adds the layer to the selection (Shift, Ctrl/Cmd). */
    readonly additive: boolean,
    private readonly onFirstBend: (nodeId: string) => void
  ) {
    super(context, beginChange);
    const points = getAllPoints(node);
    this.endIndex = segmentEndIndex(node, segmentIndex);
    this.startPoint = points[segmentIndex];
    this.endPoint = points[this.endIndex];
    this.toLocal = offsetToLocal(frame);
    this.nodeId = node.id;
    // The layer as it is (a shape's outline is only a view of it)
    this.remember(context.sceneGraph.getNode(node.id) ?? node);
  }

  protected get edited(): Set<string> {
    return new Set([this.nodeId]);
  }

  update(world: Vector2): void {
    const offset = vec2.subtract(world, this.from);
    if (!this.changed && vec2.length(offset) <= screenTolerance(3, this.context.camera.zoom))
      return;
    if (!this.startPoint || !this.endPoint) return;
    if (!this.changed) {
      // A shape's segment: it becomes a path as the bend begins (T6.20)
      if (!editablePoints(this.context.sceneGraph.getNode(this.nodeId))) return;
      this.start();
      this.onFirstBend(this.nodeId);
    }
    const node = this.context.sceneGraph.getNode(this.nodeId) as Node | undefined;
    if (node?.type !== 'path') return;
    const bent = bendSegment(
      this.startPoint,
      this.endPoint,
      this.t,
      localOffset(this.toLocal, offset)
    );
    const points = [...getAllPoints(node)];
    points[this.segmentIndex] = bent.start;
    points[this.endIndex] = bent.end;
    const split = setAllPoints(node, points);
    this.write(node.id, { points: split.points, subpaths: split.subpaths } as Partial<Node>);
  }
}
