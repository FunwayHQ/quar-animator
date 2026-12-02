---
title: Paths and the Pen
order: 3
summary: Draw shapes of your own point by point with the Pen, reshape them with Direct Selection, and combine shapes into new ones.
---

A path is a line through points. Between two points it runs straight, or it
curves, pulled by the points' handles. Closed, it's a shape you can fill; open,
it's a line with a stroke. This chapter shows how to draw paths with the Pen,
reshape any path point by point, and cut, join and combine them.

## Draw with the Pen {#pen}

1. Press [[P]] for the Pen, or click it in the toolbar.
2. Click on the canvas to place a corner point, where the path turns sharply.
3. Click again for the next point. To curve the path through a point instead,
   press and drag: you pull out the point's two handles, and the path bends
   smoothly through it. A press that moves less than 3 pixels on screen is
   still a click, and places a corner, whatever the zoom.
4. Go on, a click or a drag for each point. A dashed line runs from the last
   point to the pointer, where the next part will go. Points snap as they're
   placed: onto a point of another path they come near, and onto the grid and
   the guides when **Snap to Grid** and **Snap to Guides** are on in the View
   menu. While you drag out a point's handles, hold [[Space]] to move the
   point itself; let go to carry on pulling the handles.
5. Finish the path:
   - To close it, click its first point, once it has two points or more. A
     closed path is filled.
   - To leave it open, press [[Enter]] or [[Esc]], or double-click to place
     its last point and finish there. A click away from the path with
     [[Mod]] held finishes it too. An open path has only its stroke.

The path is selected, and the editor is back on the Selection tool ([[V]]).

![A path being drawn with the Pen, its parts numbered](img/paths-pen.png 'Drawing with the Pen: two corners and a smooth point between them.')

1. **The first point.** Click it to close the path.
2. **A handle.** A smooth point has two, in line; the longer a handle, the
   further the curve leans its way.
3. **The line to the pointer**, showing where the next point goes.

While you draw:

- Hold [[Shift]] to put the next point at a multiple of 45° from the last
  one: straight across, straight up or down, or diagonal. While you drag out
  handles, [[Shift]] holds them at 45° steps.
- Hold [[Alt]] while you drag out handles to move only the one going forward.
  The point becomes a corner, so the path can leave it in a new direction.
- Drag a point you've placed to move it, or the round end of one of its
  handles to change the curve there; on a smooth point the other handle turns
  with it. What a press would take hold of lights up as you point at it.
- [[Alt]]-click a point of the path you're drawing to switch it between corner
  and smooth. A corner made smooth gets handles a third of the way to the
  points beside it. The first point switches too: with [[Alt]] the click
  doesn't close the path.
- Press [[Backspace]] or [[Delete]] to take away the last point. Undo
  ([[Mod+Z]]) does the same while you're drawing, so it never takes back the
  layer before the path.
- To throw a path away, finish it and press [[Delete]], or undo it
  ([[Mod+Z]]).

Choosing another tool finishes the path, open, too. A path needs two points:
finishing one with a single point leaves nothing.

