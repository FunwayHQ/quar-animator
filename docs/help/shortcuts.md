---
title: Keyboard shortcuts
order: 21
summary: Every key the editor knows, grouped by what you're doing.
---

Shortcuts are shown here as your computer's keyboard has them: [[Mod]] is
Ctrl on Windows and Linux and Cmd on a Mac, and [[Alt]] is Option on a Mac.
On a Mac the editor also takes Ctrl in place of Cmd. The menus list their own
shortcuts beside their items, with ⌘, ⌥ and ⇧ on a Mac, and
**Help › Keyboard Shortcuts** shows every one of them in a window, in the
same groups as this chapter.

![The Keyboard Shortcuts window, its groups in columns: tools, drawing, files, edit, arrange and the rest](img/shortcuts-dialog.png 'Help › Keyboard Shortcuts. It scrolls to show the rest.')

Shortcuts work wherever you are in the editor, but not while you're typing in
a field: there, keys type. After a click on the timeline, [[Delete]], the
arrow keys, [[Mod+C]] and [[Mod+V]] are the timeline's. [[Esc]] and [[Enter]]
go to the canvas from anywhere too: [[Esc]] to select nothing, leave a symbol
or a group, or give up on a drag, and either to finish a path you're drawing
with the Pen. While a menu, a list or a popup is open, [[Esc]] closes it
instead, and [[Enter]] on a button presses the button.

> [!NOTE]
> A browser may keep some keys for itself: Chrome, for one, opens a new
> window for [[Mod+N]]. Use the menu item instead.

## Tools {#tools}

