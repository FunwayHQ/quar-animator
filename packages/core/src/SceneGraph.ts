/**
 * Scene Graph for Quar Animator
 * Manages the hierarchical structure of nodes in the document
 */

import type { Node, GroupNode, Transform, Vector2, Matrix3, Fill, Stroke } from '@quar/types';
import { mat3 } from './math';

// ============================================================================
// Event Types
// ============================================================================

export type SceneGraphEventType =
  | 'nodeAdded'
  | 'nodeRemoved'
  | 'nodeChanged'
  | 'nodeMoved'
  | 'selectionChanged'
  // The entire node set was replaced atomically (fromJSON) — no per-node
  // nodeRemoved events fire, so consumers holding per-node caches must react.
  | 'graphReplaced';

export interface SceneGraphEvent {
  type: SceneGraphEventType;
  nodeId?: string;
  parentId?: string;
  previousParentId?: string;
  /** The removed node, included on 'nodeRemoved' (it is gone from the graph by
   * the time the event fires, so listeners that need it get it here). */
  node?: Node;
}

type EventCallback = (event: SceneGraphEvent) => void;

// ============================================================================
// Default Values
// ============================================================================

/**
 * Whether a node can't be edited on the canvas: it's locked, or a group,
 * artboard or other layer it's in is. A locked group locks its content.
 */
export function isEffectivelyLocked(
  sceneGraph: { getNode(id: string): Node | undefined },
  node: Node
): boolean {
  let current: Node | undefined = node;
  for (let depth = 0; current && depth < 100; depth++) {
    if (current.locked) return true;
    current = current.parent ? sceneGraph.getNode(current.parent) : undefined;
  }
  return false;
}

export function createDefaultTransform(): Transform {
  return {
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    anchor: { x: 0.5, y: 0.5 },
    skew: { x: 0, y: 0 },
  };
}

export function createGroupNode(id: string, name: string): GroupNode {
  return {
    id,
    name,
    type: 'group',
    parent: null,
    children: [],
    transform: createDefaultTransform(),
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
  };
}

// ============================================================================
// Scene Graph
// ============================================================================

export class SceneGraph {
  private nodes: Map<string, Node> = new Map();
  private rootNodeIds: string[] = [];
  private worldTransformCache: Map<string, Matrix3> = new Map();
  private listeners: Map<SceneGraphEventType, Set<EventCallback>> = new Map();
  // Each node's revision (T4.1): the count of the last change to it, or to its
  // list of children; `baseRevision` for those unchanged since the graph was filled
  private readonly revisions = new Map<string, number>();
  private revisionCount = 0;
  private baseRevision = 0;

  // --------------------------------------------------------------------------
  // Node CRUD Operations
  // --------------------------------------------------------------------------

  addNode(node: Node, parentId?: string): void {
    if (this.nodes.has(node.id)) {
      throw new Error(`Node with id "${node.id}" already exists`);
    }

    const parent = parentId ? this.nodes.get(parentId) : undefined;
    if (parentId && !parent) {
      throw new Error(`Parent node "${parentId}" not found`);
    }

    this.nodes.set(node.id, node);

    if (parentId && parent) {
      node.parent = parentId;
      parent.children.push(node.id);
    } else {
      node.parent = null;
      this.rootNodeIds.push(node.id);
    }

    this.invalidateWorldTransform(node.id);
    this.emit({ type: 'nodeAdded', nodeId: node.id, parentId });
  }

