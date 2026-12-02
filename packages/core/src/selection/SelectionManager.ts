/**
 * SelectionManager for Quar Animator
 * Calculates bounding boxes for selected nodes
 */

import type {
  Matrix3,
  Node,
  Rect,
  SymbolDefinition,
  SymbolInstanceNode,
  Vector2,
} from '@quar/types';
import type { SceneGraph } from '../SceneGraph';
import type { SelectionBounds } from './types';
import { rect, mat3 } from '../math';
import { getSymbolBounds } from '../symbols/symbolResolver';
import { getNodeLocalBounds, transformBoundsToWorld } from './localBounds';
import { getSelectionFrame, groupContentBox, type SelectionFrame } from './selectionFrame';
import { frameMiddle } from './pivot';

// ============================================================================
// SelectionManager Class
// ============================================================================

export class SelectionManager {
  /** Symbol definitions for computing symbol-instance bounds */
  private symbolDefinitions: SymbolDefinition[] = [];

  /** Set symbol definitions for symbol-instance bounds computation */
  setSymbolDefinitions(defs: SymbolDefinition[]): void {
    this.symbolDefinitions = defs;
  }

  // --------------------------------------------------------------------------
  // Selection Bounds Calculation
  // --------------------------------------------------------------------------

  /**
   * Get the combined bounding box for all selected nodes
   * @param selectedIds Set of selected node IDs
   * @param sceneGraph The scene graph containing the nodes
   * @returns SelectionBounds or null if no valid selection
   */
  getSelectionBounds(selectedIds: Set<string>, sceneGraph: SceneGraph): SelectionBounds | null {
    if (selectedIds.size === 0) {
      return null;
    }

    const bounds: Rect[] = [];

    for (const id of selectedIds) {
      const node = sceneGraph.getNode(id);
      if (node && node.visible) {
        this.collectNodeBounds(node, sceneGraph, bounds);
      }
    }

    if (bounds.length === 0) {
      return null;
    }

    const unionRect = this.unionBounds(bounds);
    return {
      rect: unionRect,
      center: rect.center(unionRect),
    };
  }

  // --------------------------------------------------------------------------
  // Node Bounds Calculation
  // --------------------------------------------------------------------------

  /**
   * Get the axis-aligned bounding box of a node in world space
   * @param node The node to calculate bounds for
   * @returns Rect or null if bounds cannot be calculated
   */
  getNodeBounds(node: Node): Rect | null {
    const localBounds = getNodeLocalBounds(node);
    if (!localBounds) return null;

    const transform = node.transform;
    const worldMatrix = mat3.compose(transform.position, transform.rotation, transform.scale);

    return transformBoundsToWorld(localBounds, worldMatrix);
  }

  /**
   * The selection's frame, as the overlay draws it and the Selection tool
   * takes hold of it: `getSelectionFrame` (T3.3), with this manager's
   * symbols. `posed` gives the boxes of bound meshes as their bones pose them.
   */
  getSelectionBoundsForDisplay(
    selectedIds: Set<string>,
    sceneGraph: SceneGraph,
    posed?: (id: string) => Rect | null
  ): SelectionFrame | null {
    return getSelectionFrame(selectedIds, sceneGraph, { symbols: this.symbolDefinitions, posed });
  }

  // --------------------------------------------------------------------------
  // Group Bounds
  // --------------------------------------------------------------------------

  /**
   * The bounds of what a group draws in its own space: its layers placed by
   * the transforms below it, before its own position, turn and scale (and
   * its parents'). Null when it draws nothing or is scaled to nothing.
   */
  getGroupContentBounds(group: Node, sceneGraph: SceneGraph): Rect | null {
    return group.type === 'group'
      ? groupContentBox(group, sceneGraph, this.symbolDefinitions)
      : null;
  }

  /**
   * Collect bounds for a node. For groups, recurse into descendants.
   * Uses world-transform-based AABB for all leaf nodes; a group's layers can
   * be measured in another `space` instead (a matrix from world space to it).
   */
  private collectNodeBounds(
    node: Node,
    sceneGraph: SceneGraph,
    out: Rect[],
    space?: Matrix3
  ): void {
    if (node.type === 'artboard') {
      // Artboard uses its own dimensions, not descendant bounds
      if (node.parent) {
        // Nested artboard: use full world transform
        const worldTransform = sceneGraph.getWorldTransform(node.id);
        const localBounds = getNodeLocalBounds(node);
        if (localBounds) {
          out.push(transformBoundsToWorld(localBounds, worldTransform));
        }
      } else {
        // Root artboard: use getNodeBounds (excludes anchor from transform to
        // avoid double-counting since getNodeLocalBounds already applies anchor)
        const nodeBounds = this.getNodeBounds(node);
        if (nodeBounds) {
          out.push(nodeBounds);
        }
      }
      return;
    }
    if (node.type === 'symbol-instance') {
      this.collectSymbolInstanceBounds(node, sceneGraph, out);
      return;
    }
    if (node.type === 'group') {
      const descendants = sceneGraph.getDescendants(node.id);
      for (const desc of descendants) {
        if (!desc.visible) continue;
        // An instance has no layers of its own: what it draws comes from its symbol
        if (desc.type === 'symbol-instance') {
          this.collectSymbolInstanceBounds(desc, sceneGraph, out, space);
          continue;
        }
        const worldTransform = sceneGraph.getWorldTransform(desc.id);
        const localBounds = getNodeLocalBounds(desc);
        if (localBounds) {
          out.push(
            transformBoundsToWorld(
              localBounds,
              space ? mat3.multiply(space, worldTransform) : worldTransform
            )
          );
        }
      }
    } else if (node.parent) {
      // Nested node: use world transform so position is correctly mapped
      const worldTransform = sceneGraph.getWorldTransform(node.id);
      const localBounds = getNodeLocalBounds(node);
      if (localBounds) {
        out.push(transformBoundsToWorld(localBounds, worldTransform));
      }
    } else {
      const nodeBounds = this.getNodeBounds(node);
      if (nodeBounds) {
        out.push(nodeBounds);
      }
    }
  }