| Key   | Tool                                            |
| ----- | ----------------------------------------------- |
| [[V]] | [Selection](selecting-and-arranging.md#select)  |
| [[A]] | [Direct Selection](paths.md#direct-selection)   |
| [[H]] | [Hand](selecting-and-arranging.md#view)         |
| [[R]] | [Rectangle](shapes.md#tools)                    |
| [[O]] | [Ellipse](shapes.md#tools)                      |
| [[U]] | [Polygon](shapes.md#tools)                      |
| [[S]] | [Star](shapes.md#tools)                         |
| [[P]] | [Pen](paths.md#pen)                             |
| [[B]] | [Brush](brush-and-eraser.md#brush)              |
| [[E]] | [Eraser](brush-and-eraser.md#eraser)            |
| [[T]] | [Text](text.md#add)                             |
| [[F]] | [Artboard](artboards.md#draw)                   |
| [[J]] | [Bone](rigging-bones.md#draw)                   |
| [[W]] | [Weight Paint](rigging-weights.md#weight-paint) |

## While you draw {#drawing}

| Keys                                                                      | With                                        | Does                                                  |
| ------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| [[Shift]] (hold)                                                          | Rectangle, Ellipse, Artboard                | keeps it square, or round                             |
| [[Alt]] (hold)                                                            | Rectangle, Ellipse, Polygon, Star, Artboard | draws it out from the middle                          |
| [[Space]] (hold)                                                          | Rectangle, Ellipse, Polygon, Star, Artboard | moves it while you draw it                            |
| [[Space]] (hold), dragging out a point's handles                          | Pen                                         | moves the point                                       |
| [[Up]] or [[Down]]                                                        | Polygon, Star, while drawing                | a side or point more, or fewer (3 to 12)              |
| [[Esc]]                                                                   | any shape, a brush or eraser stroke, a drag | gives up on what you're drawing, or puts it back      |
| [[Shift]] (hold)                                                          | Selection, moving layers                    | moves them only across, or only up and down           |
| [[Alt]] (hold), starting to drag                                          | Selection, moving layers                    | moves a copy and leaves the layers where they were    |
| [[Alt]] (hold), dragging a handle                                         | Selection, a layer whose pivot you've moved | resizes it about its pivot                            |
| double-click the pivot                                                    | Selection, a pivot you've moved             | puts it back in the middle                            |
| [[Shift]] (hold)                                                          | Pen                                         | keeps the line to steps of 45°                        |
| [[Enter]] or [[Esc]]                                                      | Pen                                         | finishes the path, open, and keeps it                 |
| double-click                                                              | Pen                                         | places the last point and finishes the path           |
| [[Mod]]+click away from the path                                          | Pen                                         | finishes it                                           |
| [[Backspace]] or [[Delete]]                                               | Pen                                         | takes away the last point                             |
| [[Mod+Z]]                                                                 | Pen, while drawing                          | takes away the last point too                         |
| [[Alt]]+click a point                                                     | Pen                                         | turns it between a corner and a smooth point          |
| [[Alt]] (hold), dragging out a point                                      | Pen                                         | breaks its handles apart: only the one you drag moves |
| <kbd class="keys"><kbd>[</kbd></kbd> <kbd class="keys"><kbd>]</kbd></kbd> | Brush                                       | makes the brush smaller or bigger                     |
| <kbd class="keys"><kbd>[</kbd></kbd> <kbd class="keys"><kbd>]</kbd></kbd> | Eraser                                      | makes the eraser smaller or bigger                    |
| [[Esc]]                                                                   | Bone                                        | drops the bone you're drawing; again, ends the chain  |

More in [Draw a shape](shapes.md#draw), [Draw with the Pen](paths.md#pen),
[Rub out with the Eraser](brush-and-eraser.md#eraser) and
[Draw bones](rigging-bones.md#draw).

## Files {#file}

| Keys            | Does                     |
| --------------- | ------------------------ |
| [[Mod+S]]       | **File › Save**          |
| [[Mod+Shift+S]] | **File › Save As…**      |
| [[Mod+O]]       | **File › Open Project…** |
| [[Mod+N]]       | **File › New Project**   |
| [[Mod+I]]       | **File › Import SVG…**   |

More in [Save your work](getting-started.md#saving) and
[Import SVG](pictures-and-svg.md#svg).

## Edit {#edit}

| Keys                            | Does                                                              |
| ------------------------------- | ----------------------------------------------------------------- |
| [[Mod+Z]]                       | Undo                                                              |
| [[Mod+Shift+Z]] or [[Mod+Y]]    | Redo                                                              |
| [[Mod+X]], [[Mod+C]], [[Mod+V]] | Cut, Copy, Paste                                                  |
| [[Mod+D]]                       | Duplicate                                                         |
| [[Delete]] or [[Backspace]]     | Delete                                                            |
| [[Mod+A]]                       | Select All (with Direct Selection on a path: all its points)      |
| [[Esc]]                         | select nothing; inside a group, go up one level                   |
| [[Mod+Shift+K]]                 | **Edit › Create Symbol**                                          |
| [[Esc]], while editing a symbol | back to the page (first giving up a drag or finishing a Pen path) |

More in [Undo and redo](getting-started.md#undo),
[Copy, paste and duplicate](selecting-and-arranging.md#clipboard) and
[Symbols](symbols.md).

## Arrange {#arrange}

| Keys                                                                                                                                     | Does                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [[Mod+G]]                                                                                                                                | Group                                                           |
| [[Mod+Shift+G]]                                                                                                                          | Ungroup                                                         |
| <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>]</kbd></kbd>                                            | Bring Forward                                                   |
| <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>Shift</kbd><span class="plus">+</span><kbd>]</kbd></kbd> | Bring to Front                                                  |
| <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>[</kbd></kbd>                                            | Send Backward                                                   |
| <kbd class="keys"><kbd data-key="mod">Ctrl</kbd><span class="plus">+</span><kbd>Shift</kbd><span class="plus">+</span><kbd>[</kbd></kbd> | Send to Back                                                    |
| [[Shift+H]]                                                                                                                              | Flip Horizontal                                                 |
| [[Shift+V]]                                                                                                                              | Flip Vertical                                                   |
| [[Up]] [[Down]] [[Left]] [[Right]]                                                                                                       | nudge by 1 (with [[Shift]]: 10; with Snap to Grid: a grid step) |

More in [Select and arrange](selecting-and-arranging.md).

## Shapes and paths {#paths}

| Keys            | Does                                            |
| --------------- | ----------------------------------------------- |
| [[Mod+Shift+U]] | Boolean Union                                   |
| [[Mod+Shift+D]] | Boolean Subtract                                |
| [[Mod+Shift+I]] | Boolean Intersect                               |
| [[Mod+Shift+X]] | Boolean Exclude                                 |
| [[Mod+J]]       | Join (closes an open path, or joins open paths) |
| [[Mod+Shift+P]] | Convert to Path                                 |
| [[Mod+Shift+O]] | Outline Stroke                                  |

More in [Path commands](paths.md#path-commands),
[Convert shapes, strokes and text](paths.md#convert) and
[Combine shapes](paths.md#boolean).

With the Selection tool, double-click a path or a shape to edit its points (it
switches to Direct Selection), or double-click text to edit it. Drag the ring
in a selected layer's middle to move its pivot (see
[Move the pivot](selecting-and-arranging.md#pivot)).

**Editing points with [Direct Selection](paths.md#direct-selection):**

| Keys                               | Does                                            |
| ---------------------------------- | ----------------------------------------------- |
| [[Shift]]+click a point            | adds it to the points selected, or takes it out |
| [[Mod]]+click a point              | the same                                        |
| [[Mod+A]]                          | selects all the path's points                   |
| [[Up]] [[Down]] [[Left]] [[Right]] | moves the points by 1 (with [[Shift]]: 10)      |
| [[Delete]] or [[Backspace]]        | deletes the points                              |
| [[Alt]]+click a point              | turns it between a corner and a smooth point    |
| [[Alt]]+drag a point               | pulls out its handles                           |
| [[Alt]]+drag a handle              | moves that handle alone                         |
| [[Shift]], dragging a point        | keeps it on a line at a multiple of 45°         |
| [[Shift]], dragging a handle       | turns it in steps of 45°                        |
| [[Esc]]                            | selects no points; again, back to Selection     |

**[Editing text](text.md#edit):**

| Keys                     | Does                 |
| ------------------------ | -------------------- |
| [[Enter]]                | starts a new line    |
| [[Esc]] or [[Mod+Enter]] | finishes, keeping it |

## View {#view}

| Keys                   | Does                             |
| ---------------------- | -------------------------------- |
| [[Mod+=]]              | Zoom In                          |
| [[Mod+-]]              | Zoom Out                         |
| [[Mod+1]]              | Zoom to 100%                     |
| [[Mod+0]]              | Fit to Window                    |
| [[Shift+2]]            | Zoom to Selection                |
| [[Space]]+drag         | pan the canvas (pointer over it) |
| scroll                 | pan the canvas, any direction    |
| [[Shift]]+scroll       | pan left and right               |
| [[Mod]]+scroll, pinch  | zoom around the pointer          |
| [[Shift+R]]            | Show Rulers                      |
| [[Shift+G]]            | Show Guides                      |
| [[Delete]], on a guide | removes the guide you clicked    |

More in [Move around the canvas](selecting-and-arranging.md#view) and
[Line things up](selecting-and-arranging.md#align).

## Timeline and playback {#timeline}

| Keys                      | Does                                                     |
| ------------------------- | -------------------------------------------------------- |
| [[Space]]                 | play and pause (over the canvas: when you let go of it)  |
| [[Home]] / [[End]]        | go to the start / the end of the animation               |
| [[,]] / [[.]]             | previous / next frame                                    |
| [[Shift+,]] / [[Shift+.]] | 10 frames back / on                                      |
| [[L]]                     | Loop Playback on or off                                  |
| [[K]]                     | Auto-Keyframe on or off                                  |
| [[G]]                     | switch the timeline's rows to the graph editor, and back |
| [[I]] / [[Shift+I]]       | start / end the work area (the range that plays) here    |
| [[Alt+W]]                 | the work area on or off                                  |
| [[Shift+O]]               | Onion Skinning on or off                                 |
| [[Shift+A]]               | the Animation Sequence window                            |

More in [Play your animation](keyframes.md#playing),
[The work area](keyframes.md#work-area),
[Onion skin](keyframes.md#onion-skin) and
[The Animation Sequence window](presets-and-sequences.md#sequence).

On the timeline's [**rows of keyframes**](keyframes.md#dope-sheet), after you
click in them: [[Delete]] deletes the selected keyframes, [[Mod+C]] copies
them and [[Mod+V]] pastes them at the playhead.

In the [**graph editor**](easing.md#graph-keyframes), after you click in it:
[[Delete]] deletes the selected keyframes, [[Left]] and [[Right]] move them a
frame (with [[Shift]]: 10), [[Up]] and [[Down]] change their value by 1 (with
[[Shift]]: 10).

On the [**sound lane**](sound.md#move), with a clip selected: [[Delete]]
removes it, [[Left]] and [[Right]] move it a frame (with [[Shift]]: 10), [[M]]
mutes it or turns it on again, and [[Enter]] opens its settings.

On a [**video clip**](video-clips.md#clip-bar), after you click it: [[Left]]
and [[Right]] move it a frame (with [[Shift]]: 10), and [[Enter]] opens its
settings. [[Esc]] closes them.

## Rigging {#rigging}

| Keys                                                                      | With                                               | Does                                                 |
| ------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| <kbd class="keys"><kbd>[</kbd></kbd> <kbd class="keys"><kbd>]</kbd></kbd> | Weight Paint                                       | makes the brush smaller or bigger                    |
| [[X]]                                                                     | Weight Paint                                       | switches between adding and taking away weight       |
| <kbd class="keys"><kbd>[</kbd></kbd> <kbd class="keys"><kbd>]</kbd></kbd> | Point Magnet, while you record a Smart Bone target | makes it smaller or bigger                           |
| [[F]]                                                                     | Point Magnet                                       | changes how its push fades: smooth, linear, constant |
| [[Esc]]                                                                   | Point Magnet                                       | clears the target you're recording, to start it over |

More in [Paint weights](rigging-weights.md#weight-paint),
[The Point Magnet](rigging-weights.md#point-magnet) and
[Reshape with Smart Bones](rigging-ik-physics.md#smart-bones).

## Number fields {#fields}

In the Properties panel's number fields: [[Up]] and [[Down]] add or take away
1 (with [[Shift]]: 10), and so does turning the mouse wheel over the field
you're in. [[Right]] goes on from the whole number to the decimals. A slide
transition's **Duration** steps by a tenth of a second instead (with
[[Shift]]: a whole second), and a video's **Speed** by 0.05 (with [[Shift]]:
0.25). More in [Type exact values](selecting-and-arranging.md#fields) and
[The Video section](video-clips.md#properties).

## Presenting {#presenting}

While the artboards play full screen:

| Keys                     | Does                                                 |
| ------------------------ | ---------------------------------------------------- |
| [[Down]] or [[PageDown]] | the next slide (again, during a transition: skip it) |
| [[Up]] or [[PageUp]]     | the slide before; on the first, start it over        |
| [[Home]] / [[End]]       | the first / last slide                               |
| [[Esc]]                  | stop presenting                                      |

More in [Present](presenting.md#present).

## Help {#help}

| Keys    | Does                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------- |
| [[F1]]  | opens this guide, at the page about what has the focus or what you're pointing at, if there is one |
| [[Esc]] | closes the guide                                                                                   |

More in [Get help](getting-started.md#help).
