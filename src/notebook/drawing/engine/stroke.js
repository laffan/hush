/* ============================================================
 * HUSH FORK DELTA LOG (vs. temp-drawing-demo reference):
 *   1. createStrokeEngine({ pointToLocal }) — optional resolver for
 *      world-space pointer coords (CSS-transformed wrapper hosts).
 *   2. createStrokeEngine({ getDpr }) — optional DPR provider for
 *      capping backing-store size on memory-limited devices.
 *   3. createStrokeEngine({ brushUrl }) — threaded through to
 *      createAtlasCache; lets callers inject bundler-resolved URLs.
 *   6. Public `fullRebake()` method on the returned API so a sync
 *      shim can batch-load without side-door access via resize().
 *   8. `isStrokeHidden` also excludes strokes with `pocketed === true`
 *      so the hush pocket tray's offscreen thumbnail is the only
 *      rendering of a pocketed stroke.
 *  11. Configurable long-press: `state.longPressMs` + `setLongPressMs()`
 *      so Hush's Lasso flyout slider can drive the hold-to-lasso delay.
 *  14. Theme-tracking colour flags: `state.colorIsAuto` / `colorIsHeading`
 *      + `setColorAutoSource(source)`. Freshly-drawn strokes inherit the
 *      matching flag so theme switches can retint them.
 *  18. Pencil-only mode: `setPencilOnly(bool)`. When enabled,
 *      `onPointerDown` rejects every pointer whose `pointerType` is not
 *      `"pen"` (so iPadOS finger-touches fall through to the notebook
 *      canvas's own select / pan handling and don't seed strokes). The
 *      tauri-plugin-pencil iOS bridge flips this on once it's loaded so
 *      Apple Pencil is the only thing that can draw.
 *  20. `translateAllStrokePoints(dx, dy)` and `renderStrokeTo(ctx, s)`
 *      so the host can re-anchor the wrapper world-origin (canvas
 *      backing follows the camera) without losing strokes outside the
 *      original 2048-px box.
 *  22. `insertStrokeAt(stroke, index, opts)` accepts `opts.skipRebake`
 *      so bulk loads can insert N strokes without N tile rebakes and
 *      fullRebake() once at the end (per-insert rebakes are quadratic).
 *  23. `hasActiveStroke()` — true while a stroke is in flight, so the
 *      autosave pipeline can defer writes until pen-up.
 *  25. `reAnchorTranslate(dx, dy)` — blit-forward re-anchor. Same-size
 *      re-anchors (pan at fixed zoom) used to repaint every visible
 *      stroke via fullRebake — the periodic "panning hitch" on
 *      stroke-heavy notebooks. Now: translate points, rebuild the tile
 *      index, slide the done canvas's pixels by the same delta
 *      (renderer.shiftDoneCanvas), and repaint only the newly exposed
 *      edge strips. Falls back to a full repaint when a preview
 *      transform is in flight (the done canvas has holes for the
 *      previewed strokes' tiles that a blit would carry forward).
 *  27. `resize()` skips the canvas backing-store write when the pixel
 *      size is unchanged. Assigning canvas.width always clears and can
 *      reallocate the backing; with the host capping DPR against
 *      MAX_BACKING_PIXELS the pixel size is constant across worldSize
 *      changes, so re-anchor resizes were paying huge IOSurface
 *      reallocation churn for a no-op dimension change.
 *  28. Empty-aware live/preview clears. `translateAllStrokePoints` and
 *      `resize()` skip the full-surface clears of the live / preview
 *      overlays when they can't hold pixels (no active stroke, no live
 *      preview transform). On-device probing showed every full-surface
 *      op on a world-sized canvas costs ~a quarter second at COMMIT
 *      time on iPad-class WebKit regardless of its trivial JS cost, and
 *      during plain pans both overlays are always empty — the
 *      unconditional clears tripled the felt re-anchor stall.
 *  29. `createStrokeEngine({ blitCanvas })` — optional ATTACHED
 *      (composited, GPU-backed) helper canvas the renderer's
 *      shiftDoneCanvas prefers over a self-drawImage. On-device
 *      probing isolated the true re-anchor cost: reading a canvas as
 *      its own drawImage source forces WebKit to snapshot the whole
 *      surface — a ~230 ms GPU→CPU readback even for a 1×1 dirty rect
 *      — while a full-surface fill on an equally-sized fresh
 *      composited canvas takes ~one frame. Two cross-canvas 'copy'
 *      draws through the attached helper avoid self-reference (and the
 *      CPU-backed detached scratch) entirely.
 *  39. Live / preview overlays are backed lazily — 1x1 until drawing
 *      mode is entered (`setOverlaysBacked`), released when it is left,
 *      and out of resize() in between. Same trade as delta #38's
 *      highlight pair: reading a document fills neither, and on a
 *      proofread PDF the two of them are 134 MB of a 502 MB page,
 *      competing with the page rasters.
 *  31. Opacity-swap double buffer. shiftDoneCanvas (stroke-render.js)
 *      draws the SHIFTED frame into the near-invisible spare with one
 *      cross-canvas 'copy', then swaps the two canvases' roles
 *      (opacity + class + ctx rebind) — the visible canvas is never
 *      fully dirtied, dodging WebKit's ~235 ms full-dirty-region
 *      commit upload that survived every earlier variant. repaintAll
 *      (resize re-anchors, retints, bulk loads) paints into the spare
 *      and swaps the same way. The done target is therefore dynamic:
 *      consumers resolve it via renderer.getDoneCtx() /
 *      engine.getDoneCanvas().
 *  33. Finger drag → rectangle marquee. In pencil-only mode a finger
 *      contact arms the hold-to-lasso timer (delta #19); drifting past
 *      FINGER_DRAG_THRESHOLD_2 before it fires used to abandon the
 *      gesture silently. It now hands off through `onFingerDragSelect`,
 *      which the host turns into a marquee (selection.js delta #33) —
 *      so on iPad the pencil draws and a finger sweeps a selection box
 *      without leaving the brush. Drift is measured in CLIENT px, not
 *      engine-local px: the local threshold the hold uses is world
 *      space, and at zoom 0.25 four world px is one screen px — far
 *      too twitchy to promote a gesture on. A finger that neither
 *      drifts nor holds is a tap — `onFingerTap` — and clears the
 *      selection, so the finger owns the whole selection vocabulary
 *      while a brush is active: tap clears, drag boxes, hold lassos.
 *  35. `cancelActiveStroke()` releases the SVG's pointer capture as
 *      well as clearing stroke / finger-hold state. Both pointerdown
 *      paths capture (delta #19's finger-hold arm, and a normal
 *      stroke), and the gesture recogniser calls this the moment a
 *      second finger promotes the burst. Leaving the first contact
 *      captured let iPadOS cancel it outright as the multi-touch
 *      gesture began, dropping the recogniser to one tracked contact —
 *      below the two a pan or pinch needs — so two-finger navigation
 *      intermittently died in pen mode and nowhere else.
 *  37. Straight-line capture: `setStraightLine(bool)`. With it on, a
 *      DRAW stroke keeps only two points — where the pointer went
 *      down and where it is now — so the drag lays a ruled A→B line
 *      and the live preview is exactly what the release commits.
 *      The endpoint is replaced in place, which is sound only
 *      because the active stroke is never streamline-cached (#26).
 *      Pressure comes from the anchor, not the moving end: a line
 *      that tapers because the hand eased off reads as a mistake.
 *      Erase and slice ignore the flag — both act along the path
 *      the pointer actually travelled.
 *  41. One finger pans; held still, it selects. With `onFingerPan`
 *      wired, a pencil-only finger that drifts past
 *      FINGER_DRAG_THRESHOLD_2 before its hold fires is a pan — the
 *      engine reports it (`start` / `move` / `end`, client px) and the
 *      host moves the camera, zoom untouched — and a finger held still
 *      for FINGER_HOLD_MS is what a dragged finger used to be: it goes
 *      to `onFingerDragSelect`, which sweeps a marquee or carries a live
 *      selection. A tap still clears (`onFingerTap`). The pen's own
 *      hold-to-lasso (`onLongPress`) is untouched. selection.js #41 is
 *      the same rule for a finger landing while select mode is live.
 *  42. The held finger's landing point in client px rides
 *      `onFingerDragSelect` as `client` (null when the hold came from a
 *      drag rather than a still finger), so the host can open a menu at
 *      the finger — a proofread notebook's Split / Grab menu.
 *   (Deltas 4 + 5 live in selection.js + gestures.js; #24 in
 *    gestures.js; #26 — the per-stroke streamline cache — in
 *    stroke-render.js; #30 — ImageBitmap tinted atlases, so stamp
 *    sources are immutable and texture-cacheable — in
 *    stroke-atlas.js.)
 * All deltas are additive. Default behavior matches the reference.
 * ============================================================
 *
 * stroke.js (stamped) — canvas-stamp brush renderer.
 *
 * Same stroke data model as pure-svg (arrays of {x, y, pressure}
 * streamlined into smooth curves) but strokes are rendered by
 * stamping a pre-baked brush bitmap along the streamlined path into
 * a 2D canvas. Drop-in for the selection/history engines by exposing
 * the same API surface as pure-svg/stroke.js:
 *
 *   setTool, setColor, setSize, setStreamline, setSmoothing,
 *   setTextured, setRough, setGrain, setTooth, setSpacing,
 *   getStrokes, removeStrokes, insertStrokeAt, setStrokePoints,
 *   previewTransform, commitTransform, clear, resize
 *
 * Layout:
 *   - doneCanvas    baked strokes, excludes any currently-being-previewed ids
 *   - previewCanvas selected strokes drawn with a live transform applied
 *   - liveCanvas    the in-progress stroke
 *   - svg overlay   lasso, bbox, handles, eraser cursor (pointer target)
 *
 * Brush bitmaps are memoised per (color, texture-variant). Any change
 * to texture controls invalidates the cache and rebakes the done layer.
 *
 * previewTransform accepts a structured descriptor:
 *   { kind: 'move',  dx, dy }
 *   { kind: 'scale', sx, sy, ax, ay }
 *   null            (clears the preview and rebakes done with all strokes)
 *
 * This file is the engine factory that wires together:
 *   - stroke-atlas.js    brush atlas cache
 *   - stroke-geometry.js pure math (streamline, bbox, slice, xform desc)
 *   - stroke-render.js   stamping + tile index / rebake
 *   - stroke-erase.js    slice + whole-stroke eraser
 * ============================================================ */

