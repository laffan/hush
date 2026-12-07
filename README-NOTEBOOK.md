# Notebook — Technical Overview

Extension of [README-TECHNICAL.md](README-TECHNICAL.md). The notebook is a canvas-based visual notes editor in `src/notebook/` (vanilla TypeScript, no framework), originally a standalone app ([tauri-drawing](https://github.com/laffan/tauri-drawing)) adapted to run as an integrated file type. The freehand drawing layer and its stroke engine have their own deep dive: [README-DRAWING.md](README-DRAWING.md).

## Architecture

```
src/notebook/
  notebook-bridge.js      Hush ↔ canvas glue: mount/unmount, autosave, settings sync
  notes-canvas.ts         Public API class — orchestrates canvas, UI, render loop
  state.ts                DrawingState — all canvas state + mutations (line-cap exception)
  state-helpers.ts        Pure helpers (find, resize, crop, link hit-test, pocket hit-test)
  renderer.ts             Canvas 2D draw functions — pure, no DOM/global access
  renderer-selection.ts   Selection / group / crop / lasso highlights, shadow headers
  renderer-background.ts  Background patterns (dot-grid, grid, lined, isometric)
  input-handler.ts        DOM events → state methods; reads shortcuts from Hush settings
  canvas-paste.ts         Copy/paste onto the canvas — the paste event and the ⌘V clipboard read
  graph-pasteboard.ts     Flowcharts to and from Woods Whisper's graph cards (+ commands/clipboard_graph.rs)
  markdown.ts             Inline markdown parser for text shapes
  selection-region.ts     Region → selection hit test shared by marquee + lasso
  splits.ts               Split geometry (pure): units, side assignment, image cuts
  state-splits.ts         Split / Grab state machine — pointer routing + operations
  renderer-splits.ts      Split lines, grab band, place bar, hover action cluster
  image-budget.ts         Viewport-scoped image-cache policy for image-heavy notebooks
  proof-pages.ts          Which proof page an image shape (or a cut piece of one) came from
  themes.ts               16 canvas themes mirroring the editor set
  types.ts                Shape types, constants, palettes
  undo-manager.ts         Snapshot undo/redo (100 entries, structural sharing)
  utils.ts                Geometry, hit testing, text measurement, alignment, grid layout
  flowchart.ts (+ flowchart-geometry.ts)  Portable flowchart layer (ported from Steiner)
  outline-shape.ts        Outline text shapes: layout, footer / checkbox hit zones, pinned origin
  outline-edit.ts         The outline layer's writes: text from its editor, measured heights
  flowchart-snapshot.ts   A FlowchartLayer for a saved envelope (Versions; the minimap's without arrowheads, faint)
  drag-area-markdown.ts   A drag area's contents as markdown, in reading order (its Copy button)
  card-shape.ts           Card text shapes: the model (add / patch / remove / convert, grid slots)
  card-geometry.ts        A card's box (bounds without an import cycle through utils.ts)
  renderer-card.ts        Paints a card for exports and the pocket (on screen a card is DOM)
  notebook-content.ts     Persistence envelope encode/decode
  selection-raster.ts     Rasterize / Recognize-handwriting pipeline
  emoji-sticker.ts        Emoji-only text shapes → image stickers
  perf-hud.ts             On-canvas perf diagnostics (Settings > Debug > Performance HUD)
  ui/                     Toolbar, selection toolbar + colors menu, shelf panel, inline
                          text editor, brainstorm input, bookmarks, status bar, icons, h(),
                          grab-popup (the grab's two-stage control bar),
                          proof-thumbnails + proof-rail-ink (proofread page rail),
                          proof-scrollwheel (iPad-only virtual scroll wheel),
                          card-layer (the DOM cards over the canvas),
                          outline-layer (the Doc's outline editor over the canvas)
  drawing/                Drawing layer + stroke engine — see README-DRAWING.md
  pencil-bridge.js        iOS: pencil-only inking + Apple Pencil double-tap listener
```

The notebook mounts into the same `#app` DOM as the editor (visibility swapped via the `.notebook-mode` class) — no separate window or webview.

### State, rendering, notifications

`DrawingState` extends `EventTarget`; all mutations go through its methods or `notify(key)`. Notifications batch via `queueMicrotask` into a single `"change"` event carrying `{ keys }`.

The wheel **scrolls**, on both axes; ⌘ (or a trackpad pinch, which WebKit reports as a ctrl-wheel) **zooms**; **shift** pins the pan to the axis the user is already travelling on and holds it there until shift comes back up. That axis comes from the last *un-modified* scroll (`_lastScrollAxis`), never from the live deltas: every platform remaps a shift-held scroll from `deltaY` into `deltaX` — iPadOS does it for trackpad swipes too — so reading the deltas makes shift *switch* axes instead of pinning them, and a vertical swipe starts running sideways the moment the modifier goes down. Whichever component carries the magnitude is then fed to the locked axis, which makes the remap transparent. Deltas apply 1:1 like a doc scroller, with `deltaMode` line / page units converted so a notched wheel moves a sane amount. A horizontal-dominant scroll still bubbles when the canvas's host scrolls sideways itself — `hostScrollsX`, set only by a stack column, whose stack is one horizontal scroller — and every other canvas keeps it and pans. That used to key off `paneHosted`, which a floating or docked pane sets too; a pane has nothing sideways to scroll, so the swipe went nowhere and a notebook in a pane panned vertically only. Shift is exempt from the bubble for the same remap reason. Gutter mode is unchanged: it redirects the wheel into the host doc's scroller and has no zoom to offer.

The render loop is **dirty-driven, not free-running**: it renders on change events or during an in-flight interaction, then parks (stops rescheduling rAF) until the next change. An idle canvas does zero redraws — multiplied across every live canvas (main view, panes, stack columns, gutters). Async-loaded images schedule a one-off repaint on decode. All renderer functions are pure — they take a context + data; `dpr` is injected by the render loop rather than read from `window`.

**Repaint-only notify keys** (`"interaction"`, `"flowHoveredEdgeId"`, …) exist so transient visuals never mark the notebook content-dirty — a pan-only session must not trigger content saves.

### The load-bearing invariants

- **Shapes are immutable once in `state.shapes`** — every mutation replaces the object (`shapes.map(s => ({ ...s, … }))`). Two subsystems depend on it: the drawing sync-shim's identity diff, and the undo manager's **structurally shared** checkpoints (shapes shared by reference across checkpoints; recording after a pen-up costs one array copy, not a deep clone of every stroke — an in-place write would silently rewrite history entries).
- **No box around a canvas may be scrolled** (`scroll-guard.ts`, installed per canvas). `overflow: hidden` is still a scroll container to the browser: typing in a text shape past a pane's edge made WebKit scroll the pane's content box to follow the caret, and the canvas sat shifted inside the pane with no way back. A scroll of any hidden/clip-overflow element holding the canvas is put back at once; a notebook pane's content box is also `overflow: clip`, which can't be scrolled at all. Same lesson as the stack column's `pinUnscrollable`.
- **Snap to grid** (`grid-snap.ts`) is a per-notebook option saved with the background (`NotebookBackground.snapToGrid`, plumbed like `rotationEnabled` through the bridge, panes, stack columns and export). The grid is its own (`snapGridSize`, saved beside the option; not the pattern's `gridSpacing`) and is painted only while a move or resize is under way (`snapGuideVisible` → `RenderState.snapGrid`, drawn by `drawBackground` as a "grid" pattern in the accent colour). A move snaps once, at the drop: `_beginShapeDrag` keeps the shapes as the drag found them, and `snapMovedToGrid` moves everything whose position changed by the one offset that puts the top-left of the attached shapes' box on a grid point (phase-locked to the world origin), before re-parenting judges the drop. A resize snaps live: `snapResizeDelta` adjusts the pointer travel so the edges the handle moves land on the grid. `ShapeBase.gridFree` releases a shape; a drag of released shapes only doesn't snap. Drags carrying ink are left alone — the engine owns stroke positions until it bakes them.
- **Highlight colours** (`ui/highlight-color-picker.ts`) ride `TextShape.highlightColors`, indexed by each `==…==`'s place in the text (`TextRun.highlightIndex`, counted across lines in `parseText`). A click is hit-tested against the boxes the main paint pass recorded (`renderer.ts#highlightRects`, a WeakMap on the shape object) rather than re-laying the text out, so quote, task and list gutters are where the paint put them. The picker waits out the double-click window, so a double-click still edits. Editing the text so its highlights shift moves the colours by position, not by content.
- `recordHistory()` is called on completed actions (pointer-up), never per-frame.
- **A checkpoint that changes nothing is dropped** (`undo-manager.ts#unchanged` — same shapes by identity or by shallow fields, same edges, layers, splits, bookmarks and grab). Opening a text box and leaving it as it was, or any other commit that wrote back what was there, used to put a step on the stack that the next ⌘Z spent doing nothing.
- **Everything a load restores lands before `initHistory`** — flowchart edges included (`loadShapes(…, { flowEdges })`). Callers used to deserialize the edges after the baseline was taken, so undoing to the start wiped every connector (or brought back the previous notebook's).
- **⌘Z / ⌘⇧Z go to one canvas**: the one last pressed on (`getActiveNotebookState`, claimed by a pointerdown anywhere in the canvas's container — the drawing SVG covers the `<canvas>` in the draw tool). Every canvas listens on the window, and the focus checks only rule out floating panes, so a main canvas, a gutter's canvases and a stack's columns all used to step back together.
- **A press on a canvas takes the keyboard.** The window keydown guard in `input-handler.ts` stands down while a field or an editable outside the canvas holds the focus, so it must not be left holding it: a stroke cancels its `pointerdown` (the drawing engine), which cancels the browser's focus change with it, and touch and the Pencil never make one — a Doc pane, a sticky or the hidden Doc editor kept the focus and ⌘Z did nothing on the canvas. `notes-canvas.ts#releaseOutsideFocus` blurs such a field on every press (not one that wraps the canvas, an inline pane's host); the guard ignores a focused element that isn't rendered (WebKit leaves `display: none` elements focused); `main-modes.js#activateMode` blurs the Doc editor when a notebook, PDF or stack replaces it, and the palette no longer hands focus back to it while it is hidden. A canvas mounting also takes the ⌘Z slot from a holder that is out of sight (a pane of a document no longer open). On iPad ⌘Z never arrives as a keydown at all — the menu bar takes it — which is what broke undo there; see README-TECHNICAL, **The OS gets first refusal** (`HistoryKeys.swift`, `history-keys.js`).
- **Two-finger tap undoes and three-finger tap redoes under every tool.** The drawing recogniser (README-DRAWING) only hears touches while the draw tool's SVG is up; `input-handler.ts` recognises the same taps on the canvas itself for the other tools.
- State mutations go through `DrawingState`; the engine's `strokes[]` is only touched via engine methods (see README-DRAWING.md).

### Bridge lifecycle + autosave (`notebook-bridge.js`)

The mount/unmount paths are **serialized** (`_serializedLifecycle`) — the open paths fire `notebook-unmount` and the next mount as racing async events, and an unserialized mount once reset bridge state while the outgoing unmount was mid-save, force-saving an empty canvas over the newly opened file. Further save guards: `_saveNotebookInner` captures canvas + file id at entry and aborts if a lifecycle change swapped them; `saveNotebook` refuses to write an empty, never-edited canvas over a file that had content or failed to load. Large notebooks (>60 shapes) mount a loading overlay and **await a paint** (double-rAF) before the synchronous engine-sync pass — that pass blocks the event loop, so nothing gated on a timer could ever render first.

Autosave rides the app's 2 s tick but is heavily gated, because serializing a multi-MB envelope on the JS thread drops in-flight stroke points:

- Writes go through the raw-body `save_file_raw` command (a JSON-args invoke would `JSON.stringify` the payload on the JS thread); the Rust command is async (a sync command's deflate froze the webview).
- A **quiet-moment gate**: never save mid-stroke, within 400 ms of camera motion, or within 1.5 s of a content change; a 15 s starvation guard overrides only the content window and never fires mid-stroke/pan.
- **Adaptive backpressure**: a save that took X ms doesn't run again for 4X (cap 10 s); camera-only saves cap at one per 20 s and reuse a cached body fragment (`encodeNotebookBody` / `assembleNotebookContent` split) so persisting a pan costs microseconds, not a full re-serialize.
- Version snapshots throttle independently (~one per 45 s of active writing, flushed on unmount) and fold into the same `save_file_raw` invoke via a header so the payload never crosses the bridge twice.
- Skipped ticks keep the dirty flag.

Settings sync derives appearance/theme/font from the active Hush style (`HUSH_TO_NOTEBOOK_THEME` maps ids; style colour overrides layer on in the `DrawingState.theme` getter). Grid pattern/spacing/opacity are per-notebook, overlaid on the global defaults at mount.

### File storage

The `content` field is a versioned JSON envelope (`notebook-content.ts`):

```jsonc
{
  "format": "hushnote", "version": 1,
  "shapes": [...], "layers": [...],      // layers ordered top-first
  "flowEdges": [...],                     // flowchart edges
  "bookmarks": [...],                     // optional point bookmarks {id,name,color,x,y}
  "splits": [...],                        // optional split lines
  "proof": {...},                         // optional proofread metadata
  "camera": {...},                        // optional saved viewport
  "background": {...}                     // optional per-notebook bg settings
}
```

`splits` and `proof` ride the **body** half of the encode split (with
shapes / layers / edges / bookmarks), not the camera tail: both are
content, so a camera-only save reuses the cached fragment for them too.

`decodeNotebookContent` also accepts the legacy bare `Shape[]` form; every optional field decodes as `undefined` and is skipped. Every save / load / sync / export path goes through this pair. The saved `camera` restores on main-canvas mount only — sync pulls (`reloadNotebookShapes`) and pane mounts deliberately ignore it so a remote device or a pane viewport can't yank the local one. The `.hushnote` zip (envelope + `images/`) is packed by `sync/notebook-sync.js` / Rust `hushnote.rs`.

### Shape types

All shapes extend `ShapeBase` `{ id, color, parentId?, groupId?, pocketed?, layerId? }`:

| Type | Notes |
|---|---|
| `TextShape` | Markdown-rendered text; auto-fit or manual width; background/border; wikilinks + citations + `YOUAREHERE` render via `markdown.ts` runs |
| `ImageShape` | base64 `dataUrl` (+ optional `dataUrlDark` for appearance-aware rasters — the image cache swaps `src` on appearance switches); non-destructive crop |
| `DragAreaShape` | Dashed container that parents shapes dropped inside; pinnable (screen-anchored via world-space camera compensation); Arrange-as-grid + swap/ripple reorder modes |
| `DrawShape` | Freehand stroke — points + brushId + size + mode; rendered by the engine |

**The canvas host carries the app's UI font, not the style's.** Everything `NotesCanvas` builds in DOM is chrome — toolbars, the shelf, colour menus, popups — and plenty of it asks for `font-family: inherit`, which was picking up the writing face the active style sets on the page; a colour menu rendered in EB Garamond. The constructor pins `--ui-font-family` on the container instead. Canvas *content* is unaffected either way (painted through an explicit `ctx.font`), and the inline text editor sets its own face.

**Bookmarks** (`bookmarks.ts`, `bookmark-model.ts`, `ui/bookmark-layer.ts`, `ui/bookmarks-button.ts`) are `{ id, name, color, x, y }` points on `DrawingState.bookmarks` — not shapes: no bounds, layer or selection, drawn as DOM markers (ribbon + label on one chip in the UI font, fixed screen size, upright under rotation — the chip's padding and the ribbon–label gap are the drag handle; only the ribbon opens the palette) in a layer at z 82, over the canvas and ink and under the toolbar band. They are content all the same: they ride the undo checkpoint (`NotebookCheckpoint.bookmarks`, and `GrabSession.bufferBookmarks` / `restore.bookmarks`), notify the content key `"bookmarks"`, and every split / grab operation carries them on the split-line rule (`translateBookmarks` and the collapse / lift / land helpers). `loadShapes` takes them in `extras` so the first checkpoint holds them. The toolbar button and the list, palette, editor and stamp are the shared `src/ui/bookmark-ui.js`; Add Bookmark calls `addBookmarkHere`, which runs `placeBookmark` at once at `visibleScreenCenter()` (the bookmark's name opens for typing; drag the marker to move it). It used to arm `tool: "bookmark"` for the next canvas press, and the click on Add Bookmark read as doing nothing; that stamp path is still in place (`armBookmarkStamp`) but nothing calls it. The envelope's `bookmarks` field is the same one the retired camera bookmarks used: `normalizeBookmarks` drops entries without a point, and `pinsToBookmarks` turns the day-old proofread pins (text shapes with `pin: true`) into bookmarks with the same ids. `focusBookmark` centres both axes, except on a proof, where it moves only the vertical (as the rail's glide does). The shelf lists them (`shelf-bookmarks.ts`); the proof rail paints a dot for each (`proof-rail-ink.ts`).

Layers are notebook-level (every shape type, ordered top-first, hidden/locked per layer); legacy shapes fall back to the bottom layer. The shelf's **Doc mode** (`ui/shelf-doc-mode.ts`, the `file-doc` toggle beside the search) swaps the outline rows for a reading list built straight from `state.shapes`, not from the outline's `ShelfNode`s, because it needs the whole text and the ink, which the outline drops. Text shapes render line by line through `renderLabelInline` at `var(--font-family)` / `var(--font-size)` / `var(--line-height)`, the Docs editor's own variables; images use `dataUrlDark` in a dark theme and honour `crop`; draw strokes are clustered (same drag area or group, else boxes within 40 canvas px) and each cluster is an SVG polyline set with `viewBox` on its bounds, at `width: 100%`, auto/heading colours resolved from the theme. Pocketed shapes, hidden layers and the proof page layer are left out; the Pinned section is hidden in this mode. A click calls `focusShape`, as a row does.

The pocket is a right-edge stash drawn at fixed screen positions, anchored against `pocketRightInset` (right-docked pane edge, else shelf edge).

**Hidden and locked layers are both inert to the pointer.** `_inertLayerIds()` (hidden ∪ locked) is the set every pick path filters against — `findShapeAtPoint` under the Select and Text tools, the resize-handle hit test, double-click, `selectShapesInRegion` (which covers the marquee, the pen-mode finger sweep, and the lasso alike, since all three funnel through it), the whole flowchart drag/drop surface (see below), and `startEditingExistingText`, which returns false rather than opening an editor on inert text so the one route that doesn't hit-test — the flowchart's keyboard navigation — is covered too. The engine already applied the same rule to its own stroke selection via `isSelectable`; before this the Hush side applied it to *hidden* only, so a locked layer rendered normally and still picked up — which made the lock on a proof's page layer decorative. `_hiddenLayerIds()` survives for the one caller that means "not rendered" rather than "not touchable": splits, which have to cut the locked pages (see below).

Every shape also carries an optional `createdAt` stamp, written by each creator (including the sync shim's engine strokes and the clipboard's paste remap). Only collapsing a split reads it; a missing stamp counts as older than every split, so nothing predating the feature can be swept away.

### Splits and Grabs

A **split** is a cut across the entire canvas: two parallel lines, each carrying the content on its own side. Splits are *not* shapes — no bounds, no layer, never selected — so they live in a notebook-level `DrawingState.splits` list beside `bookmarks`, and skip the whole `Shape` union surface (bounds, hit tests, resize, clipboard, region select).

`Split.a` / `.b` are world positions on the cross axis (y for a horizontal split, x for a vertical one), equal at creation. The classification is by **unit centre**, which makes near / far a partition:

| region | meaning |
|---|---|
| `coord < a` | near side — moves with the `a` line |
| `coord > b` | far side — moves with the `b` line |
| `a ≤ coord ≤ b` | inside the split — material written into the gap, carried by neither |

Because a line only ever moves with its own side, that stays true across any number of drags — and **nesting falls straight out of it**: `translateSplits` moves other splits' lines on the same test their side's shapes got, so a split cut inside another is carried by the outer line, while one sitting in the outer gap correctly stays put. Cross-orientation splits are never moved (a vertical line already spans the full height).

Two rules govern what a cut does to content, both in `splits.ts`:

1. **Only standalone images are divided.** `buildUnits` resolves the outermost grouping — union-find over `groupId` *and* `parentId`, because the two interleave (grouped strokes inside a drag box move as one thing and neither relation alone says so) — and a unit lands whole on one side. A unit that is a single ungrouped, unparented image is cut instead, into two shapes sharing the same `dataUrl` with complementary `crop` windows (the existing non-destructive crop, no re-encode), so the cut is invisible until the sides separate. The near piece keeps the original id, so anything referencing the image (a proofread page entry, a cache slot) still resolves.
2. **Layer *locks* are ignored; hidden layers are skipped.** A lock stops the pointer picking a shape up, but a split is a cut across the document — and the headline case, a PDF proof whose pages are locked precisely so they can't be nudged, is exactly where the locked material must move.

A hovered line offers three actions. **Delete** drops the lines and leaves every piece exactly where it is. **Collapse** is the inverse of making the split: it discards material written inside the gap (units whose members are *all* newer than the split — anything older is carried across instead), draws the two edges back together, and then runs `mergeImagesAt`, which re-fuses image halves that have come back into contact. A pair only merges when it could actually have come from one image — same bytes, same extent across the cut, contiguous and complementary crop windows — so a split can be cut and collapsed any number of times without accumulating shape records, and two genuinely different images that happen to abut are never welded together. **Grab** is the third.

Chrome follows the same principle. A split at rest is a boundary the document now has, not an operation in progress, so its lines drop to a faint tint of the theme foreground and the gap loses its wash; orange, the gap tint, and a padded slab behind the specific line under the hand all appear only while that split is being hovered or dragged. The slab is what separates "a cut is about to be made here" from "this edge is what you are dragging", and the canvas cursor switches to `grab` / `grabbing` over a line from any tool that can move it.

A **grab** is a split with a lift in the middle, and reuses the same machinery: Apply is a cut at each band edge, a lift of the units centred inside, and a close (`translateShapes` + `translateSplits` on the far side by `-height`). It is a two-stage flow with a live buffer between the stages, which drives two design choices:

- The control bar is **DOM** (`ui/grab-popup.ts`), not canvas chrome — the place stage asks the user to pan and zoom to find a landing spot, and chrome that scrolled away with the content would be useless.
- The session **rides the undo checkpoint** (`NotebookCheckpoint.grab`, alongside `splits`). The checkpoint recorded at Apply carries `stage: "place"`, so ⌘Z after placing lands back in the place stage instead of unwinding the whole grab. Cancel is separate: the session holds a pre-Apply `restore` snapshot so it can back out in one step from either stage.

Pointer routing lives in `state-splits.ts` and is called from `DrawingState.handlePointer*`, deliberately **below** the pan branches — space-to-pan, middle-drag, wheel zoom and two-finger gestures all have to keep working mid-gesture, which is how the user navigates a long proof while a grab waits to land. Touch adds one more guard: mouse and pen cut / place on pointer-**down** ("click and it happens"), but a finger's first contact is also the first contact of a two-finger pan, so touch defers the action to pointer-up behind a slop check (`splitTapPending`) and `cancelActiveInteraction` abandons it. A touch tap on a split line that never travels reveals the hover action cluster — the same tap-to-reveal the flowchart edge badges use, and the only way a touch device reaches a hover affordance.

`renderer-splits.ts` paints everything in **screen space after the camera transform is restored**, projecting each line's endpoints through `canvasToScreen` (so canvas rotation still works) rather than stroking in world units — a split line is conceptually infinite, and dash lengths, line weights and the 26 px action buttons all have to stay constant at 25 % zoom. Coincident lines are pushed apart to a fixed 10 screen px so both stay grabbable; `drawnLinePositions` is shared with the hit test so what you click is what you see.

The grab band is the exception, and deliberately so: it *selects content*, so its thickness is world-space (it always was) and its chrome — edge stroke weight and grip radius — scales with zoom too, clamped so it neither vanishes at 0.25 nor swamps the selection at 1. A fixed-pixel border on a world-space band reads as an overlay pinned to the screen rather than a region of the document.

### Proofread PDF

**Text on a proof starts as a correction mark.** `TextShape` carries optional `fontFamily` / `bold` overrides of the canvas-wide text style — absent on every shape of an ordinary notebook, meaning "follow the canvas". A proofread notebook sets `newTextStyleOverride` when it mounts (`applyProofTextDefaults`, called wherever `proof` is assigned so a pane swapping content can't keep the previous file's defaults), and every *new* text shape spreads `newTextStyle()` in: red, bold, Courier. Per shape rather than per canvas, so notes written before keep their face and the user can still change any of it. Everything that measures or paints text takes the shape's face when it has one — `getShapeBounds`, `autoFitWidth`, `drawTextShape`, the rail's ink preview, and the inline editor's textarea — because a Courier note wrapped against Inter's metrics misses its own glyphs by a word.

`pdf/pdf-proofread.js` bakes a PDF into a `<name>-Proof` notebook. `pdf-proofread-modal.js` runs first and asks which pages (print-dialog notation — `1-3, 5-8`; empty means all), which is also the only confirmation step: the honest answer to "this will be enormous" is usually "then just do chapter three". A partial proof is named for its slice (`Paper-Proof 1-3`), and `ImageShape.proofPageIndex` indexes into `proof.pages`, **not** the source PDF's page numbers. The build itself is: one `ImageShape` per page in a single column with a 50 px gutter, on a locked "Pages" layer with a "Notes" layer above it, plus a `proof` envelope entry holding per-page thumbnails and a per-notebook `background: { pattern: "blank" }` (a dot grid showing through the gaps between pages reads as noise on paper). The result is an ordinary `.hushnote` — nothing downstream knows it came from a PDF.

**Zotero marks are baked into the page rasters** by `pdf/pdf-annot-raster.js` (shared with the shelf-cover baker, which had the only copy of this painting code). They have to be, because Zotero annotations are not in the PDF: they are child items of the attachment, cached locally, and the viewer paints them as a DOM overlay over each rendered page. pdfjs therefore hands back a clean page, and a proof built from it silently dropped every highlight and ink stroke the user had made while reading — the marks were visible in the viewer right up until the moment they mattered. Geometry goes through `viewport.convertToViewportPoint` (crop-box origins and `/Rotate`), highlights composite with `multiply` to match the overlay's `mix-blend-mode`, and the paint lands before the thumbnail is taken so the rail shows them too. Annotations embedded in the PDF file itself need nothing: pdfjs's default `annotationMode: ENABLE` already renders those. The lookup is cache-first but accepts Zotero credentials, since the file-tree row menu can proof a PDF that has never been opened in the viewer and so has never warmed the cache.

Pages are placed at **twice** their PDF point size (`PAGE_WORLD_SCALE`). At 1× a page would be "100 % = actual size", which sounds right and reads too small — the notebook camera clamps zoom at 1, so there is no way to magnify it afterwards.

`PAGE_WORLD_SCALE` and `MAX_PAGE_RASTER_WIDTH` together decide how sharp a page looks, and they pull against file size: a US-Letter page is 2800 raster px over 1224 world px, ~2.3 device px per world px, which is crisp at zoom 1 on a Retina display with a little headroom. Raising the raster is expensive — bytes grow with its square, and the base64 rides inside JSON that is re-serialised on content saves — so `PAGE_QUALITY` is the knob to reach for first when pages look soft. Past the display's pixel density, JPEG fidelity buys more visible sharpness per byte than resolution does.

Baking rather than rendering live is forced by the feature: a proof has to survive the source PDF moving, and splits mean the canvas must be able to draw "the bottom two-thirds of page 4, shifted 200 px down", which no live renderer can express. That puts the page bytes in the envelope, and two costs follow:

- **Envelope size** — pages are capped at `MAX_PAGE_RASTER_WIDTH` (2800 px on the long edge) and encoded as JPEG (not WebP: `toDataURL("image/webp")` silently yields PNG on WebKit). The save gate's quiet-moment + backpressure rules cover the rest.
- **Decoded bitmaps** — fifty full-size pages decode to hundreds of MB, past what iPadOS gives a WKWebView. Keep the whole page in view when tuning this, though: measured in a browser harness at an iPad-sized dpr-2 viewport, one open fifty-page proof held **502 MB**, of which the drawing layer's stage canvases were 335, the rail's fifty thumbnails 60, and everything below — the entire image budget — 89. The budget is the most *tunable* term, not the biggest one; `README-DRAWING`'s delta #39 and the pocket stash are what took the resting figure to 301 MB. `image-budget.ts` keeps only images within ~1.5 screens of the viewport decoded once a notebook passes 12 image shapes, evicting the rest (the `dataUrl` never leaves the shape, so scrolling back re-decodes; a proof draws its small rail raster in the gap — see the proxy tier below). It recomputes on shapes-array identity — a split drag moves pages without changing their count — and on half-a-screen of camera travel, measured in **world** px: `camera.x/y` is a screen-space offset that pivot zoom scales along with everything else, so twenty pages down a proof a 2 % pinch step moved it by more than a screen and a fast pinch recomputed (and evicted, and re-decoded) on all sixty frames. Zoom itself is gated on a ratio, not on inequality, for the same reason. The page rail therefore gets its **own** small rasters baked at import time; a rail of fifty full-page `<img>`s would reintroduce exactly the problem the budget removes.

  Four things bound the working set beyond the margin. **A canvas with no box keeps nothing**: "screens" means nothing to a canvas measuring 0×0, and reading that case as "keep everything" was backwards, because the canvases that measure zero are the ones detached from the document — showing the user nothing while holding every page decoded. **The ceiling is in megapixels, because the memory is** (`MAX_DECODED_MEGAPIXELS`, ~160 MB at 4 bytes a pixel): a page raster is 2800 × ~3600, so **40 MB decoded**, where a pasted screenshot is a fiftieth of that, and a cap counting *images* cannot tell them apart — "sixteen images" reads as modest and licenses two thirds of a gigabyte. Zooming out is the one gesture that grows the viewport, so it walks the keep set straight up to whatever the cap allows; that is why a fast zoom-out was the last thing still killing the content process after the working set was otherwise bounded. **Nothing new decodes mid-zoom**: a sweep passes through a dozen viewports nobody looks at, and decoding for each spends the whole budget several times over before any of it can be freed, so while the zoom is moving the set is what's on screen and the read-ahead refills 180 ms after it settles. And **the ceiling is shared** — each canvas over the threshold takes a share (floored, so a proof in a stack of three still decodes the page you're reading), because two columns of the same proof are two full sets of bitmaps.

  Candidates are *ranked* rather than the visible rect being exempt — on screen first, nearest to the middle of it, then the read-ahead band — and admitted while the budget lasts, with the nearest one always admitted whatever it costs so a canvas can never paint nothing. Exempting everything visible sounds kinder and isn't: pages pulled apart by splits can put fifteen of them on screen at zoom 0.25, which is six hundred megabytes. Evicting also **releases the bitmap on the spot** (`releaseImage` points the element at a 1×1 GIF, the same trick `pdf-proofread.js` uses on its page canvases): dropping the last reference leaves the pixels there until WebKit next collects, which during a fast gesture is far too late — the whole point of the eviction is to make room for what is decoding this frame. Costs are *measured* off each element as it loads and remembered across evictions, since costing a page as a guess while it is out and as its real size while it is in makes the budget oscillate around its own boundary.

  A ceiling alone bounds what a canvas *holds* and says nothing about what is *arriving*, which is the other half of the same memory and the half that reached the reader as a stall and then as a blank window. A flick down a fifty-page proof turns the keep set over faster than a 40 MB page decodes, so every pass started another one — for pages the camera had already gone past — and the resident peak became the ceiling plus whatever the gesture had stacked up, unbounded. `MAX_INFLIGHT_MEGAPIXELS` is the second bound: the keep set iterates in rank order, and only that much may be decoding at once, so the slot always goes to the nearest page still missing one. In megapixels rather than in images, for the reason the ceiling is — one proof page is fifty pasted screenshots, and 12 MP is one page at a time on iOS while a Desktop's thumbnails still go in a batch. `pdf-viewer-render.js` bounds its render queue the same way, and for the same symptom.

  The other half of what the reader felt was the **grey card**. Three sharp pages is all a fifty-page proof gets, and the fourth painted as the renderer's "broken image" placeholder — so scrolling a proof *flickered*, pages popping between paper and grey slab as the band slid over them, which reads as the canvas failing rather than as a budget doing its job. The budget therefore has a second tier: a proof already carries a 480 px thumbnail of every page (baked for the rail), and a thumbnail is a **thirty-fourth** of a page, so a slice of the ceiling too small to hold one more page holds a dozen of them. The shape is a narrow band of sharp pages inside a wide one (`PROXY_MARGIN_SCREENS`) of soft ones, and `drawImageShape` falls through to the proxy whenever the page tier hasn't got the real thing — `crop` is in fractions of the source, so the same window indexes a thumbnail exactly as it indexes the page it was cut from, and a split piece stays the piece it is. Being able to fall back like this is also what lets the page tier stay as tight as it is without the tightness showing. Both tiers resolve a piece back to its page through `proof-pages.ts`, which is the rail's lookup rather than a second copy of it.

  The soft tier is **reserved out of the share, never added to it** (`proxyReserve`), and it is **zero whenever more than one canvas is budgeted**. Both rules exist because the configuration that would most enjoy a soft tier — several proofs in a stack, where each column's share holds exactly one sharp page — is the one with no memory to spare: three columns is three drawing layers before a page decodes, and `MIN_DECODED_MEGAPIXELS` is a floor under each share, so the shares already sum past the global ceiling and anything per-canvas on top is memory the old policy never took. A stack therefore gets the page tier alone and exactly its previous footprint (measured: 121 MB across three fifty-page columns, before and after, to the byte). Reserving rather than taking the leftovers matters for the opposite reason: pages are costed at `ASSUMED_MEGAPIXELS` until they have been measured, so a scroll into fresh pages fills the share exactly and leaves no leftovers — the soft tier would vanish during scrolling, which is the only time it was needed.

  Note where the budget actually *runs*: on the state-change pass (`_syncImageCache`), not the render pass. The render loop is dirty-driven and parks itself, so every deadline the controller sets needs a real timer behind it — which is what `_armBudgetPass` is. Scheduling a *frame* instead was a no-op twice over: the zoom-settle timer never refilled the read-ahead (a pinch left it switched off until some unrelated notify came along), and `_nudgeImageBudget` never took a second stack column's half of the shared ceiling off the first one, which is the case the sharing exists for. The **box** needs an edge of its own for the same reason: a canvas can be built before it has one (a stack column mounts into a content area the stack has not laid out yet), the keep set is empty by definition while it measures zero, and the box arriving is not a state change — so without a `ResizeObserver` the column would evict everything on its first pass and then sit blank until the reader touched it.

The rail (`ui/proof-thumbnails.ts`) is a **live minimap of the page layer**, not a list of the pages the PDF had: split a page and it shows two pieces with the gap between them, drag the split open and the gap grows to scale (capped, so one big drag can't push the running order off the bottom). Only the page layer is drawn — ink and text are annotations on the document, not the document, and at rail scale they'd be smudges over the thing you're reading. For the same reason the shelf goes the other way and filters the page layer *out*: one locked, unactionable "Page 7" row per page (several, after a few splits) buries the notes the panel exists for.

Pieces are painted **without decoding a page**. Each is an `<img>` of its source page's small thumbnail raster, blown up to what the whole page would measure at rail scale and clipped by an `overflow: hidden` wrapper to the piece's `crop` window — sound because a cut is a crop of the same bytes, so the same fractions index into the thumbnail exactly as they index into the full raster. `ImageShape.proofPageIndex` ties a piece back to its page and rides every cut for free (a cut spreads the original shape); proofs baked before that field existed fall back to `ProofPage.shapeId`.

Annotations are drawn on top by `proof-rail-ink.ts` — strokes as polylines, prose as one bar per **wrapped** line, headings as real (scaled) text, drag boxes as outlines, pasted images as blocks. Text runs through the same `parseText` + measurer the renderer uses, because counting newlines undercounts badly (a paragraph wrapping to six visual lines is one newline) and a minimap whose blocks are the wrong height is a minimap you can't trust. Headings get glyphs rather than a stripe because they are the landmarks a reader scans a minimap *for*; body text stays striped, since real glyphs at this scale are mush and would cost a `fillText` per line for nothing. A heading floors at 5 px and is drawn through `fillText`'s `maxWidth`, which condenses rather than overflows — so the floor buys legibility as the rail widens without ever letting a heading escape its own block. Deliberately a *sketch*, not a flatten: rasterising the real canvas at rail scale would force every page image to decode, which is exactly what the image budget exists to prevent, and it would do it on every change. Sketching reads shapes already in memory and costs a few hundred `lineTo`s, so it can run on a 180 ms trailing debounce that skips entirely while a stroke, drag or split gesture is in flight. Strokes subsample to 160 points — past that the rail has no pixels to show the difference.

The projection is piecewise: each piece is its own linear segment and the clamped gaps compress (or stretch) whatever world space falls between them. `railToWorld` inverts it, which is what lets a click anywhere on the rail — including in a gap — resolve to a real world point, and the camera then *glides* there (280 ms ease-out) rather than cutting. A jump-cut across a fifty-page document costs the reader their place; the travel is what tells them how far they went.

The glide moves the camera **vertically only**. The rail maps the document, which runs down the page; where the reader has scrolled sideways to — a margin they're annotating, a page pulled out by a vertical split — is their working position, and resetting it on every navigation would undo it.

Piece *sizes* are to scale against each other, and so is the space between them — but **clamped at both ends** (4–40 px). Neither extreme survives contact: fully to scale, one split dragged wide open dominates the rail and pushes its neighbours out of view; fully fixed, opening a split changes nothing in the rail at all, which is exactly backwards, because making room and then writing into it is the whole proofreading gesture. Its foot also stops 62 px short so the fixed rotation / background buttons in the bottom-right corner stay reachable underneath it — where the rail's own show / hide toggle lives, between the rotate and background buttons. That toggle is a *reading* preference, not something a proof carries, so it rides `notebookProofRailVisible` in settings beside the rail's width rather than the notebook's envelope. The button's click pulses the canvas with `notify("interaction")` — a repaint-only key, so toggling the rail can't mark the notebook dirty and trigger a multi-MB autosave.

Two update clocks, kept apart: *structure* (which pieces exist) changes only when a cut is made or content is grabbed, *geometry* (where they are) changes on every frame of a split drag. Rebuilding a hundred elements per drag frame would make the rail the slowest thing on screen, so a rebuild only follows a structure change and the geometry pass is skipped outright mid-drag — the user is watching the canvas, and release re-syncs.

The rail sits **below floating panes** (z 89, under `--z-pane: 90`). It is canvas chrome and a pane is the thing the user just pulled to the front, so a rail painted over one reads as the pane having gone missing. The trade is the notebook toolbar (z 100), which now stacks over the rail where a centred bar reaches it — the bar is draggable and the rail's foot already stops short of the corner buttons. The shelf (150) keeps its own place above both.

The rail offsets from `state.rightInset` — the live canvas-right-edge → shelf-left-edge distance the canvas controller already re-measures per frame through the shelf's width transition — so it sits flush inboard of the shelf's grip when closed and is pushed left, not buried, when the shelf opens. Its left edge is a drag handle (60–300 px, persisted app-wide as `notebookProofRailWidth`); because the rail is right-anchored, dragging left makes it wider, so the resize delta is inverted. The handle **shows itself** — the toolbar drag tab's grip in its vertical form, the same 5x36 bar at the same 2 px radius, centred in the strip so the two handles a proof puts on screen read as one control in two places. Where it departs is the colour: the toolbar's grip is `currentColor` at low opacity drawn over canvas, while this one sits on the rail's own panel, so it takes the rail's border colour (`--proof-rail-border`, published from `theme.uiBorder`) and reads as part of the same edge. Hover and drag swap it to `currentColor`, which is the toolbar grip's resting language — lighting up is a step toward the handle you already know rather than a different idiom. Forms that hang the handle outside the rail were tried and dropped: half a pill over the canvas has to fight the rail's own corner clip, and it never read as better than the bar it replaced. An `ew-resize` cursor alone can't advertise a gesture: it only appears once the pointer is already on an 8 px strip nobody had a reason to try, so the rail's most useful move — widen it until the pages are legible — went unfound. The strip is exactly `RAIL_PAD` wide so it stays inside the scroller's padding and never eats a click meant for a page piece, and the drag puts `ew-resize` on `<body>` for its duration, since the pointer spends the gesture out over the canvas.

#### The virtual scroll wheel (`ui/proof-scrollwheel.ts`)

A 50 px-wide weighted wheel parked in the top-left corner: a 250 px ridged drum between two 36 px plinths, driving `camera.y` — or, in zoom mode, `camera.zoom`. It offsets past `--sidebar-grip-width` so the closed file sidebar's grip strip doesn't clip it, and sits at z-index 95 — *below* the sidebar (100) on purpose, so opening the file tree buries the wheel rather than leaving it floating over the rows. That comparison works because `#notebook-container` deliberately creates no stacking context. It exists because a proof is a long document read top to bottom and iPad has no hardware for that job: the trackpad's two-finger swipe doesn't behave like a Mac's, and two fingers on the canvas are already spoken for by pan and pinch. Gated on `isIOS()` **and** `state.proof`, and off for pane-hosted and gutter canvases (their host owns the scroll) — everywhere else the platform already has an answer and the corner is better left empty.

Modelled on the physical object rather than on a scrollbar: releasing a flick leaves the flywheel coasting under friction (0.94 per 60 Hz frame, from the tail ~90 ms of the drag, capped so a fling on a high-rate display can't teleport the camera), and a press on a spinning wheel stops it *and* becomes the next drag, so catching a runaway and re-aiming it is one gesture. Direction is the one place the model is deliberately broken (`DIRECTION = -1`): it follows the platform's "natural" scrolling, content tracking the finger, rather than a notched wheel's opposite convention — the hand already knows the platform's direction, and the wheel is used alongside trackpad scrolling that obeys it. `GAIN` (2.4 document px per px of face travel) is the feel knob — below ~2 it reads as a stiff scrollbar, much above 3 and a flick throws several pages. The ridges are a repeating gradient whose `background-position-y` tracks accumulated face travel, so the drum turns with the throw.

The two plinths are the parts you press rather than turn, and both `stopPropagation` their `pointerdown` so a press on either can't also grab the drum. The **foot** repositions the control: a plain drag, saved to `notebookProofWheelX/Y` on release and clamped back inside the host box on every placement (the same saved offset is shared by the full-window canvas and by a pane, which are different sizes). It used to demand a four-second hold to arm — an outline, a border stepping through four shades, a blink — because the drum and the foot were one surface and any shorter hold would have armed itself during ordinary scrolling; giving the foot its own plinth is what made the timer unnecessary. The **cap** switches what the drum drives, and the whole control takes a red outline (an `outline`, not a border: the border is the theme's, and repainting it would read as a skin bug on a proof's white pages) for as long as it does. Zoom is exponential in face travel — a fixed ratio per px, so the wheel feels the same at 25 % as at 100 % — pivoted on the middle of the canvas, since the finger is over on the wheel and there is no pointer position to anchor to. It clamps to the same [0.25, 1] envelope as the canvas's own wheel and pinch handlers. A mode flip stops any coast in flight: a flick meant to travel the document would otherwise land as a zoom.

Everything upstream of `turn()` — drag deltas, coast velocity, the release samples — is in *face* px, so `GAIN`, `DIRECTION` and the zoom conversion are applied in exactly one place. The drum turns in both modes even when the camera can't move: what the wheel is doing is a separate question from what the document is doing, and a face that stops at the end of the zoom range (or the end of the document) reads as a jam. The release throw differences two samples of the running `facePos` total, which means the press must seed the sample buffer with the current `facePos` and not with zero: seeding zero made a short flick read as "the wheel travelled its whole lifetime's distance just now", signed by wherever in the document the reader happened to be, so catching a coast and nudging it could fling it off the other way.

#### Exporting a proof

Notebook export re-renders **every** stroke through `DrawingLayer.renderAllStrokesTo` rather than blitting the engine's done canvas. The done canvas only backs the world rect `[origin, origin + worldSize]` (~2048 px square, re-anchored to follow the camera), so an all-content export of anything taller than a screen came out carrying the ink from wherever the camera happened to be and nothing else — on a proof, which is tens of thousands of world px tall, that reads as "the PDF has no annotations at all". Per-stroke rendering costs O(all ink) instead of one `drawImage`, which is the right trade once per export.

The raster is also clamped to what a browser canvas can actually paint (`fitRasterScale`: 8192 px per side, ~16 M px of area — WebKit on iPad allocates past those and then never paints, so the failure mode was a blank file rather than an error). A tall proof therefore exports at reduced resolution rather than not at all. Note the remaining limitation: notebook PDF export emits **one** page sized to the content bounds, so a fifty-page proof becomes a single enormous PDF page that the clamp renders softly. Paginating a proof export along its page layer is the real fix and isn't built.

### Flowchart

A portable layer (`flowchart.ts`) that knows nothing about Hush shape types — `DrawingState` configures it with `getBounds` / `isFlowable` callbacks (only `TextShape`s are flowable; `getBounds` is `unionGroupBounds` so arrows anchor to a whole group's edge, not one stray member). Connect by drag-onto (child), ⌘-drop (merge text into target), or from the inline editor (⌘→ child, ⌘↓ sibling; ⌘← parent, ⌘↑ MRU). Edges sharing a box side fan apart (`edgeOffsets`, scaled by `arrowWidth`); each edge carries a midpoint delete dot; drags pull transitive descendants; `tidy()` re-lays out a subtree. Edges serialize into the envelope; The canvas Desktop (since replaced by the Project Overview) reused the layer with authoring disabled and derived, locked edges; the switches are still there (README-TECHNICAL).

**Arrows run under text, and text an arrow crosses gets a backdrop** (`renderer-flow-backdrop.ts`). The arrows always painted between the drag-area pass and the shape pass, but a text shape has no fill, so a line crossing one ran through its words. Every node an edge touches, and any other text shape an arrow's path crosses (`FlowchartLayer.edgePolylines` samples each curve; a Liang–Barsky clip against the shape's bounds decides), now gets a rounded box in the canvas colour at 85 % under its glyphs, so the line fades out beneath the words. Text only, and not an outline or a shape with its own background. Bounds are cached per shape object (shapes are immutable, so an edit is a fresh measure), and the whole pass is skipped on a canvas with no edges. Exports draw it only over a painted background — on a transparent raster a box in one appearance's colour would be a patch in the other.

**Layout is computed once per change** (`FlowchartLayer.layout`). Edge geometry — offsets, anchor points, sampled polylines — is memoized on the identity of the shapes array's elements and edges, `connectMode`, `arrowWidth` and a `boundsKey` (the canvas font family, since bounds depend on measured text). Shapes are immutable, so an unchanged frame hits the memo; `getEdgeMidpoint`, `edgePolylines` and `draw` all read it. The two most recent layouts are kept. A 50-node pan went from ~153 ms to ~2 ms a frame in Chromium. The backdrop's node set is cached per polylines array, and flowchart text now draws a subtle 1 px border (22 % alpha of the text colour) with its backdrop.

**A chart node's outline sits an even 10 px from its words** (`renderer-flow-backdrop.ts#flowNodeBox`, `NODE_PAD`; the crossed-text backdrop alone stays at 3 px). Text bounds hold each line's leading and a descender allowance below the glyphs, so a box padded on the bounds sat low; the node box is padded from the ink instead — above the first line's capitals, beside the words, below the last line's baseline — using the face's cap-top and baseline offsets from `measureText("H")`, cached per font. The layer's `getBounds` returns the same box for an ungrouped node (a grouped one gets its group's bounds padded by `NODE_PAD`), so arrows end at the outline. Layout bounds (tidy) are unpadded. A node given a background colour keeps that box: `drawTextShape` takes a `chartNode` flag (the renderer and the export pass it for every edge endpoint) and, when it is set, fills the node box at `NODE_RADIUS` instead of the square 4 px pad ordinary coloured text gets, so the corners don't vanish when a colour is picked and the arrows still end at the fill's edge.

**An arrow leaves its parent almost at once** (`flowchart-geometry.ts`, `EXIT_JUT` = 3 px). The leaving control point sits `3 × EXIT_JUT` out (a cubic hugs its first control arm for about a third of it), so the line turns toward the child about 3 px from the box; it used to sit at least 40 px out, which read as a 10–15 px stub. The arriving end keeps its long arm, so the arrowhead, which is drawn square to the child's edge, is still met head-on.

**The toolbar centres on what is visible** (`ui/visible-insets.ts`): the host's rect against the sidebar's right edge (`leftInset`, from the window's left), each `.docked-*` pane's own rect and the shelf's left edge, all in viewport coordinates, so nothing is counted twice whether or not the host starts at the window's edge. The minimized handle parks against the same edges; the bar re-measures on `pane-dock-changed`. `leftInset` is read live from the sidebar's `getBoundingClientRect().right` (main.js `syncNotebookInset`), and a `ResizeObserver` on `#panel-overlay` re-syncs it on every frame of the sidebar's width transition and of a resize drag, so a bar docked to the left edge travels with the sidebar instead of jumping when it settles. `setLeftInset` returns early on an unchanged value, so the observer costs nothing at rest. A minimized pill in the top or bottom position recomputes its centre from the live insets each time it's placed (`placeMinimizedDragTab`), so it shifts with the sidebar the way the open bar does.

**Arrow keys nudge the selection** (`input-handler.ts` → `DrawingState.nudgeSelected`): 1 px, 15 px with Shift, whenever something is selected and no text is being edited. A nudge moves what a drag would — a drag area's children, a chart node's flow descendants and titled-area followers, group-mates — and skips locked-layer and pocketed shapes. Held keys repeat, so history records one step 350 ms after the last nudge rather than one per press.

**`==highlight==` boxes cover the font box, not the line slot** (`renderer.ts`): each run's rect starts at `y − fontBoundingBoxAscent` and is ascent + descent tall (0.05 × size / 1.2 × size where the metrics are missing), which is what a Doc's highlight spans. The earlier rect sat on the line slot's top and stopped short of descenders. The click hit-rects for the colour picker use the same box.

**The inline text editor** refits a box's width to its text while typing (`updateEditingText` → `autoFitWidth`, unless the width was set by hand), so the transform frame matches. Each edit session has a counter; a late `blur` from the previous box no longer commits (and closes) the box a double-click just opened, and while `editingText` is set a printable key that arrives before the textarea has focus is redirected into it, so the first letter isn't lost.

**Docs shortcuts in a text box** (`src/editor/textarea-commands.js`, installed from `main.js`). The notebook bundle doesn't import app modules, so the app sets `window.__hushInlineTextKey(e, textarea)`; `ui/text-editor.ts` calls it first in its keydown handler and stops the event when it answers true. It matches the key against `state.settings` with the same `matchesDomEvent` the Docs keymap uses, builds a throwaway CodeMirror `EditorState` from the textarea's value and selection, runs the Docs command against a stand-in view (`state`, `hasFocus`, `dispatch`), and writes the result back with `execCommand("insertText")` over the whole value so the textarea's own undo still works (falling back to setting `value` and firing `input`). Left out on purpose: anything on ⌘ + arrow (flowchart authoring), the jump and select-next-instance commands, Insert break / footnote / card, and text size. The old hard-coded ⌘B / ⌘I / ⌘= remain only as the fallback when the bridge is absent.

**Focus Mode in a text box** (`ui/text-focus-mode.ts`, `attachTextFocusMode`). A textarea can't colour part of its text, so while `window.__hushState__.focusMode` is on the textarea's own colour goes transparent and a mirror div (`.nb-focus-mirror`, z 199, just under the textarea at 200) copying its box and font draws the text in three spans: before and after the current sentence at `--focus-mode-opacity`, the sentence at full strength. `sentenceAt` is a port of the Docs sentence rules within one line. A veil (`.nb-focus-veil`, the canvas background, z 199, in the editor container's parent) fades the rest of the canvas to the same level on a typing keydown and lifts on pointer movement, blur or the end of the edit; the sidebar's own typing fade now runs for `.inline-text-editor` too when `body.focus-mode-active` is set. ⌘S inside the box reaches `shortcutToggleFocus` through `window-shortcuts.js`, which in a notebook with no Doc surface active toggles `state.toggleFocus()` rather than Selection Focus.

**Campfire Cursor in a text box** (`ui/text-campfire.ts`, `attachTextCampfire`). The app's campfire (`campfire/campfire.js`) only knows CodeMirror views, so the notebook watches `body.campfire-on` with a MutationObserver instead. While a box is open and the campfire is lit, the textarea (and the focus-mode mirror, when it shows) gets `.nb-cf-surface`, which `styles/campfire.css` gives the Docs mask, and the caret's place as `--cf-x` / `--cf-y` / `--cf-lh` (plus the line band when `settings.campfire.currentLine` is on), measured from a hidden probe holding the text up to the caret and a zero-width marker. A veil (`.nb-cf-veil`, z 199, canvas background) covers the rest of the canvas at `(1 − --cf-base) × --cf-in`, so it follows the campfire's own fade in and out.

**A drag area joins a chart through its title** (`drag-area-title.ts`). Drag areas aren't flowable (dropping onto one re-parents into it), so a box that belongs in a chart is reached through the text at its head. Its title is the node in its upper-left corner — of the text and image shapes inside it, the one whose top-left is nearest the box's (strokes and nested boxes never count); when a chart move carries that title as a descendant — the live drag, the snap replay after a connect, `tidySubtree`, and `_collectMovingShapeIds`, which mirrors the live set — the box and everything inside it (nested boxes included) come along by the same delta, and a carried box can carry the box it is itself the title of. Only as a descendant: picking the title up directly still moves just the title, in or out of its box.

**A locked or hidden layer is out of the chart's reach.** `isFlowable` folds in `_isLayerInert`, which takes inert shapes out of `findDropTarget` and `tryConnect` at the source — the drop handler's own target scan and the hover probe that outlines a prospective parent filter the same way, so no drop lands an arrow on locked material and nothing is outlined that the release would refuse. The three paths that *move* a node's descendants — the live drag, the snap replay after a connect, and `tidy()` — drop inert shapes from the set they translate: an edge can predate the lock, and the lock means the shape doesn't move, whether it's pushed directly or pulled through the chart. Its own descendants still follow, since the lock is on the shape rather than on the subtree under it. Authoring in the other direction is closed too: ⌘↓ resolves a sibling's parent from the edge list, so `startEditingFlowchartChild` refuses a locked parent rather than minting an edge onto it.

### Outlines

An outline is a `TextShape` carrying `outline: true`, whose `text` is a nested markdown checklist — the same bytes a Doc holds, so the two surfaces share one format rather than translating between two (`src/outline/outline-model.ts` is the parser both read; see README-TECHNICAL). "Convert to Outline" is the flowchart read out as that checklist: `DrawingState.convertSelectionToOutline` expands the selection to every descendant, renders the tree with the chart's own geometry supplying sibling order, and swaps the nodes and the edges *between them* for one shape at the root's position. Edges to nodes outside the converted set survive, because only the nodes that actually leave are passed to `removeNode`.

With no chart under the selection the same command takes the other reading: a selected text shape whose text is a markdown list is converted **in place** (`convertListShapesToOutlines`) — checkboxes on the items that lack them, the `outline` flag set, and the position shifted back by `OUTLINE_PAD` so the border is laid *around* the words rather than pushing them down and right. The gate is `isConvertibleList`, and it is strict on purpose: an outline paints its items and nothing else, so a shape mixing a paragraph with a list would have the paragraph vanish the moment the flag went on. A run that is already all checkboxes still converts — it is an outline in every respect but the flag, which is the case that covers a checklist dropped onto the canvas from a Doc.

`outline-shape.ts` owns the geometry — every coordinate relative to `shape.position`, which for an outline is the top-left of the **frame** rather than of the first glyph (hence the pad offset when the inline editor opens on one). It measures each item's wrapped lines so the renderer can strike a completed item across all of them, and publishes the footer's two button boxes and each row's checkbox zone for the hit test. Rendering delegates each item's text back to `drawTextShape` with a throwaway shape: the outline owns the box, the checkbox glyph, the strike, the heading colour on the next item and the footer, and nothing else — re-implementing the text half is how an outline would start rendering markdown differently from the shape beside it.

Two flags ride the shape. `outlineHideDone` folds completed items away — they stay in the text, this only stops drawing them. `outlinePin` moves it out of world space entirely — see the screen-space note in README-TECHNICAL: it sits at 1:1 at the bottom of the frame, centred, so it holds its size and its place while the canvas moves under it, and every world-space pick has to exclude it.

**On screen an outline is DOM** (`ui/outline-layer.ts`, z 80, under the cards). The layer lays the Doc's own outline editor and footer over each outline near the view (README-TECHNICAL, **Outlines**), so an outline on a canvas is typed into, dragged by its grips and worked from the keyboard exactly as in a Doc. The model is the card layer's: the element is positioned by `canvasToScreen` and scaled with the camera; presses fall through to the canvas except on the checkboxes and footer; a double-click (`handleDoubleClick`, or any route into `startEditingExistingText`) sets `focusOutline` and the layer opens the editor with the caret at the click; each edit lands on the shape at once (`setOutlineText`) and the pause after a run of typing records one undo step; a canvas undo reaches the editor as a programmatic diff. The layer measures each outline and records `outlineHeight` (`setOutlineHeights`, no undo step), which `outlineBounds` reads before the canvas layout's own estimate. `DrawingState.outlinesAsDom` tells the renderer to skip outlines in the live pass and `_handleOutlineChrome` to stand down; `drawOutlineShape` still paints them for exports, rasters, the pocket and the reorder ghost — which is why its geometry (16 px indent, the canvas footer) remains, and differs a little from the Doc-styled DOM.

### Cards

A card (README-TECHNICAL, **Cards**) is a `TextShape` with `card: true`: `text` is its markdown body, `position` its top-left corner, `cardMeta` its colour / size / collapsed flag in a Doc's metadata keys. The flag follows the outline's reasoning — bounds (`getShapeBounds` → `card-geometry.ts`, the card's box, or its header when collapsed), selection, marquee, layers, grouping, the pocket, the clipboard and both codecs all keep working — and the paths that must not treat it as text are taught by name: `startEditingExistingText` refuses it (a card has its own editor), `hitTestResizeHandles` offers only its side handles and `applyResize` changes only its width (`resizedCard`: a card is as tall as its words), the selection highlight draws only those two handles, and the live render pass skips it.

**On screen a card is DOM, not paint.** `ui/card-layer.ts` lays the same card component a Doc shows (reached through `window.__hushCards` — this bundle doesn't import app modules) over the canvas at z 81, just under the bookmark markers, positioned by `canvasToScreen` and scaled / rotated with the camera, so it is an object on the page rather than a label over it. Only cards within `MARGIN` of the view are built (each holds an editor); the layer passes every pointer through, cards included, so the canvas selects, drags, marquees and groups a card as it would any text. A card takes the pointer only while it is being edited (`editing`: a double-click sets `focusCardId`, the layer focuses the card, and leaving it clears the class) and on its header buttons while selected; a double-click on the header strip folds it instead (`toggleCardCollapsed`). The layer measures each card with a ResizeObserver and records `cardHeight` on the shape without an undo step (`setCardHeights`), so bounds are the box on screen. A drag of cards off the canvas is the app's (`cards/card-canvas-drag.js`, registered through the bridge). A canvas press takes the keyboard back from a card, and a wheel over a card goes to the card only while its text can scroll that way — otherwise it is forwarded to the canvas as a synthetic `WheelEvent`, so panning and zooming don't stop at a card's edge. Typing lands on the shape at once (`patchCardShape(…, false)`) and the pause after a run of it records one undo step. The layer publishes the canvas's cards for the sidebar (`publishNotebookCards`) whenever `shapes` changes. Exports, rasterize and the pocket paint cards through `renderer-card.ts`, which hands the text back to `drawTextShape` so inline markdown renders as in any text shape.

⌘-double-click makes an empty card at the pointer (`handleDoubleClick`, refused on a protected layer and on Desktops), focused for typing via `DrawingState.focusCardId`.

### Dragging a selection

Both drag pipelines — Hush's (`handlePointerMove`) and the engine's
(`applyMovePreview`) — leave stroke geometry alone while the gesture
runs and bake the total offset once on release; see README-DRAWING.md.
Hush's also caches every non-moving shape's bounds for the flowchart
drop-target probe, which otherwise re-measured every point (and
re-ran text metrics) in the notebook on every frame of every drag.

### Selection (one hit test, three gestures)

Every "sweep an area to select" gesture funnels through
`selection-region.ts#collectShapesInPolygon`, which takes a **world-space
polygon** and returns Hush shape ids:

| Gesture | Where the polygon comes from |
|---|---|
| Select-tool marquee | `state.selectionBox`, as a 4-point rect |
| Pen-mode freehand lasso | engine SVG path (hold-to-lasso, or the Lasso sub-tool) |
| Pen-mode finger marquee | engine SVG rect — one finger dragging while a brush / eraser is active (iPad) |

**A finger that lands on nothing pans; held still first, it does all
of the above.** Since the one-finger pan (`touch-hold.ts` on the canvas,
stroke.js / selection.js delta #41 in pen mode), a touch on empty canvas
waits: travelling past 8 px first is a pan — the same zoom-free camera
move space-drag makes, `_applyPan` — staying put for 400 ms hands the
press over as it always was (with a ring under the finger to say the
hold took), and lifting before either is delivered as a tap (down, then
up). The rest of this section is what the hold hands over to. A touch
that lands *on* something — a shape, a resize handle, a split line, the
pocket — is direct manipulation and goes through at once; a drag area
counts as empty, since it is a region (often the size of the view)
more than an object. The canvas gate replays the press it held through
`handlePointerDown` itself, so every path below — outline chrome, edge
midpoints, checkboxes, the text tool's placement — still sees the
original event. Mouse and pen never wait.

Once something *is* selected, the finger stops sweeping and starts
moving — in every tool, not just pen mode. A touch-drag that would have
started a region carries the whole selection instead, and a tap clears
it; pinning a fingertip on a small bbox is the hard part, so the grab
is anywhere the sweep would have been. Under the Select tool a drag
that lands *on* a shape still grabs that shape (direct manipulation
wins where there's something under the finger). Mouse and pen keep
sweeping from empty canvas, so desktop is unchanged.

Hit rules: a `DrawShape` is caught when any of its points is inside the
polygon **or** any of its segments crosses one (a sparsely sampled
straight line swept across the middle still counts); every other type is
caught when its bounds intersect the polygon, which for an axis-aligned
rect reduces to plain bounds overlap. Groups promote whole, hidden
layers and pocketed shapes are skipped, and a degenerate region (a tap)
selects nothing — pen mode reads that as a dismissal.

Before this, the marquee lived in `DrawingState` and hit-tested bounding
boxes while the lasso lived in the stroke engine and could only ever see
strokes: two mechanisms, two answers. The engine now hands its polygon
up (deltas #32/#33) instead of resolving it, and the selection bridge
pushes the stroke subset back down for the bbox — see README-DRAWING.md.

### Selection toolbar actions

- A selection holding a **card** gets no Colors, Text size or Rasterize: a card carries its own colour and type size, and is the Doc's component rather than ink. A selection of cards alone gets no Delete either — each card's header has its own — so it shows no toolbar at all.
- **Colors menu**: text / background / border swatch rows (first two swatches are theme-tracking "auto" and "heading" sentinels) plus saved `{color, backgroundColor, fontSize}` style chips, stored app-wide in `AppSettings.notebookTextStyles`.
- **Rasterize / Recognize** (`selection-raster.ts`): both render the selection at 2× via `renderForExport` + `DrawingLayer.renderStrokesTo` (per-stroke render, from `drawing/stroke-paint.ts` — a done-canvas blit would leak overlapping unselected strokes). Rasterize bakes to an ImageShape sized to the original bounds; theme-tracking selections bake **twice** (light + dark) into an appearance-aware image. Recognize routes strokes → ML Kit Digital Ink (iPad only, real point timings from engine delta #21, dynamic ObjC lookup so the binary builds without the pod) and images → Apple Vision (adaptive-scale raster, dark themes inverted); both land results as a TextShape below the source. Entry points live in `src/recognition/` so Docs can adopt them later.
- **Copy** (drag areas only, `drag-area-markdown.ts`): the box's text shapes as markdown, in reading order — cut into rows by vertical overlap (half the shorter height), each row left to right — with a nested box's contents in its place. Images and ink are left out; blocks are separated by a blank line. The button shows a tick for a moment after a copy.
- **Emoji stickers**: a text shape whose content is only emoji (grapheme-cluster test in `emoji-sticker.ts`) rasterizes to a 100 px ImageShape on commit.

### Toolbar satellites

**The brush slots' thumbnails are sized as a share of their button**
(`brush-slots.ts`), so the compact bar's smaller buttons take them down
with them, and a `ResizeObserver` redraws each one whenever its size
changes — including the first layout of a bar mounted while hidden,
which a thumb drawn at mount never saw. A thumb with no size is not
drawn at all (its backing would be sized off a guess). The drawing
layer also forwards the engine's `onBrushAtlasLoaded`
(`drawingLayer.onBrushAtlasLoaded`): a brush PNG landing after the
first draw redraws the thumbs and an open flyout. Before both, the one
redraw 400 ms after mount was all there was, and a thumb whose brush or
layout arrived later stayed blank until a tap repainted it.

The bottom toolbar's flyout group — the brush flyout, the lasso flyout and the mini-palette strip — is appended to the **canvas container**, not to the bar, so it can escape the pill's `overflow`. That means the `notebook-toolbar-minimized` class, which hides every child of the bar, never reaches any of them: each has to read `state.drawingToolbarMinimized` itself. The drag tab's own toggle therefore fires `notify("drawingToolbarMinimized")` (a repaint-only key — it must not mark the notebook content-dirty) while still bypassing `setDrawingToolbarMinimized`'s tool side-effects, which would flip the user out of the pen. Without the notify the mini-palette was left floating over the canvas, attached to a brush row that was no longer there.

### Touch / iPad

Pinch and two-finger pan are recognized on the canvas via `targetTouches` (not `touches` — a finger holding the Touch-mode ⌘ pill isn't a canvas touch). Zoom engages only past a 12 px spread dead-zone, rebaselining at engage so there's no jump — below it a two-finger gesture is pure pan (natural finger wobble otherwise produces per-frame micro-zooms that shimmer every stroke). In pen mode the same gestures arrive through the engine's recognizer instead (rAF-coalesced; delta #24) — the canvas's own `touchstart` never fires there, because the drawing SVG is the hit target. Everything about two-finger navigation in pen mode therefore rides on that recognizer keeping two contacts, and three separate things used to take one away:

- The stroke engine captured the first contact (`svg.setPointerCapture`, from either the pencil-only finger-hold arm or an ordinary stroke) and `cancelActiveStroke()` cleared the stroke state without handing the capture back. iPadOS cancels a still-captured touch pointer when a multi-touch gesture begins, so the recognizer dropped to one contact and no pan ever promoted (engine delta #35).
- Teardown paths that skipped the host's end callbacks: `pointercancel` and the stale-contact prune. All of them now funnel through one `endPanPinch()` (delta #36).
- And, since the notebook rebuilds its own gesture frame (camera at gesture start, "a pinch owns the camera" flag) from those callbacks, `onTouchGestureStart` resets that frame at *burst* recognition. Tying its lifetime to the burst rather than to matched start/end pairs means a leak from any future path costs one gesture instead of every gesture after it. Optional canvas **rotation** rides the same gesture behind a per-notebook toggle: `Camera.rotation` applies between zoom and translation, all screen↔world math funnels through `screenToCanvas`/`canvasToScreen`, exports and gutter mode stay axis-aligned.

Copy/paste serializes the selection (+ contained flow edges) as a `steiner-clipboard` JSON envelope (interchangeable with the Steiner project), stashed on `window.__hushNotebookClipboard` as a fallback when the OS clipboard write is rejected; paste mints fresh ids and remaps parent/group/edge references.

**Flowcharts to and from Woods Whisper** (`graph-pasteboard.ts`). Woods Whisper's graph documents copy their cards as JSON under `com.woodswhisper.graph-nodes`, a pasteboard type WebKit never hands a page — so both paste routes, after Hush's own envelope and before taking the text as text, ask `read_woods_whisper_graph` (`commands/clipboard_graph.rs`) for it. On iOS the native side checks the type before reading, which is answered without the "Allow Paste" prompt, so only an actual Woods Whisper paste can raise it. Each card becomes a text shape at the card's width, centred where the card was (a card's position is its centre); a parent becomes an arrow; a card with no words yet is skipped and its children hang off its nearest worded ancestor. Going the other way, a copy holding any text is written natively (`write_canvas_clipboard`) as text *and* under `com.hushwriter.canvas-clipboard`, so Woods Whisper can grey its Paste by type without reading, and the envelope carries an optional `bounds` map — each text shape's box, its words' extent rather than its 350 px wrap width — since a card is placed by its middle and only Hush can measure one. Off Apple platforms, and in the browser build, both halves fall back to plain text.

Pasting *into* the canvas has two routes and `canvas-paste.ts` owns both: the browser's own `paste` event, whose `DataTransfer` needs no permission and can't be refused, and a ⌘V keydown that reads the OS clipboard itself, for the platforms that dispatch no paste event when nothing editable is focused. The event wins wherever it exists, and the keydown route is deliberately **not** cancelled on iOS — cancelling it is exactly what stops WebKit dispatching the event, which is why an image paste there used to raise a system "Paste" dialog and take three tries. A **paste catcher** — a 1×1 transparent `contenteditable` focused for the duration of the keystroke — gives WebKit the editable target it insists on dispatching `paste` at, since a canvas has none; it is armed only on ⌘V, so the hardware keyboard implied by that chord means the software keyboard never appears. A short grace timer covers a ⌘V that produces no event even so. Both routes claim the paste through one dedup so they can never both act on it.

### Zotero on the canvas

Insert Reference routes by context (`resolveInsertContext`): an active text-shape edit gets the citation through `TextEditor.insertAtSelection()` — the modal must call `suspendCommitOnBlur()` first, because its focus steal would otherwise commit and unmount the shape being cited into (the same handshake the citation popup uses); a bare canvas gets a fresh TextShape (`currentNotebookFileId` outranks the hidden CodeMirror view in the resolver — inserts once silently landed in the hidden doc). PDF page snapshots embed directly as ImageShapes (the bytes ride the envelope; they deliberately don't populate the global Images folder).

## Development rules

Same as the main codebase (700-line cap, no frameworks), plus:

- **Pure rendering** — `renderer*.ts` must not access global state or the DOM.
- **Mutations through `DrawingState`** — never from UI or input handlers directly.
- **Shape immutability** (above) is load-bearing.

### Adding a new shape type

1. Interface in `types.ts` (extend `ShapeBase`, add to the `Shape` union)
2. Bounds in `utils.ts::getShapeBounds()`; hit test in `hitTestShape()`
3. Draw function in `renderer.ts`
4. Creation logic in `state.ts`; resize in `state-helpers.ts::applyResize()` if applicable

### Adding a new tool

1. `Tool` union in `types.ts`
2. Pointer handling in `DrawingState.handlePointerDown/Move/Up`
3. Button in `ui/toolbar.ts` (`TOOLS` array); cursor in `notes-canvas.ts`'s `cursorMap`
4. Shortcut field in `AppSettings` (Rust) + `state-defaults.js` + `shortcutCategories`
   (settings-tabs-shortcuts.js) + the `shortcuts` object the bridge passes at mount.
   All four: a field missing from the Rust struct resets every launch.
5. Icon in `ui/icons.ts` — check the name isn't already taken. `PATHS` is a plain
   object literal, so a duplicate key silently loses to the later entry.

Drawing sub-tools (brush/erase/slice/lasso) go through the engine instead — see README-DRAWING.md.

### Adding a canvas theme

Add to `THEMES` in `themes.ts` and map it in `HUSH_TO_NOTEBOOK_THEME` (`notebook-bridge.js`).
