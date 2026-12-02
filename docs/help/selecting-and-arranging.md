---
title: Select and arrange
order: 7
summary: Select layers, move, resize and turn them, line them up, group them and keep the Layers panel in order.
---

Everything you draw is a layer. This chapter shows how to pick layers, move
and resize them by hand or by number, line them up, group them, change which
is in front, and copy them — within a project or into another one. It ends
with moving around the canvas.

## Select layers {#select}

Press [[V]] for the Selection tool (the arrow at the start of the toolbar).
As you point at a layer, a thin blue outline shows what a click there would
select, and that layer's row lights up in the Layers panel. Then:

- **Click a layer** on the canvas to select it. A click picks the layer in
  front. A click on a layer in a group selects the whole group (see
  [Groups](#groups)). An artboard is selected by its label (see
  [Artboards](artboards.md#select)).
- **[[Shift]]+click** another layer to add it to the selection, or to take it out
  again. [[Mod]]+click does the same.
- **Drag across an empty part of the canvas** to draw a box: every layer the
  box touches is selected. Hold [[Shift]] as you drag to add them to what's
  already selected.
- **Select everything** on the page: **Edit › Select All**, or [[Mod+A]].
- **Select nothing:** click an empty part of the canvas, or press [[Esc]].
- **Right-click a layer** for a menu of what you can do with it. A layer that
  isn't selected is selected first, so the menu acts on the layer you
  right-clicked; right-clicking one already selected keeps the whole
  selection, even where another layer lies over it (a bone over the shape
  bound to it, say).

A click goes by what's drawn, not by a layer's box. A shape is picked inside
its fill or on its stroke, and a few pixels off its edge still count, so a
thin line is easy to catch. The empty corners of a turned shape's box, the
inside of an arc or a frame with no fill, and a ring's hole all reach what's
below. Where a mask hides part of a layer, or an artboard that clips its
contents cuts it off, that part isn't picked either. A shape with no fill
and no stroke is picked anywhere inside it, so you can still find it. Text,
pictures and symbols are picked anywhere in their box. The selection box
goes by what's drawn too: it has to touch a shape's fill or stroke, not just
its box.

You can also select in the Layers panel: click a layer's row, [[Mod]]+click to
add or remove one, and [[Shift]]+click to select every row from the last one you
clicked to this one. Pointing at a row outlines its layer on the canvas, so you
can see which one it is before you click.

Hidden and locked layers can't be picked on the canvas, but you can still
select them in the Layers panel (see [The Layers panel](#layers)).

Double-click a path with the Selection tool to reshape its points (see
[Paths and the Pen](paths.md#direct-selection)), or text to edit its words
(see [Edit text](text.md#edit)).

## Move, resize and rotate {#transform}

To move layers, drag them. Dragging a layer that isn't selected selects it
and moves it in one go. Hold [[Shift]] as you drag to move them only across
or only up and down, whichever way you've dragged further. Hold [[Alt]] as
you start to drag to move a copy instead: the copy goes just above the
original, with its animation, and the original stays where it was. One
[[Mod+Z]] takes the copy away again.

A selection has eight square handles around it:

![A selected rectangle with its eight handles, numbered: a corner handle, a side handle, and the place just outside a corner; a small ring sits in its middle](img/selecting-and-arranging-handles.png 'Resize from a corner (1) or a side (2); rotate from just outside a corner (3). The ring in the middle is the point it turns about.')

1. **Drag a corner handle** to resize in both directions.
2. **Drag a side handle** to resize in one direction. Drag it on past the
   opposite side and the layer flips, mirrored, on the other side of it;
   drag back over to unflip it.
3. **Rotate:** point just outside a corner, until the pointer becomes a curved
   arrow, and drag around. A layer turns about its pivot: its middle, the
   joint a rigged part hangs from, or wherever you've moved it to (see
   [Move the pivot](#pivot)). Several layers turn together, about their
   middle. A small ring marks the pivot.

The box sits on what you see. A turned layer or group gets a box turned with
it, and so does a layer inside a turned group. A shape bound to bones gets
its box round it as the bones bend it: drag that box's handles, or the shape
itself. Several layers share one upright box. Resize it and each layer
stretches along its own length and width, so a bar standing on end gets
longer, not thicker, when you pull the top handle up.

While you drag a handle:

- Hold [[Shift]] to keep the proportions (when resizing), or to stop at every
  15° (when rotating): a layer lands on 0°, 15°, 30° and so on, and several
  layers turn in steps of 15°. With a side handle, the layer also grows or
  shrinks the other way, evenly about its middle, so the side you hold stays
  centred where it was.
- Hold [[Alt]] to resize around the middle, so the opposite side moves too.
  If you've moved the layer's pivot, it resizes around the pivot instead.

[[Shift]] and [[Alt]] act as soon as you press or let go of them, while you
move layers too, without moving the mouse.

Press [[Esc]] before you let go to put things back as they were.

## Move the pivot {#pivot}

The pivot is the point a layer turns about, the ring in the middle of a
selected layer. Move it to make a door swing on its hinge, a clock hand
turn about its end, or a planet circle a sun.

1. Select one layer.
2. Drag the ring to where the layer should turn. It snaps to the corners,
   the middles of the sides and the middle of the layer's box. You can drag
   it outside the layer, too.

![A rectangle turned a little, its pivot ring at its bottom-left corner](img/selecting-and-arranging-pivot.png 'The ring dragged to a corner (1): the rectangle then turns about that corner.')

The layer itself doesn't move. From then on, the rotate handle turns it
about the new pivot, and so does any rotation animation. [[Alt]] with a
handle resizes it about the pivot, and so does any scale animation. The
layer's position keyframes are kept, so it plays where it did. To put the
pivot back in the middle, double-click the ring. One [[Mod+Z]] undoes a
move of the pivot.

A few things to know:

- Press a little off the middle to drag the layer itself. A layer that is
  small on screen moves from anywhere, so zoom in to reach its pivot.
- An ellipse, polygon or star becomes a path when you move its pivot, as it
  does when you edit its points.
- Text, symbols, artboards, bones and layers bound to bones keep their
  pivot. So does a group that holds bones. To turn text about another point,
  put it in a group and move the group's pivot.
- A rectangle or picture whose anchor is animated keeps its pivot, too.

## Type exact values {#fields}

The **Transform** section of the Properties panel (scroll down past the
animation presets) holds the selected layer's **Position**, **Size** and
**Rotation**. A bone shows its **Length** in place of a size, and an
artboard has no **Rotation**: it stays upright.

![The Transform section of the Properties panel: Position, Size, Corner Radius and Rotation, with the X label, the aspect lock and the grid button numbered](img/selecting-and-arranging-transform.png 'Drag a field’s letter to change it (1). The lock (2) keeps width and height in proportion; the grid button (3) turns snapping to the grid on and off.')

- **Position** is where the layer is: for a shape, **X** and **Y** are its
  top-left corner, and for a group or a symbol instance the top-left corner of
  what it draws. Y counts upward, as the ruler along the left does: a bigger
  Y is higher on the canvas.
- **Size** is its width (**W**) and height (**H**).
- **Rotation** is in degrees. Positive values turn it anticlockwise.

To change a value:

- Click in the field and type. Clicking selects the whole-number part, so
  typing replaces it; press [[Right]] or type a point to go on to the
  decimals. The layer changes as you type.
- Press [[Up]] or [[Down]] to add or take away 1, or 10 with [[Shift]]. Turning
  the mouse wheel over the field you're in does the same.
- Drag the letter in front of a field (1) left or right to scrub the value.

The lock between W and H (2) is **Lock aspect ratio**: while it's closed,
changing the width changes the height in proportion, and the other way round.

The diamond beside each name adds a keyframe: that's for animating (see
[The diamonds in Properties](keyframes.md#diamonds)). With
[Auto-keyframe](keyframes.md#auto-keyframe) on, moving, resizing and turning a
layer set keyframes too.

## Line things up {#align}

![The canvas with its rulers, a guide dragged out of the left ruler, and a pink line showing that the moving rectangle's top lines up with the other's](img/selecting-and-arranging-guides.png 'The rulers (1), a guide (2), and a smart guide (3) while a rectangle is dragged.')

**Smart guides.** As you drag layers, pink lines (3) appear when an edge or
the middle of what you're dragging lines up with another layer's, and it
snaps into line. They also show when the gaps between layers are equal.

**Rulers** (1) run along the top and left of the canvas. **View › Show
Rulers** ([[Shift+R]]) hides and shows them.

**Guides** (2) are lines of your own to line things up against:

1. Drag from a ruler onto the canvas: from the top ruler for a horizontal
   guide, from the left one for a vertical guide.
2. Let go where you want it. Drag it again to move it.
3. To remove it, drag it back onto the ruler, or click it and press
   [[Delete]]. **View › Clear All Guides** removes them all.

Layers you move snap to the guides. **View › Show Guides** ([[Shift+G]]) hides
and shows them. **View › Snap to Guides** turns snapping off and on, for your
guides and the smart guides alike; it's on to begin with.

**The grid.** **View › Snap to Grid**, or the grid button in the Transform
section, makes moved layers snap to the canvas grid, every 20 units.

Several layers moved together snap as one: their outer edges go to the guide
or the grid, and the gaps between them stay as they were. A guide comes
before the grid, and both before smart guides. Layers in a group or on an
artboard snap to the grid and the guides you see, wherever the group or the
artboard is.

Resizing snaps too: the side or corner you drag goes to a guide, the grid or
another layer's edge or middle (with its smart guide), while the opposite side
stays put. A layer you've turned doesn't snap as you resize it, since its sides
lie at a slant.

### Nudge with the arrow keys {#nudge}

With layers selected, the arrow keys move them by 1
unit, or by 10 with [[Shift]]. While **Snap to Grid** is on, they move a whole
grid step.

## Flip {#flip}

To mirror the selection, choose **Edit › Flip Horizontal** ([[Shift+H]]) or
**Edit › Flip Vertical** ([[Shift+V]]), or pick them from the canvas's
right-click menu. Several layers flip together, around the middle of the
selection, so they stay where they are. Their keyframes are flipped with them.
Locked layers and bones aren't flipped. You can also flip a layer by dragging a
handle past the opposite side (see [Move, resize and rotate](#transform)); an
artboard dragged that way just goes to the other side, unflipped.

## Groups {#groups}

A group holds layers together, so they move, resize, turn and animate as one.

- **Group:** select two or more layers and choose **Edit › Group**
  ([[Mod+G]]). They go into a new group, called Group, which is selected.
  The group turns and scales about its middle, and the **Position** of a
  layer in it counts from there.
- **Ungroup:** select the group and choose **Edit › Ungroup**
  ([[Mod+Shift+G]]). Its layers stay where they are on the canvas.

To work on a layer inside a group, double-click it on the canvas: you go into
the group, and the layer you double-clicked is selected. Clicks now pick the
layers in the group. A group inside the group is selected as a whole: double-click
it again to go into it too. Press [[Esc]] to come back out, with the group
selected; in a group inside another, each [[Esc]] goes up one level. Clicking
a layer outside the group also leaves it. In the Layers
panel you can click a layer in a group straight away.

While you're in a group, what you draw goes into it, on top of its layers:
shapes, paths, brush strokes and text, wherever on the canvas you draw them.
The group stays entered when you pick a drawing tool; press [[V]] and [[Esc]]
to come out. New artboards stay on the page, and a symbol's instance, a hidden
group or a locked one takes nothing drawn.

Groups can hold groups. A group's opacity fades everything in it.

## What's in front {#order}

Layers higher up in the Layers panel are drawn in front of those below them.
To change the order, drag rows in the panel (see below), or use the Edit menu
or a right-click menu:

| Choose             | Shortcut                                                                                                                                 | To                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Bring Forward**  | <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>]</kbd></kbd>                                            | move it up one place        |
| **Bring to Front** | <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>Shift</kbd><span class="plus">+</span><kbd>]</kbd></kbd> | put it in front of the rest |
| **Send Backward**  | <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>[</kbd></kbd>                                            | move it down one place      |
| **Send to Back**   | <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>Shift</kbd><span class="plus">+</span><kbd>[</kbd></kbd> | put it behind the rest      |

A layer moves among the layers beside it: within its group, or its artboard.

## The Layers panel {#layers}

The Layers panel lists everything on the page, the layer in front first. Each
row has an icon for its kind of layer. The layers in a group or an artboard are
listed under it, indented; click the arrow before its name to fold them away or
show them again.

![The Layers panel with an artboard, a group in it and the group's layers; the group is selected and pointed at, showing its eye and lock](img/selecting-and-arranging-layers.png 'Point at a row to see its eye (1) and lock (2).')

- **Hide or show** a layer: point at its row and click the eye (1). A hidden
  layer isn't drawn on the canvas.
- **Lock or unlock** it: click the lock (2). A locked layer stays put: it
  can't be selected, moved or [erased](brush-and-eraser.md#eraser) on the
  canvas, and clicks go through it to what's behind. Locking a group or an
  artboard locks everything in it.
- **Rename** it: double-click its row, type the name and press [[Enter]].
  [[Esc]] keeps the old name.
- **Reorder:** drag a row up or down and let go between two rows.
- **Put a layer in a group or an artboard:** drag its row onto the middle of
  the group's or artboard's row. To take it out, drag it between rows outside
  the group. The layer stays where it is on the canvas, and so does its
  animation.

Right-click a row for its menu: **Rename**, **Duplicate**, **Delete**,
**Group**, **Ungroup**, the stacking order, **Hide** or **Show**, and
**Lock** or **Unlock**. With several layers selected, the menu works on all of
them (**Delete 3 Layers**, **Group 3 Layers**…) and also makes masks: see
[Masks, blending and effects](masks-and-effects.md#masks).

## Copy, paste and duplicate {#clipboard}

- **Copy:** [[Mod+C]], or **Edit › Copy**. **Cut** ([[Mod+X]]) copies and
  removes.
- **Paste:** [[Mod+V]], or **Edit › Paste**. The copy lands 20 units to the
  right of and below the original, selected, in the same group or artboard if
  it's still there.
- **Duplicate:** [[Mod+D]], or **Edit › Duplicate**: copy and paste in one.
- **Drag a copy:** hold [[Alt]] and drag the layers (see
  [Move, resize and rotate](#transform)). The clipboard keeps what it held.

Copies keep their animation and their rigging, and the
[symbols](symbols.md) they use come with them.

**Between windows and browsers.** Copied layers go onto your computer's
clipboard, so you can paste them into Quar Animator in another tab, another
window, or another browser on the same computer. Their keyframes come too,
retimed if the other project plays at a different frame rate.

To paste there, press [[Mod+V]] or choose **Edit › Paste**. The menu reads
the clipboard through the browser, which may ask you to allow that. If the
browser doesn't let it, a message says so: press [[Mod+V]] instead.

**Delete:** press [[Delete]] or [[Backspace]], or choose **Edit › Delete**.

## Move around the canvas {#view}

- **Pan:** scroll, or move two fingers on a trackpad, in any direction. Or
  hold [[Space]] and drag, drag with the middle mouse button, or use the Hand
  tool ([[H]]) and drag. With a mouse wheel, hold [[Shift]] to scroll left and
  right.
- **Zoom:** pinch on a trackpad, or hold [[Mod]] and scroll, to zoom in and out
  around the pointer. The bar along the bottom of the canvas shows the zoom,
  from 10% to 3200%, and where the pointer is.
- **While you drag:** take the pointer to the edge of the canvas, or past it,
  and the view scrolls that way, faster the further you go, so you can move a
  layer, pull a handle, draw a shape or a selection box beyond what's in view.
  Come back from the edge to stop it.

| Choose                       | Shortcut    | To                               |
| ---------------------------- | ----------- | -------------------------------- |
| **View › Zoom In**           | [[Mod+=]]   | zoom in                          |
| **View › Zoom Out**          | [[Mod+-]]   | zoom out                         |
| **View › Zoom to 100%**      | [[Mod+1]]   | show the artwork at its own size |
| **View › Fit to Window**     | [[Mod+0]]   | fit all the artwork in view      |
| **View › Zoom to Selection** | [[Shift+2]] | fit the selected layers in view  |

These zoom shortcuts work wherever you are in the editor, except while you're
typing in a field.