import { BRUSH_DEFS, STROKE_MODES, createAtlasCache, getModeComposite } from './stroke-atlas.js';
import { setsEqual, xformFromDescriptor } from './stroke-geometry.js';
import { createRenderer } from './stroke-render.js';
import { createEraseController } from './stroke-erase.js';

const { min, max } = Math;

// iOS detection — matches tldraw's policy of disabling coalesced events on iOS.
const ua = navigator.userAgent;
const isIOS =
  /iPad|iPhone|iPod/.test(ua) ||
  (/Macintosh/.test(ua) && 'ontouchend' in document);

const LONG_PRESS_MS_DEFAULT = 500;
const LONG_PRESS_MOVE_THRESHOLD_2 = 16; // 4px
// Hush delta #33: finger drift (CLIENT px, squared) that promotes a
// pencil-only finger contact into a rectangle marquee. 8 px matches the
// tap tolerance the gesture recogniser uses, so a still finger waiting
// on the hold-to-lasso timer isn't stolen by hand tremor.
const FINGER_DRAG_THRESHOLD_2 = 64; // (8 CSS px)^2
// Hush delta #41: how long a finger must stay put before it selects
// rather than pans. Shorter than the pen's hold-to-lasso: the finger
// has nothing else to do while it waits.
const FINGER_HOLD_MS = 400;

