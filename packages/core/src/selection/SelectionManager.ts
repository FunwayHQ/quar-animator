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
   * Get un-rotated bounds of a node (position + scale, no rotation).
   * Used for the visual selection overlay which applies rotation separately.
   */
  getNodeBoundsUnrotated(node: Node): Rect | null {
    const transform = node.transform;
    const localBounds = getNodeLocalBounds(node);
    if (!localBounds) return null;

    // Compose WITHOUT rotation — overlay handles rotation visually
    const worldMatrix = mat3.compose(transform.position, 0, transform.scale);

    return transformBoundsToWorld(localBounds, worldMatrix);
  }

  /**
   * Get selection bounds without rotation (for visual overlay).
   * For single selection, returns un-rotated bounds + rotation angle.
   * For multi selection, returns rotation-aware AABB + rotation 0.
   */
  getSelectionBoundsForDisplay(
    selectedIds: Set<string>,
    sceneGraph: SceneGraph
  ): { bounds: SelectionBounds; rotation: number } | null {
    if (selectedIds.size === 0) return null;

    if (selectedIds.size === 1) {
      const nodeId = [...selectedIds][0]!;
      const node = sceneGraph.getNode(nodeId);
      if (!node || !node.visible) return null;

      // Groups and symbol instances: compute bounds from descendants using world transforms
      if (node.type === 'group' || node.type === 'symbol-instance') {
        const bounds = this.getGroupBounds(node, sceneGraph);
        if (!bounds) return null;
        return { bounds, rotation: 0 };
      }

      // For nested nodes (children of groups), the node's transform.position
      // is relative to the parent, so we must include the parent's world transform.
      let nodeBounds: Rect | null;
      let rotationCenter: { x: number; y: number };

      if (node.parent) {
        const localBounds = getNodeLocalBounds(node);
        if (!localBounds) return null;
        const parentWorld = sceneGraph.getWorldTransform(node.parent);
        // Compose child's local transform WITHOUT rotation (overlay applies rotation visually)
        const localNoRot = mat3.compose(node.transform.position, 0, node.transform.scale);
        const worldNoRot = mat3.multiply(parentWorld, localNoRot);
        nodeBounds = transformBoundsToWorld(localBounds, worldNoRot);
        rotationCenter = mat3.transformPoint(parentWorld, node.transform.position);
      } else {
        nodeBounds = this.getNodeBoundsUnrotated(node);
        rotationCenter = node.transform.position;
      }
      if (!nodeBounds) return null;

      return {
        bounds: {
          rect: nodeBounds,
          center: rotationCenter,
        },
        rotation: node.transform.rotation,
      };
    }

    // Multi-selection: use AABB (rotation-aware), no visual rotation
    const bounds = this.getSelectionBounds(selectedIds, sceneGraph);
    if (!bounds) return null;
    return { bounds, rotation: 0 };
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
    if (group.type !== 'group') return null;
    const toGroup = mat3.invert(sceneGraph.getWorldTransform(group.id));
    if (!toGroup) return null;
    const rects: Rect[] = [];
    this.collectNodeBounds(group, sceneGraph, rects, toGroup);
    return rects.length > 0 ? this.unionBounds(rects) : null;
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

  /**
   * Get combined bounds for a group node from its descendants (world-space AABB).
   */
  private getGroupBounds(groupNode: Node, sceneGraph: SceneGraph): SelectionBounds | null {
    const rects: Rect[] = [];
    this.collectNodeBounds(groupNode, sceneGraph, rects);
    if (rects.length === 0) return null;
    const unionRect = this.unionBounds(rects);
    return { rect: unionRect, center: rect.center(unionRect) };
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
   * (a drawn shape's center, a rigged part's joint). A layer whose origin is
   * outside it (a Pen path or brush stroke whose origin is the page corner, a
   * Ctrl+G group) turns about its center, and so do several layers together.
   * `frame` is the selection's display frame (getSelectionBoundsForDisplay).
   */
  getRotationPivot(
    ids: Iterable<string>,
    sceneGraph: SceneGraph,
    frame: { bounds: SelectionBounds; rotation: number }
  ): Vector2 {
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
    const middle = turn({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, frame.rotation);
    const list = [...ids];
    if (list.length !== 1) return middle;

    const m = sceneGraph.getWorldTransform(list[0]!);
    const origin = { x: m.tx, y: m.ty };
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
