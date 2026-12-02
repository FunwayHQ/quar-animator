# Tools Remediation Plan (2026-12-01)

_Turns every finding in [`TOOLS_REVIEW_FINDINGS.md`](./TOOLS_REVIEW_FINDINGS.md) into a fix, in an order that never fixes the same thing twice. IDs in brackets (S·, P·, D·, C·) are the findings each item closes._

## How to work through it

- Phases go top to bottom. Within a phase, items go in the order listed unless **Deps** says otherwise. Check an item's box when it lands.
- **Tests:** every item starts with a test that fails on today's code. After the change it must pass with the rest of the suite (6110 green at the start).
  - Before each push: `pnpm -r --workspace-concurrency=1 --no-bail exec vitest run --passWithNoTests`, plus `pnpm typecheck` and `pnpm lint` (zero warnings).
  - Behaviour that jsdom can't measure is checked in a real browser (Playwright) as well.
- **Commits:** one commit per item, or per sub-item where an item lists them. Push to main after each.
  - Deploy (free.quar.pro, then the fork to animator.quar.pro) when the owner asks; suggested at the end of each phase.
- **Docs:** when an item changes what a user sees or does, update the guide chapter that describes it (`docs/help/*.md`, `pnpm help:check`), and retake its pictures if they show it.
  - A tutorial whose text mentions the old behaviour gets its text fixed and its `version` bumped.
- **Phase 2 first among the structural work.** Phase 1 is small, independent fixes. Phase 2 changes how every drag starts, ends and makes undo steps, and everything after it builds on that.
  - An outside contributor's changes to the Selection or Direct Selection tools would collide with Phase 2. Good self-contained items for one after Phase 2: T6.1 + T6.2, or T6.20.

## Summary