export function createStrokeEngine({
  svg,                   // pointer target + overlay host
  doneCanvas,
  previewCanvas,
  liveCanvas,
  hlCanvas,              // Hush delta #38: optional highlighter bake target
  hlBlitCanvas,          // Hush delta #38: that target's swap spare
  hlHost,                // Hush delta #38: the multiply-blended wrapper the
                         //   two live in; the live canvas is reparented into
                         //   it while a highlighter slot is active
  eraserCursor,
  getRect,               // () => DOMRect-ish (cached by the app)
  pointToLocal,          // Hush delta #1: optional (clientPt) => localPt for world-space hosts
  getDpr,                // Hush delta #2: optional () => number; defaults to window.devicePixelRatio
  brushUrl,              // Hush delta #3: optional brush-PNG resolver passed to createAtlasCache
  blitCanvas,            // Hush delta #29: optional ATTACHED helper canvas for readback-free shifts
  onLongPress,
  onFingerDragSelect,    // Hush delta #33: ({ pointerId, point }) — a pencil-only
                         //   finger dragged instead of holding; host starts a marquee
  onPenResumeDraw,       // Hush delta #33: () => boolean — pen touched down while a
                         //   finger-started select was live; host flips back to the
                         //   brush synchronously and returns true to let this
                         //   contact draw
  onFingerTap,           // Hush delta #33: () => void — a pencil-only finger landed and
                         //   lifted without drifting or holding long enough to lasso
  onFingerPan,           // Hush delta #41: ({ phase: 'start'|'move'|'end', pointerId,
                         //   clientX, clientY }) — a pencil-only finger dragged before
                         //   its hold fired; the host pans the camera
  onStrokeAdded,
  onStrokesRemoved,
  onStrokesTransformed,
  onStrokesSliced,
  onBrushAtlasLoaded,
  onLayersChanged,
}) {
  // Hush delta #1: when the pointer target lives inside a CSS-transformed
  // wrapper (our case — Pivot B), raw clientX/clientY minus the element's
  // rect gives post-transform screen px, not the world/local px the
  // engine wants to record on stroke points. `pointToLocal` lets the
  // caller swap in a transform-aware converter. Defaults preserve the
  // reference demo's "strip rect.left/top" behavior.
  const toLocal = pointToLocal || ((p) => {
    const r = getRect();
    return { x: p.x - r.left, y: p.y - r.top };
  });
  // Hush delta #2: `getDpr` lets the host cap device-pixel ratio —
  // necessary on iPad where our world-sized canvases can blow past
  // Safari's per-canvas memory limit at native retina. Reference default
  // is unchanged.
  const getDprFn = getDpr || (() => window.devicePixelRatio || 1);
  function fireLayersChanged() {
    if (onLayersChanged) onLayersChanged();
  }
  const OPTIONS = {
    streamline: 0.1,
    smoothing: 1,       // kept for API parity; unused by the stamper
    spacing: 0.2,       // stamp spacing as fraction of brush size
  };

  const state = {
    tool: 'draw',
    color: '#111111',
    // Theme-tracking flags for the active paint colour. Hush sets these
    // alongside setColor() when the active brush slot uses an "auto" or
    // "heading" sentinel; new strokes carry the matching flag forward
    // so theme changes can retint them later (see drawing-layer's
    // setTheme rebake path).
    colorIsAuto: false,
    colorIsHeading: false,
    size: 4,
    eraserSize: 16,           // dedicated eraser thickness (CSS px radius)
    brush: BRUSH_DEFS[0].id,  // id of the default brush for new strokes
    mode: 'normal',           // stroke composite mode for new strokes (see STROKE_MODES)
    blend: false,             // Hush delta #38: highlighter strokes drawn from here
                              //   bake into the multiply-blended target
    blendDefault: false,      // Hush delta #38: what a stroke with no `blend` of its
                              //   own does — set per notebook by the host
    strokes: [],              // ordered list of committed strokes (bottom→top by layer)
    active: null,             // in-progress stroke
    activePointerId: null,
    suppressedPointerId: null,
    lastRecorded: null,
    dirty: false,
    rafId: 0,
    nextId: 1,
    nextLayerId: 1,
    nextLayerNum: 1,          // monotonic counter used to name "Layer N"
    layers: [],               // [{ id, name, locked, hidden }] — index 0 = top
    activeLayerId: 0,
    longPressTimer: 0,
    longPressAnchor: null,
    longPressPointer: null,
    longPressMs: LONG_PRESS_MS_DEFAULT,  // Hush delta #11: configurable via setLongPressMs()
    pencilOnly: false,        // Hush delta #18: when true, only pointerType="pen" can start a stroke
    straightLine: false,      // Hush delta #37: when true, a draw stroke keeps only its
                              // anchor + the live point, so a drag reads as a ruled A→B line
    fingerHoldPointer: null,  // Hush delta #19: pointerId of a finger waiting on the long-press timer
    fingerHoldClient: null,   // Hush delta #33: that finger's landing point in client px
    fingerPanPointer: null,   // Hush delta #41: pointerId of a finger that is panning
                              // (pencil-only mode lets fingers hold-to-select without drawing)
    previewingIds: null,      // Set<id> currently rendered to previewCanvas
    previewingTiles: null,    // tile keys currently held out of doneCanvas
  };

  // Seed with a single default layer.
  (function seedLayers() {
    const id = state.nextLayerId++;
    state.layers.push({ id, name: `Layer ${state.nextLayerNum++}`, locked: false, hidden: false });
    state.activeLayerId = id;
  })();

  function findLayer(id) { return state.layers.find((l) => l.id === id) || null; }
  function layerIndex(id) { return state.layers.findIndex((l) => l.id === id); }
  function activeLayer() { return findLayer(state.activeLayerId); }

  // --------- canvas setup & DPR handling ---------
  const doneCtx = doneCanvas.getContext('2d');
  const previewCtx = previewCanvas.getContext('2d');
  const liveCtx = liveCanvas.getContext('2d');
  const hlCtx = hlCanvas ? hlCanvas.getContext('2d') : null;
  // Hush delta #38: the live canvas moves between the ordinary wrapper and
  // the multiply-blended highlight wrapper so an in-progress highlighter
  // stroke reads exactly like the baked one — otherwise it paints as flat
  // slab ink for the length of the drag and snaps to the blended look on
  // release. Reparenting an element does not touch its backing store, and
  // it happens on a brush switch, never per frame.
  const liveHome = liveCanvas.parentElement;
  // Where in the ordinary wrapper the live canvas belongs: BEFORE the SVG
  // overlay. `appendChild` would put it back at the end, i.e. above the
  // eraser cursor and the selection chrome, so the ink would paint over
  // the very affordances it is meant to sit under.
  const liveAnchor = liveCanvas.nextSibling;
  let liveInHlHost = false;
  /** The wrapper only blends (and only gets promoted) while it has
   *  something in it: baked highlighter ink, or the live canvas during a
   *  highlighter stroke. */
  function setHighlightHostActive() {
    if (!hlHost) return;
    const active = liveInHlHost || renderer.isHighlightBacked();
    hlHost.style.mixBlendMode = active ? 'multiply' : 'normal';
    hlHost.style.willChange = active ? 'transform' : 'auto';
  }
  function syncLiveBlendHost() {
    if (!hlHost || !liveHome) return;
    liveInHlHost = state.mode === 'highlighter' && state.blend;
    const parent = liveInHlHost ? hlHost : liveHome;
    if (liveCanvas.parentElement !== parent) {
      if (parent === hlHost) parent.appendChild(liveCanvas);
      else parent.insertBefore(liveCanvas, liveAnchor);
    }
    setHighlightHostActive();
  }
  // Hush delta #31: the done target swaps between doneCanvas and
  // blitCanvas at each re-anchor, so anything touching "the done
  // canvas" after engine construction resolves it via
  // renderer.getDoneCtx() / getSpareCtx() — the captured `doneCtx`
  // is only the INITIAL binding handed to the renderer.
  let cssWidth = 0, cssHeight = 0, dpr = 1;

  /** Hush delta #39: the live and preview overlays are backed lazily.
   *
   *  Each is a world-sized canvas — 67 MB at 4096² — and each is empty
   *  except while a stroke is in flight (live) or a selection is
   *  mid-transform (preview). Reading a document touches neither, and
   *  the document that can least afford to carry them is a proofread
   *  PDF, where fifty page rasters compete for the same memory and the
   *  user is scrolling rather than drawing. Measured on a fifty-page
   *  proof at an iPad-sized viewport, the two of them are 134 MB of a
   *  502 MB page. So both start at 1x1 and are backed only while the
   *  user can draw — the same trade delta #38 makes for the highlight
   *  pair.
   *
   *  Every other site touching them is a `clearCtx`, which on a 1x1
   *  canvas is a correct no-op.
   *
   *  **Backed on the tool switch, not on the first stamp.** Assigning
   *  `canvas.width` reallocates the backing — the IOSurface churn delta
   *  #27 exists to avoid — so doing it on the first pointermove of a
   *  stroke puts that stall inside the gesture. Measured in a browser
   *  harness, it dropped the stroke outright on a third of attempts.
   *  `setOverlaysBacked` moves it to the host's `setDrawingActive`, i.e.
   *  entering and leaving drawing mode, where a stall is expected and
   *  invisible — and deliberately *not* to `setInputEnabled`, which also
   *  flips off for a transient pan and would churn 134 MB twice per pan
   *  gesture. The calls at the two paint sites stay as a safety net: a
   *  no-op once backed, and a guarantee that no stamp can land on a 1x1
   *  canvas if some path reaches them without the mode signal. */
  function ensureOverlayBacked(canvas, ctx) {
    const pxW = Math.max(1, Math.round(cssWidth * dpr));
    const pxH = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width === pxW && canvas.height === pxH) return;
    canvas.width = pxW;
    canvas.height = pxH;
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
  }

  function releaseOverlay(canvas) {
    if (canvas.width <= 1) return;
    canvas.width = 1;
    canvas.height = 1;
  }

  function clearCtx(ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  function resize(width, height) {
    dpr = getDprFn();
    cssWidth = width;
    cssHeight = height;
    const pxW = Math.max(1, Math.round(width * dpr));
    const pxH = Math.max(1, Math.round(height * dpr));
    // Both members of the delta-#31 swap pair get sized (roles are
    // irrelevant for sizing — identity-guarded either way).
    // Delta #38: the highlight pair joins the sizing pass only once it
    // holds ink; before that it is 1x1 and sizing it would allocate two
    // world-sized backings for a notebook that has no highlighter in it.
    const hlBackedCanvases = hlCanvas && renderer.isHighlightBacked()
      ? [hlCanvas, ...(hlBlitCanvas ? [hlBlitCanvas] : [])]
      : [];
    // Delta #39: same rule for the live / preview overlays — they join
    // the sizing pass only once something has painted into them.
    const lazyOverlays = [previewCanvas, liveCanvas].filter((c) => c.width > 1);
    for (const canvas of [doneCanvas, ...(blitCanvas ? [blitCanvas] : []), ...lazyOverlays, ...hlBackedCanvases]) {
      // Hush delta #27: skip the backing-store write when the pixel
      // size is unchanged — assigning canvas.width always clears the
      // canvas AND can reallocate the backing (multi-hundred-MB
      // IOSurface churn on iPad at 4096² × three stage canvases; a
      // measured 0.8-1.5 s stall per re-anchor resize). With the DPR
      // capped against MAX_BACKING_PIXELS the pixel size is constant
      // across worldSize changes on high-DPR devices, so most resizes
      // only need the transform + rebake below. The skipped implicit
      // clear is covered: fullRebake clears the done canvas and the
      // preview/live canvases are cleared explicitly.
      if (canvas.width !== pxW) canvas.width = pxW;
      if (canvas.height !== pxH) canvas.height = pxH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    for (const ctx of [renderer.getDoneCtx(), renderer.getSpareCtx(), previewCtx, liveCtx,
                       ...renderer.getHighlightCtxs()]) {
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
    }
    // Rebake from the stored stroke list so resizing or first-paint matches.
    renderer.fullRebake();
    // Preview/live are transient; clear them — but only when they can
    // hold pixels (Hush delta #28: a full-surface clear costs ~250 ms
    // commit-side on iPad-class WebKit; when the backing was just
    // reallocated the canvases are already blank, and when it wasn't,
    // empty overlays have nothing to clear).
    const hadPreviewPixels = !!state.previewingIds;
    state.previewingIds = null;
    state.previewingTiles = null;
    if (hadPreviewPixels) clearCtx(previewCtx);
    if (state.active) clearCtx(liveCtx);
  }

  // --------- wire up subsystems ---------
  const atlas = createAtlasCache({
    brushUrl,            // Hush delta #3: pass-through of the bundler-resolved URL.
    onAtlasReady(brushId) {
      // When a PNG lands, repaint existing strokes that use this brush, and
      // notify the UI so thumbnails can refresh.
      const needsRepaint = brushId === state.brush ||
        state.strokes.some((s) => (s.brush || BRUSH_DEFS[0].id) === brushId);
      if (needsRepaint) renderer.repaintAll();
      if (onBrushAtlasLoaded) onBrushAtlasLoaded(brushId);
    },
  });

  function isStrokeHidden(s) {
    // Hush delta #8: pocketed strokes are rendered in the pocket tray
    // via an offscreen blit, not in the world-space done canvas. Hide
    // them here so they don't double up. Custom `pocketed` field is
    // set by the sync shim when state.shapes[i].pocketed changes.
    if (s.pocketed) return true;
    const L = findLayer(s.layerId);
    return !!(L && L.hidden);
  }
  function isStrokeProtected(s) {
    const L = findLayer(s.layerId);
    return !!(L && (L.locked || L.hidden));
  }

  const renderer = createRenderer({
    doneCtx,
    hlCtx,
    // Hush delta #38: the highlight pair is 1x1 until the first
    // highlighter stroke needs it. Sizing it here (rather than in the
    // host's own pass) keeps the "backed" decision and the backing write
    // in one place, and re-uses the DPR / transform the stage canvases
    // already agreed on.
    onHighlightBacking: () => {
      if (!hlCanvas) return;
      const pxW = Math.max(1, Math.round(cssWidth * dpr));
      const pxH = Math.max(1, Math.round(cssHeight * dpr));
      for (const canvas of [hlCanvas, ...(hlBlitCanvas ? [hlBlitCanvas] : [])]) {
        if (canvas.width !== pxW) canvas.width = pxW;
        if (canvas.height !== pxH) canvas.height = pxH;
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
      }
      for (const ctx of renderer.getHighlightCtxs()) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.imageSmoothingEnabled = true;
      }
      setHighlightHostActive();
    },
    clearCtx,
    getStrokes: () => state.strokes,
    getTintedAtlas: (brushId, color, diameter) => atlas.getTintedAtlas(brushId, color, diameter),
    options: OPTIONS,
    isVisible: (s) => !isStrokeHidden(s),
    // Hush delta #38: a stroke's own switch, else the notebook's default
    // (strokes drawn before the switch existed carry nothing).
    isBlended: (s) => (s.blend === undefined ? state.blendDefault : !!s.blend),
    hlBlitCanvas,
    // Hush delta #26: the streamline cache must never serve the active
    // stroke — its points array grows (and its last point mutates) in
    // place while the array identity stays stable, which is exactly the
    // case identity keying can't see.
    isActive: (s) => s === state.active,
    // Hush delta #29: attached helper for readback-free done-canvas
    // shifts — see shiftDoneCanvas in stroke-render.js.
    blitCanvas,
  });

  const eraser = createEraseController({
    getStrokes: () => state.strokes,
    allocId: () => state.nextId++,
    renderer,
    onStrokesSliced,
    isProtected: isStrokeProtected,
  });

  // --------- rAF batching ---------
  function scheduleRender() {
    if (state.rafId) return;
    state.rafId = requestAnimationFrame(render);
  }
  function render() {
    state.rafId = 0;
    if (!state.dirty) return;
    state.dirty = false;
    const a = state.active;
    if (!a) {
      clearCtx(liveCtx);
      return;
    }
    if (a.tool === 'erase' || a.tool === 'slice') {
      clearCtx(liveCtx);
      const p = a.points[a.points.length - 1];
      const r = max(2, state.eraserSize);
      eraserCursor.setAttribute('cx', p.x);
      eraserCursor.setAttribute('cy', p.y);
      eraserCursor.setAttribute('r', r);
      eraserCursor.setAttribute('visibility', 'visible');
      if (a.tool === 'slice') eraser.sliceStrokesAt(p.x, p.y, r);
      else eraser.eraseStrokesAt(p.x, p.y, r);
      return;
    }
    // Draw tool: re-stamp the whole active stroke each frame. The stamper is
    // O(N) and the active stroke is bounded in practice — fast enough to feel
    // live on an iPad Pro, and avoids the ghost-stamp problem that a partial
    // incremental redraw would hit whenever the streamliner retroactively
    // nudges a recent point.
    ensureOverlayBacked(liveCanvas, liveCtx); // delta #39
    clearCtx(liveCtx);
    renderer.renderStroke(liveCtx, a);
  }

  // --------- point capture ---------
  function getPoint(e) {
    const raw = e.pressure;
    let pressure;
    if (e.pointerType === 'pen' && raw > 0) pressure = min(1, raw * 1.25);
    else if (raw > 0 && raw !== 0.5 && raw < 1) pressure = min(1, raw * 1.25);
    else pressure = 0.5;
    const local = toLocal({ x: e.clientX, y: e.clientY });
    // Hush delta #21: capture the event timestamp per point so the
    // ML Kit ink recognizer sees real pen velocity. Only deltas
    // within a stroke are meaningful (timeStamp is page-relative).
    return { x: local.x, y: local.y, pressure, t: e.timeStamp };
  }

  // --------- long-press timer ---------
  function armLongPress(point, pointerId, ms = state.longPressMs) {
    cancelLongPress();
    state.longPressAnchor = { x: point.x, y: point.y };
    state.longPressPointer = pointerId;
    state.longPressTimer = setTimeout(() => {
      state.longPressTimer = 0;
      if (state.active) {
        state.active = null;
        clearCtx(liveCtx);
        eraserCursor.setAttribute('visibility', 'hidden');
      }
      const pid = state.longPressPointer;
      const anchor = state.longPressAnchor;
      state.suppressedPointerId = pid;
      // Hush delta #41: a finger held still selects — the marquee (or
      // the move of a live selection) a dragged finger used to start.
      if (onFingerPan && onFingerDragSelect && state.fingerHoldPointer === pid) {
        // Hush delta #42: pass the finger's client point along.
        const client = state.fingerHoldClient;
        state.fingerHoldPointer = null;
        state.fingerHoldClient = null;
        onFingerDragSelect({ pointerId: pid, point: anchor, client });
        return;
      }
      onLongPress && onLongPress({ pointerId: pid, point: anchor });
    }, ms);
  }
  function cancelLongPress() {
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = 0;
    }
    state.longPressAnchor = null;
    state.longPressPointer = null;
  }

  /** Give back the SVG's pointer capture for `pid`, if it holds one.
   *  Both guards matter: `hasPointerCapture` keeps this from throwing on
   *  a pointer we never captured, and the try/catch covers a pointer the
   *  browser has already retired. */
  function releaseCapture(pid) {
    if (pid === null || pid === undefined) return;
    try {
      if (svg.hasPointerCapture(pid)) svg.releasePointerCapture(pid);
    } catch { /* pointer already gone */ }
  }

  // --------- pointer handlers ---------
  function onPointerDown(e) {
    if (state.tool !== 'draw' && state.tool !== 'erase' && state.tool !== 'slice') {
      // Hush delta #33: the finger marquee / hold-lasso borrows select
      // mode from whatever brush the user was on. Putting the pencil
      // down is unambiguously "I want to keep drawing", so hand the
      // brush back and let this very contact start the stroke —
      // otherwise the pen silently does nothing until the user
      // remembers to tap empty canvas. The host only says yes for a
      // *borrowed* select; the toolbar's own Lasso keeps the pen
      // lassoing.
      if (!(state.tool === 'select' && e.pointerType === 'pen'
            && onPenResumeDraw && onPenResumeDraw())) return;
    }
    if (state.tool === 'draw') {
      const L = activeLayer();
      if (L && (L.locked || L.hidden)) return;
    }
    // Hush delta #18: pencil-only mode rejects every non-pen contact
    // for *drawing*. Hush delta #19: fingers can still hold-to-select
    // — we arm the long-press timer on a finger contact without
    // seeding an active stroke. A drift or release before the timer
    // fires drops the gesture; on timeout the existing onLongPress
    // handoff promotes the finger into a lasso pointer.
    if (state.pencilOnly && e.pointerType !== 'pen' && e.pointerType !== 'mouse') {
      if (state.tool !== 'draw' && state.tool !== 'erase' && state.tool !== 'slice') return;
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target !== svg) return;
      // A second finger landing while a hold is in flight is the
      // start of a multi-touch gesture — drop the candidate hold so
      // the gesture recogniser can claim the burst.
      if (state.fingerHoldPointer !== null) {
        cancelLongPress();
        state.fingerHoldPointer = null;
        return;
      }
      try { svg.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
      const fp = getPoint(e);
      state.fingerHoldPointer = e.pointerId;
      state.fingerHoldClient = { x: e.clientX, y: e.clientY };
      armLongPress(fp, e.pointerId, onFingerPan ? FINGER_HOLD_MS : state.longPressMs);
      return;
    }
    if (e.button !== undefined && e.button !== 0) return;
    // Selection chrome (handles, bbox, lasso path) lives inside the
    // SVG with `pointer-events: auto` so it stays interactive while
    // the SVG root is non-capturing in non-pen modes. Pointerdowns on
    // those elements still bubble to this listener; without this
    // bail, every handle click would also seed a brand-new stroke at
    // the click position.
    if (e.target !== svg) return;
    // Defensive: if a stroke is already in flight from a different
    // pointer, treat the new contact as the start of a multi-touch
    // gesture (the gestures recogniser may also intercept this in its
    // capture-phase listener; this branch is the backstop). Cancel
    // the in-flight stroke and don't open a second one — committing
    // both would draw a stray dot at each finger.
    if (state.active && state.activePointerId !== null && state.activePointerId !== e.pointerId) {
      cancelLongPress();
      state.active = null;
      state.activePointerId = null;
      state.suppressedPointerId = null;
      clearCtx(liveCtx);
      eraserCursor.setAttribute('visibility', 'hidden');
      return;
    }
    try { svg.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
    const p = getPoint(e);
    const isPen = e.pointerType === 'pen';
    state.active = {
      id: state.nextId++,
      tool: state.tool,
      color: state.color,
      size: state.size,
      brush: state.brush,
      mode: state.mode,
      layerId: state.activeLayerId,
      isPen,
      points: [p],
      ...(state.mode === 'highlighter' ? { blend: state.blend } : {}),
      ...(state.colorIsAuto ? { colorIsAuto: true } : {}),
      ...(state.colorIsHeading ? { colorIsHeading: true } : {}),
    };
    // `lastRecorded` is the threshold reference for the
    // close-enough-to-replace check in extendStroke. Store a
    // *copy* of p, not the reference itself — `state.active.points`
    // already holds the original p, and a re-anchor's bulk shift
    // walks both `state.strokes` and `state.active.points` to
    // translate each point. If `lastRecorded` shared the same
    // object, the explicit shift on `state.lastRecorded` would
    // double-shift that one point and the user would see it drift
    // away from the rest of the stroke as the camera pans.
    state.lastRecorded = { x: p.x, y: p.y };
    state.activePointerId = e.pointerId;
    state.suppressedPointerId = null;
    state.dirty = true;
    armLongPress(p, e.pointerId);
    if (state.tool === 'erase' || state.tool === 'slice') {
      svg.classList.add('erasing');
      // Snapshot for the diff. Both erase and slice use the same session
      // machinery; the first cursor sample fires here so a quick tap acts
      // at the down-point too.
      eraser.beginSliceSession();
      const r = max(2, state.eraserSize);
      if (state.tool === 'slice') eraser.sliceStrokesAt(p.x, p.y, r);
      else eraser.eraseStrokesAt(p.x, p.y, r);
    }
    scheduleRender();
  }

  function extendStroke(p) {
    const a = state.active;
    if (!a) return;
    // Hush delta #37: straight-line mode. The stroke is pinned to two
    // points — where the pen went down and where it is now — so the live
    // preview is the line the release will commit. Erase and slice are
    // path-following operations and keep their full sample trail.
    if (state.straightLine && a.tool === 'draw') {
      // Pressure comes from the anchor rather than the moving end: a
      // ruled line that tapers because the user eased off mid-drag reads
      // as a mistake, not as a line.
      const end = { ...p, pressure: a.points[0].pressure };
      if (a.points.length < 2) a.points.push(end);
      else a.points[1] = end;
      // The active stroke is never streamline-cached (see delta #26), so
      // replacing the endpoint in place is safe.
      state.lastRecorded = { x: p.x, y: p.y };
      state.dirty = true;
      checkLongPressDrift(p);
      return;
    }
    const last = state.lastRecorded;
    const dx = p.x - last.x, dy = p.y - last.y;
    if (dx * dx + dy * dy < 1) {
      a.points[a.points.length - 1] = p;
    } else {
      a.points.push(p);
      // Copy, not the same reference — see onPointerDown for the
      // re-anchor double-shift this avoids.
      state.lastRecorded = { x: p.x, y: p.y };
    }
    state.dirty = true;
    checkLongPressDrift(p);
  }

  /** A contact that has wandered past the tap tolerance isn't a hold any
   *  more — drop the pending hold-to-lasso timer. */
  function checkLongPressDrift(p) {
    if (!state.longPressTimer || !state.longPressAnchor) return;
    const ax = p.x - state.longPressAnchor.x;
    const ay = p.y - state.longPressAnchor.y;
    if (ax * ax + ay * ay > LONG_PRESS_MOVE_THRESHOLD_2) cancelLongPress();
  }

  function onPointerMove(e) {
    if (e.pointerId === state.suppressedPointerId) return;
    // Hush delta #41: a panning finger only moves the camera.
    if (state.fingerPanPointer !== null && e.pointerId === state.fingerPanPointer) {
      onFingerPan({ phase: 'move', pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY });
      return;
    }
    // Hush delta #19 / #33: a finger waiting on the hold-to-lasso timer
    // has drifted. Held still it becomes a freehand lasso; dragged it
    // becomes a rectangle marquee (`onFingerDragSelect`) so the user can
    // sweep a selection without putting the pencil down. Hosts that
    // don't wire the hook keep the old behaviour: drop the gesture.
    if (state.fingerHoldPointer !== null && e.pointerId === state.fingerHoldPointer) {
      if (state.longPressTimer && state.longPressAnchor) {
        const c = state.fingerHoldClient;
        const cx = c ? e.clientX - c.x : 0;
        const cy = c ? e.clientY - c.y : 0;
        if (cx * cx + cy * cy > FINGER_DRAG_THRESHOLD_2) {
          const pid = state.fingerHoldPointer;
          const anchor = { x: state.longPressAnchor.x, y: state.longPressAnchor.y };
          cancelLongPress();
          state.fingerHoldPointer = null;
          state.fingerHoldClient = null;
          // Hush delta #41: dragged before the hold fired — a pan.
          if (onFingerPan) {
            state.fingerPanPointer = pid;
            onFingerPan({ phase: 'start', pointerId: pid, clientX: c.x, clientY: c.y });
            onFingerPan({ phase: 'move', pointerId: pid, clientX: e.clientX, clientY: e.clientY });
            return;
          }
          if (onFingerDragSelect) {
            // Suppress this pointer for the stroke path; the selection
            // engine owns its move / up events from here.
            state.suppressedPointerId = pid;
            onFingerDragSelect({ pointerId: pid, point: anchor });
          }
        }
      }
      return;
    }
    if (!state.active) return;
    // Only the pointer that started the stroke extends it. Without
    // this, a second finger landing on the canvas (e.g. during a
    // 2-finger undo gesture) appends its position to the active
    // stroke — the user sees a stray straight line between fingers.
    // The gesture recogniser cancels the stroke once it qualifies as
    // a tap, but a single pointermove can land first.
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) return;
    const events = !isIOS && typeof e.getCoalescedEvents === 'function'
      ? e.getCoalescedEvents()
      : [e];
    for (let i = 0; i < events.length; i++) extendStroke(getPoint(events[i]));
    scheduleRender();
  }

  function endStroke() {
    cancelLongPress();
    const a = state.active;
    state.active = null;
    state.activePointerId = null;
    if (!a) return;
    if (a.tool === 'erase' || a.tool === 'slice') {
      clearCtx(liveCtx);
      // Commit one history-worthy event for the whole drag.
      eraser.endSliceSession();
      return;
    }
    // Commit: draw to the stroke's bake target and clear live on the same
    // frame so there's no gap. Delta #38: which target that is depends on
    // the stroke's mode, so the renderer picks.
    renderer.bakeStroke(a);
    clearCtx(liveCtx);
    const insertIdx = insertStrokeIntoLayer(a, a.layerId);
    renderer.addToIndex(a);
    if (insertIdx !== state.strokes.length - 1) {
      // Stroke was inserted beneath existing strokes in higher layers; those
      // strokes' tiles need a rebake so overlaps composite in the right order.
      renderer.rebakeTiles(a.tiles);
    }
    if (onStrokeAdded) onStrokeAdded(a, insertIdx);
  }

  // Inserts `stroke` at the top of its layer's contiguous block inside
  // state.strokes (which is kept sorted bottom-layer first). Returns the
  // resulting index.
  function insertStrokeIntoLayer(stroke, layerId) {
    const k = layerIndex(layerId);
    let lastAtOrBelow = -1;
    for (let i = 0; i < state.strokes.length; i++) {
      if (layerIndex(state.strokes[i].layerId) >= k) lastAtOrBelow = i;
    }
    const at = lastAtOrBelow + 1;
    state.strokes.splice(at, 0, stroke);
    return at;
  }

  // Resort state.strokes by layer z-order (bottom layer first). Uses the
  // native stable sort so per-layer stroke order is preserved.
  function resortStrokesByLayer() {
    state.strokes.sort((a, b) => layerIndex(b.layerId) - layerIndex(a.layerId));
  }

  function onPointerUp(e) {
    if (state.fingerPanPointer !== null && e.pointerId === state.fingerPanPointer) {
      state.fingerPanPointer = null;
      releaseCapture(e.pointerId);
      onFingerPan({ phase: 'end', pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY });
      return;
    }
    if (e.pointerId === state.suppressedPointerId) {
      state.suppressedPointerId = null;
      // Long-press fired and the lasso took over; clear the finger
      // tracker too in case this pointer was the held finger.
      if (state.fingerHoldPointer === e.pointerId) {
        state.fingerHoldPointer = null;
        state.fingerHoldClient = null;
      }
      svg.classList.remove('erasing');
      eraserCursor.setAttribute('visibility', 'hidden');
      return;
    }
    // Hush delta #19 / #33: finger lifted before the long-press fired
    // and without drifting far enough to sweep a marquee — that's a
    // tap, which clears the selection (`onFingerTap`). Don't fall
    // through to the stroke commit branch; there's no active stroke.
    //
    // Reaching here already excludes every other reading of the
    // contact: a drift cleared fingerHoldPointer on promotion, the
    // long-press timer firing routes the lift through the
    // suppressedPointerId branch above, and a second finger landing
    // makes the gesture recogniser call cancelActiveStroke(), which
    // clears the tracker — so a two-finger tap never lands here.
    if (state.fingerHoldPointer !== null && e.pointerId === state.fingerHoldPointer) {
      cancelLongPress();
      state.fingerHoldPointer = null;
      state.fingerHoldClient = null;
      try { svg.releasePointerCapture(e.pointerId); } catch {}
      if (onFingerTap) onFingerTap();
      return;
    }
    if (!state.active) return;
    // Mirror the pointermove guard: only the active pointer's lift
    // commits the stroke. Ignoring foreign pointerups stops a second
    // finger lifting (during a 2-finger undo) from extending and
    // committing the in-flight stroke.
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) return;
    try { svg.releasePointerCapture(e.pointerId); } catch {}
    extendStroke(getPoint(e));
    endStroke();
    svg.classList.remove('erasing');
    eraserCursor.setAttribute('visibility', 'hidden');
  }

  svg.addEventListener('pointerdown', onPointerDown);
  document.body.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  // --------- preview transform pipeline ---------
  // idsSet comparison: previewTransform is called on every pointermove during
  // a drag, but the selection set only changes on pointerdown. We rebake the
  // done layer (excluding selected ids) only on the first call for a given
  // set, then just redraw the preview canvas on subsequent calls.
  function previewTransform(idsSet, transform) {
    if (transform == null) {
      clearCtx(previewCtx);
      if (state.previewingIds) {
        // Restore the done canvas for the tiles the selection was hiding.
        renderer.rebakeTiles(state.previewingTiles);
        state.previewingIds = null;
        state.previewingTiles = null;
      }
      return;
    }
    if (!setsEqual(state.previewingIds, idsSet)) {
      // Collect the tiles the selected strokes currently occupy on done and
      // rebake them without those strokes. Subsequent preview frames only
      // have to redraw the preview canvas.
      const selected = [];
      for (const s of state.strokes) if (idsSet.has(s.id)) selected.push(s);
      const tiles = renderer.tilesForStrokes(selected);
      renderer.rebakeTiles(tiles, idsSet);
      state.previewingIds = new Set(idsSet);
      state.previewingTiles = tiles;
    }
    ensureOverlayBacked(previewCanvas, previewCtx); // delta #39
    clearCtx(previewCtx);
    const xf = xformFromDescriptor(transform);
    for (const s of state.strokes) {
      if (idsSet.has(s.id)) renderer.renderStroke(previewCtx, s, xf);
    }
  }

  function commitTransform(idsSet, fn, sizeScale) {
    const entries = [];
    // Gather the tiles both before and after the transform so rebake sweeps
    // clean the old position and paints the new one in one pass.
    const dirty = new Set();
    if (state.previewingTiles) for (const k of state.previewingTiles) dirty.add(k);
    const scale = (typeof sizeScale === 'number' && sizeScale > 0) ? sizeScale : 1;
    for (const s of state.strokes) {
      if (!idsSet.has(s.id)) continue;
      const before = s.points;
      const after = before.map((p) => {
        const [x, y] = fn(p.x, p.y);
        return { x, y, pressure: p.pressure, t: p.t };
      });
      s.points = after;
      // Proportional resize also scales the brush thickness so
      // strokes shrink / grow visually as their bbox does. Caller
      // omits sizeScale (or passes 1) for translation-only commits.
      if (scale !== 1) s.size = Math.max(0.5, s.size * scale);
      // Re-index at the new bbox; collect both old and new tiles as dirty.
      if (s.tiles) for (const k of s.tiles) dirty.add(k);
      renderer.removeFromIndex(s);
      renderer.addToIndex(s);
      for (const k of s.tiles) dirty.add(k);
      entries.push({ id: s.id, before, after });
    }
    clearCtx(previewCtx);
    state.previewingIds = null;
    state.previewingTiles = null;
    renderer.rebakeTiles(dirty);
    if (entries.length && onStrokesTransformed) onStrokesTransformed(entries);
  }

  // Hush delta #20: shift every stored stroke's points by (dx, dy)
  // in engine-local coords. The host calls this when it re-anchors
  // the wrapper world-origin so the canvas backing follows the
  // camera; the world positions stay constant because the host also
  // shifts originX/originY by (-dx, -dy) at the same time. Active
  // stroke + lastRecorded + longPressAnchor get the same shift so a
  // re-anchor that lands mid-stroke (rare — gesture-pan cancels the
  // active stroke first) doesn't snap the live overlay. The caller
  // is expected to follow up with `fullRebake()` (or the delta #25
  // blit path below); we drop preview bookkeeping here because the
  // cached tile keys are stale at the new origin, and clear the live
  // + preview canvases because their pixels were stamped at the OLD
  // local coords. If an active stroke is in flight, scheduleRender()
  // so the next rAF re-stamps it at the new local coords — without
  // that the user's last committed line would visibly smear for a
  // frame against the world during a camera pan that triggers a
  // re-anchor.
  function translateAllStrokePoints(dx, dy) {
    if (dx === 0 && dy === 0) return;
    for (const s of state.strokes) {
      const pts = s.points;
      for (let i = 0; i < pts.length; i++) {
        pts[i].x += dx;
        pts[i].y += dy;
      }
      // Hush delta #26: the streamline cache keys on points-array
      // identity, and the in-place shift above is exactly the case
      // identity keying can't see. Streamlining is translation-
      // invariant, so shift the cached streamline points alongside —
      // deleting the cache here instead would forfeit the win on the
      // very path (re-anchor) that needs it most.
      const c = s._streamCache;
      if (c) {
        if (c.pointsRef === pts) {
          const cp = c.pts;
          for (let i = 0; i < cp.length; i++) {
            cp[i].point[0] += dx;
            cp[i].point[1] += dy;
          }
        } else {
          s._streamCache = null;
        }
      }
    }
    if (state.active) {
      const pts = state.active.points;
      for (let i = 0; i < pts.length; i++) {
        pts[i].x += dx;
        pts[i].y += dy;
      }
      // The active stroke is never cached (see isActive above), but a
      // stale cache from before it went active would now be wrong.
      if (state.active._streamCache) state.active._streamCache = null;
    }
    if (state.lastRecorded) {
      state.lastRecorded.x += dx;
      state.lastRecorded.y += dy;
    }
    if (state.longPressAnchor) {
      state.longPressAnchor.x += dx;
      state.longPressAnchor.y += dy;
    }
    // Hush delta #28: only clear the live / preview overlays when they
    // can actually hold pixels (an active stroke / a live preview
    // transform). Each full-surface clear on a world-sized canvas costs
    // ~a quarter second at COMMIT time on iPad-class WebKit (the JS
    // records cheaply; the rasterizer pays after we return), and during
    // a plain pan — the overwhelmingly common re-anchor — both overlays
    // are empty, so the old unconditional clears tripled the felt
    // re-anchor stall for nothing. The emptiness signals are reliable:
    // the live canvas only holds ink while `state.active` exists
    // (endStroke / cancel clear it), and the preview canvas only while
    // `previewingIds` is set (null-transform / commit clear it).
    const hadPreviewPixels = !!state.previewingIds;
    state.previewingIds = null;
    state.previewingTiles = null;
    if (state.active) clearCtx(liveCtx);
    if (hadPreviewPixels) clearCtx(previewCtx);
    if (state.active) {
      state.dirty = true;
      scheduleRender();
    }
  }

  // Fire off PNG atlas loads. Procedural fallbacks carry the engine until the
  // PNGs finish decoding; as each lands the affected strokes repaint in place.
  atlas.loadPngBrushes();

  return {
    // --- config ---
    setTool(t) {
      if (state.tool === t) return;
      state.tool = t;
      if (state.active) {
        // Abandoning an active erase/slice mid-drag: commit whatever was
        // changed so the drag isn't silently discarded into a non-undoable
        // state.
        if (state.active.tool === 'erase' || state.active.tool === 'slice') {
          eraser.endSliceSession();
        }
        state.active = null;
        clearCtx(liveCtx);
      }
      cancelLongPress();
      svg.classList.remove('erasing');
      eraserCursor.setAttribute('visibility', 'hidden');
    },
    // Abort the in-flight stroke without committing it. Called by the gesture
    // recogniser when a second finger lands to promote the burst into a
    // multi-touch gesture.
    cancelActiveStroke() {
      // Hush delta #35: hand back the pointer capture the first contact
      // took, not just the stroke state.
      //
      // Both pointerdown paths call `svg.setPointerCapture()` — the
      // pencil-only finger-hold arm (delta #19) and a normal stroke. When
      // the second finger promotes the burst into a gesture, releasing
      // that capture is what keeps iPadOS from cancelling the first
      // contact outright: a captured touch pointer that is still held
      // when a multi-touch gesture begins gets a `pointercancel`, which
      // drops the recogniser to one tracked contact and so below the two
      // it needs — two-finger pan and pinch then simply never engage.
      // It reads as intermittent because it depends on whether the first
      // finger's landing armed a capture before the second arrived, and
      // it never appeared outside pen mode because everywhere else the
      // SVG is non-capturing and the canvas's own touch handlers run.
      releaseCapture(state.fingerHoldPointer);
      releaseCapture(state.activePointerId);
      // Hush delta #41: a one-finger pan gives way to the gesture.
      if (state.fingerPanPointer !== null) {
        const pid = state.fingerPanPointer;
        releaseCapture(pid);
        state.fingerPanPointer = null;
        onFingerPan && onFingerPan({ phase: 'end', pointerId: pid, clientX: 0, clientY: 0 });
      }
      // Hush delta #19: a second finger landing also kills any
      // pending finger-hold so the multi-touch gesture (pan / pinch /
      // tap) wins over the lasso handoff.
      if (state.fingerHoldPointer !== null) {
        cancelLongPress();
        state.fingerHoldPointer = null;
        state.fingerHoldClient = null;
      }
      if (!state.active) return false;
      // For an erase/slice drag, drop the snapshot without firing — the
      // multi-touch gesture is going to undo any change the first finger did.
      if (state.active.tool === 'erase' || state.active.tool === 'slice') {
        eraser.discardSliceSession();
      }
      cancelLongPress();
      state.active = null;
      state.activePointerId = null;
      state.suppressedPointerId = null;
      clearCtx(liveCtx);
      svg.classList.remove('erasing');
      eraserCursor.setAttribute('visibility', 'hidden');
      return true;
    },
    setColor(c) { state.color = c; },
    /** Toggle the theme-tracking flag for the next stroke. Pass
     *  "auto" to tag with theme.foreground, "heading" for
     *  theme.headingColor, or null/undefined for an explicit colour.
     *  Existing strokes keep whatever flag they had — this only
     *  affects strokes created after the call. */
    setColorAutoSource(source) {
      state.colorIsAuto = source === 'auto';
      state.colorIsHeading = source === 'heading';
    },
    setSize(n) { state.size = +n; },
    setEraserSize(n) { state.eraserSize = max(2, +n); },
    getEraserSize() { return state.eraserSize; },
    setBrush(id) {
      if (!BRUSH_DEFS.some((b) => b.id === id)) return;
      state.brush = id;
    },
    setMode(mode) {
      if (!STROKE_MODES[mode]) return;
      state.mode = mode;
      syncLiveBlendHost();
    },
    /** Hush delta #38: whether highlighter strokes drawn from here bake
     *  into the multiply-blended target. */
    setBlend(on) {
      const next = !!on;
      if (state.blend === next) return;
      state.blend = next;
      syncLiveBlendHost();
    },
    getBlend() { return state.blend; },
    /** Hush delta #38: what a stroke with no `blend` of its own does.
     *  Changing it moves strokes between the two bake targets, so the
     *  whole canvas has to be repainted. */
    setHighlightBlendDefault(on) {
      const next = !!on;
      if (state.blendDefault === next) return;
      state.blendDefault = next;
      renderer.repaintAll();
    },
    getBrushList() {
      return BRUSH_DEFS.map((b) => ({ id: b.id, name: b.name }));
    },
    getCurrentBrush() { return state.brush; },
    getCurrentMode() { return state.mode; },
    setStreamline(v) { OPTIONS.streamline = +v; },
    setSmoothing(v) { OPTIONS.smoothing = +v; },
    setSpacing(v) { OPTIONS.spacing = +v; },
    // Hush delta #11: long-press-to-lasso delay, in ms. Configurable so
    // the hush UI can expose a slider for users who want the select
    // gesture to fire faster or require a more deliberate hold.
    setLongPressMs(ms) {
      const n = +ms;
      if (!Number.isFinite(n) || n <= 0) return;
      state.longPressMs = n;
    },
    // Hush delta #18: when on, only pointerType="pen" (and mouse, for
    // desktop) can start a stroke. Wired by the tauri-plugin-pencil
    // iOS bridge so finger-touches don't draw on iPadOS.
    setPencilOnly(on) { state.pencilOnly = !!on; },
    // Hush delta #37: straight-line mode for the draw tool. Per brush
    // slot on the Hush side, so this flips whenever the active slot
    // changes (`applySlotToEngine`). Erase and slice ignore it — both
    // act along the path the pointer actually travelled.
    setStraightLine(on) { state.straightLine = !!on; },
    // Render a brush swatch (atlas cell 0, tinted by color) into targetCtx,
    // centered at (x, y) with the given pixel size. The caller is responsible
    // for clearing targetCtx first. `mode` governs how the thumbnail reads:
    // in highlighter mode we honor the stroke alpha so the thumbnail comes
    // out translucent. The composite op stays source-over — the swatch sits
    // on an empty canvas, so multiplying against transparent would just show
    // the source anyway.
    renderBrushSwatch(brushId, color, targetCtx, x, y, size, mode) {
      // Delta #40: same mip pick as a stroke, so the flyout's demo stroke
      // reads at the thickness the pen will draw.
      const m = targetCtx.getTransform();
      const { atlas: tinted, cell } = atlas.getTintedAtlas(brushId, color, size * Math.hypot(m.a, m.b));
      const { strokeAlpha } = getModeComposite(mode || 'normal');
      const half = size / 2;
      targetCtx.save();
      targetCtx.globalAlpha = strokeAlpha;
      targetCtx.drawImage(tinted, 0, 0, cell, cell, x - half, y - half, size, size);
      targetCtx.restore();
    },

    // --- canvas lifecycle ---
    resize,

    // --- queries ---
    getStrokes() { return state.strokes; },
    // Hush delta #31: the done target swaps between two canvases at
    // each re-anchor — hosts reading "the done canvas" (pocket blit,
    // export) must resolve it per call instead of capturing an element.
    getDoneCanvas() { return renderer.getDoneCanvas(); },
    getStrokeNode() { return null; },  // no per-stroke DOM node
    // Hush delta #23: true while a stroke is being drawn. The autosave
    // pipeline defers file writes while the pen is down so the IPC
    // marshal can't starve pointer events mid-stroke.
    hasActiveStroke() { return !!state.active; },
    /** Delta #39: back / release the live + preview overlays. Called by
     *  the drawing layer as drawing mode is entered and left, so the
     *  134 MB the pair costs is held only while the user can draw.
     *  Identity-guarded on both sides, so repeat calls are free. */
    setOverlaysBacked(on) {
      if (on) {
        ensureOverlayBacked(previewCanvas, previewCtx);
        ensureOverlayBacked(liveCanvas, liveCtx);
      } else {
        releaseOverlay(previewCanvas);
        releaseOverlay(liveCanvas);
      }
    },

    // --- mutations (used by erase, selection, history) ---
    removeStrokes(ids) {
      const idSet = ids instanceof Set ? ids : new Set(ids);
      const removed = [];
      const dirty = new Set();
      for (let i = state.strokes.length - 1; i >= 0; i--) {
        const s = state.strokes[i];
        if (idSet.has(s.id)) {
          if (s.tiles) for (const k of s.tiles) dirty.add(k);
          renderer.removeFromIndex(s);
          state.strokes.splice(i, 1);
          removed.push({ stroke: s, index: i });
        }
      }
      if (!removed.length) return;
      removed.reverse();
      renderer.rebakeTiles(dirty);
      if (onStrokesRemoved) onStrokesRemoved(removed);
    },
    // Hush delta #22: optional `opts.skipRebake` suppresses the
    // per-insert tile rebake. A bulk load inserts N strokes and every
    // rebake walks the whole stroke list (and repaints tiles that
    // later inserts will repaint again) — quadratic in N. The sync
    // shim's bulk path passes skipRebake and issues one fullRebake()
    // at the end instead. Default behavior is unchanged.
    insertStrokeAt(stroke, index, opts) {
      const clamped = max(0, min(index, state.strokes.length));
      state.strokes.splice(clamped, 0, stroke);
      renderer.addToIndex(stroke);
      if (opts && opts.skipRebake) return;
      // Everything in these tiles may need to re-layer with the inserted one.
      renderer.rebakeTiles(stroke.tiles);
    },
    setStrokePoints(id, points) {
      const s = state.strokes.find((x) => x.id === id);
      if (!s) return;
      const dirty = new Set();
      if (s.tiles) for (const k of s.tiles) dirty.add(k);
      renderer.removeFromIndex(s);
      s.points = points;
      renderer.addToIndex(s);
      for (const k of s.tiles) dirty.add(k);
      renderer.rebakeTiles(dirty);
    },
    // Retroactively change color, size, brush, and/or mode on a set of
    // strokes. History is handled by the caller (it snapshots before/after
    // and pushes a single entry for the whole styling session, which can
    // span many live slider ticks). Size changes may expand the stroke's
    // bbox, so we re-index; color / brush / mode changes don't affect bbox.
    setStrokesStyle(ids, patch) {
      const idSet = ids instanceof Set ? ids : new Set(ids);
      const sizeChanged = patch.size !== undefined;
      const dirty = new Set();
      let any = false;
      for (const s of state.strokes) {
        if (!idSet.has(s.id)) continue;
        if (s.tiles) for (const k of s.tiles) dirty.add(k);
        if (patch.color !== undefined) s.color = patch.color;
        if (patch.brushId !== undefined) s.brush = patch.brushId;
        if (patch.mode !== undefined && STROKE_MODES[patch.mode]) s.mode = patch.mode;
        if (patch.blend !== undefined) s.blend = !!patch.blend;
        if (sizeChanged) s.size = +patch.size;
        if (sizeChanged) {
          renderer.removeFromIndex(s);
          renderer.addToIndex(s);
          for (const k of s.tiles) dirty.add(k);
        }
        any = true;
      }
      if (any) renderer.rebakeTiles(dirty);
    },
    // Per-id style map, used by undo/redo when the original selection had
    // heterogeneous styles.
    setStrokesStyleMap(styleMap) {
      const dirty = new Set();
      let any = false;
      for (const s of state.strokes) {
        const patch = styleMap.get(s.id);
        if (!patch) continue;
        if (s.tiles) for (const k of s.tiles) dirty.add(k);
        if (patch.color !== undefined) s.color = patch.color;
        if (patch.brushId !== undefined) s.brush = patch.brushId;
        if (patch.mode !== undefined && STROKE_MODES[patch.mode]) s.mode = patch.mode;
        if (patch.blend !== undefined) s.blend = !!patch.blend;
        if (patch.size !== undefined) {
          s.size = +patch.size;
          renderer.removeFromIndex(s);
          renderer.addToIndex(s);
          for (const k of s.tiles) dirty.add(k);
        }
        any = true;
      }
      if (any) renderer.rebakeTiles(dirty);
    },

    // --- selection live preview ---
    previewTransform,
    commitTransform,

    clear() {
      state.strokes = [];
      renderer.clearIndex();
      clearCtx(renderer.getDoneCtx());
      clearCtx(previewCtx);
      clearCtx(liveCtx);
      state.previewingIds = null;
      state.previewingTiles = null;
    },

    // Hush delta #6: public rebake — expose the renderer's fullRebake
    // so the sync shim can batch-load a notebook full of strokes with a
    // single repaint at the end, instead of triggering a rebake per
    // insert. See INTEGRATION-PLAN.md.
    fullRebake() {
      renderer.fullRebake();
    },

    // Hush delta #20 — hoisted to a named function above so the
    // delta #25 blit-forward path can compose with it.
    translateAllStrokePoints,

    // Hush delta #25: blit-forward re-anchor for the same-canvas-size
    // case (pan at fixed zoom — the overwhelmingly common re-anchor).
    // The old done canvas already holds almost everything the new one
    // needs, so instead of repainting every visible stroke (the felt
    // "panning hitch" on stroke-heavy notebooks) we translate the
    // points, rebuild the tile index (tile keys are local-coord),
    // slide the done canvas's pixels by the same delta, and clear +
    // repaint only the newly exposed edge strips (rebakeRects clears
    // the exact strip rects and repaints every stroke whose bbox
    // touches them from the already-translated points, so seams are
    // handled by construction). The caller must snap dx / dy to the
    // device-pixel grid so the blit is a pixel-exact copy and the
    // strip edges land on pixel boundaries (see re-anchor.ts). If a preview
    // transform is in flight, the done canvas has holes where the
    // previewed strokes' tiles were held out — a blit would carry the
    // holes forward, so that (rare) case falls back to a full repaint.
    reAnchorTranslate(dx, dy) {
      if (dx === 0 && dy === 0) return;
      const hadPreview = !!state.previewingIds;
      translateAllStrokePoints(dx, dy);
      renderer.rebuildIndex();
      if (hadPreview) {
        renderer.repaintAll();
        return;
      }
      renderer.shiftDoneCanvas(dx, dy);
      // Newly exposed edge strips: content moved by (dx, dy), so the
      // leading edges show regions the old backing never covered.
      // Rebaked as exact rects (rebakeRects) rather than tile keys —
      // strips are a few hundred px wide, and 512-px tile snapping
      // would inflate them to a large fraction of the backing.
      const strips = [];
      if (dx > 0) strips.push({ minX: 0, minY: 0, maxX: dx, maxY: cssHeight });
      else if (dx < 0) strips.push({ minX: cssWidth + dx, minY: 0, maxX: cssWidth, maxY: cssHeight });
      if (dy > 0) strips.push({ minX: 0, minY: 0, maxX: cssWidth, maxY: dy });
      else if (dy < 0) strips.push({ minX: 0, minY: cssHeight + dy, maxX: cssWidth, maxY: cssHeight });
      renderer.rebakeRects(strips);
    },

    // Hush delta #20: render a single stroke into an arbitrary ctx.
    // Used by the host to repaint pocketed strokes (which are excluded
    // from the done canvas via delta #8) into the pocket stash after
    // a re-anchor has invalidated stash pixel positions.
    renderStrokeTo(ctx, stroke) {
      if (!stroke) return;
      renderer.renderStroke(ctx, stroke);
    },

    // --- layers ---
    getLayers() {
      return state.layers.map((l) => ({ ...l }));
    },
    getLayerById(id) {
      const L = findLayer(id);
      return L ? { ...L } : null;
    },
    getActiveLayerId() { return state.activeLayerId; },
    setActiveLayer(id) {
      if (!findLayer(id)) return false;
      if (state.activeLayerId === id) return false;
      state.activeLayerId = id;
      fireLayersChanged();
      return true;
    },
    // Create a new layer. Without opts, inserts above the active layer.
    // `idHint` + `nameHint` + `atIndex` make this replayable by the history
    // stack: pass the original values on redo to reproduce the same layer.
    createLayer(opts = {}) {
      const idHint = opts.idHint;
      const id = idHint != null ? idHint : state.nextLayerId++;
      if (idHint != null && idHint >= state.nextLayerId) state.nextLayerId = idHint + 1;
      let name;
      if (opts.name) {
        name = opts.name;
      } else {
        name = `Layer ${state.nextLayerNum++}`;
      }
      const layer = {
        id,
        name,
        locked: !!opts.locked,
        hidden: !!opts.hidden,
      };
      let at = opts.atIndex;
      if (at == null) {
        const k = layerIndex(state.activeLayerId);
        at = k < 0 ? 0 : k;
      }
      at = max(0, min(at, state.layers.length));
      state.layers.splice(at, 0, layer);
      state.activeLayerId = id;
      // New layer has no strokes, so no rebake needed.
      fireLayersChanged();
      return { layer: { ...layer }, index: at };
    },
    // Remove a layer and all of its strokes. Returns a snapshot for undo:
    // { layer, layerIndex, strokes: [{ stroke, index }], prevActiveLayerId }.
    deleteLayer(id) {
      if (state.layers.length <= 1) return null;
      const idx = layerIndex(id);
      if (idx < 0) return null;
      const layer = state.layers[idx];
      // Snapshot strokes in ascending state.strokes-index order so restore
      // can splice them back at their original positions.
      const snapStrokes = [];
      const dirty = new Set();
      for (let i = 0; i < state.strokes.length; i++) {
        const s = state.strokes[i];
        if (s.layerId === id) snapStrokes.push({ stroke: s, index: i });
      }
      // Walk in reverse to splice and collect dirty tiles.
      for (let j = snapStrokes.length - 1; j >= 0; j--) {
        const s = snapStrokes[j].stroke;
        if (s.tiles) for (const k of s.tiles) dirty.add(k);
        renderer.removeFromIndex(s);
        state.strokes.splice(snapStrokes[j].index, 1);
      }
      const prevActiveLayerId = state.activeLayerId;
      state.layers.splice(idx, 1);
      if (state.activeLayerId === id) {
        // Prefer the layer that took this layer's slot; fall back to prev.
        const nextIdx = min(idx, state.layers.length - 1);
        state.activeLayerId = state.layers[nextIdx].id;
      }
      if (dirty.size) renderer.rebakeTiles(dirty);
      fireLayersChanged();
      return {
        layer: { ...layer },
        layerIndex: idx,
        strokes: snapStrokes,
        prevActiveLayerId,
      };
    },
    restoreLayerSnapshot(snap) {
      if (!snap) return;
      const { layer, layerIndex: lIdx, strokes, prevActiveLayerId } = snap;
      state.layers.splice(lIdx, 0, { ...layer });
      if (layer.id >= state.nextLayerId) state.nextLayerId = layer.id + 1;
      // Re-insert strokes at their original indices (ascending order).
      const dirty = new Set();
      for (const entry of strokes) {
        state.strokes.splice(entry.index, 0, entry.stroke);
        renderer.addToIndex(entry.stroke);
        if (entry.stroke.tiles) for (const k of entry.stroke.tiles) dirty.add(k);
      }
      if (prevActiveLayerId != null && findLayer(prevActiveLayerId)) {
        state.activeLayerId = prevActiveLayerId;
      }
      if (dirty.size) renderer.rebakeTiles(dirty);
      fireLayersChanged();
    },
    renameLayer(id, name) {
      const L = findLayer(id);
      if (!L || L.name === name) return false;
      L.name = name;
      fireLayersChanged();
      return true;
    },
    setLayerLocked(id, locked) {
      const L = findLayer(id);
      if (!L || L.locked === !!locked) return false;
      L.locked = !!locked;
      fireLayersChanged();
      return true;
    },
    setLayerHidden(id, hidden) {
      const L = findLayer(id);
      if (!L || L.hidden === !!hidden) return false;
      L.hidden = !!hidden;
      const dirty = new Set();
      for (const s of state.strokes) {
        if (s.layerId !== id) continue;
        if (s.tiles) for (const k of s.tiles) dirty.add(k);
      }
      if (dirty.size) renderer.rebakeTiles(dirty);
      fireLayersChanged();
      return true;
    },
    moveLayer(fromIdx, toIdx) {
      const N = state.layers.length;
      if (fromIdx < 0 || fromIdx >= N) return false;
      if (toIdx < 0 || toIdx >= N) return false;
      if (fromIdx === toIdx) return false;
      const [layer] = state.layers.splice(fromIdx, 1);
      state.layers.splice(toIdx, 0, layer);
      resortStrokesByLayer();
      renderer.fullRebake();
      fireLayersChanged();
      return true;
    },
  };
}