A new path's stroke is 2 pixels wide, black or near white, whichever stands
out against what's behind it, and a closed path is filled cornflower blue, as
new shapes are, unless you've chosen
[colors for new layers](shapes.md#new-layers).

### Carry on an open path {#continue}

Point the Pen at either end of an open path: a small slash appears beside the
pointer. Click there and carry on drawing from that end, then press [[Enter]]
to finish, or click the path's other end to close it.

### Join onto another path {#join-pen}

While you draw, point at an end of another open path: the same slash appears.
Click it and the two become one path, joined at that end, and the Pen
finishes. If you started a new path, the other path takes its points and
keeps its layer, settings and animation. If you were carrying a path on, the
other path's points are added to it and its layer goes, as with
**Edit › Path › Join**. Locked paths, closed ones and paths with holes aren't
joined: the click places a point. Hold [[Alt]] to place a point there anyway.

### Add and take away points with the Pen {#pen-points}

Select a path, then choose the Pen and point at the path:

- On a segment, a **+** appears beside the pointer: click to add a point there.
  The curve keeps its shape.
- On a point, a **−** appears: click to take the point away. A path keeps at
  least two points. (At an open path's ends, a click carries the path on
  instead.)

On a shape bound to bones, the **+** and **−** appear where the bones bend it.

## Reshape a path with Direct Selection {#direct-selection}

The Selection tool moves whole layers; Direct Selection ([[A]]) moves their
points.

1. Press [[A]] for Direct Selection, and click a path: its points appear. (Or
   double-click a path or a shape with the Selection tool.)
2. Click a point to pick it. Its handles appear, and the **Vertex** section in
   the Properties panel shows its settings (see [The Vertex section](#vertex)).
3. Drag the point to move it.

Only the points you can see can be picked: those of the selected layers.
Click another layer to select it and show its points, or [[Shift]]-click it
to show them as well. As you point at something, what a press would take
hold of lights up: a point or a handle grows, and a layer that isn't
selected shows its outline.

Where points lie close together, a click takes the one nearest the pointer,
and the one on the layer on top when two are just as near. A point comes
before a handle over it, so a point whose handles are short on screen still
moves when you drag it.

![A path's top point picked with Direct Selection, its handles on the canvas and its Vertex settings in Properties, numbered](img/paths-direct-selection.png 'A smooth point picked, with its handles and its settings.')

1. **A picked point**, in violet. The other points are white.
2. **One of its handles.**
3. **Where the point is.**
4. **What type of point it is.**
5. **Where its handles are.**

With Direct Selection you can:

- **Pick several points.** [[Shift]]-click to add a point to the ones picked,
  or to take it away; [[Mod]]+click does the same. Drag across an empty part of
  the canvas to pick every point inside the box ([[Shift]] or [[Mod]] adds them
  to the ones picked), on any layer it takes in. [[Mod+A]] picks every point
  of the selected paths. With several picked, click one of them to pick it
  alone; drag it to move them all.
- **Move them.** Drag one of the picked points, and the others move with it.
  The point you drag snaps onto any other point it comes near, and onto the
  grid and the guides when **Snap to Grid** and **Snap to Guides** are on in the
  View menu. Hold [[Shift]] to keep the drag on a line at a multiple of 45°
  from where the point was: straight across, straight up or down, or
  diagonal. The arrow keys move picked points 1 pixel, or 10 with [[Shift]]
  (a grid square when snapping to the grid).
- **Curve a segment.** Drag a handle. On a smooth point the other handle turns
  with it; hold [[Alt]] to move one handle on its own, which makes the point a
  corner, and [[Shift]] to turn it in steps of 45°. Or drag a segment itself
  to bend it.
- **Pull out handles.** [[Alt]]-drag a point: a pair of handles comes out of
  it, the one going forward ending at the pointer and the other opposite, and
  the point becomes smooth. Add [[Shift]] to keep them at 45° steps.
- **Add a point.** Double-click a segment. The curve keeps its shape.
- **Switch a point** between corner and smooth: [[Alt]]-click it.
- **Delete points.** Press [[Delete]] or [[Backspace]]. A path left with fewer
  than two points is deleted.

Press [[Esc]] while you drag to put things back where they were. Otherwise,
[[Esc]] lets go of the picked points, and pressing it again goes back to the
Selection tool.

Right-click with points picked to cut the path there, join paths or delete the
points (see [Path commands](#path-commands)).

> [!TIP]
> Direct Selection works on rectangles, ellipses, polygons and stars too.
> Click one and its points show, and it stays the shape it is: you can pick
> its points, and its corner radius, sides and so on are kept. It becomes a
> path the first time you change its points: when you drag a point, a handle
> or a segment, move points with the arrow keys, delete a point, add one, or
> [[Alt]]-click one. It stays the same layer and keeps its animation, but
> it's a path from then on, and its corner radius and sides are gone. Press
> [[Esc]] during that first drag and you have the shape back. The
> **Vertex** section appears once it's a path.

To reshape a path inside a group, click the group to select it, then click it
again to go inside: the path you click is selected, and its points show. With no points picked,
[[Esc]] takes you back out.

Shapes on an [artboard](artboards.md) are reshaped the same way: click one and
its points show. Clicking the artboard's empty part picks nothing; its name
label selects the artboard.

## The Vertex section {#vertex}

With points picked, the Properties panel shows a **Vertex** section:

- **X** and **Y**: where the point is, in the path's own coordinates (they
  move, turn and scale with the layer). With several points picked, the fields
  show the first one's, and a value you type goes to all of them, which lines
  them up.
- **Type**: **Corner** (its handles move on their own), **Smooth** (they stay
  in line) or **Symmetric** (in line, and the same length).
- **Handle in** and **Handle out**: where the point's handles are, from the
  point, when one point is picked. On a smooth point, the other handle turns
  with the one you change.
- **R** rounds the picked points' corners. It's there when every picked point
  is a corner.

The diamonds beside **X**, **Y** and **R** are for animating the point (see
[The diamonds in Properties](keyframes.md#diamonds)). To morph the whole
outline from one shape into another, key the path's **Shape** row under
**Transform** instead: see [Shape tweening](shape-tweening.md#morph). Once the
Shape is keyed, every change you make in this section keys the Shape at the
playhead.

## Path commands {#path-commands}

The commands for whole paths are in the **Edit** menu, under **Path**. They
work on the selected paths, and most of them are in the canvas's right-click
menu too.

![The Path and Convert commands in the Edit menu](img/paths-edit-menu.png "The Edit menu's Path and Convert commands.")

- **Reverse Path** turns the path round: its last point becomes its first. It
  matters where the direction does: an animation that draws the path's stroke
  on, such as the [**Draw On** preset](presets-and-sequences.md#presets),
  starts from the other end.
- **Simplify Path** takes away points the path doesn't need, keeping its shape.
- **Close Path** joins the path's ends with a segment, and fills it if it had
  no fill. **Open Path**, in its place for a closed path, takes that segment
  away. An open path isn't filled: one without a stroke is given a stroke in
  its fill's color, so it stays in sight.
- **Join** ([[Mod+J]]) closes an open path, its ends becoming one point where
  they meet. With several open paths selected, it joins them end to end, the
  nearest ends first, into the one lowest in the Layers panel.
- **Cut at Point** cuts a path at the points picked with Direct Selection
  (not its ends), into open pieces. A shape's points can be cut too: it
  becomes a path as it's cut. The first piece stays the layer, and the
  others become layers just above it, with its animation. It's in the
  right-click menu too, as **Cut Path Here**, once points are picked.

Paths whose points are animated are left as they are by **Simplify Path**, by
**Cut at Point**, and by **Join** when it joins several paths, since they'd lose
that animation; a message says so. A path with holes can't be cut.

## Convert shapes, strokes and text {#convert}

Under **Convert** in the **Edit** menu:

- **Convert to Path** ([[Mod+Shift+P]]) turns the selected rectangles,
  ellipses, polygons and stars into paths, so you can reshape them point by
  point. Each stays the same layer, with its name and its animation. Text
  becomes a group with one path for each letter (see
  [Turn text into shapes](text.md#convert)).
- **Outline Stroke** ([[Mod+Shift+O]]) turns the shape's stroke into a filled
  shape of its own, just above it, and takes the stroke off the shape. Then you
  can reshape the outline, or fill it with a gradient, as you would any shape.

## Overlapping contours {#fill-rule}

A path can have several contours: the outline of a letter O and its hole, say.
Where they overlap, or where a path crosses itself, the **Fill rule** under a
path's fills decides what's filled:

- **Nonzero (overlaps filled)** fills overlaps, unless a contour runs the other
  way round, as a hole does.
- **Even-odd (overlaps make holes)** leaves every overlap empty.

## Combine shapes {#boolean}

Rectangles, ellipses, polygons, stars and paths can be combined into new
shapes, and so can the groups this makes.

1. Select two shapes or more (hold [[Shift]] and click them, or drag a box
   around them with the Selection tool: see
   [Select layers](selecting-and-arranging.md#select)).
2. Choose how to combine them, in the **Edit** menu under **Boolean**, in the
   right-click menu, or with the buttons under **Boolean Operations** in the
   Properties panel:
   - **Union** ([[Mod+Shift+U]]): one shape covering them all.
   - **Subtract** ([[Mod+Shift+D]]): the shapes above the lowest one are cut out
     of it.
   - **Intersect** ([[Mod+Shift+I]]): only where they overlap.
   - **Exclude** ([[Mod+Shift+X]]): everywhere they don't overlap.

![A circle cut out of a rectangle, and the Boolean Subtract group holding them in the Layers panel](img/paths-boolean.png 'A circle subtracted from a rectangle. The shapes are still there, inside the group.')

The result is a [group](selecting-and-arranging.md#groups), named after what
it does (1), with the shapes inside it. It takes the lowest shape's fill and
stroke, and you can change them as you would a shape's. The shapes inside stay
as they are: move or reshape one and the result follows.

With the group selected, the Properties panel's **Boolean Operation** section
(or **Change to…** in the canvas's right-click menu) changes how it combines
them. Its buttons, also in the Edit menu:

- **Flatten Boolean** makes the result one path, for good.
- **Release Boolean** takes the shapes out of the group, separate again.
