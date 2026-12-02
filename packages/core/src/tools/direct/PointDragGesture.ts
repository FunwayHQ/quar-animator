/**
 * Dragging the picked points (T2.6). The pressed point snaps and the rest
 * move by the same page delta, each in the space it's drawn from (a bound
 * shape's points where its bones pose them). Each layer is written once per
 * move, however many of its points are picked (P17).
 */

import type { Matrix3, Node, Vector2 } from '@quar/types';
import type { ToolContext } from '../BaseTool';
import { vec2 } from '../../math';
import { PointsEdit, localOffset, offsetToLocal } from './DirectGesture';
import { editablePoints, withPoints } from '../../path/vertexSource';
import { constrainTo45 } from '../../path/pointUtils';

interface DraggedPoint {
  index: number;
  /** Where it was at the press, in its layer's space. */
  start: Vector2;
  /** Page offsets → its layer's space, as it's drawn at the press. */
  toLocal: Matrix3 | null;
}

export class PointDragGesture extends PointsEdit {
  readonly kind = 'points';
  /** The points dragged, by layer. */
  private readonly layers = new Map<string, DraggedPoint[]>();

  /**
   * `picked` are the points to drag, `framesOf` where a layer's points are
   * drawn from, `from` the press on the page, and `snap` the drag's page
   * delta snapped (by where it takes the pressed point).
   */
  constructor(
    context: ToolContext,
    beginChange: (edited: Set<string>) => void,
    picked: ReadonlyArray<{ nodeId: string; pointIndex: number }>,
    framesOf: (node: Node) => (index: number) => Matrix3,
    private readonly from: Vector2,
    private readonly snap: (delta: Vector2) => Vector2
  ) {
    super(context, beginChange);
    const frames = new Map<string, (index: number) => Matrix3>();
    for (const { nodeId, pointIndex } of picked) {
      const node = context.sceneGraph.getNode(nodeId);
      const point = editablePoints(node)?.[pointIndex];
      if (!node || !point) continue;
      let frameOf = frames.get(nodeId);
      if (!frameOf) {
        frameOf = framesOf(node);
        frames.set(nodeId, frameOf);
      }
      const dragged = this.layers.get(nodeId) ?? [];
      dragged.push({
        index: pointIndex,
        start: { ...point.position },
        toLocal: offsetToLocal(frameOf(pointIndex)),
      });
      this.layers.set(nodeId, dragged);
      this.remember(node);
    }
  }

  protected get edited(): Set<string> {
    return new Set(this.layers.keys());
  }

  update(world: Vector2, _free = false, constrain = false): void {
    this.start();
    // Shift: along the nearest 45° line from where it was (no snapping off it)
    const delta = constrain
      ? vec2.subtract(constrainTo45(this.from, world), this.from)
      : this.snap(vec2.subtract(world, this.from));
    const sg = this.context.sceneGraph;
    for (const [id, dragged] of this.layers) {
      const node = sg.getNode(id);
      const points = editablePoints(node);
      if (!node || !points) continue;
      const moved = [...points];
      for (const { index, start, toLocal } of dragged) {
        const point = moved[index];
        if (point)
          moved[index] = { ...point, position: vec2.add(start, localOffset(toLocal, delta)) };
      }
      this.write(id, withPoints(node, moved));
    }
  }
}
