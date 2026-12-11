# Notebook Drawing — Technical Overview

Extension of [README-NOTEBOOK.md](README-NOTEBOOK.md). The drawing layer adds freehand ink, erase, slice, and lasso-select on top of the notebook's shape canvas. It lives in `src/notebook/drawing/` and is ported from a standalone [Perfect Freehand](https://github.com/steveruizok/perfect-freehand) + offscreen-bake stroke engine; the port's goal is keeping the engine fast (bake-to-canvas with tile indexing, GPU-composited preview transforms) while making every stroke a first-class Hush shape (undo, groups, layers, shelf, pocket, panes). There is no "drawing mode" — picking any drawing tool flips `state.tool = "pen"` and routes pointer input to the engine.

```
src/notebook/drawing/
  drawing-layer.ts       Factory + public API (camera sync, tool switch, brush apply,
                         selection-drag hooks, style patches, touch pan)
  drawing-layer-types.ts DrawingLayer interface + tool/style types
  drawing-layer-dom.ts   DOM scaffolding: transform wrapper, three stacked canvases,
                         the multiply-blended highlight wrapper + its bake pair
                         (delta #38), pocket-stash canvas, SVG overlay, helper
                         blit canvas. The highlight pair, the live / preview
                         overlays (delta #39) and the pocket stash all start
                         unbacked at 1x1 — see the deltas below.
  selection-style.ts     Retroactive styling session (snapshot → apply → one undo entry)
  selection-bridge.ts    Mirrors state.selectedIds ↔ engine selection (Select tool parity)
  region-select.ts       Lasso / marquee → Hush's all-shape-types hit test; transient
                         sub-tool; mixed-selection bbox drag
  sync-shim.ts           state.shapes[] ↔ engine.strokes bridge (identity diff)
  re-anchor.ts           Camera-following origin shifts — the "infinite canvas"
  selection-drag.ts      Hush↔engine select-drag controller (pause-shim, commit-on-release)
  brush-slots.ts / brush-runtime.ts / brush-urls.ts / mini-palette.ts / flyout-styles.ts
                         Brush slot row, edit flyout, quick-palette strip, shared flyout CSS
  tool-panel.ts (+ tool-panel-snap.ts)  Appends divider + drawing tools to the bottom
                         toolbar (Lasso slots in beside Select instead); drag
                         handle, snap zones, minimize
  bg-settings-fixed-button.ts  Fixed bottom-right row: rotation readout/toggle + bg settings
  pocket-blit.ts         Pocket / done-canvas blit helpers
  stroke-paint.ts        Per-stroke re-render into a foreign ctx (selection
                         rasterizer, export pipeline)
  layers-panel.ts        Layers dropdown (notebook-level)
  engine/                The stroke engine (ported; every Hush modification is tagged —
                         `grep -rn "Hush delta #" src/notebook/drawing/engine/`)
    stroke.js            pointerdown/move/up → active stroke → done canvas
    stroke-render.js     Stamps strokes into the done canvas via the brush atlas
    stroke-geometry.js   perfect-freehand integration, bbox, tile hashing, culling
    stroke-atlas.js      PNG atlas loader, per-brush tint cache
    stroke-erase.js      Pixel-test erase (whole stroke) + slice (split at cut)
    selection.js         Polygon lasso, move/delete, proportional resize, rotation
    gestures.js          Multi-touch: 2-/3-finger tap undo/redo, 2-finger pan, pinch
    layers.js            Engine-local layer records (mirrored from notebook state)
    brushes/             brush-N.png atlases
```

## Architecture

```
  Hush DrawingState ──┐                                       ┌── Hush UI (toolbar, shelf, pocket)
       state.shapes[] │                                       │
                      ▼                                       ▲
               ┌────────────┐   identity diff   ┌────────────┐
               │ sync-shim  │ ───────────────▶ │  engine    │
               │  (O(N))    │ ◀─────────────── │ strokes[]  │
               └────────────┘   engine-origin  └────────────┘
                      ▲            push-back          │
                      ▼
                              done canvas (baked) + active-stroke overlay + preview transform
```

### The sync shim

`state.shapes[]` is canonical; the engine holds a parallel `strokes[]`. The shim's invariants are load-bearing (documented in the file header — required reading before changing it):