  /**
   * Collect the bounds of what a symbol instance draws: its symbol's artwork
   * (it has no scene graph children), placed through the instance's own
   * transform and those of the groups it sits in.
   */
  private collectSymbolInstanceBounds(
    inst: SymbolInstanceNode,
    sceneGraph: SceneGraph,
    out: Rect[],
    space?: Matrix3
  ): void {
    const def = this.symbolDefinitions.find((d) => d.id === inst.symbolId);
    if (!def || def.sceneGraphJSON.nodes.length === 0) return;
    const symBounds = getSymbolBounds(
      def.sceneGraphJSON.nodes,
      this.symbolDefinitions,
      new Set([def.id])
    );
    if (symBounds.width > 0 && symBounds.height > 0) {
      const worldMatrix = inst.parent
        ? sceneGraph.getWorldTransform(inst.id)
        : mat3.compose(inst.transform.position, inst.transform.rotation, inst.transform.scale);
      out.push(
        transformBoundsToWorld(symBounds, space ? mat3.multiply(space, worldMatrix) : worldMatrix)
      );
    }
  }

  // --------------------------------------------------------------------------
  // Bounds Utilities
  // --------------------------------------------------------------------------

  /**
   * Combine multiple rectangles into a single bounding rectangle
   * @param rects Array of rectangles to combine
   * @returns Single rectangle containing all input rectangles
   */
  unionBounds(rects: Rect[]): Rect {
    if (rects.length === 0) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }

    const firstRect = rects[0];
    if (rects.length === 1 || !firstRect) {
      return firstRect ? { ...firstRect } : { x: 0, y: 0, width: 0, height: 0 };
    }

    let result = firstRect;
    for (let i = 1; i < rects.length; i++) {
      const currentRect = rects[i];
      if (currentRect) {
        result = rect.union(result, currentRect);
      }
    }

    return result;
  }

  // --------------------------------------------------------------------------
  // Rotation Pivot
  // --------------------------------------------------------------------------

  /**
   * The point the rotate handle turns the selection about, in world space.
   * One layer turns about its own pivot, its origin, when that lies inside it
   * (a drawn shape's center, a rigged part's joint) or was placed there by
   * hand (`pivotPlaced`, T7.4). A layer whose origin is outside it (a Pen
   * path or brush stroke whose origin is the page corner, a Ctrl+G group)
   * turns about its center, and so do several layers together.
   * `frame` is the selection's frame (getSelectionFrame).
   */
  getRotationPivot(ids: Iterable<string>, sceneGraph: SceneGraph, frame: SelectionFrame): Vector2 {
    // The display frame is the box `rect`, turned by `rotation` about
    // `bounds.center` (for one layer, its origin)
    const { rect: r, center: turnCenter } = frame.bounds;
    const turn = (p: Vector2, degrees: number): Vector2 => {
      const rad = degrees * (Math.PI / 180);
      const dx = p.x - turnCenter.x;
      const dy = p.y - turnCenter.y;
      return {
        x: turnCenter.x + dx * Math.cos(rad) - dy * Math.sin(rad),
        y: turnCenter.y + dx * Math.sin(rad) + dy * Math.cos(rad),
      };
    };
    const middle = frameMiddle(frame);
    const list = [...ids];
    if (list.length !== 1) return middle;

    const m = sceneGraph.getWorldTransform(list[0]!);
    const origin = { x: m.tx, y: m.ty };
    if (sceneGraph.getNode(list[0]!)?.pivotPlaced) return origin;
    const inFrame = turn(origin, -frame.rotation);
    // A joint on the outline counts as inside
    const slack = 1e-6 * Math.max(1, r.width, r.height);
    const inside =
      inFrame.x >= r.x - slack &&
      inFrame.x <= r.x + r.width + slack &&
      inFrame.y >= r.y - slack &&
      inFrame.y <= r.y + r.height + slack;
    return inside ? origin : middle;
  }
}