  removeNode(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Remove all children first (recursively)
    const children = [...node.children];
    for (const childId of children) {
      this.removeNode(childId);
    }

    // Remove from parent's children array
    if (node.parent) {
      const parent = this.nodes.get(node.parent);
      if (parent) {
        if (parent.type === 'group' && parent.maskNodeId === id) {
          parent.maskNodeId = undefined;
          parent.maskMode = undefined;
          this.emit({ type: 'nodeChanged', nodeId: parent.id });
        }
        const index = parent.children.indexOf(id);
        if (index !== -1) {
          parent.children.splice(index, 1);
        }
      }
    } else {
      // Remove from root nodes
      const index = this.rootNodeIds.indexOf(id);
      if (index !== -1) {
        this.rootNodeIds.splice(index, 1);
      }
    }

    this.nodes.delete(id);
    this.worldTransformCache.delete(id);
    this.emit({ type: 'nodeRemoved', nodeId: id, parentId: node.parent ?? undefined, node });
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Prevent circular references: cannot move a node into its own subtree
    if (newParentId && this.isAncestorOf(id, newParentId)) {
      throw new Error(
        `Cannot move node "${id}" to descendant "${newParentId}": would create circular reference`
      );
    }

    const newParent = newParentId ? this.nodes.get(newParentId) : undefined;
    if (newParentId && !newParent) {
      throw new Error(`Parent node "${newParentId}" not found`);
    }

    const previousParentId = node.parent;

    // Remove from old parent
    if (node.parent) {
      const oldParent = this.nodes.get(node.parent);
      if (oldParent) {
        if (
          newParentId !== oldParent.id &&
          oldParent.type === 'group' &&
          oldParent.maskNodeId === id
        ) {
          oldParent.maskNodeId = undefined;
          oldParent.maskMode = undefined;
          this.emit({ type: 'nodeChanged', nodeId: oldParent.id });
        }
        const oldIndex = oldParent.children.indexOf(id);
        if (oldIndex !== -1) {
          oldParent.children.splice(oldIndex, 1);
        }
      }
    } else {
      const rootIndex = this.rootNodeIds.indexOf(id);
      if (rootIndex !== -1) {
        this.rootNodeIds.splice(rootIndex, 1);
      }
    }

    // Add to new parent
    if (newParentId && newParent) {
      node.parent = newParentId;
      if (index !== undefined) {
        newParent.children.splice(index, 0, id);
      } else {
        newParent.children.push(id);
      }
    } else {
      node.parent = null;
      if (index !== undefined) {
        this.rootNodeIds.splice(index, 0, id);
      } else {
        this.rootNodeIds.push(id);
      }
    }

    this.invalidateWorldTransform(id);
    this.emit({
      type: 'nodeMoved',
      nodeId: id,
      parentId: newParentId ?? undefined,
      previousParentId: previousParentId ?? undefined,
    });
  }

  updateNode(id: string, updates: Partial<Node>): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Strip structural fields that should never be overwritten via updateNode
    const {
      id: _id,
      type: _type,
      parent: _parent,
      children: _children,
      ...safeUpdates
    } = updates as Record<string, unknown>;
    Object.assign(node, safeUpdates);

    if ('transform' in updates) {
      this.invalidateWorldTransform(id);
    }