1. **Identity diff only.** One O(N) ref-compare pass per `"shapes"` notify; never deep-compares points.
2. **Zero engine work on unrelated mutations.** Editing a TextShape must stay sub-millisecond on multi-thousand-shape notebooks.
3. **Engine-originated mutations bypass the diff** — the engine pushes into `state.shapes` and refreshes the shim's snapshot in one go, so the resulting notify sees no deltas.
4. **Mutations route through engine methods** (`setStrokesStyleMap`, `setStrokePoints`, `insertStrokeAt`, `removeStrokes`) — never poke `strokes[]`; the engine maintains bbox + tile indexes.
5. **Bulk loads pause per-stroke rebakes** (`insertStrokeAt(..., { skipRebake: true })` + one `fullRebake()`).
6. **Large diffs go bulk** — ≥50 changed strokes AND ≥25 % of the notebook abandons per-stroke updates (each triggers its own tile rebake; O(N²) in aggregate) for a wholesale rebuild + one rebake.

World↔local translation also lives at the shim boundary: `DrawShape.points` are world coords; the engine's stage is a CSS-transformed wrapper with a mutable world-space origin (below).

### Re-anchoring (infinite canvas)

The engine renders into a fixed-pixel canvas inside a CSS-transformed wrapper — pans/zooms are one GPU-composited transform, but the backing only covers `[origin, origin + worldSize]`. `re-anchor.ts` slides the origin (and grows `worldSize` at low zoom) so the viewport always lands inside the backing. `ensureCoverage(camera)` runs on every `setCamera`: a cheap predicate returns immediately with 10 % slack; otherwise a **same-size re-anchor** (the common case — pan at fixed zoom) translates stroke coords, slides the done canvas's pixels by the same delta, and repaints only the newly exposed edge strips (exact rects, not 512-px tiles, which would repaint most of the backing); origin deltas snap to the device-pixel grid so the blit never resamples. Size changes are hysteresis-gated so pinch drift can't force reallocation; once the camera rests, `settle` gives back resolution the hysteresis held onto (delta #40). Anchor state is one shared mutable record so a re-anchor propagates to every closure without re-binding. **The viewport it measures is the host box, not the window** (`getViewportSize`, fed the layer's container): a stack column or a floating pane covers a fraction of the screen, and `wantWorldSize` scales with 1 / zoom, so measuring the window made a proof zoomed out inside a 400 px column ask for a world size several times what the column could show — crossing the resize threshold, and paying a full rebake, for pixels nobody could see. The window is still the fallback while the container has no box of its own.

Before the blit-forward path (delta #25), every re-anchor repainted all visible ink — a periodic main-thread hitch every couple hundred px of pan on stroke-heavy notebooks. The remaining full rebake is zoom-crossing resizes only.

### Engine deltas from the reference demo

Every modification to `engine/` is tagged at the call site (`grep -rn "Hush delta #"`) and listed here so a diff against the reference demo has a known shape. Deltas #1–#9 are integration plumbing (host-supplied `pointToLocal` / DPR / atlas URLs, exposed `fullRebake`, square handles, `pocketed` → hidden, delete badge suppressed). The rest are behavioural or perf, and several document non-obvious WebKit cost models:

- **#10–#13 touch**: two-finger pan + pinch recognized in `gestures.js` (the SVG overlay owns touches in pen mode), promotion works mid-stroke (the active stroke is cancelled; palm contacts rejected by size; stale contacts swept after 5 s).
- **#35 capture handback on gesture promotion**: `cancelActiveStroke()` releases the SVG's pointer capture, not just the stroke / finger-hold state. Both pointerdown paths capture — delta #19's finger-hold arm and an ordinary stroke — and leaving the first contact captured let iPadOS cancel it as the multi-touch gesture began, dropping the recognizer to one tracked contact, below the two a pan or pinch needs. That is why two-finger navigation died intermittently in pen mode and nowhere else: everywhere else the SVG is non-capturing and the canvas's own touch handlers run.
- **#36 `onGestureStart` + one `endPanPinch()`**: the host keeps its own gesture frame (camera at gesture start, and which of pan / pinch owns it) and used to rebuild it purely from matched start/end pairs. Every teardown path now funnels through `endPanPinch()` so the end callbacks actually fire — `pointercancel` and the stale-contact prune both skipped them — and, belt and braces, `onGestureStart` fires at burst recognition so the host resets the frame per burst. A leaked "a pinch owns the camera" flag otherwise suppressed two-finger panning for the life of the canvas; now it can cost at most one gesture.
- **#14 theme-tracking colors**: strokes carry `colorIsAuto` / `colorIsHeading` flags so theme switches retint them en masse.
- **#15 `setEventActive(false)`** — disable engine event capture without clearing the selection (brush-slot taps must not wipe a retroactive selection).
- **#16 `setChromeInteractive(false)`** — keep the selection bbox painted but `pointer-events: none` during draw/erase/slice so an invisible handle can't intercept the next stroke.
- **#17/#19 finger hold-to-select** in pencil-only mode (arms the lasso timer without seeding a stroke).
- **#18 `setPencilOnly`** — reject non-pen, non-mouse pointerdowns for the stroke path (iOS; flipped by `pencil-bridge.js`).
- **#20 `translateAllStrokePoints` + `renderStrokeTo`** — bulk origin shifts and single-stroke rendering for re-anchor + pocket stash + selection raster.
- **#21 per-point timestamps** (`t: e.timeStamp`, optional everywhere) — feeds ML Kit's pen-velocity model; only intra-stroke deltas are meaningful.
- **#22 skip-rebake inserts** for bulk loads.
- **#23 `hasActiveStroke()`** — the bridge defers autosaves until pen-up (a save's IPC marshal drops pointer samples → straight-line gaps in ink).
- **#24 rAF-coalesced gesture evaluation** — per-event evaluation paired one finger's fresh sample with the other's stale one, wobbling the pair spread and spuriously engaging pinch during parallel pans. Pinch rebaselines at engage; pair-angle rides along for canvas rotation.
- **#25 blit-forward re-anchor** (`reAnchorTranslate`) — see above; falls back to full repaint while a preview transform holds tiles out.
- **#26 per-stroke streamline cache** keyed by points-array **identity** (sound because geometry mutations replace the array — the same immutability the undo manager relies on). The active stroke is never cached; caches shift with re-anchors.
- **#27 no-op-safe `resize()`** — assigning `canvas.width` always clears and can reallocate the backing store; with DPR capped, worldSize changes usually keep the same pixel size, and the pointless reallocation measured **0.8–1.5 s of IOSurface churn per resize** on iPad.
- **#28 empty-aware overlay clears** — skip full-surface clears of the live/preview overlays when they can't hold pixels.
- **#29 readback-free done-canvas shift** — using a canvas as its own `drawImage` source forces WebKit to snapshot the whole surface (~230 ms GPU→CPU readback even for a 1×1 dirty rect); a *detached* scratch is CPU-backed and pays the same on its first leg. The blit routes through an **attached, near-invisible (1 % opacity) helper canvas** — composited, so GPU-backed, but its writes skip the display upload.
- **#30 ImageBitmap tinted atlases** — a canvas used as a `drawImage` *source* is mutable, so WebKit re-uploads it per draw; immutable bitmaps keep repeated stamps on the GPU (the edge-strip rebake was a ~220 ms commit stall without this).
- **#32/#33/#34 unified region selection** — a completed lasso or marquee hands its
  polygon to the host (`onLassoRegion`) instead of resolving it against strokes, so Hush
  can hit-test every shape type against it (`selection-region.ts`); a single finger
  dragging in pencil-only mode promotes into a **rectangle marquee** rather than
  abandoning the gesture (`onFingerDragSelect` → `startMarqueeAtPointer`, drift measured
  in client px because the hold's world-space threshold is one screen px at zoom 0.25);
  and the bbox accepts host-supplied bounds (`setExternalBounds`) so it frames — and
  drags — the text / images / drag-areas the engine can't see, with the resize and rotate
  handles hidden because those transforms only reach strokes. A pen contact during a
  finger-borrowed select hands the brush straight back (`onPenResumeDraw`) and draws.

- **#41 one finger pans** — with `onFingerPan` wired, a pencil-only finger that drifts past the 8 px drag threshold before its hold fires is reported as a pan (`start` / `move` / `end`, client px; the host's `touchPan` moves the camera, zoom untouched) instead of becoming a marquee, and a finger held still for `FINGER_HOLD_MS` (400 ms) goes to `onFingerDragSelect` — a marquee, or the move of a live selection, exactly what dragging used to start. The pen's own hold-to-lasso (`onLongPress`, the lasso-hold setting) is untouched. `selection.js` #41 applies the same rule to a touch landing on empty canvas while select mode is live (`touchPending` → `pan`, or → #35's move / a lasso once held; a lift while pending is #35's tap), and `cancelActiveStroke` / `cancelActive` end a pan when a second finger promotes the burst.

- **#42 the held finger's point** — `onFingerDragSelect` also carries `client`, the held finger's landing point in client px (null for a hold reached by a drag), so the host can put a menu at the finger: a proofread notebook's Split / Grab menu (README-NOTEBOOK, `proof-hold.ts`), wired as `createDrawingLayer({ onFingerHold })` → `region-select.ts`. A true answer skips the marquee.

- **#43 a constant-width brush** — `BRUSH_DEFS` entries may set `constantWidth: true`, and `stampStream` then stamps every point at the full half-size instead of scaling it by pressure (`0.6 + 0.4 × pressure`). Brush 5 is the one that does — the round stamp the second brush slot carries, the red marking-up pen (`DEFAULT_BRUSH_SLOTS`) — so the second brush draws a line that stays the same width however hard the Pencil is pressed. The flag belongs to the brush, not the slot: a slot switched to Brush 5 draws at a constant width too, and one switched away is pressure-sensitive again. Both render paths (`renderStroke` and the live stroke) read the flag off the stroke's brush, so strokes already drawn with Brush 5 redraw at full width too.

- **#37 straight-line capture** — `setStraightLine(bool)` makes a draw stroke keep only its anchor and the live point, so the drag lays down a ruled A→B line and the live preview is exactly what the release commits. It mutates `points[1]` in place, which is only sound because the active stroke is never streamline-cached (#26). Hush drives it per brush slot through `applySlotToEngine`, so switching brushes switches capture mode with everything else about the pen.

- **#38 highlight bake target** — highlighter strokes bake into a *second* canvas pair, in a second transform wrapper (`hlWrapper`) the host blends `mix-blend-mode: multiply` against the notebook canvas. The in-canvas `multiply` composite (`STROKE_MODES`) can only see ink already on the same canvas, so a highlight over a proofread page — an `ImageShape` painted one DOM layer down — came out as flat 50 %-alpha paint sitting on the words instead of tinted paper behind them. Note the blend lives on the *wrapper*, not on the canvas: the wrapper carries `will-change: transform`, which makes it a stacking context, and a blend inside a stacking context can only reach that group's own backdrop. Everything else about a highlighter stroke is unchanged — same stroke list, same tile index, same z-order, same erase, selection and export paths (the export already composited correctly, since it renders shapes and strokes into one flat ctx). `stroke-render.js` runs every clear / rebake / repaint / re-anchor shift per target, filtering strokes by `targetFor`. Whether a highlighter stroke blends is a **switch, not a rule** — `DrawingSlot.blend`, offered as the flyout's *Blend Stroke* checkbox whenever the slot's mode is Highlighter. Multiply is right over a printed page and wrong on a dark canvas, where it swallows light ink, so the default is per notebook rather than global: a slot the user has never switched resolves through `DrawingState.resolveSlotBlend` (on for a proofread notebook, off otherwise), and ticking the box makes the slot explicit so the notebook stops deciding. Each stroke records the resolved answer, so a notebook can hold both kinds; a stroke drawn before the switch existed carries nothing and follows the notebook default, which the host pushes in with `setHighlightBlendDefault` (changing it moves strokes between targets, so it repaints). The pair stays **unbacked (1×1)** and the wrapper unblended and unpromoted until a *blended* highlighter stroke actually exists, so a notebook that never reaches for the tool pays neither the two extra world-sized backings nor a per-frame backdrop read. The live canvas is reparented into the highlight wrapper while a highlighter slot is active (back *before the SVG overlay* on the way out, or the ink would paint over the eraser cursor and the selection chrome) so an in-progress stroke reads the same as the baked one. Two known edges: the drag *preview* canvas is not split, so a highlighter dragged in a mixed selection is unblended for the length of the gesture, and the pocket stash blits from the done canvas only, so a pocketed highlighter stroke doesn't render in the pocket tray.

- **#31 opacity-swap double buffer** — the governing cost model: WebKit rasterizes Canvas2D CPU-side and uploads the **dirty region** of *visible* canvases at ~280 MB/s (fully dirtying a visible 4096² canvas ≈ 235 ms however cheap the JS), while ~1 %-opacity canvases skip the upload. So shifts/repaints draw into the near-invisible helper and **swap the two canvases' roles** (opacity + class flips + ctx rebind — compositor-cheap); consumers resolve the current target via `getDoneCtx()` / `getDoneCanvas()` instead of capturing references.

- **#39 lazily-backed live / preview overlays** — the two overlays are world-sized canvases, **67 MB each at 4096²**, and neither holds anything except while a stroke is in flight (live) or a selection is mid-transform (preview). *Reading* a document fills neither. That matters because of what else is on the page: measured in a browser harness at an iPad-sized dpr-2 viewport, one fifty-page proofread notebook holds **502 MB**, of which the stage canvases are 335 MB and these two are 134 — while the whole viewport image budget everyone argues about is 89. So both start at 1×1 (same sentinel as #38's highlight pair) and are backed when drawing mode is entered, released when it is left, taking a proof at rest from 435 MB to 301.

  **The trigger is drawing mode, not the first stamp and not `setInputEnabled`.** Backing them on the first stamp puts a `canvas.width` reallocation — #27's IOSurface churn — *inside* the gesture; measured, that dropped the stroke outright on a third of attempts. And `setInputEnabled` also flips off for a transient pan (`isPanning`), so keying off pointer ownership would churn 134 MB twice per pan for anyone holding the pen. `DrawingLayer.setDrawingActive` is the separate signal, ordered after `setInputEnabled` so its cancel of an in-flight stroke always precedes a release. `ensureOverlayBacked` still runs at the two paint sites as a safety net — a no-op once backed, and a guarantee that no stamp can land on a 1×1 canvas. Every other site touching the overlays is a `clearCtx`, which on a 1×1 canvas is a correct no-op, which is why there are only two paint sites to guard.

  The **pocket stash** (`pocket-blit.ts`) got the same treatment and is not an engine delta: it mirrors the done canvas's pixel layout, costs the same 67 MB, and is only ever read for strokes the user has actually pocketed — none, on the notebook that can least afford it. It is backed by `ensurePocketStash` on the first stash and handed back by `releasePocketStash` when the re-anchor's restash finds nothing pocketed.

- **#40 mip-level brush atlases** — a stamp is a 128-px atlas cell drawn into a few device pixels (the default 3-px pen is 4–6 px at DPR 2, one or two once a zoomed-out backing's DPR drops), so every `drawImage` is a 20–150× minification and its look belongs to the browser's image filter. Chromium mipmaps it; WebKit's canvas does not reliably, and a point-sampled textured tip reads as a sparser, thinner stroke — differently at each backing DPR and, plausibly, on each canvas of the #31 swap pair. This (with the settle below) is the fix for the long-standing "zoom out and back in, and some pen strokes stay thin" report — reasoned from the code and checked in Chromium, where the report doesn't reproduce; confirm on a Mac / iPad. `stroke-atlas.js` now builds a chain of box-filtered halvings per mask (down to 4-px cells, cells on even boundaries so variants never bleed) and `getTintedAtlas(brush, color, diameter)` returns the smallest level whose cell covers the stroke's full-pressure diameter in the target's device pixels (`renderStroke` reads it off the ctx transform, so bake targets, exports and the flyout swatch all pick consistently). No stamp minifies by more than ~2× at full pressure, which every filter handles alike. Tints are cached per level.

  The other half was in `re-anchor.ts`: the shrink hysteresis (`RESIZE_RATIO_THRESHOLD`) meant a zoom back to 1 left a 2048-px view on a backing up to 1.4× too big — about 70 % of the screen's DPR — until some later move crossed a threshold, so ink drawn or rebaked meanwhile was stamped at reduced resolution. **`settle`** now runs once the camera has been still for 300 ms (deferred while a stroke is in flight) and resizes to what the view wants whenever that raises the DPR by 10 % or more; mid-gesture resizes keep the old hysteresis.

### Apple Pencil (iOS)

Finger touches never draw — `setPencilOnly(true)` is flipped at startup by `pencil-bridge.js` (`PointerEvent.pointerType` is reliable on this WKWebView). Fingers still pan (one finger, delta #41), pinch and tap-undo, and a held finger selects. The Pencil squeeze/double-tap has no PointerEvent equivalent, so `src-tauri/tauri-plugin-pencil/` attaches a `UIPencilInteraction` to the WKWebView and emits a `double-tap` plugin event → `toggleNotebookEraser()`, which swaps draw ↔ the last eraser type while the pen is the tool, and otherwise only picks the pen up on brush slot 0 (through `setDrawingToolbarMinimized(false)` when the toolbar is minimized, which does the same). An earlier version of the plugin also attached a gesture recognizer to the scrollView for finger-vs-pencil detection — it broke touch delivery entirely and was removed; the plugin's sole job is the double-tap event.

### Tools, toolbar, brushes

The drawing tools sit past a divider on the single notebook toolbar (see README-NOTEBOOK.md for the bar's drag handle / snap zones / minimize) — except Lasso, which sits immediately right of the rectangle Select button at the head of the bar, because the two are the same operation with a different region shape. Sub-tools: `draw` (append strokes; the active brush slot indicates it — clicking any brush exits Erase/Slice back to Draw), `erase` (pixel-test, consumes whole strokes), `slice` (splits a stroke at the cut), `select` (polygon lasso). On iPad the finger owns the whole selection vocabulary while a brush or eraser is active. With nothing selected: **drag** sweeps a rectangle marquee, **hold** (duration from the Lasso flyout, 500–2000 ms) cancels the in-flight stroke and promotes into a freehand lasso. With something selected the finger becomes a mover: **drag from anywhere** carries the selection (no hunting for the bbox), and **tap** clears it — tap-then-sweep is how you select something else. The same rule runs under Hush's Select tool (`DrawingState.handlePointerDown`), where a finger drag that would have swept a marquee moves the selection instead. Two fingers stay tap-to-undo and drag-to-pan throughout, and the pencil draws at any point without being handed back its tool. Both resolve through Hush's shared region hit test, so either one selects strokes, text, images, and drag-areas together. The borrowed sub-tool is handed back when the region catches nothing, when a second finger promotes the burst into a pan, when the user taps empty canvas — or the moment the pencil touches down, which always draws. Canvas rotation and background settings live in the fixed bottom-right button row (`bg-settings-fixed-button.ts`).

**Brush slots** (`state.brushSlots[0..3]`): `{ brushId, color, size, mode, blend, streamline, spacing, straightLine }`. Slots are per canvas and session-only — nothing about them reaches `AppSettings` — which is what lets `blend` default per notebook. `mode: "highlighter"` plus `blend` is the one pair that changes where a stroke is *baked* rather than only how it looks — see delta #38. Colors `"auto"` and `"heading"` are theme sentinels resolving at paint time (tagged on strokes for retint). Clicking the already-active slot opens its edit flyout; edits also retroactively restyle a live selection, with slider drags wrapped in one style session per gesture so a sweep is a single undo entry (`snapshotSelectedStyle` → `applyStyleToSelection` → `commitStyleHistory`). **`straightLine` is the one slot field with nothing retroactive about it** (delta #37): it governs how a stroke is *captured*, not how it looks, so `extendStroke` pins the active stroke to its anchor plus the live point and every other stroke keeps the shape it was already recorded with. Pressure is taken from the anchor rather than the moving end — a ruled line that tapers because the hand eased off mid-drag reads as a mistake. Erase and slice ignore the flag; both act along the path the pointer actually travelled. The toggle is offered twice, in the flyout's Line section and as the mini-palette's dot-in-circle square, from one shared glyph (`STRAIGHT_LINE_ICON`).

### Selection bridging + drag performance

The engine owns pen-mode lasso selection and pushes hits into `state.selectedIds`; `selection-bridge.ts` mirrors the reverse so the engine's bbox + handles also appear under Hush's regular Select tool. Three orthogonal toggles control chrome exposure per mode (`setBboxClickable`, `setChromeHidden`, `setChromeInteractive` — see deltas #15/#16). Resize is always proportional; the rotation handle tethers off the left edge (the selection toolbar kept covering a top handle); rotation bakes points on commit.

A selection can now include shapes the engine has never heard of. The bridge unions their
bounds into the engine bbox (delta #34) so pen mode — where the drawing SVG is capturing
and the notebook canvas never sees a pointerdown — still has chrome to show and something
to grab; dragging that bbox moves the strokes through the engine's preview transform and
every other shape through `DrawingState.updateExternalMove`, off one drag-start snapshot.
Resize and rotate hide for those selections rather than scaling the ink and leaving the
text behind.

**Select-drag routes through `engine.previewTransform`** instead of per-frame point mutation: begin excludes the dragged strokes from the done canvas and pauses the shim, update is a single CSS/matrix shift on the preview overlay (one composited frame, independent of N), end commits the total offset and resumes. A 500-stroke drag runs at single-stroke frame rate.

`beginSelectionDrag` returns the ids it adopted, and **DrawingState then holds those shapes still** for the drag — the engine is already drawing them at the offset and bakes the total on release, so rewriting every point every frame allocated a fresh point array per stroke per frame for a result nothing reads (stroke selections draw no Hush-side chrome). That redundant write was the whole reason a marquee-selected stroke drag chopped while the identical lasso-selected drag stayed smooth: the lasso path never enters `handlePointerMove`. Adopting also flips `strokeEngineDragging`, which parks the selection bridge — otherwise it recomputed the engine bbox from every selected point on every frame. A canvas with no drawing layer (or a preview that threw) gets a null back and keeps moving the points itself. Measured on the same 40-of-600-stroke selection: 1.19 → 0.15 ms per drag frame. Double-clicking a stroke selects just that stroke (the one way to pick a member out of a group).

**Pocket stash**: pocketed strokes are hidden from the done canvas (delta #8) and blitted into a separate offscreen stash canvas that the pocket tray renders from.

### Undo/redo

Drawing actions flow into Hush's snapshot-based `UndoManager` — the same `⌘Z` stack as every other notebook action. Engine callbacks bridge mutations into `state.shapes` and call `state.recordHistory()`; the shim's `isDiffing()` lets callbacks fired *by* a state→engine reflection (undo restoring shapes → `removeStrokes` → `onStrokesRemoved`) skip recording, or an undo would clobber the redo stack. The 2-/3-finger taps call `state.undo()`/`redo()` directly — here while the draw tool has the SVG up; under the other tools `input-handler.ts` recognises the same taps on the canvas. `engine/history.js` (the reference demo's command stack) is unwired, pending removal.

The toolbar ends in an **Undo / Redo pair** (`ui/undo-redo-buttons.ts`), appended to the bar after the drawing tools so it sits at the bar's right end — or its bottom end when the bar is docked vertically on the left (`drawingToolbarVertical`). The buttons call `state.undo()` / `redo()` and dim while `canUndo` / `canRedo` is false, re-reading both on every state change.

## Development rules

Same as the notebook: 700-line cap, no frameworks, mutations through `DrawingState` or engine methods, **don't add work inside the shim's diff loop** — if a shape mutation needs extra processing, do it in the caller.

### Adding a new sub-tool

1. Add to the `DrawingSubTool` union in `types.ts`.
2. Pointer handling in `engine/stroke.js` (or a new `engine/*.js`).
3. Button in `SUB_TOOLS` in `tool-panel.ts` (or beside Lasso for custom click behaviour).
4. Route through `DrawingLayer.setTool()`; have the click handler call `activateDrawingSubTool()` (flips `state.tool = "pen"`, clears pans, sets the sub-tool).

### Adding a new brush

1. Drop `brush-N.png` into `engine/brushes/`.
2. Register in `brush-urls.ts` and `BRUSH_IDS` in `brush-slots.ts` — the atlas loader and tint cache pick it up.