| Phase     | Focus                                                                 | Items | Size          |
| --------- | --------------------------------------------------------------------- | ----- | ------------- |
| [T1](#t1) | Quick correctness fixes — independent, each with its test             | 21    | 16 S, 5 M     |
| [T2](#t2) | One owner per gesture — every drag ends cleanly, one undo step        | 8     | 3 S, 3 M, 2 L |
| [T3](#t3) | One geometry source — frames, bounds, tolerances, path hit-testing    | 5     | 1 S, 2 M, 2 L |
| [T4](#t4) | Drag performance                                                      | 6     | 4 S, 2 M      |
| [T5](#t5) | Structure — shortcut table, Canvas.tsx split, tool/store adapter      | 3     | 1 S, 2 M      |
| [T6](#t6) | The missing basics (needs the owner's decisions Q1–Q8)                | 25    | 17 S, 8 M     |
| [T7](#t7) | Larger features — hit the shape, touch & stylus, eraser curves, pivot | 4     | 4 L           |

_S = under half a day · M = about a day · L = several days._

## Owner decisions

Each of these changes how a basic behaves today, so the owner decides. The recommendation is what the plan assumes until the owner says otherwise.

| ID  | Question                                                                  | Recommendation                                                                                                                             | Today                                | Needed by | Answer                 |
| --- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ | --------- | ---------------------- |
| Q1  | Trackpad two-finger scroll                                                | Pans in both directions, as in Figma; pinch and Ctrl/Cmd+scroll zoom                                                                       | Vertical scroll zooms                | T6.23     | **yes** (2026-12-01)   |
| Q2  | Pen: Escape and Enter                                                     | Both finish the path and keep it; double-click finishes too                                                                                | Escape throws the path away          | T6.17     | **yes** (2026-12-01)   |
| Q3  | Brush after a stroke                                                      | Stays on the Brush. Shape tools keep switching to Selection (Figma)                                                                        | Switches to Selection                | T6.15     | **yes** (2026-12-01)   |
| Q4  | Shift while rotating                                                      | One object: snaps its angle to 15° steps (0, 15, 30…). Several: snaps the turn                                                             | Snaps the turn (7° → 22°)            | T1.1      | **yes** (2026-12-01)   |
| Q5  | Direct Selection on a rectangle, ellipse or polygon                       | Shows its points; it becomes a path on the first drag, with no question                                                                    | Becomes a path on any click          | T6.20     | recommendation assumed |
| Q6  | Choosing colors before drawing                                            | With nothing selected, Properties shows **New layers: Fill / Stroke**                                                                      | Every shape starts blue              | T6.11     | recommendation assumed |
| Q7  | The pointer is lost mid-drag (window switch, pen lifted, touch cancelled) | Keep what was dragged, as if released. Escape still puts it back                                                                           | The drag never ends                  | T2.3      | recommendation assumed |
| Q8  | Getting inside a group                                                    | Double-click enters the group and selects the layer under the pointer. Ctrl/Cmd stays add-to-selection, so there's no Ctrl/Cmd deep select | Double-click enters, selects nothing | T6.5      | recommendation assumed |

Left out on purpose: the bone rotate zone (rigging, not a basic tool); artboards rotating (see T1.21).

---

## <a id="t1"></a>T1 — Quick correctness fixes

_Small, independent fixes for bugs users hit with the basics. Each lands with a regression test, so the later refactors have a safety net._

- [x] **T1.1 — Rotation turns the selection around one pivot** [S1, S12, S13] · M · risk medium
  - **Approach:** in `performRotation`, rotate every moving node about the gesture pivot (the selection frame's center).
    - New world position = `R(Δ)·(p₀ − c) + c`, converted to local through the parent's inverse world matrix. Rotation += Δ, with Δ's sign flipped when the parent's world determinant is negative (S12).
    - Shift snaps the absolute angle for a single object and the turn for several (Q4).
    - Completion keys position as well as rotation when it changed (the web `onTransformComplete` property list).
    - Check every node type's origin: rectangles and ellipses sit at their center, so their position doesn't change; groups, paths and symbols may not.
  - **Test:** a Ctrl+G group (identity transform) turned 90° keeps its children's world centers; two rectangles turn around their shared center; a child of a flipped group follows the pointer; Shift at 7° gives 15° then 30°; auto-key records position and rotation.
  - **Files:** `packages/core/src/tools/SelectionTool.ts`, `apps/web/src/hooks/useCanvasTools.ts`
  - **Guide:** selecting-and-arranging.md, rotating (check the wording).

- [x] **T1.2 — Resizing keeps a flip** [S2] · S · risk low
  - **Approach:** `sign(s₀) · max(0.01, |s₀ · k|)` in the three branches (path/polygon, group, symbol).
  - **Test:** a path with scale.x −1, resized 2× wider, has scale.x −2; a flipped group and a flipped symbol the same.
  - **Files:** `SelectionTool.ts`

- [x] **T1.3 — Resizing an artboard by a side keeps its contents in place** [S3] · M · risk medium
  - **Approach:** after an artboard resize, shift each direct child by the opposite of the artboard center's local move, keyframes included (re-express position tracks as `moveNodeKeepingPlacement` does). Do it in one place used by handles and by the W/H fields.
  - **Test:** right edge +100 → children's world positions unchanged; an animated child's keyframed world path unchanged.
  - **Files:** `SelectionTool.ts`, `apps/web/src/stores/reparent.ts` (helper), `PropertiesPanel.tsx` if the fields resize differently.

- [x] **T1.4 — Small objects can be moved** [S4] · S · risk low
  - **Approach:** when the press is inside the selection box and the box is under 3× the hit radius on screen, a press inside moves; handles win only outside the box. Side handles' zones sit outside the edge.
  - **Test:** a 16×16 rect at 100% pressed dead center moves; its corner (outside) still resizes.
  - **Files:** `SelectionTool.ts`, `packages/core/src/selection/TransformHandles.ts`

- [x] **T1.5 — The canvas menu acts on what was right-clicked** [C1, C8, C9] · S×3 · risk low
  - **a.** A right-click hit-tests with the Selection tool's own rules (scope, locks) and selects the layer under the pointer if it isn't selected, then opens the menu.
  - **b.** Menu items are built when the menu opens, from the state then, as a pure function (moves toward T5.2's `buildCanvasMenu`).
  - **c.** Show/Hide and Lock/Unlock push an undo step first.
  - **Test:** select A, right-click B, Delete → B gone, A kept; Close Path, then right-click again → Open Path; hide from the menu, then Ctrl+Z → visible again, nothing else undone.
  - **Files:** `apps/web/src/components/layout/Canvas.tsx`

- [x] **T1.6 — Picked points follow the selection** [P1] · S-M · risk low
  - **Approach:**
    - The store prunes `directSelectionPoints` to `selectedNodeIds` in `setSelection`, `clearSelection`, undo, redo and on `graphReplaced`.
    - Direct Selection drops picked points whose layer isn't selected at the start of every event (keys, hit-tests, delete, nudge).
    - The Properties Vertex section looks up each point by its own `nodeId`.
    - The full "store only" model is T3.5.
  - **Test:** pick a point on A, select B, press Delete → A unchanged, B unchanged; Ctrl+Z after picking → no picked points left; the Vertex fields never write to an unselected layer.
  - **Files:** `apps/web/src/stores/editorStore.ts`, `packages/core/src/tools/DirectSelectionTool.ts`, `apps/web/src/components/layout/PropertiesPanel.tsx`

- [x] **T1.7 — Layers removed by tools go through the store** [P4, D8] · S · risk low
  - **Approach:** add `ToolContext.removeLayers(ids)`, calling the store's `removeLayers`, so tracks, Animation Sequence steps, rig data and the selection are cleaned. Direct Selection uses it when points drop below two; the Eraser reports fully erased layers to it.
  - **Test:** delete all but one point of an animated path → its tracks and sequence steps are gone, and nothing is selected; erase a whole animated shape → the same.
  - **Files:** `packages/core/src/tools/BaseTool.ts` (ToolContext), `DirectSelectionTool.ts`, `EraserTool.ts`, `apps/web/src/hooks/useCanvasTools.ts`

- [x] **T1.8 — Eraser geometry** [D1, D2, D4, D26] · M (4 commits) · risk medium
  - **a.** ✅ Bounds from `getNodeLocalBounds` (curves and subpaths), not anchor points [D1].
  - **b.** ✅ `nodeToPolygon` honours `fillRule: 'nonzero'`: holes are contours winding opposite to their container; overlapping same-winding contours are unioned first [D2]. Shared with boolean ops: their tests must stay green.
  - **c.** ✅ Point mode on a closed path opens it at the erased run (rotate the contour). This needs a reorder kind in `PathPointsChange` so point/Shape keyframes follow. Apply `strokeForOpening` (move it from `apps/web/src/stores/pathCommands.ts` into core) so fill-only shapes stay visible [D4].
  - **d.** ✅ The "nothing changed" check tests intersection first and compares in one flat pass [D26].
  - **Test:** erase across a two-anchor lens at y=40 → cut; erase the second letter of outlined text → cut; nick the corner of two overlapping nonzero squares → both squares kept, overlap filled; erase C from closed A-B-C-D → open D-A-B; erase a point of a fill-only closed brush stroke → still visible; 20 missed strokes on a big path → under 10 ms.
  - **Files:** `EraserTool.ts`, `packages/core/src/boolean/booleanOps.ts`, `packages/core/src/path/*`, `apps/web/src/stores/vertexTracks.ts`

- [x] **T1.9 — Creating text is one undo step** [D6] · S-M · risk medium
  - **Approach:** the Text tool pushes the only undo step, the state before the node existed. The commit doesn't push again for a node created in this edit. An edit that ends empty removes the node and drops that step, so nothing is left to undo.
  - **Test:** type "Hello", Ctrl+Z → no text layer at all; click then Esc → undo stack unchanged; editing existing text → one step, as today.
  - **Files:** `packages/core/src/tools/TextTool.ts`, `apps/web/src/components/layout/Canvas.tsx` (commit), `apps/web/src/stores/editorStore.ts`

- [x] **T1.10 — Previews keep one id** [D7] · S · risk low
  - **Approach:** fixed preview ids for the Brush, Rectangle, Ellipse, Polygon and Artboard previews (as the Eraser and Text already have). Free the cache entry when the preview ends.
  - **Test:** 40 brush moves → one cache entry; after the stroke, none for the preview id.
  - **Files:** `BrushTool.ts`, the shape tools, `ShapeRenderer.ts` (release hook), `Canvas.tsx`

- [x] **T1.11 — Locked means locked, all the way down** [S8] · S · risk low
  - **Approach:** an `isEffectivelyLocked(node, sceneGraph)` helper in core (the node or any ancestor locked), used by the Selection tool's hit-testing and marquee, entering groups, `movableSelectionIds`, Direct Selection and the Pen. It replaces the two copies of `isLockedInScene`, and `flip.ts` uses it too.
  - **Test:** a click on a locked group's child passes through to what's below; double-click doesn't enter a locked group; marquee skips locked descendants.
  - **Files:** `packages/core/src/scene/` (helper), `SelectionTool.ts`, `DirectSelectionTool.ts`, `PenTool.ts`, `apps/web/src/stores/flip.ts`

- [x] **T1.12 — Transform completion reports only what changed** [S9] · S · risk low
  - **Approach:** pass the ids actually moved, resized or rotated (the gesture's start-state keys) to `onTransformComplete` and to auto-reparenting.
  - **Test:** with auto-key on, a locked layer in the selection gets no keyframe, and neither do the children of a selected group or a bone-driven mesh; a locked node isn't reparented into an artboard.
  - **Files:** `SelectionTool.ts`

- [x] **T1.13 — Escape puts things back, one level at a time** [S11, S14] · S · risk low
  - **Approach:** Escape during a text resize restores the box size and the sizing mode. Escape in a nested group goes up one level and selects the group it left.
  - **Test:** both, as named.
  - **Files:** `SelectionTool.ts`, `apps/web/src/stores/editorStore.ts` (group scope)

- [x] **T1.14 — Warped pictures hit and resize as drawn** [S15] · S · risk low
  - **Approach:** clicks on an image test its warped quad (`vertexOffsets`). Resizing an image scales its `vertexOffsets` with it.
  - **Test:** a click in the part of the box a corner warp pulled away misses; a 2× resize doubles the offsets.
  - **Files:** `SelectionTool.ts`

- [x] **T1.15 — Pen keyframe and handle fixes** [P8, P9] · S · risk low
  - **Approach:** closing a continued path reports a close (a `closed` flag on `'extend'`), so Shape keyframes close too. Alt corner→smooth gives handles about ⅓ of the way to the neighbouring points, instead of 30 units.
  - **Test:** continue a keyed open path and close it → its Shape keyframes are closed; Alt-click a corner on a 10-unit path → no loop.
  - **Files:** `PenTool.ts`, `packages/core/src/path/pointUtils.ts`, `apps/web/src/stores/vertexTracks.ts`

- [x] **T1.16 — Brush pressure lands where it was pressed** [D5] · S · risk low
  - **Approach:** resample widths to even arc length before storing them, so `generateBrushOutline` spreads them by distance.
  - **Test:** a slow heavy start followed by a fast light run → the half-width at the middle is within 10% of the pressure there.
  - **Files:** `BrushTool.ts`, `packages/core/src/path/brushOutline.ts`

- [x] **T1.17 — Wheel zoom feels right** [C11] · S · risk low
  - **Approach:** `zoom *= exp(−delta · k)`, with the delta normalised by `deltaMode` (lines, pages). A separate k for pinch and Ctrl+scroll. One notch in and one out returns to the same zoom. Pan vs zoom stays as today until Q1 (T6.23).
  - **Test:** in then out = same zoom; a 1200 delta doesn't hit the floor; line-mode deltas zoom like pixel ones.
  - **Files:** `Canvas.tsx`, `packages/core/src/Camera.ts`

- [x] **T1.18 — One focus check for every shortcut** [C14] · S · risk low
  - **Approach:** `useToolShortcuts` and Canvas's group/join/boolean listeners use `keyStaysThere`, so no tool or document keys reach the editor while a dialog, a menu or the presentation is open.
  - **Test:** with a modal open, V and Ctrl+Shift+O do nothing.
  - **Files:** `apps/web/src/hooks/useToolShortcuts.ts`, `Canvas.tsx`

- [x] **T1.19 — The canvas stays sharp on another screen** [C20] · S · risk low
  - **Approach:** a `matchMedia('(resolution: Ndppx)')` listener re-reads `devicePixelRatio` and resizes the canvas.
  - **Test:** a fired change re-sizes the backing store.
  - **Files:** `Canvas.tsx`

- [x] **T1.20 — Snap the selection once, in world space** [S5] · M · risk medium
  - **Approach:** snap the moved selection's world box to the grid, ruler guides and smart guides once, then apply one world delta, mapped to each node's local delta through its parent's inverse world matrix. Smart guides already work this way; grid and guides join them.
  - **Test:** two objects 8 apart, moved 1 with the grid on → still 8 apart; a rectangle on a moved artboard snaps to the visible grid; a guide 2 px away is caught for a nested node.
  - **Files:** `SelectionTool.ts`, `packages/core/src/tools/smartGuides.ts`

- [x] **T1.21 — Artboards rotate the same way everywhere** · S · risk low
  - **Approach:** a mixed selection's rotate handle leaves artboards unturned, as it does for an artboard alone. The Rotation field stays.
  - **Test:** rotate a selection of an artboard and a rectangle → only the rectangle turns.
  - **Files:** `SelectionTool.ts:210-217`

---

## <a id="t2"></a>T2 — One owner per gesture

_Every drag gets one owner from press to release: it ends cleanly however the pointer goes away, makes at most one undo step, and is the only thing that can change the scene while it lasts. This removes the class of bugs behind C2, C3, C4, C7, C10, C12, C13, S10, P3, P5 and D10._

- [x] **T2.0 — A canvas test harness** [C25, S30, D28] · S · risk none
  - **Approach:** `apps/web/src/test/canvasHarness.ts` renders the Canvas with a scene and offers `press/move/release/click/wheel/key` at a given zoom. Core gets a `toolHarness` that drives a tool through its context.
  - The T2 tests are written with them, and the T1 tests move onto them where that helps.

- [x] **T2.1 — A tool lifecycle** [D23, D10, P5] · M · risk medium
  - **Approach:**
    - `BaseTool` gains `isBusy()`, `cancel(): boolean` (true when it had something to cancel) and `undoStep(): boolean` (take back the last thing while busy, e.g. the Pen's last point).
    - `ToolManager` ignores tool-switch keys while the active tool is busy, sends Escape to `cancel()` first, and asks for a preview refresh after key events.
    - Every tool implements `cancel`, including the Eraser mid-stroke and the Brush mid-stroke.
  - **Test:** per tool, Escape mid-gesture restores the scene; V mid-drag doesn't switch; a busy Pen's undo removes its last point.
  - **Files:** `BaseTool.ts`, `ToolManager.ts`, every tool

- [x] **T2.2 — An undo step on the first real change** [S10, P3] · S · risk low
  - **Approach:** `ToolContext.beginChange()` is idempotent per gesture and called on the first real change, not on press. Selection resize and rotate, Direct Selection point and handle drags, and the text box use it.
  - **Test:** a click on a handle or a point leaves the undo stack and redo untouched; an Escape-cancelled drag likewise.
  - **Files:** `BaseTool.ts`, `SelectionTool.ts`, `DirectSelectionTool.ts`, `useCanvasTools.ts`

- [x] **T2.3 — The canvas gesture owner** [C2, C3, C4, C7, C12, C13] · L · risk high
  - **Approach:**
    - A React-free `components/canvas/canvasGesture.ts` state machine (idle → pressed → dragging → idle) on Pointer Events, with `setPointerCapture` on the canvas.
    - It ends on pointerup, pointercancel, lostpointercapture, window blur, or a move with `buttons === 0`. A lost pointer commits, as if released (Q7).
    - One pointer-up per press. The first sample's pressure comes from the PointerEvent.
    - A store flag `gestureActive` replaces the unread `isDrawing`. While it's set:
      - undo and redo go to the tool's `undoStep()`, or are ignored;
      - tool keys are ignored;
      - Escape goes to the tool first and exits a symbol only when the tool had nothing to cancel (Escape/Enter reaching the canvas from elsewhere is T6.25).
    - `graphReplaced` (undo, a project reopened in place, an MCP update, entering or leaving a symbol) cancels the gesture without reverting.
  - **Test:**
    - Ctrl+Z mid-drag then release → one undo step that restores the start.
    - Blur mid-drag → the drag ends and the next move doesn't drag.
    - In a symbol, Pen clicks then Escape → still in the symbol, no path.
    - V mid-drag → keyframes are still recorded.
    - One pointer-up per click; the first brush sample has its pressure.
  - **Files:** `Canvas.tsx`, new `components/canvas/canvasGesture.ts`, `useCanvasTools.ts`, `useUndoShortcuts.ts`, `editorStore.ts`

- [x] **T2.4 — Space-pan owned by the gesture** [C10, C16] · S · risk medium
  - **Approach:** Space-pan is a gesture kind. It's reset on blur, its capture means crossing handles and rulers doesn't end it, and Space+drag on a handle pans. Space pans when the pointer is over the canvas, whatever has focus. Releasing Space after a pan doesn't play (as today on the canvas).
  - **Test:** Space down, blur, then a left drag → selects; Space+drag across a ruler keeps panning; Space+drag on a handle pans.
  - **Files:** `Canvas.tsx`, `canvasGesture.ts`, `apps/web/src/hooks/useTimelineShortcuts.ts`
  - **Guide:** getting-started.md (Space to move around).

- [x] **T2.5 — Selection tool gestures** [S25, S28, S29] · L · risk medium
  - **Approach:** Move, Resize and Rotate become gesture objects (`begin/update/commit/cancel`) behind the T2.1 lifecycle.
    - One table of resize adapters per node type (`capture / apply / revert / keyedProps`) serves the capture, the live resize, the Escape revert and the web `onTransformComplete` property list.
    - `onDeactivate` cancels a live gesture.
    - The dead Delete/Ctrl+A branches and their tests go, and so does the reparent fallback: `moveNodeKeepingPlacement` becomes required in the context.
  - Behaviour-preserving; the T1 tests guard it.
  - **Files:** `SelectionTool.ts` split into `tools/selection/{MoveGesture,ResizeGesture,RotateGesture,resizeAdapters}.ts`

- [x] **T2.6 — Direct Selection gestures** [P18, P17 part] · M · risk medium
  - **Approach:** point drag, handle drag, bend and marquee become gesture objects sharing one undo-on-first-change helper. Each node is written once per move, as the nudge already is, not once per picked point.
  - **Test:** a 200-point drag makes one `updateNode` per node per move.
  - **Files:** `DirectSelectionTool.ts` → `tools/direct/*`

- [x] **T2.7 — One drag-to-create base** [D22, D25, D9] · M · risk medium
  - **Approach:** Rectangle, Ellipse, Polygon/Star and Artboard (and the Text tool's drag box) on a `DragCreateTool`.
    - Geometry comes from (start, end, modifiers); hooks for preview, large-enough (in screen pixels, fixing D9) and finish (the Artboard adopts layers in its finish).
    - Dead state is removed (`isActive`, the unread world positions, `isDrawing`/`isErasing`), and the Star tool reports `'star'`.
  - Behaviour-preserving apart from D9: the new basics come in T6.
  - **Test:** existing tool tests plus the threshold at 25% and 800%.
  - **Files:** new `tools/DragCreateTool.ts`, the five tools

---

## <a id="t3"></a>T3 — One geometry source

- [x] **T3.1 — Screen-pixel tolerances** [D3, D27, P7] · S · risk low
  - **Approach:** a `screenTolerance(px, zoom)` helper in core, used for:
    - the Brush's fit error (scaled 1/zoom²) and Kalman noise;
    - the Pen's smooth-point threshold (3 px);
    - the boolean tolerance;
    - hit radii.
  - **Test:** the same on-screen wiggle keeps the same detail at 100% and 800%; a 2 px Pen jitter at 25% makes a corner.
  - **Files:** `packages/core/src/math/` (helper), `BrushTool.ts`, `kalmanFilter.ts`, `PenTool.ts`, `EraserTool.ts`

- [x] **T3.2 — One bounds function** [S26] · M · risk medium
  - **Approach:** `selection/localBounds.getNodeLocalBounds` becomes the only node-bounds function. `SelectionTool.getNodeBounds`, `getNodeBoundsSize` and the duplicate `transformBoundsToWorld` go. The image and polygon disagreements are settled on what's drawn.
  - **Test:** a table test of every node type: local bounds × world matrix = the drawn extent.
  - **Files:** `SelectionTool.ts`, `DirectSelectionTool.ts`, `selection/*`

- [x] **T3.3 — One selection frame** [S6, S7, S27, known zero-size symbols] · L · risk high
  - **Approach:** `getSelectionFrame(ids, sceneGraph, poser?)` returns an oriented box (center, size, world rotation, matrix):
    - a single node: its local bounds in its world matrix;
    - a group or symbol: its content bounds in its own space × its world matrix;
    - a child of a rotated parent: its world rotation;
    - several nodes: a world box with rotation 0;
    - bound meshes: their posed bounds, through the poser.
  - The overlay and the tool both use it. Resize maps the frame's scale into each node's own axes. Zero-size symbols get a minimal box.
  - **Test:** a group rotated 90° → handles on the shape, and the right handle widens it on screen; a rotated bar in a multi-selection stretches along its own axis; a posed mesh's handles respond where they're drawn; two skinned layers get one box round both.
  - **Files:** `selection/SelectionManager.ts` → `selection/selectionFrame.ts`, `SelectionTool.ts`, `Canvas.tsx` (overlay)

- [x] **T3.4 — One path hit-tester** [P2, P6, P10, P17, P19, known 2-point close] · L · risk medium
  - **Approach:** a `PathHitTester` shared by Direct Selection, the Pen and the overlays.
    - The nearest target in screen distance wins, topmost layer first; on a tie a point beats a handle.
    - Poses and point frames are cached per event or gesture.
    - A `VertexSource` adapter covers paths and images (and later the virtual points of T6.20).
    - The Pen overlay becomes visual only. The Pen hit-tests its own path in `onPointerDown` with modifiers: Alt-click switches corner/smooth; clicking the first point closes, 2-point paths included; dragging a placed point moves it. Bound shapes are tested where they're drawn.
  - **Test:** a click at x=6 between points at 0 and 6 picks 6; overlapping paths → the top one's point; a smooth point with 3-unit handles drags as a point; Alt-click on a Pen point toggles it; a 2-point path closes; 100 picked points on a 500-vertex mesh → one deform per move.
  - **Files:** new `packages/core/src/path/PathHitTester.ts`, `DirectSelectionTool.ts`, `PenTool.ts`, `PenToolOverlay.tsx`, `DirectSelectionOverlay.tsx`, `Canvas.tsx`

- [x] **T3.5 — Picked points live in the store** [P1 full, C22 part] · M · risk medium
  - **Approach:** Direct Selection reads and writes picked points through its context; the store holds the only copy (pruned as in T1.6). The overlay and Properties read the store.
  - **Test:** T1.6's tests; undo/redo and page switches never show a point of another layer.
  - **Files:** `DirectSelectionTool.ts`, `useCanvasTools.ts`, `editorStore.ts`

---

## <a id="t4"></a>T4 — Drag performance

- [x] **T4.1 — Panels wait for the drag to end** [C5] · M · risk medium
  - **Approach:**
    - While `gestureActive`, the Layers panel, Timeline, Properties and menu bar don't follow the scene, as with `isPosingScene()` during playback. They refresh once at the end; Properties' Transform numbers may follow live through a narrow subscription.
    - Overlays and Layers rows are `React.memo`.
    - The bone, IK-target and artboard lists rebuild only on add, remove or graph replacement.
  - **Test:** 10 moves dragging one of 50 layers → Layers renders once, Canvas renders for the overlay only. Check playback isn't affected.
  - **Files:** `LayerPanel.tsx`, `Canvas.tsx`, overlay components

- [x] **T4.2 — Auto-keyframes in one write** [C6] · S · risk low
  - **Approach:** a store `addKeyframesAtFrame(entries)` that writes once; point drags key through it.
  - **Test:** a 300-point drag with auto-key → one `set()`, under 30 ms.
  - **Files:** `editorStore.ts`, `useCanvasTools.ts`

- [x] **T4.3 — Direct Selection hover without re-renders** [known] · S · risk low
  - **Approach:** state is pushed only when the hover target or the picked points change, and the overlay reads the tool store (T3.5).
  - **Test:** 20 hover moves over empty canvas → no React render.
  - **Files:** `useCanvasTools.ts`

- [x] **T4.4 — Bound shapes posed once per gesture** [P17] · S · risk low
  - **Approach:** part of T3.4's cache, measured here.
  - **Test:** one deform per gesture move.

- [x] **T4.5 — Eraser misses are cheap** [D26] · S · done in T1.8d (measure only)

- [x] **T4.6 — Draw on demand** [C24] · M · risk medium
  - **Approach:** the frame loop draws only when the scene, camera, selection, preview, overlays or playback changed (a dirty flag set by those). Measure idle CPU first; keep it if it saves battery without stutter.
  - **Files:** `Canvas.tsx` (or `useCanvasRenderer` after T5.2)

---

## <a id="t5"></a>T5 — Structure

_Behaviour-preserving. The suite and the T1–T4 tests guard them._

- [x] **T5.1 — One tool shortcut table** [D24] · S
  - **Approach:** core exports the table; `ToolManager`, `useToolShortcuts`, `Toolbar` and `components/common/shortcuts.ts` use it.
- [x] **T5.2 — Split Canvas.tsx** [C21] · M
  - **Approach:** split out `useCanvasRenderer` (WebGL, frame loop, lost context, DPR), the gesture machine (T2.3), a pure `buildCanvasMenu(state, sceneGraph)` (T1.5b), `useCanvasImport` (paste and drop), and one canvas keymap with one focus check. Canvas.tsx should end up under ~800 lines.
- [x] **T5.3 — One tool/store adapter** [C22, C23] · M
  - **Approach:** `stores/toolHost.ts` implements `ToolContext` from the store: begin/end/cancel gesture, batched keyframes, removeLayers. `useCanvasTools` reads `getState()` at call time instead of mirroring the store into refs. Overlay state (preview, marquee, pen path, picked points) lives in a small tool store read with `useSyncExternalStore`.

---

## <a id="t6"></a>T6 — The missing basics

_Each is small on the T2/T3 structure. Items marked with a Q follow the owner's answer. Each updates the guide._

**Selection**

- [x] **T6.1 — Shift locks the axis while moving** [S17] · S
- [x] **T6.2 — Alt-drag duplicates** [S18] · S-M
  - The copy keeps its animation, as Duplicate does; one undo step.
- [x] **T6.3 — Hover outline** [S19] · M
  - On the canvas, for the layer a click would select; and in the Layers panel, both ways.
- [x] **T6.4 — Snapping while resizing** [S20] · M
  - Grid, guides and smart guides, on the moving edges.
- [x] **T6.5 — Double-click into a group selects the layer under the pointer** [S21] · S · Q8
- [x] **T6.6 — Dragging a handle through zero flips** [S22] · S
- [x] **T6.7 — Shift and Alt act without moving the pointer** [S24, D15] · S
  - Key changes re-run the live gesture. Shift with a side handle keeps the opposite edge centred.

**Drawing**

- [x] **T6.8 — A click without a drag makes a default-size shape** [D13] · S
  - 100×100 (artboards: 1920×1080) at the click.
- [x] **T6.9 — Space moves the shape while drawing** [D14] · S
- [x] **T6.10 — Polygon and Star sides with ↑/↓ while drawing** [D16] · S
  - The count is remembered for the next one.
- [x] **T6.11 — Colors before drawing** [D12] · M · Q6
  - With nothing selected, Properties gets **New layers: Fill / Stroke**, through `setDefaultFill`/`setDefaultStroke`. Text gets the contrast pick strokes already have.
- [x] **T6.12 — New layers go into the group you've entered** [D18] · M
  - `addDrawnNode` knows the entered group as it knows artboards.
- [x] **T6.13 — The Text tool edits text it clicks on** [D17] · S
- [x] **T6.14 — New artboards get numbered names** [D21] · S
  - Artboard 1, Artboard 2, …

**Brush**

- [x] **T6.15 — The Brush stays active after a stroke** [D11] · S · Q3
- [x] **T6.16 — Brush feel** [D20, known] · S×4
  - `[` `]` size keys; a size ring cursor; a mouse paints at the set size (full pressure); coalesced pointer events.

**Pen**

- [x] **T6.17 — Finishing a path keeps it** [P11] · S · Q2
  - Escape and Enter finish it; so do double-click and clicking away with Ctrl/Cmd.
- [x] **T6.18 — The Pen snaps; Space moves the point being placed** [P12] · S
- [x] **T6.19 — The Pen joins onto another open path's end** [P16] · M

**Direct Selection**

- [x] **T6.20 — Shapes keep being shapes until a point is dragged** [P13] · M · Q5
  - Virtual points through T3.4's `VertexSource`; the shape becomes a path on the first drag.
- [x] **T6.21 — Shift constrains point and handle drags; Alt-drag on a corner pulls out handles** [P14] · S
- [x] **T6.22 — Picking feels like Figma** [P15] · S
  - A click on one of several picked points narrows the pick to it; only selected paths' points can be hit; hover highlight.

**Canvas**

- [x] **T6.23 — Trackpad pan and zoom** [C15] · M · Q1
  - Two-finger scroll pans; pinch and Ctrl/Cmd+scroll zoom on T1.17's curve; Safari's `gesturestart`/`gesturechange` handled. A mouse wheel without Ctrl zooms only if the owner wants to keep that for mice.
- [x] **T6.24 — Zoom to selection; auto-pan near the edge** [C18] · S + M
  - Shift+2 zooms to the selection; dragging near the canvas edge scrolls it.
- [x] **T6.25 — Escape and Enter reach the canvas from anywhere** [C19] · S
  - Unless they stay where they were pressed (`keyStaysThere`).

---

## <a id="t7"></a>T7 — Larger features

- [x] **T7.1 — Clicks hit the shape, not its box** [S16] · L
  - Fill test through the tessellation the renderer already has; stroke reach for lines and open paths; the box only as a fast reject. Marquee "touch" by shape.
- [x] **T7.2 — Touch and stylus** [C17, D20] · L
  - On T2.3's Pointer Events: `touch-action: none`, two-finger pan and pinch, Pencil drawing with pressure and coalesced events. Opening the editor to tablets (today the DesktopOnlyGate stops touch-only screens under 1024 px) is the owner's call when this lands.
- [x] **T7.3 — The Eraser keeps curves and cuts lines** [D19] · L
  - Cuts open paths and stroke-only shapes as lines (cut the stroke, not its outline); results keep the original curve segments where they aren't cut, instead of becoming polylines.
- [x] **T7.4 — Pivot editing on the canvas** [S23] · L
  - A draggable transform point (Animate's) that rotation and scale use, kept per layer.

---

## Progress

_Update as items land: commit hashes, deviations, follow-ups found on the way._

- 2026-12-01: plan written (c8909e8; its commit message says 117 findings — there are 102). Q1–Q4 answered as recommended; Q5–Q8 follow the recommendation unless the owner says otherwise.
- 2026-12-01: T1.1 split in three, after the owner chose the pivot: one layer turns about its own origin when that lies inside it (a shape's center, a rigged part's joint), else about its middle; several layers about their shared middle. **a** — rotation about that pivot (`SelectionManager.getRotationPivot`; positions keyed as a move when they change; Escape restores position too). **b** — a circle on the canvas shows the pivot. **c** — new Ctrl+G, mask and boolean groups get their origin at their middle (`groupOriginFor` in `stores/reparent.ts`), so a group's own rotation and scale keys turn it about its middle; Pen paths and Brush strokes already had theirs there (`centerPathNodeGeometry`), the review read only `createPathNode`. Commits b3abf1d (a), afd4a17 (b), c (this one). Found on the way: an artboard in a mixed selection still turns with it (and now swings round the shared middle too) — left as the known open item it was.
- 2026-12-01: T1.2 — resizing by the handles keeps a flip (`resizedScale`: path/polygon, group, symbol), and so do the W/H fields for polygons and paths, which had the same bug (groups already kept theirs).
- 2026-12-01: T1.3 — the handles shift an artboard's direct layers back as its middle moves (live), and on release hand the shift to the store's new `reexpressPlacement` (split out of `moveNodeKeepingPlacement`, via `ToolContext.reexpressPlacement`), so keyframes, rest pose and binding follow in the same undo step. The W/H fields keep the middle, so they never moved the contents and need nothing. Left: a bound mesh on a resized artboard can look shifted while the drag lasts (its binding is re-expressed on release).
- 2026-12-01: T1.4 — on a box under three handle reaches (36 px) across, a press in its middle moves it; its edges (half a handle in, at most a quarter of the box) and the outside still take handles, so a line of text still resizes from the handle on its side. The plan's "handles only outside the box" would have broken that.
- 2026-12-01: T1.5 — in one commit (the three parts touch the same handler and menu): a right-click selects the layer under it by a click's rules (`SelectionTool.layerAt`; not while drawing or with points picked; one already selected keeps the selection); the menu's items are rebuilt each time it opens (the memo follows the open menu and the scene); Show/Hide and Lock/Unlock push an undo step as the Layers panel's do. The pure `buildCanvasMenu` is still T5.2.
- 2026-12-01: T1.6 — the store keeps only points on selected layers (`pointsOn` in `setSelection`, `removeFromSelection`, `toggleSelection`, `clearSelection`; undo and redo let go of all), and `graphReplaced` lets go of them too. Direct Selection prunes at the start of each event and in `getSelectedPoints` (layer not selected, gone, or with fewer points). The Vertex section shows the shown layer's own points. Two things the tests turned up: the hook's store subscription mustn't hand the store's points back to the tool while the tool is handling an event (it picks a point, then selects its layer: `inToolEvent`), and the tool's `getSelectedIds` now reads the store live, not a ref updated on render (a box that selects new layers lost their points).
- 2026-12-01: T1.7 — `ToolContext.removeLayers(ids)` (BaseTool's `removeLayers` falls back to the scene graph alone) and the store's `removeToolLayers`, which runs the same `removeLayers` as Delete (keyframes, sequence steps, rigging) and keeps the rest of the selection. Direct Selection uses it for a path left with under two points; the Eraser collects layers erased whole and hands them over once, after the stroke's cuts, in both modes.
- 2026-12-01: T1.8a — the Eraser's quick test uses `getNodeLocalBounds` (handles and subpaths, as the selection measures) through `transformBoundsToWorld`. A cut contour of a compound path stays a contour of that layer, as before.
- 2026-12-01: T1.8b — `nodeToPolygon` fills compound shapes as the canvas does, by the node's fill rule (paths default to nonzero). Contours that cross or touch (`contoursInteract`, the renderer's test) are resolved by the clipper: nonzero by the renderer's own trick (all contours chained into one ring through a hub, then a union), even-odd as their xor. Nested or apart contours are classified by winding numbers (`classifyByWinding`): an outer ring where the winding goes from unfilled to filled, a hole where it goes back, no edge where both sides are filled. This also fixes even-odd overlaps, which came out as an empty "hole" bigger than its container. Always using the clipper was 8× slower on outlined text (345 ms for 300 contours); this way it's about 30 ms, as before.
- 2026-12-01: T1.8c — point mode turns a closed path's kept points round to start after the gap (`firstAfterGap`) and reports two changes, `delete` then the new `open` kind (`PathPointsChange`), so point keyframes follow and Shape keyframes turn round and open (`openedShapes`, older bare-array keyframes become open Shapes with the path's other contours). `strokeForOpening` moved into core (`path/pathEditing.ts`; the web's pathCommands re-exports it). Several gaps in one dab: the path opens at the first, the others are bridged, as on an open path.
- 2026-12-01: T1.8d — worse than the finding said: a missed dab didn't just cost time (963 ms for 20 on a 2,000-point ring), it rewrote the shape, because polygon-clipping hands the same outline back from another start point and the comparison took that for a change (the ring gained `fillRule: 'evenodd'` and a turned contour). Now the trail is tested against the shape's raw contours first (`trailTouches`: edges crossing, else the winding number of a trail point by the shape's fill rule, else a contour inside the trail), and only a hit is resolved and cut; the comparison is one flat pass (`sameContours`). Each shape's box and tessellated contours are kept between strokes (`outlineOf`, a WeakMap checked against its geometry by reference and its world matrix, since `updateNode` changes nodes in place). `nodeToPolygon` is split into `nodeWorldRings` + `ringsToPolygon` for this. 20 missed dabs now take 16–57 ms here on their own (274 ms under the full suite's load), so the test checks what makes it fast rather than a time: no boolean cut and no new tessellation for a miss (spies on `performBoolean` and `nodeWorldRings`).
- 2026-12-01: T1.9 — the commit moved out of Canvas into the store (`commitTextEdit`). The Text tool tells the app the text is new (`onEnterTextEdit(id, true)`), and the store keeps the step it pushed (`editingTextCreatedStep`, the top of the stack then). While that's still the last step, the words go into it (no second step), and empty text takes the layer and the step away. Editing existing text, emptied or not, works as before.
- 2026-12-01: T1.10 — one `TOOL_PREVIEW_ID` (core) for the Brush, Rectangle, Ellipse, Polygon and Artboard previews; the Text and Eraser previews keep the fixed ids they had. The canvas frees the renderer's entry for a preview once it ends or another replaces it (`usePreviewRelease`, a hook of its own so it can be tested without WebGL). The renderer's geometry key already re-tessellates an id whose shape changed.
- 2026-12-01: T1.11 — `isEffectivelyLocked(sceneGraph, node)` in core (`SceneGraph.ts`). The Selection tool now uses it for clicks, the box, movable layers and `isLocked` (handles, keys), so a click on a locked group's content goes through to what's below and a double-click no longer enters the group. Artboard labels use it too. Direct Selection and the Pen already checked a layer's groups, each with its own copy, and now call the helper; `flip.ts` uses it as well.
- 2026-12-01: T1.12 — a drag reports `moveStartPositions`' keys, a resize `initialNodeStates`' keys and a nudge `movableSelectionIds`, which already leave out locked layers, a selected group's content and a mesh its bones carry. Rotation already reported only the layers it turned. Auto-reparenting after a drag takes the same moved set, so a locked layer no longer drops into an artboard. The hook keys exactly the ids it's given (a hook test: a nudge keys the free layer and not the locked one).
- 2026-12-01: T1.13 — a resize keeps each text's `textResize`/`boxWidth`/`boxHeight` as the drag began (`NodeResizeState.textSizing`), and Escape puts them back with the rest. Escape in an entered group goes to the group around it (`scopeAround`: its parent when that's a group or symbol instance, else the top level, where an artboard's layers are picked anyway) and selects the group it left. No store change was needed: `enterGroup` clears the selection before the tool selects the group. The guide, the shortcut table and the in-app list say "go up one level".
- 2026-12-01: T1.14 — `imageCorners` and `pointInImage` in `selection/localBounds.ts`: the local bounds use the corners, and the Selection tool hit-tests a warped picture in its own space against its quad (crossings, so a warp that crosses itself still has an inside). A resize keeps the warp as it began (`NodeResizeState.vertexOffsets`) and scales it by the picture's new size over its old one; Escape puts it back. With auto-key on or the offsets already keyed, the hook keys them with the size.
- 2026-12-01: T1.15 — `'extend'` changes carry `closed?: boolean`. The Pen reports a close of the path it continued even when it added no point (`points: []`). `remapVertexTracks` closes the Shape keyframes then (`shapesClosed`, the old `openedShapes` made two-way and exported; `closedShapeTracks` in pathCommands uses it too). `convertPointType` gives each handle a third of the distance to its neighbour (one neighbour: both use it; none: the old 30). Direct Selection's Alt-click uses the same function, so it's fixed too.
- 2026-12-01: T1.16 — `widthsAlongStroke(positions, widths)` in `brushOutline.ts` gives as many widths as there are points, evenly spaced by distance along the points drawn. The Brush uses it for the preview and the stroke (`strokeWidths`), and `brushData.widths` stores the even ones, so profile reshaping reads them the same way. Strokes saved before keep their widths.
- 2026-12-01: T1.17 — `Camera.zoomBy(factor, point)`, with `zoomAt` multiplying by `exp(delta × sensitivity)` through it. `components/canvas/wheelZoom.ts`:
  - `wheelPixels` turns lines (40 px) and pages into pixels, for zoom and the sideways pan;
  - `wheelZoomFactor` = `exp(−pixels × rate)`, with a plain wheel at 0.002/px (a 100 px notch ≈ 22%), capped at 2× or ½ an event;
  - Ctrl/⌘ (pinch) runs at 0.01/px, capped at 1.25× an event, so a Ctrl+wheel notch steps about like a plain one.
    Pan vs zoom is unchanged until T6.23.
- 2026-12-01: T1.18 — `useToolShortcuts` and Canvas's window listeners for group/ungroup/join and the Ctrl+Shift document keys (boolean ops, Convert to Path, Outline Stroke, Create Symbol) call `keyStaysThere`, which checks the event's target, open modals, menus, `data-own-keys` (the presentation) and `defaultPrevented`. The canvas's own key handler passes Ctrl+Shift letters to the tool without calling preventDefault, so they still work with the canvas focused.
- 2026-12-01: T1.19 — `components/canvas/pixelRatio.ts` `watchPixelRatio(onChange)` watches `(resolution: Ndppx)` and, after each change, the new ratio's query. The canvas sets its viewport again at its last size, and `WebGLRenderer.setViewport` reads the new `devicePixelRatio`. The watch is stopped with the resize observer.
- 2026-12-01: T1.20 — `snapMovedBox(box, smart)` takes the moved selection's world box. For each axis it uses a ruler guide (any edge or the middle) if one is near, else the grid (the top left corner), else, for drags, the smart guides. Only the smart guides that decided an axis are drawn. Drags and grid nudges add that one world delta and map it into each layer's parent (`worldDeltaToLocal`). `snapNodePosition`, `snapPosition` and `getNodeBoundsSize` are gone (part of T3.2's clean-up). The guide says how moved layers snap.
- 2026-12-01: T1.21 — `turningIds` (the movable selection without artboards) and `rotationPivotOf(ids)` (their own frame) serve the rotate drag and the pivot ring alike. With an artboard selected, the other layers turn about the pivot they'd have selected alone, and a selection with nothing left to turn ignores the rotate zone. The artboards chapter says so. The Rotation field was already absent for artboards, so nothing changed there.
- 2026-12-01: T1.5 follow-up, found retaking the guide's shots. A right-click on a selected layer with an unselected one over it (the tutorial's bone over the shape to bind) replaced the selection with the top layer, and the menu lost **Bind to Bones**. `SelectionTool.selectionAt(point)` says whether any selected layer is under the pointer. The canvas menu keeps the selection then.
- 2026-12-01: T2.0 — two harnesses.
  - `apps/web/src/test/canvasHarness.tsx` renders the real Canvas at a size, window offset and zoom. It finds the canvas's camera through a spy on `Camera.prototype.setViewport`. `press/move/release/drag/click/doubleClick/wheel/key/blur/cancelPointer` take world points and send what a browser sends, in its order: the pointer event, then the compatibility mouse event (none after a cancelled pointerdown, as on a handle), then `click`. `on` names the element under the pointer (the canvas by default, `'outside'`, a handle via `h.handle(position)`).
  - `apps/web/src/test/pointerCapture.ts`, installed by the web test setup, gives jsdom `setPointerCapture`, `releasePointerCapture` and `hasPointerCapture`, with pending capture processed before each harness pointer event and released after up or cancel. So the canvas can be tested on today's mouse events and on T2.3's Pointer Events alike.
  - Core `packages/core/src/test/toolHarness.ts`: `toolHarness(make, {zoom})` drives a tool on a mock context, `driveTool(managerTarget(manager), camera)` a ToolManager. The events carry the zoom's screen point, buttons (1 pressed, 0 hovering), pressure, click count and a 16 ms clock.
  - The rotate tests (T1.1, T1.21) moved onto it. One of them now releases after Escape, as a real pointer must, before it turns again.
- 2026-12-01: T2.1 — `BaseTool.isBusy()` (default `state.isDragging`), `cancel()` and `undoStep()`.
  - Every tool cancels its gesture:
    - the drag-to-create tools and Text drop their preview;
    - the Brush drops its stroke, and the Eraser's stroke cuts nothing;
    - Hand puts the view back, Selection and Direct Selection put the drag back;
    - the Pen drops the path;
    - Bone drops the bone being drawn (a second Escape ends the chain);
    - Point Magnet restores the sculpt as the stroke found it.
  - The Eraser's point mode and Weight Paint change the scene live, so they call the new `ToolContext.revertChange()`. The web restores the undo step its `onTransformStart` pushed with the store's new `revertStep` (no redo, no step left), keyframes included.
  - Busy means a gesture is live, i.e. the button is held. A Pen between clicks isn't busy, so a tool key still switches from it.
  - ToolManager:
    - sends Escape to `cancel()` first;
    - ignores tool keys while busy;
    - adds `isBusy()`, `cancel()` and `undoStep()`.
  - Web:
    - `services/canvasTool.ts` lets keys handled outside the canvas reach its tool. `useToolShortcuts` ignores tool keys while it's busy.
    - `undoEdit`/`redoEdit` serve Ctrl/Cmd+Z and Edit › Undo/Redo: the tool's own step first (the Pen's last point, P5), nothing mid-drag, else the store's undo.
    - `useCanvasTools.refreshToolState` updates the preview, cursor, points and box after keys, undo steps and tool changes (D10).
  - The canvas harness now focuses what a press lands on, as a browser does.
  - Guide: getting-started (undo while drawing, tool keys mid-drag), paths, brush-and-eraser, rigging-bones, rigging-weights, shortcuts. The in-app shortcut list also changed.
  - Left for T2.3: a press whose release never comes (a window switch mid-drag) keeps the tool busy until the next press. Until then tool keys and undo wait. T2.3's lost-pointer handling ends that.
- 2026-12-01: T2.2. `BaseTool.beginChange()` takes the undo step on the gesture's first real change, once per gesture. `endChange()` ends the gesture and keeps the step; `revertBegunChange()` asks the app to drop it on Escape. These are BaseTool methods rather than a new ToolContext callback: they wrap `onTransformStart`/`revertChange`, so the app side didn't change.
  - Selection resize, rotate and move, and Direct Selection point, handle and segment drags, use it. A click on a handle, the rotate zone or a point makes no step. Text box resizing goes through the Selection resize.
  - An Escape-cancelled change drops its step and gives back the redo history it cleared: the store's `redoClearedBy`, kept while that step is the newest. The Eraser and Weight Paint cancels from T2.1 get the redo back too.
  - The canvas harness now keeps focus on a press whose pointerdown was cancelled (a handle), as Chrome does. Checked in the browser: the canvas stays focused, so Escape reaches the tool.
  - Guide: getting-started (only a change is a step).
- 2026-12-01: T2.3. New `components/canvas/canvasGesture.ts`:
  - `CanvasGesture` follows one press from the tool's pointerdown to one release. It holds the pointer on the canvas (pointer capture) and listens on the document.
  - It ends on the press's pointerup. A lost pointer ends it as a release where the pointer last was (Q7): pointercancel, lostpointercapture, window blur, or a move with the pressed button's bit up.
  - `abort()` stops it with no release. `finish()` releases a press still held before another begins.
  - `ClickCounter` counts clicks (500 ms, 5 px, same button), because a pointerdown's `detail` is 0 in Chrome (checked in the browser).
- Canvas.tsx:
  - presses come from `onPointerDown`, hovers from `onPointerMove`, with `followPress()` for the canvas and the handle and Pen overlays;
  - the document drag listeners and the canvas's mouseup dispatch are gone, so the tool hears one release per press (C12) and the first sample's pressure (C13);
  - a mousedown handler is kept only to stop middle-button autoscroll;
  - panning stays on the canvas's pointer events, as before, until T2.4.
- Store: `isDrawing` became `gestureActive`, set by the gesture owner. After T1 it was read, by the rotate pivot and the context menu, contrary to C2. `canvasToolBusy()` (T2.1) also counts it, so tool keys and undo wait while a press is held (C2, C7).
- Escape in a symbol goes to the tool first (`cancelTool`), and leaves the symbol only when the tool had nothing to give up (C4).
- `graphReplaced` (C3):
  - it aborts the press;
  - `useCanvasTools` drops the step it would revert and calls the new `ToolManager.abandon()`/`BaseTool.abandon()`, which forgets the gesture without writing to the new scene;
  - by default `abandon` is `cancel`; Selection, Direct Selection and Hand forget instead of putting things back.
- Checked in the browser:
  - a move released over the Layers panel ends there;
  - Escape puts a resize back, and undo then undoes the move;
  - a double-click opens text;
  - middle-button and Space panning work;
  - the Pen closes a path from its first point.
- Guide: getting-started (a window switch ends a drag), symbols and shortcuts (Escape in a symbol). The in-app shortcut list also changed.
- 2026-12-01: T2.4. A pan is a gesture of its own: `CanvasGesture.begin(e, holder, sink)` takes a sink per press.
  - The canvas container's `onPointerDownCapture` (`handlePanPress`) takes a middle press, or a left one with Space held, before any handle, point, guide or ruler sees it. It doesn't move focus. Because the canvas holds the pointer, crossing them, or leaving the canvas, doesn't end the pan.
  - Space-held is one window listener in Canvas, reset on blur (C10). It counts when the canvas is focused, or the pointer is over the canvas container (`setPointerOverCanvas`/`pointerOverCanvas()` in `services/canvasTool.ts`, from a window pointermove), whatever has focus (C16). It's never counted when Space types into a field (`takesSpace`, now exported).
  - `useSpaceToPlay` treats the pointer over the canvas like the canvas: the key isn't a click or a scroll elsewhere, it plays on release unless a press came, and a window switch plays nothing.
  - Checked in the browser:
    - with a layer row focused, Space+drag over the canvas pans and focus stays;
    - Space+drag from a handle pans and the size doesn't change;
    - a Space tap plays.
  - Guide: getting-started (moving around), shortcuts.
- 2026-12-01: T2.5. `SelectionTool.ts` went from 2051 lines to about 1070. Move, resize and turn are gesture objects under `packages/core/src/tools/selection/`:
  - `SelectionGesture` (`update` / `commit` / `cancel`, `changed`), plus `MoveGesture`, `ResizeGesture` and `RotateGesture`;
  - the tool holds one `gesture`, begins the undo step at its first `update` and takes it back at its `cancel`, as before. A gesture's `commit` tells the app only if an update came;
  - `onDeactivate` now cancels a live drag, as Escape does (S28);
  - snapping stays in the tool: the move is given a `snap` closure with its smart-guide targets, and a nudge passes none.
- One resize table, `resizeAdapters.ts`: `capture / apply / revert / keyed` per node kind. It serves the live resize, Escape and the web's resize keyframes (`resizeKeyedProperties`, read with `getProperty`) (S25).
  - Kinds without a size, such as bones, only move with the box, as before.
  - `textResizeAfterHandle` is re-exported from the tool.
- Departure: the plan said `begin/update/commit/cancel`. The begin is each gesture's constructor, at the press.
- Removed (S29):
  - the tool's Delete/Backspace and Ctrl/Cmd+A branches. The canvas sends those keys to the store. Their four tests became one, checking the tool leaves the keys alone;
  - the reparent fallback. `moveNodeKeepingPlacement` is required in `ToolContext` and `ToolManagerOptions`;
  - the ArtboardTool and `addDrawnNode` guards for a missing `moveNodeKeepingPlacement`, and the test of the old no-reparent case;
  - core tests use `moveKeepingPosition` (`test/setup.ts`), the position-only move the fallback used to do.
- Tests:
  - switching tools mid move, resize or turn puts the layer back and drops the step;
  - `resizeKeyedProperties` for every kind;
  - a canvas resize keys a rectangle's and a warped picture's place and size, the warp keyed stretched.
- Guide: unchanged. Nothing the user can do changed: tool keys are ignored mid-drag (T2.1), and the canvas holds the pointer.
- 2026-12-01: T2.6. Direct Selection's four drags are gesture objects under `packages/core/src/tools/direct/`. `DirectSelectionTool.ts` went from 1471 lines to about 1180.
  - `DirectGesture` has `update` / `commit` / `cancel` and `changed`. The pieces:
    - `PointsEdit`, the shared base of the three that edit points. It keeps each layer's points for Escape, and its first write calls the tool's `beginChange` (one undo-on-first-change helper);
    - `PointDragGesture`, `HandleDragGesture`, `BendGesture`;
    - `MarqueeGesture`, which writes nothing.
  - The tool holds one gesture: `isBusy`, Escape and `getMarqueeRect` read it, and about 15 loose drag fields are gone.
  - On release, a marquee picks the points in its box, and a click (a marquee or a bend that never moved past 3 px) picks the layer, as before.
- A point drag writes each layer once per move, as the nudge already did (P17 part). It used to write once per picked point, each write rebuilding the whole path.
  - Each point's page-to-layer map is inverted once, at the press.
  - Measured by the new test: 200 picked points, one `updateNode` per move; two paths of 100 points, one each.
- `direct/vertexSource.ts` says which points a layer has and the change that sets them, so path-or-picture branching isn't repeated (P18 part): `editablePoints`, `withPoints`, `pointsSnapshot`, and `getImagePoints`/`imagePointsToOffsets` moved here. The drag, nudge, snap, marquee and `pointFrames` use it.
- Departures:
  - a handle drag keys the layer whose handle moved. Before, it keyed the layers of the picked points;
  - `onDeactivate` cancels a live drag, as T2.5 made Selection's do;
  - the rest of P18 waits: the shared path hit-tester is T3.4, and the overlay's copied helpers, `getNodeWorldMatrix`, and `hitTestNode` missing symbol instances and videos remain. The rest of P17 (`skinPose` uncached, `pointFrames` per hit test) is T3.4 and T4.4.
- Guide: unchanged. Nothing the user sees changed.
- 2026-12-01: T2.7. One drag-to-create base, `tools/DragCreateTool.ts`. Rectangle, Ellipse, Polygon/Star, Artboard and Text are built on it; the six files went from 1013 lines to 752.
  - The base owns the press, the drag, Escape, leaving the tool and the release.
  - A tool gives:
    - `geometry(start, end, event)`, from the press, the pointer and the modifiers;
    - `extent`, the size on the page;
    - `createNode`;
    - `fitPreview`, which changes the preview in place, so `strokeAt` and `generateId` aren't called on each move.
  - Hooks with defaults:
    - `beginPreview`: the layer with the preview id. Text has none until it's a drag;
    - `largeEnough`: Text always draws, since a click makes auto-width text;
    - `place`: `addDrawnNode`. The Artboard adds itself on the page and adopts the layers it's drawn around;
    - `finish`: pick the layer and switch to Selection. Text opens for typing and stays.
- D9: the smallest drag that draws is 3 screen pixels either way (`MIN_DRAG_PX`). Before it was 1 world unit.
  - At 25%, 2 px of jitter draws nothing and the tool stays. At 800%, 6 px draws a shape under one unit.
  - A polygon or star needs a 3 px box, so a radius of 1.5 px; before, a radius of 1 unit.
  - The Text tool keeps its own 4 px click-or-box threshold.
- D25:
  - `ToolState` is just `{ isDragging }`. `isActive` was never set, and `startWorldPos` was never read;
  - the Pen keeps its own `pointer` for the rubber band, the only reader of `currentWorldPos`;
  - the Brush's `isDrawing` and the Eraser's `isErasing` were `isDragging` under other names. They're gone, with the two `isBusy` overrides;
  - the Star tool says it's `'star'`: `PolygonTool(context, star)` and a `type` getter on its mode;
  - `BaseTool.getMinimumSize` is gone.
- Tests: `DragCreateTool.test.ts`, for each of the five shape tools at 25%, 800% and 100%, plus the Star tool's type. The tools' own tests pass unchanged.
- Guide: shapes.md and artboards.md (a drag under 3 pixels draws nothing).
- 2026-12-02: T3.1. Tolerances are measured in screen pixels, through `screenTolerance(px, zoom)` in `math.ts` and the tools' `BaseTool.screenPx(px)`. A zoom of 0 or NaN counts as 100%.
  - D3, the Brush:
    - its fit error is 2 px on screen (`FIT_ERROR_PX`, squared into world units at the stroke's zoom);
    - its spacing is 2 px;
    - its Kalman filter smooths the page scaled by the stroke's zoom. That is the plan's "noise × 1/zoom²", covariances included, so a gesture is smoothed exactly as it looks;
    - the zoom is fixed at the press;
    - the same 24 px zigzag now keeps 240 outline points at 25%, 100% and 800%. Before: 288, 240 and 80.
  - P7, the Pen: a press dragged less than 3 px on screen is a corner (`SMOOTH_DRAG_PX`). Before, the limit was 1 world unit, so 2 px of jitter at 25% made a smooth point.
  - D27, the Eraser:
    - a cut follows curves to half a screen pixel, never coarser than 1 unit, in the shape's own units (divided by its world scale). Before, it was 1 unit in the shape's own units;
    - so a radius-1 disc cut at 800% was an octagon, 0.6 px off, and a disc scaled ×10 was an octagon 0.76 units off;
    - the outline cache keeps the tolerance its rings were made with;
    - the trail's sampling and the point-mode radius use the helper. Sampling was 2 world units at any zoom, now 2 px.
  - The rest: every `N / camera.zoom` in the tools is `screenPx(N)` (Selection, Direct Selection and its gestures, Bone, Text, DragCreateTool). The same values, one helper.
- Tests: `tools/screenTolerance.test.ts`:
  - the helper;
  - the Brush zigzag at 25%, 100% and 800%;
  - the Pen's 2 px at 25% and 100%, and a drag at 800%;
  - Eraser cuts: a small disc at 800%, a scaled-up disc, and the 1-unit cap zoomed out.
- Guide: paths.md (a press under 3 px is a click), brush-and-eraser.md (Smoothing works on what you see; the Eraser cuts curves as smoothly as the screen shows them).
- 2026-12-02: T3.2. `selection/localBounds.getNodeLocalBounds` is the one measure of a layer: the selection box, both tools' hit tests and marquees, symbol bounds and the Eraser all use it.
  - It measures what's drawn:
    - a polygon or star with rounded corners is measured by its rounded outline (before, by its corners: the rounded top of a pentagon of radius 50 with corner radius 20 sits 4.7 lower);
    - so is a path whose corner points have a radius, each contour;
    - a picture's warped corners were already counted.
  - Removed:
    - `SelectionTool.getNodeBounds`'s own switch;
    - the copies of `transformBoundsToWorld` in SelectionTool and DirectSelectionTool;
    - `DirectSelectionTool.getLocalBoundsForNode`.
  - The Selection tool keeps two boxes of its own in `ownBox`: an IK target or Vitruvian switch has a fixed size on screen, and a symbol instance is measured by its symbol's artwork.
  - Direct Selection keeps its list of the layers it picks (`DIRECT_HIT_TYPES`), so it still passes over artboards, videos and bones.
  - Both tools take every layer's world transform from the scene graph. Before, a top-level layer's matrix was composed by hand; the result was the same, since world matrices carry no skew.
  - The Selection tool's box round a warped picture now covers the corners it's drawn to. Before, a marquee round a pulled-out corner missed it.
  - `getNodeBoundsSize` was already gone.
  - `gradientUtils.getNodeLocalBounds` stays: it's the paint box that saved gradients are placed in, so it keeps its own rules (its doc says so).
- Tests: `selection/localBounds.test.ts`:
  - a table of every shape kind (rectangle off its middle with rounded corners, ellipse, polygon, star, rounded polygon and star, curved compound path, rounded path, warped picture, video, artboard, bone): its box = the box of its outline traced to 0.001;
  - the Selection and Direct Selection tools miss a click above a rounded polygon's drawn top;
  - a marquee round a warped corner picks the picture;
  - a grouped layer is measured where its group puts it;
  - Direct Selection passes over an artboard.
- Guide: the picture `shapes-star-settings` was retaken; its selection box now fits the rounded star.
- 2026-12-02: T3.3. `selection/selectionFrame.getSelectionFrame` is the one selection frame: the canvas overlay draws it and the Selection tool takes hold of it (handles, cursor, rotation pivot). `SelectionManager.getSelectionBoundsForDisplay` hands over to it.
  - One layer: its own box (T3.2's measure) in its world transform, turned as it's drawn. That turn is its parents' turn plus its own, mirrored under a flipping parent. Before, a layer in a turned group showed only its own turn.
  - A group: what it draws, measured in its own space, turned with it (`groupContentBox`, which `getGroupContentBounds` now uses). Before, a turned group had an upright box round it.
  - A symbol instance: its symbol's artwork in its own space, turned with it. One whose symbol draws nothing, or nothing wide or tall, gets a 10-unit box round its middle (`EMPTY_SYMBOL_FRAME`). Before, it had no frame at all.
  - Bound meshes, and groups round them: their box as their bones pose it. The canvas measures it in the render loop (`deformedBounds`) and hands it to the tools as the new `ToolContext.posedBounds`, via `useCanvasTools`' `getPosedBounds`. Before, the overlay drew the posed box but the tool took hold of the unposed one, and with several bound meshes selected the overlay framed only the first. The Selection tool also takes a selected bound mesh's posed box as its body, so it can be dragged by what's drawn.
  - Several layers: one upright box round them all, each posed where it is.
  - Resize (`ResizeGesture`): the frame's stretch is taken along each layer's own axes (`alongAxes`). A layer at a right angle to the frame swaps its stretch; one at a slant gets the stretch along each of its axes. A text box lying across the frame takes its sides as its ends (`crossedHandle`). Each layer's place is measured in the unturned frame. Before, a bar turned 90° among several layers got thicker when the box got taller.
  - The sequence badges' boxes now use plain `getSelectionBounds` (a world box per layer), which is what they drew before.
- Tests: `selection/selectionFrame.test.ts` (11 of its 12 fail on the old code; the upright box round several layers passes and stays as a guard):
  - a group turned 90° is framed on its bar, and the handle at the bar's end lengthens it;
  - a child (15°) of a group turned 30° has a 45° frame, and its end handle lengthens it along that line;
  - a bar turned 90° beside a square, the box's top handle pulled: the bar grows longer, not thicker;
  - a bound mesh is framed, resized and dragged where its pose draws it;
  - two posed meshes get one box;
  - an instance of an empty symbol gets a small box round its place.
  - a text box turned 90° among several, the box widened across it: it becomes a fixed box twice as tall (it fails without `crossedHandle`).
- Checked in the browser: a group turned 60° (the frame on its content; the side handle stretches it along its own axis), the multi-select bar, and the Rigging tutorial's bound limb (moved by its bent part and resized from its posed right handle).
- Guide: selecting-and-arranging.md (how the box sits round turned layers, groups, several layers and bound shapes). No picture shows a turned selection.
- 2026-12-02: T3.4. `path/PathHitTester` is the one path hit-tester, for Direct Selection, the Pen and the Direct Selection overlay.
  - One rule, `nearestTarget`: the nearest target within its own reach wins, and on a tie the first listed. Layers are listed topmost first, and a layer's points come before the picked points' handles. Before, Direct Selection took the first point in reach, the bottom layer's first, and handles always beat points (P2).
  - A tester remembers each layer's world matrix, pose and point frames. Direct Selection makes one per event (`hits`, dropped at each pointer and key event), so a bound shape is posed once a move. Before, a hover move with 100 picked points on a bound mesh ran 102 deforms (P17).
  - `vertexSource` moved from `tools/direct/` to `path/`, as the tester's source of points (paths' points, pictures' corners). Both are exported from core.
  - `BaseTool.skinPoseOf` and `pathHitTester()` are shared by both tools.
- The Pen tests its own path at the press, with the keys held (P6, P19):
  - Alt-click switches a point, the first one too, without closing the path;
  - the first point closes a path of two points or more (with only itself, a press there places the next point on it, so a loop can start where it ends);
  - a placed point drags to move (`move-point`, through the formerly unused `movePoint`), a handle end drags to turn the handle;
  - a continued path's own points stay put; only its other end closes it.
  - The overlay only draws: no pointer handlers, `pointer-events: none`. It lights up what the Pen says a press would take (`getHoverTarget`, synced by `useCanvasTools` as `penHover`), and the Pen shows the move cursor there.
  - `startHandleDrag`/`startPointDrag` and the canvas's two overlay handlers are gone.
- The Pen's + and − over a selected bound shape are where its bones draw it (P10). An open path's end still leaves the click to "carry on", and blocks that path's segments as before.
- The Direct Selection overlay draws points through the same tester and core's helpers; its copies of `getAllPoints`, `getSubpathBoundaries`, `getImagePoints` and the world matrix are gone (the rest of P18's overlay part).
- Tests: `path/PathHitTester.test.ts`. Ten of its fourteen fail on the old code; the Alt-click on the first point, a handle end taken in Direct Selection and one deform per drag move pass and stay as guards. They cover:
  - `nearestTarget`;
  - a click at x=6 picks the point at 6;
  - the top path's point wins;
  - a smooth point with 3-unit handles drags as a point;
  - one deform per hover move with 100 picked points on a 500-vertex mesh;
  - the Pen's Alt-clicks, its 2-point close, a placed point moved, a handle turned by its end;
  - the Pen's − over a posed shape.
  - `PenToolOverlay.test.tsx` checks the hover highlight (in place of the old pointer-move test). The Pen's degenerate-path test clicks twice on one spot, not four times, since a third click there now closes the path.
- Left: the Pen's "carry on" at an open path's end still tests the path at rest; a bound open path is continued from where it rests (not in the findings).
- Guide: paths.md (two points close; placed points and handle ends drag; Alt on the first point; + and − on bound shapes; Direct Selection takes the nearest point). No picture shows the change.
- 2026-12-02: T3.5. Direct Selection's picked points are the store's alone (P1 in full, part of C22).
  - The tool reads and writes them through its context, with two new fields: `ToolContext.getPickedPoints`/`setPickedPoints`, passed on by `ToolManagerOptions`. `useCanvasTools` hands it the store's `directSelectionPoints`.
  - `selectedPoints` is now a getter/setter over them. Every edit writes a fresh list, never changing one in place (the type is `readonly`). A write that changes nothing is skipped, so idle moves don't redraw the panels. On a context without them (core's tests, a bare ToolManager) the tool keeps its own, as before.
  - Gone: the hook's copy (`useState` of the points; the overlay now reads the store), the subscription that handed the store's points to the tool, `toolEventDepth`/`inToolEvent` (only that subscription needed them), the push of the tool's points to the store after each event, and the `selectedNodeIds` ref.
  - What prunes the points stays where T1.6 put it: `setSelection` and its siblings, undo/redo and `graphReplaced` in the store; the tool's `prunePoints` for a layer let go of.
  - The overlay's layers follow the selection made anywhere, through a store subscription; it reads the selection from the store, not a ref a render behind.
- Tests: `tools/direct/pickedPoints.test.ts`. Four of its five fail on the old code: a picked point written to the app; Delete acting on the app's points; none once the app lets them go; the app's points dropped for a layer no longer selected. The fifth, no write on idle moves, stays as a guard.
  - The hook's T1.6 tests pass unchanged. Two new ones are guards: undo and redo leave none picked to act on, and points a panel picks show and are deleted.
- Browser:
  - a click picks a point, and the drag moves it;
  - an undo leaves no point picked;
  - picking the other layer in the Layers panel drops the point;
  - the Vertex section shows for a picked point and goes with it.
- Guide: no change (what you see is the same).
- T3 done: suggest a deploy.
- 2026-12-02: T4.1. A drag redraws what it moves, not the panels (C5).
  - `stores/sceneFollow.followScene(sceneGraph, update, {events, concerns})` is how a panel follows the scene. It skips showing the animation (`isPosingScene`, as before). While a press is held on the canvas (`gestureActive`), it notes the edits and runs `update` once when the press ends, an abort included (one store watch for every follower).
  - The Layers panel, Timeline's layer rows and the toolbar's Play button follow through it. Timeline and the Play button walked the scene for each move before.
  - Properties still follows each move, so X and Y count live. It's one 4,800-line component, so a narrow Transform subscription waits for a split (not in this plan).
- Layers rows are `React.memo`. Nodes are changed in place, so a row can't tell an edit by its node's identity:
  - core's `SceneGraph.getRevision(id)` changes with each event naming the node, or a parent whose children it joined or left;
  - `nodeRemoved` now carries `parentId`;
  - a graph replace starts every node on a new revision.
  - A row gets its revision as a prop. A child row (`LayerRowById`) follows its own layer through `useSyncExternalStore` and `followScene`, filtered to its id, so renaming a layer inside a group redraws that row alone.
  - Whether a row is a mask is its parent's to say (an `isMaskSource` prop), as rows no longer read their parent.
- Canvas (`components/canvas/listedNodes.ts`):
  - The bone, IK-target and artboard lists find their ids only when the structure changes (added, removed, moved in the tree or replaced: `structureVersion`).
  - `useListedNodes` returns the same array while each listed node's revision and world transform are the same. A parent moving a bone changes its world transform, so the overlay follows.
  - `ArtboardOverlay` and `BoneOverlay` are memoised on those lists. `CanvasRuler` and `GuideOverlay` are memoised too, the rulers' guide callbacks made stable.
  - The canvas menu's items are built only while the menu is open: they walked the scene for each move.
  - Overlays that read the scene, or a tool's state, while drawing (Selection, Direct Selection, gradient handles, sequence badges, weight paint, Point Magnet) are left as they are: they follow the drag, or need their own version to be memoised.
- Tests:
  - `Canvas.dragRenders.test.tsx`: 50 squares and an artboard with the Layers panel beside the canvas. All three fail on the old code:
    - Layers drawn 0 times over 10 moves and once at the release (10 before);
    - no `traverse`, `traverseVisible` or `getRootNodes` call for a move (27 calls over 9 moves before);
    - the artboard overlay not drawn while a square moves (12 times before), but drawn when the artboard moves.
  - `sceneFollow.test.ts` (posing, once at the drag's end, unsubscribe drops it, `concerns`), `listedNodes.test.ts` (same list for others' moves, new for a parent's move or the node's change), and `SceneGraph.test.ts`'s `getRevision` cases.
  - `canvasHarness` takes `beside` (more of the editor on the same scene).
- Browser:
  - a rectangle dragged into an artboard lists inside it at the release;
  - renaming that child shows at once, and two undos bring it back out;
  - moving an artboard carries its bones along mid-drag;
  - the rigging tutorial plays.
  - Playback A/B on the 118-layer savanna scene (production builds: live T3 vs this): 60 fps both. Dragging a layer there held about 60 fps on both too (the scene isn't heavy enough to drop frames here), so the gain shows in the counts above.
- Guide: no change (the panels show the same; the Layers panel catches up as the drag ends).
- 2026-12-02: T4.2. The store's new `addKeyframesAtFrame(frame, entries)` keys many properties in one write (C6).
  - It does as `addKeyframeAtFrame` does for each entry: a sequence step's keyframe is left alone; a keyframe already at the frame takes the new value and keeps its easing; a missing track is made. But it writes the timeline (and tells its followers) once.
  - It finds tracks through one index made for the batch, not a search of every track for each property.
  - `onTransformComplete` (`useCanvasTools`) collects what a move, resize, rotate or point edit keys and writes it at the end. The `addKeyframeAtFrame` ref it used is gone; it reads the store when called.
- Tests:
  - `stores/keyframeBatch.test.ts`, all five failing before (no such action): one write for three properties; easing kept; a sequence's keyframe left; nothing written for no entries; 1800 properties keyed onto 1800 existing tracks in under 30 ms.
  - `useCanvasTools.test.ts`: a drag of 300 picked smooth points with auto-key writes the timeline once (1800 times before) and keys all 1800 position and handle properties where the drag left them.
- Browser: a triangle's three points dragged with auto-key at frames 0 and 20 keyed both frames, and frame 10 shows them halfway.
- Guide: no change.
- 2026-12-02: T4.3. A Direct Selection hover draws nothing again.
  - With the tool on, each pointer move walked the whole scene (`traverseVisible`) to find the selected paths and pictures, and handed the overlay new arrays, so the canvas redrew for every move, a hover over nothing included.
  - `syncDirectSelectionState` now finds them from the selection (shown: the layer and each group it's in visible, as the walk skipped hidden branches) and keeps the arrays while they hold the same nodes.
  - A point drag still moves the overlay: the overlay isn't memoised and reads the nodes as it draws, and the canvas redraws for each scene edit.
  - The picked points were already the store's alone (T3.5), and the other per-move states (preview, cursor, Pen, marquee) already kept their values when unchanged.
- Test: `useCanvasTools.test.ts`, 20 hover moves over empty canvas with a selected path: no render of the hook (20 before), the overlay still listing the path.
- Browser: a triangle's top point dragged with Direct Selection; mid-drag (button held), its marker is under the pointer.
- Guide: no change.
- 2026-12-02: T4.4. A bound shape is posed once per change, not once per question (P17).
  - What T3.4 and T2.6 had already done: the hit tester poses each layer once per event, and a point drag frames its points at the press and writes each layer once per move.
  - What was left: each question to the renderer (`getDeformedVertices`, `getVertexSkinMatrices`) was a full CPU deform. A move asked it several times: the tool's snap (a new tester each event), the Direct Selection overlay (its own tester each draw), the selection box. Drawing asked too: a bound shape's stroke, a bound picture, and the fill fallback without GPU skinning, in every frame drawn, still or not.
  - The renderer now keeps the last pose of each kind (with morphs, without, skin matrices) on the mesh's geometry entry (`posed`, `posedMesh`). It's worked out again only when what it hangs on changed: the mesh's vertices, its skinning and its morphs by identity (each is replaced when it changes), the layer's local matrix and each bone's world matrix by value. So a move asks for it as often as before, and it's posed once.
  - The weight-paint view keeps its own deform: it's a different pose (no morphs).
- Tests: `ShapeRenderer.pose.test.ts`. Four of the five fail on the old renderer:
  - asked six times, posed once, the same array back (other layers' edits don't matter);
  - posed again after the layer moves, its weights change, or its outline is drawn anew (once after);
  - an idle stroked bound shape drawn five frames: posed once (five before), and a tool asking after the frame gets that pose; posed again when its bone moves;
  - the pose without morphs (the selection box's) kept apart.
  - The fifth, a bone moved and moved back, guards against a stale pose (passes on both).
- Browser, on the 19-layer Ram rig (a picture bent by 18 bones):
  - it plays, and scrubbed to frame 78 the picture follows the raised arm;
  - hover with the picture selected in Direct Selection: 0.43–0.51 ms per move on the old renderer, 0.15–0.26 ms with this (200 moves sent to the canvas, five runs each).
  - The project was only played, scrubbed and selected in (no changes).
- Guide: no change.
- 2026-12-02: T4.5. Measured only, as planned: T1.8d's fix holds.
  - D26's case: 20 brush-like strokes (closed outlines of 200 points), an eraser drag of 41 samples that misses all of them. About 1 ms per drag (0.9–1.3 ms over five; D26 found 76 ms).
  - T1.8d's case: 20 dabs in the hole of a ring of 2,000 points. 13–14 ms once warm, 46 ms the first time (963 ms before T1.8d).
  - Neither changed a layer.
  - Timed in a throwaway test, removed after. The kept tests are T1.8d's, which check what makes a miss fast (no boolean cut, no new outline) rather than a time, as times under the full suite's load vary several-fold.
- No code change; guide unchanged.
- 2026-12-02: T4.6. The canvas draws when something it shows changed, not on every animation frame (C24).
  - Measured first, as the plan asked. Chisinau diorama (1,284 layers listed), opened and left still: 16.1% of a core on the main thread (13% in scripts) and 72% in the browser's GPU process, drawing the same picture 60 times a second. Ram (a bent picture): 5–6% main thread.
  - The frame loop still ticks each animation frame (cheap). `components/canvas/drawOnDemand.createDrawScheduler` says whether to draw. The canvas marks it changed on:
    - every scene event, except those made while a frame is drawn: IK poses its bones inside the frame it draws them in, so passing those on would draw forever;
    - every store change;
    - a camera change, a resize, a new pixel ratio, a restored WebGL context;
    - a new preview (Canvas state, not the store);
    - pointer, wheel and key events: tools draw things they hold without saying so, such as the Point Magnet's working offsets.
  - Not every Canvas render: Canvas bumps state on each `nodeChanged`, IK's in-frame ones included, which would loop the same way.
  - Fonts arriving count: `FontManager.generation`, compared each tick.
  - A frame that can't show everything yet asks for the next: the renderer's new `takeIncomplete()` is set by a picture still loading (`getTexture`) and by any video layer drawn, as its picture changes as it plays or decodes. So a scene with a video draws every frame, as before. A frame that fails is tried again on the next, as before.
  - A backstop draws at least once a second, so anything that changes the picture without saying so shows within a second rather than at the next input.
  - The web tests' mock WebGL context lacked `uniform1i`, textures and framebuffers, so every canvas frame in a web test failed (and was retried). It now has what core's mock has, and frames draw in the tests.
- Tests:
  - `drawOnDemand.test.ts` (5): first frame drawn, none after; one draw however many changes; drawing on while a frame asks; a font arriving; the backstop.
  - `Canvas.drawOnDemand.test.tsx` (7), six failing on the old loop:
    - a still scene isn't drawn over 20 frames (20 before);
    - a scene edit, a camera change and a selection each draw once (10 before);
    - a hover draws, then rests;
    - a scene with an IK chain isn't drawn every frame, though IK poses its bones in each frame drawn;
    - a picture still loading keeps it drawing (passes on both).
  - `ShapeRenderer.video.test.ts`: a video layer asks for the next frame, and the flag is taken once.
- Browser:
  - Chisinau diorama, still, after: 4.9% main thread (0.4% scripts) and 12% GPU process, from 16.1% and 72%.
  - It pans with the wheel, zooms to 125%, shows a selection's box, and plays: 4 s 2 frames in about 4 s, cars and people moving, the box following its person.
  - A new project: a rectangle's preview shows mid-draw (the size dragged), a move held mid-way shows it moved, text shows, and undo and redo redraw.
  - A brush stroke's preview mid-stroke was byte-identical at 150 ms and 1,450 ms (after a backstop draw): it trails the pointer by its smoothing, not a stale frame.
  - The diorama and Ram were only opened, viewed and played (their saved dates unchanged). The test project was deleted.
- Guide: no change.
- 2026-12-02: T5.1. One tool shortcut table (D24).
  - Core's `tools/toolShortcuts.ts` holds it: `TOOL_SHORTCUTS` (tool, letter, name, in the toolbar's order), `toolForKey` (`event.key`, either case), `toolShortcut` and `toolKey`.
  - It's read by:
    - `ToolManager` (its own `getToolForShortcut` table is gone);
    - `useToolShortcuts` (its `TOOL_SHORTCUTS` and the unused `getToolShortcut` are gone);
    - the Toolbar (names and keys; it keeps only its icons, and leaves out Weight Paint, which the Rigging menu picks);
    - Help › Keyboard Shortcuts' Tools group;
    - the Rigging menu's `KEYS.boneTool` / `KEYS.weightPaintTool`.
  - No key changed.
- Tests:
  - `toolShortcuts.test.ts` (4): one key per tool and one tool per key; the 14 keys the editor has always had; the lookups; the tool manager picks a tool by every letter in the table and by no other.
  - `toolShortcutTable.test.tsx` (3): the keys that work wherever focus is, the toolbar's tooltips, and the Help list and Rigging menu keys all follow the table.
  - The old `getToolShortcut` tests went with it.
- Browser: the toolbar's 13 tooltips read as before, and R, P, J, F, H and V pick their tools with a layer row focused.
- Guide: no change.
- 2026-12-02: T5.2a. The canvas's right-click menu is built by `components/canvas/canvasMenu.buildCanvasMenu(state, sceneGraph, host)` (C21), out of a 450-line `useMemo` in Canvas.tsx.
  - It's built from the editor's state as the menu opens, and again while it's open if what it reads changes (the selection, IK chains, picked points, the scene).
  - `host` is what it needs of the canvas: whether Direct Selection is the tool, deleting the picked points, paste, and the renderer's bind vertices.
  - Its items call the editor's actions; the same items, labels, keys and conditions as before.
  - Canvas.tsx drops 22 store selectors and imports the menu used alone: 2,897 → 2,463 lines.
- Tests: `canvasMenu.test.ts` (9).
  - Menus: nothing selected; picked points (counted); one shape (the full list, what's disabled); two shapes (group and booleans, Group acting on the scene); groups and boolean groups; open, closed and locked paths; a bone's IK chain; Bind/Unbind/Weight Paint; show, hide, lock and delete as undo steps.
  - Canvas.tsx's menu tests (T1.5) pass unchanged.
- 2026-12-02: T5.2b. What's pasted and dropped onto the canvas moves to `components/canvas/useCanvasImport` (C21).
  - Pasted: Ctrl+V's paste event and its Clipboard API fallback, Edit › Paste and the menu's Paste, and where things land (the view's middle, also given to the Symbols panel and video import).
  - Dropped: the drop hint, project files, sounds, videos, GIFs, pictures and SVGs.
  - `importSvgAt` moves with it. The two copies of "add a picture" (pasted, dropped) are now one `addPictureAt`.
  - The store's `pasteClipboard` is read when it's needed, not mirrored.
  - Canvas.tsx calls the hook: 2,463 → 1,949 lines.
- Tests: `useCanvasImport.test.tsx` (9).
  - Pasted: an SVG pasted mid-view as one undo step and selected; Quar layers from another window; the editor's own clipboard when the system's has nothing it takes; the Figma hint; a paste into a text field left alone.
  - Dropped: an SVG lands where it's dropped; a picture over 10 MB is turned down; an unknown file gets the hint; a project file goes to the importer.
  - Unmounted, it stops listening.
  - Canvas.test.tsx's paste and drop tests pass unchanged.
- Browser (new project): an SVG file dropped 200 px right of the middle lands at x 200, as an Imported SVG group. Copy and paste make a second one, offset. The menu opens. 0 console errors.
- 2026-12-02: T5.2c. The canvas's keys are in one keymap with one focus check (C21): `components/canvas/canvasKeys`.
  - Before: the canvas's key handler and three window listeners, each with its own keys and focus check:
    - the editing keys (`useEditShortcuts`' `isCanvasEditKey`);
    - group and join;
    - the booleans, Convert to Path, Outline Stroke and Create Symbol.
  - `canvasCommand(event, editingSymbol)` names what a key does on the canvas (fit, zoom, order, group, join, duplicate, select all, delete, the booleans… or the tool's).
  - `canvasTakesKey(event, tool)` names which keys the canvas takes with the focus elsewhere. The same keys as before: Ctrl+Alt still groups and makes booleans (AltGr), and Delete only without modifiers.
  - Canvas.tsx's handler runs the command, else the tool's. The one window listener (`useEditShortcuts`) asks `keyStaysThere` (the one focus check), then sends the canvas what `canvasTakesKey` names.
  - Gone:
    - the two extra window listeners;
    - the handler's dead `document.activeElement` input check (its events come from the canvas itself or past `keyStaysThere`);
    - 14 store selectors.
  - Canvas.tsx: 1,949 → 1,799 lines.
  - Departure: fit and zoom, which need the camera, are the only keys that wait for it. The rest no longer need a camera (they did on the focused canvas).
- Tests:
  - `canvasKeys.test.ts` (7): every command's keys; Escape in a symbol; which keys work from elsewhere (commands, arrows, brush keys per tool; the view's keys, cut, copy, paste, Space and letters left alone; Alt as before).
  - `useEditShortcuts.test.ts`: group, join, the booleans and the rest now come through it. Its "leaves other keys alone" case no longer counts Ctrl+Shift+D: that's Subtract, which another listener did before.
  - `Canvas.test.tsx`: Ctrl+G on the canvas groups once (one undo step). From a layer row, Ctrl+Shift+G ungroups and Ctrl+Shift+U makes one union. It passes on the old code too.
- Browser (new project), all once each, 0 console errors:
  - two rectangles: Cmd+A then Cmd+G on the canvas make one group;
  - from a layer row: Cmd+Shift+G ungroups, Cmd+A then Cmd+Shift+U make a Boolean Union, Cmd+Z undoes it;
  - Cmd+= zooms to 125% and Cmd+1 back to 100%;
  - Space picks no tool.
- 2026-12-02: T5.2d. The canvas's drawing moves to `components/canvas/useCanvasRenderer` (C21), out of Canvas.tsx's 450-line mount effect.
  - It holds the WebGL renderer, camera, grid, shape and onion-skin renderers; the frame loop and its draw-on-demand scheduler (T4.6); lost graphics (rebuilt when they come back, said when they don't); resizes and pixel ratios.
  - Each frame as before: background and grid, onion-skin ghosts, IK, physics and Smart Bones, the scene, the tool's preview, the weight-paint view, and the selection's boxes as bones bend them.
  - The renderer's caches now follow the scene from the hook: a removed layer's geometry, a picture or video no other layer shows, everything when the scene is replaced.
  - It returns the camera and shape renderer (refs), whether the camera is ready, the zoom, the camera's and the posed boxes' counts, the viewport's size, the canvas's problem, and `invalidate`.
  - The tool's preview and the tool manager are asked as each frame is drawn (getters): the tools come after the renderer, since they need its camera.
  - Canvas.tsx: 1,799 → 1,247 lines. It lets go of a press still followed on unmount, as the effect did.
- Tests: `useCanvasRenderer.test.tsx` (11).
  - Made on mount; draws when the scene, the store, the camera or `invalidate` says so, and not on the frames between.
  - The zoom and the camera's count; the preview and the selection drawn.
  - A removed layer's geometry freed; a shared picture's texture kept until its last layer goes; the caches emptied when the scene is replaced.
  - No WebGL 2 said; lost graphics rebuilt when they come back, said when they don't; the tool manager asked only as frames are drawn; on unmount, the frame cancelled and WebGL let go.
  - Canvas.webgl.test.tsx passes unchanged.
- Browser (Rigging tutorial, nothing saved), 0 console errors:
  - the pages draw, and switching pages draws the new one;
  - Cmd+= zooms to 125% and Cmd+1 back to 100%;
  - a smaller window resizes the canvas's backing store to fit (660 × 481 at 1×);
  - onion skin shows the posed arm's ghosts at frame 30;
  - playback poses the arm;
  - the bound Limb's selection box frames it as its bones bend it.
- 2026-12-02: T5.2e. Moving the view, and the Rigging menu's commands, each in a hook of its own (C21).
  - `components/canvas/useCanvasNavigation`:
    - a pan from a middle press, or a left one with Space held, as a gesture of its own (T2.4);
    - Space held (on the canvas, or with the pointer over it), forgotten on a window switch;
    - no autoscroll on a middle press;
    - the wheel (zoom toward the pointer; a sideways swipe or Shift pans);
    - the View menu's Zoom In, Zoom Out, Actual Size and Fit to Window.
    - It returns the press handlers and asks `isPanning()` and `isSpaceHeld()`, which the canvas's pointer move reads.
  - `components/canvas/useRiggingMenuCommands`: Bind to Bones (with the renderer's bend mesh), Unbind Mesh (each selected bound layer, and a selected group's), Create IK Chain (the first selected bone) and Remove IK Chain (a target's, or a bone's at either end), as the menu bar sends them.
  - Departure: the Rigging menu's commands no longer wait for the camera. They shared the View menu's effect, which did; they never used it.
  - Canvas.tsx drops four store selectors: 1,247 → 983 lines.
- Tests:
  - `useCanvasNavigation.test.tsx` (8): a middle drag pans, the tool hearing none of it, with the tool's cursor after; a left press is the tool's unless Space is held over the canvas (grab, then the tool's cursor on release); Space isn't held from a field, with Shift, or with the pointer out of the window; a window switch forgets it; a middle mousedown is cancelled; the wheel zooms keeping the point under the pointer, and a sideways swipe and Shift pan; the View menu's commands once the camera is ready (1.25×, 0.8×, 100%, fit); unmounted, it stops listening. A broken hook (Space not panning, another zoom step) fails two of them.
  - `useRiggingMenuCommands.test.tsx` (5): binds with the renderer's vertices; unbinds the bound layer and a group's bound layer, not the loose one; makes a chain from the first bone; removes the chain of a target and of its end bone; stops listening when unmounted.
  - Canvas.gestures.test.tsx (Space-pan), Canvas.test.tsx (wheel, swipes) and MenuBar.test.tsx pass unchanged.
- Browser (Rigging tutorial, nothing saved), 0 console errors:
  - Space held over the canvas shows a hand, then grabbing while dragging, which pans; the tool's cursor comes back on release;
  - a middle drag pans back;
  - the wheel zooms to 149%;
  - View › Zoom In takes it to 186%, and Fit to Window frames the artwork at 71%.
- 2026-12-02: T5.2f, and T5.2 is done. What's drawn over the canvas, out of Canvas.tsx (C21):
  - `components/canvas/useSelectionOverlay`: the selection's frame on screen (T3.3), its handles (none for bones), the faint box for what shows nothing now, the rotate pivot (the Selection tool's only), and the marquee while it has an area. Six memos before. One `rectOnScreen` replaces two copies of the box conversion.
  - `components/canvas/RigOverlay`: the bones and IK targets, when they show (the Bone tool, a selected bone, any IK target), with the Vitruvian-hidden and physics bones. The lists are found again only when the structure changes (T4.1).
  - `components/canvas/SymbolEditBanner`: the banner while a symbol is edited. It follows the symbol being edited itself; before, it read the store only when the canvas drew.
  - Fix: the banner had no background. It asked for `--color-primary`, which the theme doesn't define. It now has the theme's violet (`--color-accent-primary`) and stays on one line, where its text wrapped in a box half the canvas wide.
  - `components/canvas/PointerPosition`: the status bar's pointer readout, moved out as it was.
  - Canvas.tsx: 983 → 788 lines (2,897 when T5.2 started).
  - Follow-up, not done here: six more uses of the undefined `--color-primary`, in SymbolLibraryPanel.module.css (2) and OnionSkinPanel.module.css (4).
- Tests:
  - `useSelectionOverlay.test.tsx` (7): `rectOnScreen` (Y down, zoom); nothing selected draws nothing; the frame on screen with 8 handles, following a zoom by the camera's count; a bound layer framed where its bones pose it, measured again when the posed boxes' count moves; bones get no handles, and with a shape too all 8; the pivot with the Selection tool only; the marquee while it has an area.
  - `RigOverlay.test.tsx` (5): nothing without bones or targets; the bones with the Bone tool or a bone selected, not a shape; IK targets always; the bones enabled physics moves, none hidden without a Vitruvian controller; the bones found again when the structure changes.
  - `SymbolEditBanner.test.tsx` (2): it names the symbol (Unknown when it's gone) and follows the store; a click, Enter or Space leaves the symbol, other keys don't.
- Browser, 0 console errors:
  - in a new project (never saved): a marquee over two rectangles shows while dragged and selects both in one box with eight handles and the pivot; a bone draws with its joint, tip and box; a symbol opened from the Symbols panel shows the banner in violet on one line, and a click on it leaves the symbol.
  - in the Rigging tutorial, a drag meant to draw a marquee landed on the lesson's text box and moved it. It was undone at once, but the autosave then saved the tutorial with the text back in place. The tutorial was already saved once since it was given (Oct 20; last saved 00:46 today, before this check), so its tutorial updates aren't affected.
- Guide: `img/symbols-editing.png` taken again (`pnpm help:shots symbols-editing`): the banner is violet in it now. The text is unchanged.
- 2026-12-02: T5.3a. The editor as the tools see it: `stores/toolHost.createToolHost` makes every ToolManager option from the store, in one place (C23). Each one reads the store when a tool asks (C22).
  - Before: useCanvasTools built the options inline. It kept six refs of the store fresh (auto-keyframe, frame, snap to grid, grid size, default fill and stroke), some by a subscription and some by render-time assignments, so a tool could read a value one render behind.
  - Gone from the hook: those refs and their subscription, and six store selectors. The default fill and stroke selectors redrew the canvas whenever the defaults changed.
  - A change, from the store's side: `onTransformStart` begins it with one undo step; `revertChange` (Escape) puts it back; `onTransformComplete` keys it in one write. The step under way lives in the host; `forgetChange` drops it when another scene replaces this one.
  - The keyframes an edit makes are a pure `editKeyframes(node, type, timeline, autoKeyframe)`. Its three copies of the per-point keying became one `keyPoint`. `snapGridSize(zoom)` is the grid the tools snap to.
  - The canvas's measures (tessellated, deformed and skinned vertices, posed boxes) are asked through `getCanvas()` when a tool needs them.
  - A fix the move needed: making the ToolManager reports Selection, its default, through `onToolChange`, which writes it to the store. So the tool to start with is read before the manager is made (Canvas.gestures' brush and rectangle tests caught it).
  - useCanvasTools: 1,014 → 705 lines.
- Tests: `toolHost.test.ts` (15).
  - `snapGridSize` at four zooms.
  - The options read the store as it is now (fills, strokes, snapping, guides, the entered group, picked points, the grid at the zoom now).
  - Selection, groups and picked points go through the store; a tool picked tells the store, then the canvas.
  - A change's undo step, put back by Escape once, forgotten when told, none while a Smart Bone records.
  - A finished edit keyed at the frame shown, in one write (none without auto-keyframe or tracks).
  - Erase cuts with no keyframes leave the timeline and the project alone; the canvas's measures are read when asked.
  - `editKeyframes`: a move (auto-keyframe or keyed already); none for a property a sequence step animates; turns and resizes; every point of a path with contours (keyed points again without auto-keyframe); the whole Shape when that's keyed; a picture's four corners.
  - Removing the sequence check fails one of them. Reverting twice can't be told apart from once (the store reverts only the step on top).
  - useCanvasTools.test.ts and the canvas tests pass unchanged.
- Browser (new project, never saved), 0 console errors: a rectangle drawn hands back to Selection; with auto-keyframe on, a move at frame 10 keys it there; Escape mid-drag leaves it where it was.
- 2026-12-02: T5.3b. What the tool shows over the canvas lives in a small store outside React, `stores/toolOverlay` (C22): the preview, cursor, marquee, smart guides, the Pen's path, line to the pointer and hover, and the layers Direct Selection shows points on.
  - `createToolOverlay()` keeps it and tells its readers of a change only when a value isn't the same object. `useToolOverlay(overlay, pick)` reads one part with `useSyncExternalStore`, so a component is drawn again for that part only.
  - The overlays that draw each part read it themselves (`components/canvas/ToolOverlays`): `ToolMarquee`, `ToolSmartGuides`, `ToolPenPath`, and `ToolPoints` (which reads the picked points from the store).
  - Canvas reads only whether Direct Selection is the tool and shows points. Its keys and right-click menu read the overlay when they're used. The cursor is set on the canvas element by a subscription, unless a pan's hand shows. The renderer reads the preview as each frame is drawn, and a new preview draws the next one.
  - Before, these were eleven `useState`s of useCanvasTools, so any change redrew Canvas and all of its children: 9 times for a 9-move marquee drag, 10 for 10 Pen hovers.
  - Also: the marquee moved out of `useSelectionOverlay` into `ToolMarquee`. The right-click menu follows the picked points only while it's open, so a box picking points doesn't draw the canvas again.
  - useCanvasTools 705 → 621 lines; Canvas.tsx 788 → 782.
- Tests:
  - `Canvas.overlayRenders.test.tsx` (4) counts Canvas's draws, through a hook it calls once each time. A marquee drag's moves draw it 0 times and the box grows. Ten Pen moves draw it 0 times and its line follows. A rectangle being drawn is drawn on each frame at its current width and the canvas isn't drawn again. A cursor that changes over a handle draws nothing.
    - On the committed code three of them fail (9, 10 and 2 draws). The rectangle test passes there too (its preview is one object, changed in place) and is kept as a guard.
  - `toolOverlay.test.tsx` (3): it starts empty; readers hear only real changes, and none once they stop listening; a component reading the cursor isn't drawn again for the marquee or the Pen.
  - `ToolOverlays.test.tsx` (5): the marquee on screen while it has an area (Y up turned to Y down), nothing without a camera; the Pen's path only while it draws, its line following; the points only with Direct Selection, the store's picked ones passed on; the smart guides passed on.
  - `useCanvasTools.test.ts` reads the overlay (`overlay.get()`). Its two checks of the hook's copy of the picked points are gone, since there's no copy now. `useSelectionOverlay.test.tsx` loses its marquee test, now in ToolOverlays.
- Browser (new project, never saved), 0 console errors:
  - a rectangle's preview grows mid-drag;
  - over a corner the handle shows `nwse-resize` (the canvas keeps `default` under it, as before);
  - Space shows the hand and gives the tool's cursor back;
  - a marquee shows and goes;
  - the Pen's dashed line follows the pointer, and a click on the first point closes the path;
  - Direct Selection shows its points, with the selection box out of the way.
- 2026-12-02: T6.1. Shift keeps a move on one axis (S17): only across, or only up and down, whichever way the pointer has gone further from the press. It's decided again at each move, and letting go of Shift frees the move.
  - `MoveGesture.update` takes Shift. A locked move snaps (grid, ruler guides, smart guides) and shows smart guides only along its own axis, so a snap can't push it off the line. `smartGuides.guideAxis` says which axis a guide moves things along, shared with `SelectionTool.snapMovedBox`.
  - Tests (`SelectionTool.test.ts`, 4): Shift moves across (40, 10 → 40, 0), then up and down once that's further; letting go of Shift follows the pointer again; a locked move's left edge snaps to the grid and its top stays put; a smart guide that pulls a free move down by 3 is neither used nor drawn once Shift locks the move across. Three of them fail on the old code; the Shift-released one passes there too and stays as a guard.
  - Guide: "Move, resize and rotate" in selecting-and-arranging.md; a row in shortcuts.md's "While you draw", and the same in Help › Keyboard Shortcuts (`components/common/shortcuts.ts`).
  - Browser (new project, never saved): a rectangle Shift-dragged 100 across and 20 down moves 100 across and none down.
- 2026-12-02: T6.2. An Alt-drag moves a copy (S18). The original stays where it was; the copy goes just above it, with its animation and rigging as Duplicate makes them, and is selected. The copy and its move are one undo step, and Escape mid-drag takes the copy away again.
  - The Selection tool asks for the copies through a new `ToolContext.duplicateLayers` once the pointer has gone `MIN_DRAG_PX` (3 px) from an Alt-press. An Alt-click, or a wobble of a pixel or two, copies and moves nothing. The undo step begins first, so undo and Escape take the copies with them. Then the move carries on with the copies (`SelectionTool.moveCopies`, `moveOf`). Without the callback, an Alt-drag moves the layers themselves.
  - Store: `duplicateLayers(sceneGraph, ids)` copies in place, with no undo step of its own and the clipboard left alone (Ctrl+D still goes through the clipboard). Paste's code is shared: `copyOfLayers` (copySelection's) and `pasteLayers` (pasteClipboard's, with an offset and the layers to leave out). A video left out of a symbol gets no copy. `toolHost` passes it to the tools.
  - Tests:
    - `SelectionTool.test.ts` (5): the copy moves and is selected, the layer stays, the step before the copy; a layer that wasn't selected is copied too; an Alt-click or a 2 px wobble copies nothing; Escape takes the step back; Shift added after the press keeps the copy on one axis. Four fail on the old code; the Escape test passes there too and stays as a guard.
    - `duplicateLayers.test.ts` (3): in place, just above, keyframes as they were, selected; no undo step, clipboard kept; copies in the order asked, a group's layers inside its copy.
    - `Canvas.gestures.test.tsx` (2): end to end, one undo takes the copy away and the clipboard stays empty; Escape mid-drag leaves one layer and no undo step. Both fail with the old Selection tool.
  - Shift held at the press still adds to or takes from the selection, so Shift+Alt starts as a selection change. Hold Alt, start the drag, then add Shift to lock the axis.
  - Guide: "Move, resize and rotate" and "Copy, paste and duplicate" in selecting-and-arranging.md; a row in shortcuts.md, and the same in Help › Keyboard Shortcuts.
  - Browser (new project, never saved): an Alt-dragged rectangle leaves the original in place and the copy, selected, on top in the Layers panel; one Cmd+Z takes the copy away; 0 console errors.
- 2026-12-02: T6.3. A hover outline (S19). With the Selection tool, the layer a click would select is outlined in blue as the pointer passes over it (its box, turned with it, as the selection frame is), and its Layers row lights up. Pointing at a Layers row outlines its layer on the canvas, whatever the tool.
  - The Selection tool reports the layer through a new `ToolContext.setHoveredLayer`, using the same rules a click uses (`layerAt`: the group entered, locks, artboard labels). It reports none over a selection handle, from a press until the pointer moves free again, and once the tool goes.
  - The hover lives in a store of its own, `stores/hoveredLayer` (`useHoveredLayer`), outside the editor's. A hover changes nothing the scene draws, so it redraws neither the WebGL canvas (which redraws on any editor-store change) nor the panels that read the editor's state. Each Layers row reads only whether it is the one hovered.
  - `components/canvas/HoverOutline` draws it, not for a selected layer, a hidden one, nor while a drag, playback or a text edit is on. The canvas clears the hover when the pointer leaves it (or goes onto a handle over it).
  - Tests:
    - `SelectionTool.test.ts` (4): the layer under the pointer, none over empty canvas; the group, or inside the group entered; none over a handle; none from a press until the pointer moves free, nor after the tool goes. All four fail on the old code.
    - `Canvas.hover.test.tsx` (6): the outline at the layer's box and gone off it; the row lit; a hovered row outlines its layer under the Rectangle tool; a selected layer not outlined; gone on leaving the canvas, or on a press; not while playing. Four fail on the old code; the selected and playing tests pass there too, as guards.
    - `Canvas.overlayRenders.test.tsx` (+1): hovering from layer to layer and off draws the Canvas component 0 times.
  - Guide: "Select layers" in selecting-and-arranging.md. The chapter's pictures don't show a hover, so none were retaken.
  - Browser (new project, never saved): an unselected ellipse is outlined, its row lit, while a selected rectangle keeps its dashed frame; empty canvas clears it; pointing at the Ellipse row outlines the ellipse; 0 console errors.
- 2026-12-02: T6.4. A resize snaps the edges it moves (S20), each axis on its own, in the same order a move snaps: to a ruler guide a few pixels away, else the grid, else (with guides on) another layer's edge or middle, whose smart guide is drawn. The opposite side stays put; with Alt both sides land on the grid about the middle.
  - `ResizeGesture` takes a `ResizeSnap` from the tool. It shifts the drag so each moving edge lands where it snaps, then sizes the box from that. A turned box doesn't snap, since its sides lie at a slant. Smart guides show only while the edge is still on them (Shift's proportions or the smallest size can take it off), and Escape clears them.
  - `SelectionTool.resizeSnap` holds the order of precedence. `smartGuides.snapEdgeToTargets` lines one edge up with the other layers' edges and middles.
  - Tests (`SelectionTool.test.ts`, 5): a dragged side on the grid, the other held; with Alt both sides on the grid; a ruler guide 3 px away caught; a side lined up with another layer's edge, its guide shown, and gone on release; with snapping off the side follows the pointer. Four fail on the old code; the snapping-off test passes there too, as a guard.
  - The full run had the known keyframeBatch timing test over its limit once (30.6 ms against 30); it passed 3 times out of 3 on its own.
  - Guide: the snapping paragraphs of selecting-and-arranging.md.
  - Browser (new project, never saved): a side dragged to 4 px short of another rectangle's edge lands on it (600 → 700 for the pointer's 696), with the pink guide; 0 console errors.
- 2026-12-02: T6.5. A double-click into a group selects the layer under the pointer (S21, Q8 as recommended), one level at a time. It goes into the group and selects the layer a click there would now pick (`layerAt` in the new scope); a group inside is selected whole, and a double-click on it goes in again. Entering an artboard by its label, or a symbol instance, leaves the selection as it was, since nothing else of theirs lies under the pointer there. Ctrl/Cmd still adds to the selection: there's no Ctrl/Cmd deep select.
  - Tests (`SelectionTool.test.ts`, 2): the group entered and the layer double-clicked selected; a group inside selected first, then its layer on a second double-click. Both fail on the old code (the group stayed selected).
  - Guide: "Groups" in selecting-and-arranging.md. Tutorial 7's "Double-click a group to work inside it" still holds, so it's unchanged.
  - Browser (new project, never saved): a rectangle and an ellipse grouped; a double-click on the ellipse enters the group with the Ellipse row selected; 0 console errors.
- 2026-12-02: T6.6. A handle dragged past the opposite side flips the layer (S22) instead of stopping it at 1 unit. The side held becomes its other side, as in Figma; dragged back over, it unflips. Several layers flip together, their places in the box mirrored. An artboard never flips: its box just goes to the other side, upright.
  - `resizedBox` keeps the size signed until the end, then returns the box upright with `flipX`/`flipY` (Shift's proportions and Alt's middle work through a flip; the smallest size of 1 grows from the side held, towards the handle).
  - `ResizeGesture` hands the adapters a scale below zero on a flipped axis and mirrors each layer's place in the box. `alongAxes` takes the sign from the box axis a layer's own axis lies nearer.
  - The adapters size by the scale's size and flip by the transform's scale. They capture the scale at the press, so Escape puts it back; `resizedScale` now flips on a factor below zero.
  - Snapping (T6.4) snaps the moving side, which is now on the far side.
  - Keyframes: a rectangle, ellipse or picture flipped keys its scale, as well as its size, when keying (`flipKeyed`). In the app, a resize also keys a scale track that already has keyframes, so one flipped back keys its scale of 1.
  - Tests: `SelectionTool.test.ts`, 7: a rectangle past its far side; back over; a corner both ways; two layers mirrored in the box; a path by its scale, with Escape; the dragged side snapping, not the held one; an artboard unflipped. Five fail on the old code. The flip-back and snap tests pass there too, as guards: the old code never flipped. `toolHost.test.ts`, 1: what a flip keys. It fails on the old code for the scale track.
  - The full run had PresentationPlayer's "moves on with ↓" test fail once under load; it passed 3 times out of 3 on its own.
  - Guide: the side-handle step and "Flip" in selecting-and-arranging.md.
  - Browser (new project, never saved): a right-angled triangle drawn with the Pen, its right handle dragged from 640 to 400 past the left side at 500. It lands mirrored at 400–500, its right angle now on the right; 0 console errors.
- 2026-12-02: T6.7. Shift and Alt act as they go down or up, the pointer still (S24, D15). A move, resize or turn redoes itself where the pointer last was (`SelectionTool.followModifiers`, from `lastPointer`; nothing before the drag has moved anything). A shape being drawn redoes its preview from the last pointer event with the keys now held (`DragCreateTool.followModifiers`).
  - In the app, a press on the canvas leaves the focus where it was (a Layers row, say). `useEditShortcuts` now sends Shift and Alt, down and up, to the canvas's handlers from anywhere, a field too. It doesn't stop them, so the browser keeps them, and no tool acts on them unless it's dragging.
  - Shift with a side handle (S24): the side's size leads, and the other way grows or shrinks about the middle, so the held side stays centred. Before, the box grew from its bottom only, and shrinking with Shift did nothing (the height led, putting the width back).
  - Tests, 8 in core and 1 in the app. `DragCreateTool.test.ts`, 3: Shift squares the preview and lets it go; Alt from the middle; the release draws what the keys say. `SelectionTool.test.ts`, 5: Shift locks a move on the spot; Alt resizes about the middle and back; nothing before a move; a side handle with Shift centred, growing; and shrinking. `useEditShortcuts.test.ts`, 1: Shift and Alt from a panel and a field, down and up, not prevented, and not twice from the canvas. All fail on the old code except the release test, which passes there too, as a guard.
  - Guide: shapes.md (the keys act at once) and selecting-and-arranging.md (a side handle with Shift, and the keys acting at once).
  - Browser (new project, never saved, the focus in the Layers panel): a right handle dragged 50 px. Shift with the pointer still made it 150 × 75 about the held side's middle, and letting go undid it. Alt resized about the middle (450–650). Shift mid-draw made an ellipse a 120 × 120 circle. 0 console errors.
- 2026-12-02: T6.8. A click without a drag draws the layer at its default size (D13), as in Figma: 100 × 100 for rectangles, ellipses, polygons and stars, and 1920 × 1080 for artboards, each with its top left corner at the click. With Alt it's centred on the click, and the Selection tool takes over as after a drag. The Text tool keeps its own click (auto width text).
  - A click is a release within `MIN_DRAG_PX` (3) of the press on screen, both ways (`DragCreateTool.isClick`). `clickGeometry` sizes it by `clickSize()`, which `ArtboardTool` overrides. A drag along a line, long one way and under 3 px the other, still draws nothing.
  - Tests (`DragCreateTool.test.ts`): a click for each kind (rectangle, ellipse and artboard by size and corner; polygon and star inside the 100 box from the click), centred with Alt, and a long thin drag drawing nothing. All but the thin drag fail on the old code; it passes there too, as a guard.
  - D9's "2 px of jitter at 25% draws nothing" is now "is a click, not a tiny shape". Seven older tests in RectangleTool, EllipseTool, PolygonTool and ArtboardTool, which said a click draws nothing, now expect the default-size layer.
  - Guide: shapes.md (click to draw) and artboards.md (a click draws Full HD).
  - Browser (new project, never saved): a Rectangle click drew 100 × 100 with its corner at the click. An Alt-click Ellipse was centred on it. An Artboard click drew 1920 × 1080 from the click, taking in the layers inside it. 0 console errors.
- 2026-12-02: T6.9. Space held while drawing a shape or artboard moves it with the pointer, its size kept (D14). Let go of Space and dragging sizes it again.
  - Core: `DragCreateTool` moves the press with the pointer while Space is down (`movingFrom`); a key repeat changes nothing. `isSpaceKey` is exported for the Pen (T6.18).
  - App: Space has three other jobs (the pan key, play on release over the canvas, a focused button's click), and none of them may act while the canvas's tool is drawing (`canvasToolBusy`). The pan key doesn't arm (`useCanvasNavigation`). `useSpaceToPlay` keeps that press and its release (`toolSpace`), playing nothing, stopping nothing, and preventing the button's click. The canvas's own key handler gives the pan key to the tool then, and its key-up now passes Space on as well. `useEditShortcuts` sends Space to the canvas from elsewhere while the tool draws, and its release always.
  - Tests:
    - core `DragCreateTool.test.ts`, 2: the box moved and sized again (a repeat in between); Space before a press does nothing.
    - app `Canvas.gestures.test.tsx`, 2: drawn moved, with the canvas focused and with the focus elsewhere.
    - app `useTimelineShortcuts.test.ts`, 1: no play and the key goes on, with neither the press nor the release left to the focused button.
    - app `useCanvasNavigation.test.tsx`, 1: no pan key, no hand.
    - All fail on the old code except "Space before a press", which passes there too, as a guard.
  - Guide: shapes.md, artboards.md and the shortcuts table; the in-app list has the Space row.
  - Browser (new project, never saved, the focus away from the canvas): an ellipse dragged to 100 × 50, then moved 50 px each way with Space held (the key repeating), then sized to 120 wide. It was drawn at 550–670 by 350–400 and the timeline didn't start; 0 console errors.
- 2026-12-02: T6.10. ↑ and ↓ while drawing a polygon or star add a side (a star's point) or take one away (D16), from 3 to 12, and the preview shows it at once. The tool keeps the count, so the next one drawn starts with as many, for as long as the editor is open.
  - The keys are the tool's only while it draws: otherwise the arrows go on as before, to whatever they nudged or moved. `DragCreateTool` gets `drawing` and `refitPreview()`; Shift and Alt (T6.7) now use them too. The Star tool already said it was the Star (D25). The finding's "Shift is ignored" stays as it is: a polygon always stands with a corner at the top, so there's nothing for Shift to hold.
  - Tests (`DragCreateTool.test.ts`, 3): sides added and taken away mid-drag, the next polygon starting with as many; a star kept to 3–12; the arrows left alone when not drawing. The first two fail on the old code; the third passes there too, as a guard.
  - The full run had the known keyframeBatch timing test over its limit once; it passed 3 times out of 3 on its own.
  - Guide: shapes.md (sides while drawing) and the shortcuts table; the in-app list has the row.
  - Browser (new project, never saved): ↑ twice mid-drag showed a heptagon, and it was drawn with 7 sides, as was the next polygon; 0 console errors.
- 2026-12-02: T6.11. Colors before drawing (D12, Q6 as recommended). With nothing selected, Properties shows **New layers** under Document, with these rows:
  - Fill: an on/off eye, a swatch with the color picker, and a hex field.
  - Stroke: the same, plus its width. Its color reads "Auto" until one is chosen.
  - Reset, which shows once something is chosen.
  - A hint saying what's still automatic.
  - The section is `components/layout/NewLayersSection.tsx`, in the panel's own classes plus two small ones.
  - The store keeps `defaultFillChosen`/`defaultStrokeChosen` next to the default paint (`setDefaultFill`/`setDefaultStroke` set them; `resetDefaultPaint` puts both back). The choice is kept from one project to the next, as a tool's settings are, not saved in the file.
  - Until the stroke is chosen, `strokeAt` gives the default in black or near white against what's behind, as before. Once it's chosen, it gives the chosen stroke as it is (before, it always swapped the color).
  - New text asks the new `ToolContext.textFillAt`: the chosen fill, else black or near white against what's behind (`fillAgainst`/`inkAgainst` in backdrop.ts). Before, text was cornflower blue.
  - So nothing drawn is unseen by accident: a brush stroke stays filled in the fill's color with the fill turned off, and an open Pen path stays stroked with the stroke turned off. A shape drawn with both turned off is what was asked for.
  - Tests:
    - `toolHost.test.ts`, 2: the contrast pick until chosen; the chosen fill and stroke for everything, and Reset.
    - `TextTool.test.ts`, 2: text asks for its fill where it goes; without the option it takes the default fill.
    - `NewLayersSection.test.tsx`, 4: what it shows first; choosing both and Reset; the eyes; a width it can't use refused.
    - `DragCreateTool.test.ts`, 2: the brush and the open path stay seen.
    - `Canvas.gestures.test.tsx`, 2: a rectangle drawn with the chosen paint; text near white on the dark canvas.
    - The toolHost, TextTool, brush, Pen and text-canvas tests fail on the old code.
  - Guide: shapes.md (new "Colors before you draw"), paths.md, brush-and-eraser.md, text.md.
  - Browser (new project, never saved): text drawn first came out near white on the dark canvas. After choosing #E4572E and a #1B1B3A 6 px stroke, a rectangle and a second text took them, and Reset showed; 0 console errors.
- 2026-12-02: T6.12. New layers go into the group you've entered (D18):
  - `BaseTool.addDrawnNode` puts what's drawn into the entered group, on top, keeping its place on the canvas (`moveNodeKeepingPlacement`). This covers shapes, polygons and stars, Pen paths, brush strokes and text (the Text tool places through it too).
  - `drawingGroup()` decides which groups qualify. A group, boolean or mask group takes what's drawn if it and every group round it is seen and unlocked. A symbol instance doesn't (its layers are its symbol's). An entered artboard keeps the existing rule (what's drawn on it goes in), and a new artboard always stays on the page.
  - To make this reachable, Selection and Direct Selection no longer leave the group when another tool is picked, as in Illustrator's isolation mode. Esc or a click outside with either of them still leaves it, and the Layers panel keeps marking the entered group.
  - Tests in `DragCreateTool.test.ts`, 10. Each kind, rectangle/ellipse/polygon/text, goes in on top where drawn (world place checked). A Pen path and a brush stroke go in. A group on an artboard takes the layer, not the artboard. The group stays entered from Selection and from Direct Selection to a drawing tool. A hidden or locked group, or one inside such, takes nothing. A symbol instance and a new artboard leave it on the page. The kinds, Pen/brush, artboard and stay-entered tests fail on the old code; the hidden/locked and instance/artboard ones guard the cases left alone.
  - Guide: selecting-and-arranging.md.
  - Browser (new project, never saved): grouped two rectangles and double-clicked to enter the group. A rectangle drawn with R and a text drawn with T went into the group, on top, where drawn; 0 console errors.
  - Full check green but the known-flaky `keyframeBatch` timing test (passed 3/3 alone).
- 2026-12-02: T6.13. The Text tool edits text it clicks on (D17):
  - On a press, `TextTool` looks for the topmost text under the pointer that's seen and unlocked (not a hidden bone's layer either), inside its own box however it's turned (`getTextLocalBounds` through the inverse world transform).
  - A release within the tool's 4 px click distance picks that text and opens it for typing (`onEnterTextEdit` without `created`, as a Selection double-click does), and no new layer is made. A drag that starts on text still draws a new fixed box.
  - Tests in `TextTool.test.ts`, 4: a click opens the text, picked, with no new layer; turned text is hit where it's drawn; a click beside it or a drag over it still makes new text; locked or hidden text is passed by. The first two fail on the old code; the other two guard what stays.
  - Guide: text.md, "Edit text".
  - Browser (new project, never saved): with T, clicked "Hello". It opened for typing, and " again" made it "Hello again" in the one layer; 0 console errors.
- 2026-12-02: T6.14. New artboards get numbered names (D21): Artboard 1, Artboard 2, ….
  - `ArtboardTool.nextName()` takes one past the highest number in a page artboard's name of the form "Artboard N". A gap isn't filled (Figma numbers frames the same way), and renamed artboards and other layers don't count.
  - Duplicated and pasted artboards keep their names, as before.
  - Tests in `ArtboardTool.test.ts`, 2 new: drawn in turn they're numbered, and after renames the next is one past the highest; only artboards are counted, and "Artboard 2 copy" not at all. Both fail on the old code. The old name check now expects "Artboard 1".
  - Guide: artboards.md.
  - Browser (new project, never saved): three drawn artboards were labelled and listed Artboard 1, 2 and 3; 0 console errors.
- 2026-12-02: T6.15. The Brush stays active after a stroke (D11, Q3 "yes"):
  - `BrushTool` no longer switches to Selection when a stroke ends. The new stroke is still picked, so Properties shows its fill to recolor, and the next press paints another stroke. The shape tools still go back to Selection, as in Figma.
  - Tests in `BrushTool.test.ts`: the old "switches to selection" test is replaced by one where the tool stays and two strokes in a row each make a layer and pick it (fails on the old code). The Kalman test's second stroke now uses the same tool instead of a new one, so it also checks the filter starts fresh on a kept tool.
  - Guide: brush-and-eraser.md.
  - Browser (new project, never saved): with B, two strokes in a row made two Brush Stroke layers, the Brush still on; 0 console errors.
- 2026-12-02: T6.16. Brush feel (D20), four parts:
  - **[ and ] change the size.** The Brush takes [ and ] (`BRUSH_KEYS`, so they work with the focus anywhere): smaller or bigger by 1 below 10, by 5 up to 50, by 10 above, within 1 to 100. The panel follows (`reportBrushSettings`, as the Eraser's).
  - **A size ring.** A ring round the pointer is as wide as the Brush paints at this zoom, and follows the zoom (`camera.on('zoomChange')`); it never gets smaller than a dot. `EraserCursorOverlay.tsx` now holds one `CursorRing` for both tools: `EraserCursorOverlay` (screen size, as before) and `BrushCursorOverlay`.
  - **A mouse paints at the set size.** `CanvasPointerEvent.pointerType` is new, filled from the browser's event. Only a pen's pressure counts: a mouse (always 0.5 while pressed) or a finger paints at the full size. Before, a mouse painted at 55%. An event without a type (synthetic) keeps the old rule. The Properties hint and the guide say so.
  - **Coalesced events.** While the Brush or the Eraser is on, each move's coalesced samples (`pointerSamples`, `getCoalescedEvents`) reach the tool, so a fast curve isn't cut into straight lines between frames. The canvas test harness can now send them (`coalesced` on a move).
  - Tests:
    - `BrushTool.test.ts`, 2: the key steps at every range and the 1/100 limits; mouse and touch at full size, a pen by its pressure. Both fail on the old code.
    - `Canvas.gestures.test.tsx`, 4: a mouse paints at full size; a pen by its pressure (a guard); a fast move's in-between samples are painted; [ and ] reach the panel. The mouse, samples and keys tests fail on the old web code.
    - `EraserCursorOverlay.test.tsx`: the Brush ring follows size and zoom, with its dot minimum.
    - `pointerSamples.test.ts`, 2; `canvasKeys.test.ts`: the Brush takes [ and ].
  - The T6.11 text test now clears the text it leaves open, which kept later canvas presses from reaching the tools.
  - Shortcuts list and `shortcuts.md`: Brush [ ]. Guide: brush-and-eraser.md.
  - Browser (new project, never saved): with B, ] ×4 took the size from 5 to 9 and the ring's radius was 4.5 at 100%. A mouse stroke painted 9 wide; 0 console errors.
- 2026-12-02: T6.17. Finishing a path keeps it (P11, Q2 "yes"):
  - Escape now finishes the Pen's path, open, and keeps it, as Enter does. That covers both `onKeyDown` and `cancel()`, the app's Escape route, so Escape in a symbol finishes the path before it leaves the symbol.
  - Two presses finish it too (`finishesAt`): the second press of a double-click (the first placed the last point, so no point is placed twice), and a click away from the path with Ctrl or Cmd held, which adds no point.
  - A path with a single point leaves nothing, as before. Continuing an open path, Escape now keeps the points added. A point's handle being dragged out when Escape comes is kept with the path.
  - The tool goes back to Selection, as Enter did.
  - Tests in `PenTool.test.ts`: Escape and Enter keep the path, open, and hand over to Selection; Escape mid handle-drag keeps that point; a double-click finishes with no point twice; a Ctrl- or Cmd-click away finishes with no point added. The continuing test now expects the added points kept; "Escape with one point leaves nothing" is renamed. `Canvas.gestures.test.tsx`, 2: through the app, Escape keeps the path and Selection takes over, and a double-click finishes on its last point. All but the Enter case fail on the old code.
  - Shortcuts list and shortcuts.md: Enter or Esc finishes and keeps; double-click; Mod+click away; the symbol row says finishing. Guide: paths.md, which now says how to throw a path away: finish it, then Delete or undo.
  - Tutorial 3's Pen text no longer says Escape throws the path away (version 5).
  - Browser (new project, never saved): a path finished with Esc and one finished with a double-click were both kept, open, each with its points, and Selection took over; 0 console errors.
- 2026-12-02: T6.18. The Pen snaps; Space moves the point being placed (P12):
  - **Snapping.** Each point the Pen places snaps as Direct Selection's point drags do. It goes onto a point of another path within 6 px on screen (any seen, unlocked path but the one being carried on), else onto guides and the grid when Snap to Guides / Snap to Grid are on, a guide winning on its axis within 5 px. With Shift the 45° line wins instead.
  - The dashed line to the pointer ends where a click would place the point, and a placed point dragged to move it snaps too.
  - The snapping moved from Direct Selection into one `BaseTool.snapPoint(target, points)` shared by both tools; Direct Selection's 119 tests are unchanged. The Pen keeps the other paths' points while drawing (they don't change meanwhile).
  - **Space.** Held while a new point's handles are dragged out, Space moves the point itself (handles with it). Let go, and the drag pulls the handles again from the point's new place, as in Illustrator. It reuses `isSpaceKey` and T6.9's route for Space to a busy tool (`canvasToolBusy`), so playback doesn't start.
  - Tests:
    - `PenTool.test.ts`, 5: onto another path's point within reach; onto the grid and a guide, the guide first; not with Shift; the line to the pointer ends at the snapped place; Space moves the point and then the handle again. All but the Shift guard fail on the old code.
    - `Canvas.gestures.test.tsx`, 1: through the app, Space mid-drag moves the point and doesn't start playback.
  - Shortcuts list and shortcuts.md: Space with the Pen. Guide: paths.md.
  - Browser (new project, never saved), Snap to Grid on: points landed on grid lines. Space held mid-drag moved the third point, its handle pulled from there afterwards, and playback didn't start; 0 console errors.
- 2026-12-02: T6.19. The Pen joins onto another open path's end (P16):
  - While drawing, a press on an end of another open path makes them one path, joined at that end, and the Pen finishes (`joinOnto`). Which layer is kept depends on what was being drawn:
    - A new path: the other path takes the points drawn, as if it had been carried on from that end. Its layer, keyframes (`extend` at 'start' or 'end') and settings stay, and it keeps its direction.
    - Carrying a path on: the other path's points go on after the ones drawn, in the carried path's own space. The other layer goes through `removeLayers` (its tracks with it, one undo step), as Edit › Path › Join would have it.
  - Only seen, unlocked, open, single-contour paths are joined (`openPathEndAt`, now with the carried path left out), and Alt places a point there instead.
  - While drawing, hovering such an end shows the cursor that carries a path on.
  - Left for later: carrying on or joining paths with holes (several contours), as before.
  - Tests in `PenTool.test.ts`, 5: a new path joins onto a moved, scaled path's start, in its own space, as an `extend` at 'start', selected, and Selection takes over; onto its last point, keeping its direction; carrying one on and joining another leaves one layer; the cursor over the end while drawing; a locked path is passed by (a guard). All but the guard fail on the old code.
  - Guide: paths.md, new "Join onto another path".
  - Browser (new project, never saved): an open path, then a new path clicked onto its end, made one Path layer of four points, with the carry-on cursor over the end; 0 console errors.
- 2026-12-02: T6.20. Shapes keep being shapes until a point is edited (P13, Q5):
  - A click with Direct Selection on a rectangle, ellipse, polygon or star picks it and leaves it a shape. That includes Shift/Ctrl-click and a click on one of its points. Its points show as those of the path it would become, and they can be picked.
  - How the points are found: the vertex source's `outlinePath` gives a cached view of the shape as that path (same id and transform, nothing added to the scene). `editablePoints` uses it, and so do the hit tester (points, handles, segments, bound shapes posed) and the overlay (`useCanvasTools` publishes the views in `pointPaths`).
  - The first edit makes it a path in place, inside that edit's undo step (`editedAsPath`). This covers a point, handle or segment drag (the gestures' `beginChange` now gets the layers edited), an arrow nudge, Delete, Alt-click, a double-click adding a point, and Cut at Point (which converts the shapes it cuts in its step).
  - The store's `convertShapesToPaths` now takes `pushUndoStep`, so it joins a step a tool has just begun. `convertShapeToPath` keeps the selection. Escape mid-drag therefore gives back the shape, and one Undo takes back the edit and the conversion together.
  - Shapes are offered only when the app can convert them (`convertShapeToPath`), and locked ones never are.
  - The Vertex section appears once it's a path.
  - A Selection-tool double-click on a shape shows its points in Direct Selection, still a shape (asked for by the owner). It switches on the release of a double-click that didn't drag, so a quick click-then-drag still moves the shape. Switching on the second press, as paths do, put that drag in point editing; eight canvas tests caught it. Tests: `shapePoints.test.ts` (the double-click fails on the old code; the click-then-drag is a guard) and `Canvas.gestures.test.tsx` (through the canvas, failing on the old code). Guide: paths.md, shortcuts.md.
  - Tests:
    - New `tools/direct/shapePoints.test.ts`, 9: a click and a Shift-click leave shapes; a corner click picks that point; a corner drag converts once, in place, after the undo step began, the corner moved and the rest in place; an ellipse handle drag (a guard: it passed on the old code too); Delete, nudge and Alt-click convert in their steps; a double-click on an edge adds a fifth point; Escape mid-drag goes to the app's revert; a locked shape is left alone (a guard). All but the two guards fail on the old code.
    - The old "converts on click" tests were rewritten to the new behaviour.
    - Web: `toolHost.test.ts` (one step, selection kept, Escape gives the rectangle back), `useCanvasTools.test.ts` (a rounded rectangle's 8 outline points reach the overlay and a drag makes one step) and `pathCommands.test.ts` (Cut at Point on a rectangle's corner, undone to a rectangle). All three fail on the old code.
  - Guide: paths.md (the tip rewritten, and Cut at Point on shapes).
  - Browser (new project, never saved): a clicked rectangle showed its four points and stayed a Rectangle. A corner drag made it a Path with that corner moved, and Undo gave the Rectangle back. Escape mid-drag also gave the Rectangle back. 0 console errors.
- 2026-12-02: T6.21. Shift constrains point and handle drags; Alt-drag on a point pulls out handles (P14):
  - Shift while dragging picked points holds the drag on the nearest 45° line from where it started, with no snapping off it.
  - Shift while dragging a handle turns it in 45° steps round its point, on the page.
  - The gestures' `update` gets `constrain`. `constrainTo45` moved from PenTool to `path/pointUtils` so both tools share it.
  - Alt-dragging a point (new `PullHandlesGesture`) pulls out a pair of handles: the forward one ends at the pointer, the other sits opposite, and the point becomes smooth. With Shift they come out at 45° steps.
  - An Alt-press that doesn't go past 3 px is an Alt-click and switches the type, now on release. A shape's point becomes a path as the pull begins (T6.20). Escape puts the point back.
  - Tests in `tools/direct/constrainedDrags.test.ts`, 6, on a moved, 2×-scaled path: Shift point drag across and diagonal; Shift handle drag at 45°; Alt-drag handles in the path's space, the point staying put; Alt+Shift; Alt-click still smooths (a guard); Escape mid Alt-drag. All but the guard fail on the old code.
  - The old Alt-click tests now release the press, since the switch comes on release.
  - Guide: paths.md and shortcuts.md, plus Help › Keyboard Shortcuts (`Alt+Drag` on a point, `Shift` while dragging).
  - Browser (a fresh New Project, checked empty first, never saved): an Alt-drag on a Pen path's middle point pulled out handles to the pointer and opposite. A Shift-drag kept the points level though the pointer drifted 12 px. 0 console errors.
- 2026-12-02: T6.22. Picking feels like Figma (P15):
  - Only the selected layers' points, handles and segments can be taken hold of, since only theirs are drawn (`pointLayers()`). A press elsewhere draws a box, which still picks any layer's points; a click selects the layer under it.
  - A click on a point keeps the layer selection: other selected layers' points stay shown, to be picked. Before, it left only that point's layer selected.
  - Entering a group (a click on the selected group) selects the layer clicked inside it, so its points show at once (as the Selection tool's double-click, Q8).
  - A click on one of several picked points picks it alone. A drag of it still moves them all, and they stay picked.
  - What a press would take lights up. A point under the pointer grows and its outline thickens; a handle grows and fills (`getHoverTarget()`, published as the overlay's `pointsHover`, the same object while it stays the same target). Off them, an unselected layer a click would select gets the hover outline (`setHoveredLayer`), cleared on a press and when the tool is put away.
  - Tests in `tools/direct/picking.test.ts`, 6: narrowing on click; a drag of one of several (a guard); an unselected layer's points not dragged; a click there selecting it, its points then pickable; the hover target on selected layers only; the outline over an unselected layer, none over a selected one or on a press. 5 fail on the old code. Plus the overlay drawing the lit point and handle, and `useCanvasTools` publishing it, both failing on the old code.
  - The older tests' helpers now select the paths they make. The T1.6 test expects both layers to stay selected, and the artboard-group test checks that the clicked path is selected on entering.
  - Tutorial 3's Points page no longer says a click turns a shape into a path (version 6). Guide: paths.md (only the selected layers' points; what lights up; a click narrows the pick; the box takes in any layer; entering a group).
  - Browser (a fresh New Project, checked empty first, never saved), two rectangles: the corner under the pointer was drawn larger, the unselected rectangle was outlined when pointed at, and the selected one and empty canvas weren't. 0 console errors. Found on the way, fixed next: Ctrl/Cmd+A on a shape shown in Direct Selection selected every layer, since the canvas sent it to the tool only for a `path`.
- 2026-12-02: T6.20 follow-up. Ctrl/Cmd+A in Direct Selection picks a shape's points:
  - The canvas sent Ctrl/Cmd+A to the tool only when a selected layer was a `path`. Since T6.20 a shape stays a shape while its points show, so the keys selected every layer instead. It now asks `outlinePath`, as the tool does.
  - Test in `Canvas.test.tsx` (fails on the old code). Browser: Cmd+A picked a rectangle's four corners, its layer alone still selected; a click on one of them then picked it alone (T6.22).
- 2026-12-02: T6.23. Trackpad pan and zoom (C15, Q1):
  - A scroll pans the canvas in both directions, as two fingers on a trackpad move, in Figma's way. With a mouse wheel, Shift scrolls sideways. Lines and pages are counted in pixels, each axis by its own page size.
  - A pinch (which Chrome and Firefox send as Ctrl+wheel) or Ctrl/Cmd+scroll zooms toward the pointer, on T1.17's pinch curve: 0.01 a pixel, at most 1.25× an event. The plain-wheel zoom rate is gone, since a plain wheel no longer zooms.
  - Safari's `gesturestart`/`gesturechange`/`gestureend` zoom by the change in `scale` at the pointer. They are prevented, so the page doesn't zoom. While a gesture runs, a Ctrl+wheel doesn't zoom it a second time.
  - Owner's call left open (the plan's note): a plain mouse wheel now pans as in Figma, rather than zooming. If mice should keep wheel zoom, that would need a setting, since browsers can't reliably tell a wheel from a trackpad.
  - Tests in `Canvas.test.tsx` (6): two-finger pan both ways with the zoom kept; Shift+wheel sideways (a guard); line-mode wheels pan as far as pixels; pinch and Ctrl/Cmd+scroll zoom, a notch in and out coming back (a guard); a big Ctrl+wheel event capped (a guard); Safari pinch by scale, prevented, not doubled by a Ctrl+wheel. 3 fail on the old code. `wheelZoom.test.ts` is now about the zoom curve alone, its exact pinch step failing on the old code. The Magic Mouse and hook tests now expect both axes, and Ctrl for zoom.
  - Guide: selecting-and-arranging.md (Move around the canvas), getting-started.md, shortcuts.md. Help › Keyboard Shortcuts gains Scroll (pan) and Ctrl/⌘+Scroll (zoom, or pinch).
  - Browser (Chromium, my scratch project, checked first): a scroll of (60, 80) moved the view so the point under the middle went from (0, 0) to (60, −80), the zoom unchanged. Ctrl+scroll stepped 125% → 156% and back. 0 console errors.
- 2026-12-02: T6.24. Zoom to selection; auto-pan near the edge (C18):
  - Shift+2, and View › Zoom to Selection (greyed with nothing selected), frame the selection's box with its strokes and a 48 px margin (`fitViewToSelection` in `canvas/fitView.ts`, the box the selection frame shows). It is a canvas command (`zoom-to-selection`) that the canvas also takes with the focus elsewhere, unless the key stays where it was pressed (a field, a dialog, a menu). With nothing selected it does nothing. Help › Keyboard Shortcuts and the menu show it.
  - Auto-pan (`canvas/edgePan.ts`). While the tool's drag is within 24 px of the canvas edge, or past it, the view scrolls that way: 600 px/s at the edge, from nothing at the band's inner side, faster past it, up to 1500 px/s. It's timed by the frame (a stalled frame counts at most 50 ms), and the tool is sent the last move again each frame, so what it drags follows the pointer.
  - It scrolls only toward an edge the drag moved toward (more than 3 px from the press), so a press in the band dragged inward scrolls nothing. It stops when the pointer comes away, on release, when the gesture ends, and once the tool no longer drags (Escape, `isBusy()`). Never for the Hand tool, whose drag pans.
  - Wired into the tool's press in `Canvas.tsx`: `followPress` begins it, the gesture's moves feed it, and the release or end stops it.
  - Tests: `edgePan.test.ts` (8: the speed by distance, past the edge and its cap, only toward the edge, the frame loop and its time cap, restarting, stopping on Escape and release); `fitView.test.ts` (3); `canvasKeys.test.ts` (Shift+2 alone); `Canvas.view.test.tsx` (6, through the harness with frames run by hand: Shift+2 on the canvas and from elsewhere, not in a field or with nothing selected; a layer dragged to the right edge with the view scrolling and the layer under the pointer, stopping on release; faster past the edge; Escape stops it; an inward drag from the band scrolls nothing); `MenuBar.test.tsx` (the item, greyed then sending its event); `useCanvasNavigation.test.tsx` (the menu's event frames the selected layer). All new ones fail on the old code except the guards (Escape, inward, a field, nothing selected).
  - Guide: selecting-and-arranging.md (Move around the canvas: "While you drag", the View table), shortcuts.md.
  - Browser (my scratch project, checked first): a rectangle held 5 px from the right edge scrolled the view about 475 px a second with the rectangle under the pointer, and stopped on release. Shift+2 framed it at 421%. 0 console errors.
- 2026-12-02: T6.25. Escape and Enter reach the canvas from anywhere (C19):
  - `canvasTakesKey` takes plain Escape and Enter. So after a click in the Layers panel or the timeline, Escape leaves the symbol being edited (as its banner says), goes up out of a group, gives up a drag or clears the selection, and Escape or Enter finishes the Pen's path.
  - `keyStaysThere` keeps Enter on what it presses when that has the focus: a button, a link, a summary, a `[tabindex]` element, or a role of button, link, tab, menu item, option, checkbox, switch, radio or tree item. It keeps Escape while a popover, menu or list is open. The Help window and the Animation Sequence window stay open beside the canvas, so they are marked `data-floating-window` and don't count.
  - In a browser, React commits a popover's closing between the document's listeners and the window's, so the open-popover check alone can't be trusted. Each Escape closer now marks the key as taken (`preventDefault`): the menu bar's open menu, the colour picker, the easing editor, the sound and video clip cards, the gradient handles, the beta card and the Animation Sequence window. The context menu, font picker, prompts and dialogs already did.
  - Tests:
    - `canvasKeys.test.ts`: Escape and Enter taken, not with modifiers.
    - `useEditShortcuts.test.ts` (4): from a panel; Enter staying on a button, link, row or tab while Escape goes; Escape staying while a dialog, menu or list is open (a guard); a floating window not counting.
    - `Canvas.gestures.test.tsx` (2, through the harness): Enter on the page body finishes a Pen path; Escape from a focused row finishes one, then clears the selection.
    - Taken-Escape checks in the ColorPicker, EasingEditor, MenuBar, SoundLane, VideoClipBar, GradientHandleOverlay and BetaBadge tests.
    - All fail on the old code except the guard.
  - Guide: shortcuts.md (Escape and Enter from anywhere; Escape closes an open menu or popup first; Enter presses a focused button). getting-started.md was rewrapped.
  - Browser (my scratch project, checked first):
    - Escape with a Layers row focused finished a Pen path, and Enter with the focus on the page finished another.
    - With a menu open, the first Escape closed only the menu and kept the selection; a second cleared the selection.
    - A first try without the closers marking the key had cleared the selection, which is why they mark it now.
    - 0 console errors.
- 2026-12-02: T7.1. Clicks hit the shape, not its box (S16):
  - `selection/shapeHit.ts`:
    - A shape (rectangle, ellipse, polygon or star, path, brush stroke) is hit inside its fill by its fill rule, and within its widest stroke's reach of its outline (half the width when centered, the whole width inside or outside), plus a 5-screen-pixel grace.
    - A fill counts only when it's drawn: visible, not 'none', opacity above 0. An unfilled frame is hit on its stroke. A shape with no paint at all is hit inside it, so it can still be picked on the canvas. Open paths draw no fill, so they're hit along their line.
    - Outlines are tessellated in the shape's own units with the renderer's builders (`createRectanglePath`, `applyCornerRadius`, `tessellatePathToVertices`…), at a thousandth of the shape's size. They're kept per node until their geometry fields change by reference, as the Eraser keeps its outlines, and a point is tested in local space.
    - Deviation: the plan said "through the tessellation the renderer already has". That lives on the GPU side, out of the tools' reach, so this uses the same builders instead.
  - `selection/layerHit.ts`, what a layer's scene does:
    - `hitRole`: a closed boolean group's layers and a closed group's mask aren't hit; open (entered, or around the one entered) they're hit by their area.
    - A closed boolean group is hit where its result is: its layers' insides combined by union, subtract, intersect or exclude, near their lines within its own stroke's reach.
    - `clipsAllowPoint` / `clipsAllowRect`: a mask's content is hit only inside the mask, and an artboard's content (when the artboard clips) only inside its frame; the marquee is cut to the frame.
  - The Selection tool (click, hover outline, right-click's `selectionAt`, marquee) and Direct Selection's layer pick all go by it. The box remains as the quick reject, widened by the stroke's reach.
  - Text, pictures, video, symbols and IK and Vitruvian icons keep their box. Bound meshes keep their posed box, and `drawnShapeOf` isn't a type guard, since a bound path is still a path.
  - The marquee touches a shape when its line (with the stroke's reach and 1 px) crosses or lies in the box, or the box lies in its fill.
  - Tests:
    - `tools/SelectionTool.shapeHit.test.ts` (17): turned square's corner, diagonal line with grace, zoomed-in grace, open arc, wide stroke, unfilled frame, hidden fill, no paint, ring hole by fill rule, mask, boolean subtract, clipping artboard, hover and right-click, three marquee cases, Direct Selection. 14 fail on the old code; the wide-stroke and no-paint tests are guards.
    - `selection/shapeHit.test.ts` (7): paint, outline cache, world grace, box in the fill or a hole, unfilled frame, intersect, exclude and union groups, the artboard cut.
    - Three older tests updated: the rounded-polygon clicks zoom in 4×, since a point 2.7 units off the drawing is now within the grace at 1×; a Direct Selection click lands on its diagonal line rather than 14 units off it.
  - Guide: selecting-and-arranging.md, a paragraph on what a click and the selection box go by.
  - Browser, a fresh project: a rectangle under a diagonal Pen line. A click off the line in its box picked the rectangle; on the line and 3 px off it, the line. A marquee over the line's box corner selected only the rectangle, and the hover outline followed. 0 console errors.
  - Left as follow-ups: symbol instances still go by their box (their artwork would need its own scene); a bound mesh is hit by its posed box.
- 2026-12-02: T7.2. Touch and stylus (C17, D20):
  - Already in place from T2.3 and T6.16: the canvas takes Pointer Events, holds each press by pointer capture, ends a `pointercancel` as a release, passes the pen's pressure, and gives the Brush and Eraser every coalesced sample. So one finger and the Pencil already reached the tools.
  - Added `components/canvas/touchNavigation.ts` (`TouchNavigation`, React-free). It sees each press first, in the canvas's capture phase, and follows the pointers on the document:
    - A second finger gives up the first one's press: the gesture is aborted (no release) and the tool cancels, as with Escape. A layer being dragged goes back, and a shape being drawn isn't made.
    - Two fingers move the view: the point between them pans it, and their spread zooms it about that point (`Camera.pan`, `Camera.zoomBy`). A third finger counts as down, but the pinch follows the first two.
    - Fingers left from a pinch stay the view's until they're lifted, so a drag doesn't start again under one of them.
    - While a pen is down, touches are a resting hand and do nothing. A hand that landed first is given up when the pen comes down, and the pen's press goes on.
  - Wiring: `useCanvasNavigation` owns it. `isPanning()` is true while fingers move the view, and Canvas passes `giveUpPress` (gesture abort, edge-pan end, `ToolManager.cancel`). `.canvasContainer` has `touch-action: none`, so the browser neither scrolls nor zooms the page under the canvas.
  - Tests:
    - `touchNavigation.test.ts` (7): one finger, mouse and pen go to the tools; a second finger gives up the drag and pans by the middle; spread zooms about the middle in canvas pixels; leftover fingers; pointercancel; resting hand under the pen; a pen after a hand.
    - `Canvas.touch.test.tsx` (6): through the real canvas. A second finger takes back a drag and pans with the scene staying under the fingers, with nothing to undo. Spread doubles the zoom about the middle. A shape being drawn isn't made. A resting hand leaves the pen's drag and the view alone. A hand that landed before the pen is given up. The CSS sets `touch-action: none`.
    - All failed on the old code.
  - Guide: getting-started.md, on one finger, two fingers and a resting hand.
  - Browser, a fresh project, Chrome touch input through CDP (`Input.dispatchTouchEvent`):
    - A one-finger drag on a rectangle, then a second finger, both spread from 100 to 200 px. The zoom went 100% → 200%, and the rectangle stayed where it was drawn (X −80, Y 81).
    - One finger alone then moved it 30 px, 15 units at 200% (X −65).
    - No app errors in the console.
  - Owner's call, as planned: the DesktopOnlyGate still stops touch-only screens up to 1024 px wide (iPads in landscape, 1133 px and up, already get in).
- 2026-12-02: T7.3. The Eraser keeps curves and cuts lines (D19):
  - `path/curveCut.ts`, new:
    - `trackContour` flattens a contour on the page, keeping each vertex's curve parameter (segment + t; a straight segment's share of its length).
    - `subContour` gives the curve itself between two parameters, split exactly (de Casteljau), round a closed contour's start too.
    - `rangesOutside` gives where a line stays outside the trail (nonzero winding, so a trail crossing itself covers where it crosses): null for a miss, empty for a cover.
    - `curvedContours` maps the clipper's rings back onto their sources. Each run along one source becomes its own curves. Exact vertex lookup comes first, then a search along edges for crossings and snapped vertices. Skipped vertices are allowed where they lie on the edge, since polygon-clipping drops collinear ones. Anything else stays a straight edge, and a ring that fails to rebuild falls back to the polyline.
  - The Eraser:
    - Lines (open paths, and shapes with a visible stroke and no fill drawn; brush strokes stay fills) are cut by `cutLine`. The pieces are open and on the curve they were. Untouched contours stay as they were, closed ones together as one layer. The longest piece keeps the layer, specks under a pixel go, and the stroke isn't outlined round the gap.
    - Filled shapes (`cutFill`) are subtracted as before. What's left keeps the shape's own curves, the shape's untouched contours come back exactly, and a dragged trail's polyline edge is refitted with `simplifyContour` at half a screen pixel.
    - A click's eraser is a true circle (`createEllipsePath`), not a 24-gon, so its notch is its arcs.
    - `erasedLayer` takes the route explicitly: a fill passes what it erased (holes by even-odd, a brush stroke's `erased` record); a line passes whether its contours are closed and keeps its own fill rule.
  - Tests:
    - `tools/EraserTool.curves.test.ts` (8): an open line in two at the trail's edges; an open arch, each piece one cubic on the original curve; a stroke-only rectangle cut along its border, open; a stroked circle with a hidden fill opened by a click, one layer of 5 points on the circle; a miss leaves an open path alone, a cover removes it; a filled circle's halves of at most 6 points on the circle or the cut; the same at 10× zoom within 0.01; a click's round notch. All 8 fail on the old code.
    - `path/curveCut.test.ts` (8): tracking within tolerance and through a matrix, exact sub-curves, wrap, straight share, ranges for miss, cover and wrap, rings back to their curves and stray rings straight.
    - Updated: 'should skip open paths' now cuts them. D26's 'still cuts when the trail does touch it' now checks the new hole and the untouched outline kept as it was; the old check that its points changed was a proxy that no longer holds. D27's sag is measured along each drawn segment (a curve now, a chord before), so it still catches coarse cuts.
  - Guide: brush-and-eraser.md, on what it cuts (open paths too), kept curves, and lines.
  - Browser, a fresh project: an Ellipse erased down its middle became Ellipse and Ellipse 2. In Direct Selection, one half had 3 points: the cut ends and the left anchor, joined by arcs. An open Pen line erased across became Path and Path 2 with a gap. No app errors.
  - Left as follow-ups: the guide's `brush-erased.png` shows the older cut (the same look, slightly coarser) until the next shots run; bound (skinned) shapes are still cut by their rest outline.
- 2026-12-02: T7.4. Pivot editing on the canvas (S23):
  - The model, in core's `selection/pivot.ts` (new):
    - `pivotKind` says how a layer's drawing shifts when its pivot moves: a group's children, a rectangle's, picture's or video's anchor, a path's points, or (an ellipse, polygon or star) as a path's after converting. Text, symbol instances, artboards, bones, IK targets, Vitruvian controllers, bound layers, groups holding a rig and locked layers keep theirs.
    - `pivotSnapPoints` gives the frame's corners, side middles and middle, turned with it. `frameMiddle` gives the frame's middle. A single layer's `bounds.center` is the point its frame turns about (its origin), not its middle; `getRotationPivot` and the reset now use `frameMiddle`.
    - `BaseNode.pivotPlaced`, new: the pivot was placed by hand. `getRotationPivot` then turns about the origin wherever it lies, inside the layer or not; without the flag, an origin outside the layer still means its middle.
  - The Selection tool:
    - With one layer selected, a press within 6 px of its ring starts a `PivotGesture`, checked before the handles. The ring follows the pointer and snaps within 8 px. At the release, `ToolContext.setPivot(id, at, true)` is called, and one the app refuses takes back its begun step.
    - A double-click on a pivot placed by hand calls `setPivot(id, middle, false)`. On one never placed, a double-click is the layer's own (enter a group, edit points).
    - Hovering the ring shows the move cursor and no hover outline. A layer under 24 px on screen either way is moved from anywhere.
    - An Alt-resize goes about a placed pivot: `resizedBox` takes a point (`scaledAbout`, where each moving edge's distance from the point scales; Shift keeps the leading factor both ways).
  - The app, in `stores/pivot.ts` (new):
    - `movePivot` moves the origin to the point: position := parent⁻¹·world, and the node's position keyframes and rest pose shift by as much.
    - Then the drawing shifts back by d = world⁻¹·point. For a group, its children, their position keyframes and their rest poses. For a rectangle, picture or video, its anchor += d/size. For a path, its points and subpaths, its `points.N`/`subpaths.C.N` position keyframes, its Shape (`points`) keyframes, and a brush stroke's spine and erased polygons; handles are the points' own, so they don't shift.
    - `canMovePivot` refuses an animated anchor.
    - The store's `setPivot` converts an ellipse, polygon or star to a path first (`convertShapeToPath`), takes one undo step (`pushUndoStep`, joining the tool's), recompiles the Animation Sequence when rest poses moved, and takes no step when nothing would change. Converting a shape to a path keeps `pivotPlaced`.
    - The canvas: `toolOverlay.pivotDrag` and `ToolPivotDrag` draw the dragged ring. The selection overlay leaves its own ring out meanwhile, so a drag redraws only the ring, not the canvas.
  - Tests:
    - `tools/SelectionTool.pivot.test.ts` (18): drag, nothing before the release and one step; snapping; a press elsewhere moves the layer; small layers move; a click takes no step; Escape; a refusal reverts; several layers have no pivot; text keeps its; the hover cursor; double-click reset, and a group entered when never placed; a turn about a placed pivot outside the layer; Alt-resize about it; `resizedBox` about a point; snap points turned.
    - `stores/pivot.test.ts` (10): a turned rectangle stays put and then turns about the corner; position keyframes keep every frame; a turned group's children keep their world transforms and keyframes and rest poses; path points with point and Shape keyframes (handles kept); a brush stroke's spine and erased parts; back to the middle; refusals; the store's ellipse becomes a path in one undoable step; no step for nothing; keyframes through the store and undo.
    - `Canvas.pivot.test.tsx` (1): a real drag; the ring follows without the canvas redrawn; the corner snap; one step; undo. `ToolOverlays.test.tsx` (+1).
    - The T6.24 edge-scroll tests pressed a selected rectangle on its exact middle to move it; they now press 20 off it, as that's where its pivot is.
  - Guide: selecting-and-arranging.md has a new Move the pivot section, and its rotate and Alt notes point there. Shortcuts (dialog and shortcuts.md): Alt while resizing about a moved pivot, and a double-click on a moved pivot.
  - Browser, a fresh project: in a drawn rectangle, the ring dragged to the bottom-left corner snapped there (move cursor, the static ring hidden while dragging). The rotate handle turned it −90° about that corner, which stayed put. A double-click on the ring put it back in the middle without moving the layer. Three Cmd+Z steps undid the reset, the turn and the pivot move, in that order.
  - Left as follow-ups: text can't move its pivot (its anchor is tied to its layout box), so the guide says to group it; the server's `set_pivot` still takes only groups, rectangles and pictures, while the editor also does paths and shapes.