    this.emit({ type: 'nodeChanged', nodeId: id });
  }

  // --------------------------------------------------------------------------
  // Query Operations
  // --------------------------------------------------------------------------

  getNode<T extends Node = Node>(id: string): T | undefined {
    return this.nodes.get(id) as T | undefined;
  }

  getNodes(): IterableIterator<Node> {
    return this.nodes.values();
  }

  getNodeCount(): number {
    return this.nodes.size;
  }

  getRootNodes(): Node[] {
    return this.rootNodeIds
      .map((id) => this.nodes.get(id))
      .filter((node): node is Node => node !== undefined);
  }

  getChildren(id: string): Node[] {
    const node = this.nodes.get(id);
    if (!node) return [];

    return node.children
      .map((childId: string) => this.nodes.get(childId))
      .filter((child: Node | undefined): child is Node => child !== undefined);
  }

  getParent(id: string): Node | undefined {
    const node = this.nodes.get(id);
    if (!node || !node.parent) return undefined;
    return this.nodes.get(node.parent);
  }

  getAncestors(id: string): Node[] {
    const ancestors: Node[] = [];
    let current = this.getParent(id);

    while (current) {
      ancestors.push(current);
      current = this.getParent(current.id);
    }

    return ancestors;
  }

  getDescendants(id: string): Node[] {
    const descendants: Node[] = [];
    const node = this.nodes.get(id);
    if (!node) return descendants;

    const visited = new Set<string>();
    const collectDescendants = (nodeId: string) => {
      const n = this.nodes.get(nodeId);
      if (!n) return;

      for (const childId of n.children) {
        if (visited.has(childId)) continue; // cycle protection
        visited.add(childId);
        const child = this.nodes.get(childId);
        if (child) {
          descendants.push(child);
          collectDescendants(childId);
        }
      }
    };

    collectDescendants(id);
    return descendants;
  }

  /**
   * Check if ancestorId is an ancestor of nodeId (or is the node itself).
   * Used to prevent circular references when moving nodes.
   */
  private isAncestorOf(ancestorId: string, nodeId: string): boolean {
    let currentId: string | null = nodeId;
    while (currentId) {
      if (currentId === ancestorId) return true;
      const current = this.nodes.get(currentId);
      if (!current) break;
      currentId = current.parent;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Transform Operations
  // --------------------------------------------------------------------------

  getWorldTransform(id: string): Matrix3 {
    const cached = this.worldTransformCache.get(id);
    if (cached) return cached;

    const node = this.nodes.get(id);
    if (!node) return mat3.identity();

    const localMatrix = this.computeLocalMatrix(node.transform);

    let worldMatrix: Matrix3;
    if (node.parent) {
      const parentWorld = this.getWorldTransform(node.parent);
      worldMatrix = mat3.multiply(parentWorld, localMatrix);
    } else {
      worldMatrix = localMatrix;
    }

    this.worldTransformCache.set(id, worldMatrix);
    return worldMatrix;
  }

  getWorldPosition(id: string): Vector2 {
    const matrix = this.getWorldTransform(id);
    return { x: matrix.tx, y: matrix.ty };
  }

  /**
   * Get the effective opacity for a node, multiplying through the parent chain.
   * A child inside a group at 50% opacity with its own 80% opacity → 40% effective.
   */
  getEffectiveOpacity(id: string): number {
    const node = this.nodes.get(id);
    if (!node) return 1;
    let opacity = node.opacity;
    let parentId = node.parent;
    while (parentId) {
      const parent = this.nodes.get(parentId);
      if (!parent) break;
      opacity *= parent.opacity;
      parentId = parent.parent;
    }
    return opacity;
  }

  private computeLocalMatrix(transform: Transform): Matrix3 {
    // No anchor: it's a fraction of the node's size, which each node's own
    // geometry is already laid out around. Passed to compose (which offsets by
    // it in units) it shifted everything half a unit down-left of its bounds,
    // and an export cropped to an artboard showed the gap as an edge line.
    return mat3.compose(transform.position, transform.rotation, transform.scale);
  }

  private invalidateWorldTransform(id: string): void {
    this.worldTransformCache.delete(id);

    const node = this.nodes.get(id);
    if (node) {
      for (const childId of node.children) {
        this.invalidateWorldTransform(childId);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Traversal
  // --------------------------------------------------------------------------

  traverse(callback: (node: Node, depth: number) => boolean | void): void {
    const visit = (nodeId: string, depth: number): boolean => {
      const node = this.nodes.get(nodeId);
      if (!node) return true;

      const result = callback(node, depth);
      if (result === false) return false;

      for (const childId of node.children) {
        if (!visit(childId, depth + 1)) return false;
      }

      return true;
    };

    for (const rootId of this.rootNodeIds) {
      if (!visit(rootId, 0)) break;
    }
  }

  /**
   * Traverse visible nodes. Callback returning `false` skips that node's children
   * but continues visiting siblings. Returning `void` or anything else visits children normally.
   * Invisible nodes and their subtrees are always skipped.
   */
  traverseVisible(
    callback: (node: Node) => boolean | void,
    onExitNode?: (node: Node) => void,
    rootIds?: string[]
  ): void {
    const visit = (nodeId: string): void => {
      const node = this.nodes.get(nodeId);
      if (!node || !node.visible) return;
      const result = callback(node);
      if (result === false) return; // skip children, continue siblings
      for (const childId of node.children) {
        visit(childId);
      }
      onExitNode?.(node);
    };
    for (const rootId of rootIds ?? this.rootNodeIds) {
      visit(rootId);
    }
  }

  // --------------------------------------------------------------------------
  // Serialization
  // --------------------------------------------------------------------------

  toJSON(): { nodes: Node[]; rootNodeIds: string[] } {
    return {
      nodes: Array.from(this.nodes.values()),
      rootNodeIds: [...this.rootNodeIds],
    };
  }

  fromJSON(data: { nodes: Node[]; rootNodeIds: string[] }): void {
    // Validate that nodes is an array
    if (!Array.isArray(data.nodes)) {
      console.warn('SceneGraph.fromJSON: data.nodes is not an array, using empty node list');
      data.nodes = [];
    }

    // Validate that rootNodeIds is an array
    if (!Array.isArray(data.rootNodeIds)) {
      console.warn('SceneGraph.fromJSON: data.rootNodeIds is not an array, using empty root list');
      data.rootNodeIds = [];
    }

    // Parse into temp map — validate before destroying current state
    const newNodes = new Map<string, Node>();
    for (const node of data.nodes) {
      // Skip nodes without a valid id
      if (!node || typeof node.id !== 'string' || node.id.length === 0) {
        console.warn('SceneGraph.fromJSON: skipping node with missing or invalid id', node);
        continue;
      }
      // Migrate old fill/stroke singular fields to fills/strokes arrays
      this.migrateNodeFillsStrokes(node);
      newNodes.set(node.id, node);
    }

    // Validate parent references — fix orphans
    for (const [, node] of newNodes) {
      if (node.parent && !newNodes.has(node.parent)) {
        node.parent = null;
      }
    }

    // Filter rootNodeIds to only valid IDs
    const validRootIds = data.rootNodeIds.filter((id) => newNodes.has(id));

    // Sanitize the hierarchy so a corrupt or hand-crafted .quar cannot make the
    // downstream traversal/removal/transform code (which has no cycle guards)
    // infinite-loop or throw. (1) Coerce children arrays and drop dangling ids.
    for (const [, node] of newNodes) {
      if (!Array.isArray(node.children)) {
        node.children = [];
      } else {
        node.children = node.children.filter((childId) => newNodes.has(childId));
      }
    }
    // (2) BFS from the roots giving every node a single parent and dropping
    // back-edges (cycles) and shared-child edges, turning the graph into an
    // acyclic forest. Unreachable nodes are attached as their own roots so their
    // subtrees are sanitized too. For a well-formed file this is a no-op.
    const visited = new Set<string>();
    const queue: string[] = [];
    // The final root list: each root once, in file order, then the promoted ones
    const rootIds: string[] = [];
    let qi = 0;
    const enqueueRoot = (id: string): void => {
      const n = newNodes.get(id);
      if (!n || visited.has(id)) return;
      n.parent = null;
      visited.add(id);
      queue.push(id);
      rootIds.push(id);
    };
    const processQueue = (): void => {
      while (qi < queue.length) {
        const node = newNodes.get(queue[qi++]!);
        if (!node) continue;
        const kept: string[] = [];
        for (const childId of node.children) {
          if (visited.has(childId)) continue; // cycle back-edge or shared child
          const child = newNodes.get(childId);
          if (!child) continue;
          child.parent = node.id;
          visited.add(childId);
          kept.push(childId);
          queue.push(childId);
        }
        node.children = kept;
      }
    };
    for (const id of validRootIds) enqueueRoot(id);
    processQueue();
    // A node no root reaches (its parent is missing, or doesn't list it)
    // becomes a root itself, so it shows in the Layers panel instead of
    // hiding in the file and being saved again forever. Promote its topmost
    // unreached ancestor so a stray group keeps its layers.
    for (const [id] of newNodes) {
      while (!visited.has(id)) {
        let topId = id;
        const climbed = new Set([id]);
        let parentId = newNodes.get(id)?.parent;
        while (parentId && !visited.has(parentId) && !climbed.has(parentId)) {
          climbed.add(parentId);
          topId = parentId;
          parentId = newNodes.get(parentId)?.parent;
        }
        enqueueRoot(topId);
        processQueue();
      }
    }

    // Atomic swap — only after successful parsing
    this.nodes = newNodes;
    this.rootNodeIds = rootIds;
    this.worldTransformCache.clear();

    // No per-node nodeRemoved events fire for the replaced nodes; notify
    // consumers (e.g. the renderer's geometry cache) to evict stale entries.
    this.emit({ type: 'graphReplaced' });
  }

  /**
   * Migrate legacy fill/stroke singular fields to fills/strokes arrays.
   * Also ensures all fills/strokes have the `visible` property.
   */
  private migrateNodeFillsStrokes(node: Node): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = node as any;

    // Skip nodes that don't have fill/stroke (e.g. GroupNode, ImageNode)
    if (!('fills' in raw) && !('fill' in raw)) return;

    // Migrate singular fill → fills array
    if ('fill' in raw && !('fills' in raw)) {
      raw.fills = raw.fill ? [{ ...raw.fill, visible: raw.fill.visible ?? true }] : [];
      delete raw.fill;
    }

    // Migrate singular stroke → strokes array
    if ('stroke' in raw && !('strokes' in raw)) {
      raw.strokes = raw.stroke ? [{ ...raw.stroke, visible: raw.stroke.visible ?? true }] : [];
      delete raw.stroke;
    }

    // Ensure all fills have visible property
    if (Array.isArray(raw.fills)) {
      for (const fill of raw.fills as Fill[]) {
        if (fill.visible === undefined) {
          fill.visible = true;
        }
      }
    }

    // Ensure all strokes have visible and align properties
    if (Array.isArray(raw.strokes)) {
      for (const stroke of raw.strokes as Stroke[]) {
        if (stroke.visible === undefined) {
          stroke.visible = true;
        }
        if (stroke.align === undefined) {
          stroke.align = 'center';
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Events
  // --------------------------------------------------------------------------

  on(type: SceneGraphEventType, callback: EventCallback): () => void {
    let listeners = this.listeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(type, listeners);
    }
    listeners.add(callback);

    return () => {
      const set = this.listeners.get(type);
      if (set) {
        set.delete(callback);
        if (set.size === 0) {
          this.listeners.delete(type);
        }
      }
    };
  }

  /**
   * A number that changes whenever a node, or its list of children, does
   * (T4.1): nodes are changed in place, so their identity can't tell a row or
   * an overlay drawn only on change that they need drawing. A node's place on
   * the page can change without it (a parent moved): compare its world
   * transform for that.
   */
  getRevision(id: string): number {
    return this.revisions.get(id) ?? this.baseRevision;
  }

  /** The nodes an event changes get new revisions. */
  private noteRevisions(event: SceneGraphEvent): void {
    if (event.type === 'graphReplaced') {
      this.revisions.clear();
      this.baseRevision = ++this.revisionCount;
      return;
    }
    if (event.type === 'selectionChanged') return;
    // The node, and the parents whose children it joined or left
    for (const id of [event.nodeId, event.parentId, event.previousParentId]) {
      if (id) this.revisions.set(id, ++this.revisionCount);
    }
    if (event.type === 'nodeRemoved' && event.nodeId) this.revisions.delete(event.nodeId);
  }

  private emit(event: SceneGraphEvent): void {
    this.noteRevisions(event);
    const callbacks = this.listeners.get(event.type);
    if (callbacks) {
      for (const callback of callbacks) {
        callback(event);
      }
    }
  }
}

// Default export
export const sceneGraph = new SceneGraph();
