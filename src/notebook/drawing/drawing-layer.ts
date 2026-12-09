/* src/notebook/drawing/drawing-layer.ts
 *
 * Engine-backed drawing layer for Hush notebooks. Mounts the reference
 * stroke engine (`engine/stroke.js`) inside a CSS-transformed wrapper
 * so pan + zoom-out are GPU composites, and bridges the engine's
 * stroke data to Hush's `state.shapes[]` via the sync shim.
 *
 * This is step 4 of the integration. It doesn't wire a drawing-mode
 * UI — that's step 5+. For now the layer:
 *   - mounts stage DOM alongside the notebook canvas,
 *   - renders any DrawShapes that arrive via state.shapes[],
 *   - exposes setCamera / setTheme / setInputEnabled hooks for the
 *     future drawing-mode UI to call,
 *   - keeps the engine's pointer handling wired but non-capturing
 *     (SVG pointer-events:none until drawing mode turns it on).
 *
 * The engine module is plain JS; we import by path and describe its
 * factory return structurally where needed.
 */

import type { Camera, DrawingSlot } from "../types";
import type { CanvasTheme } from "../themes";
import { canvasToScreen, screenToCanvas } from "../utils";
import { createStrokeEngine } from "./engine/stroke.js";
import { createSelectionEngine } from "./engine/selection.js";
import { createGestures } from "./engine/gestures.js";
import { createSyncShim } from "./sync-shim";
import type { EngineAdapter, EngineStroke, ShimState } from "./sync-shim";
import { brushUrl } from "./brush-urls";
import { createDrawingDom } from "./drawing-layer-dom";
import { createSelectionStyleSession } from "./selection-style";
import { createSelectionBridge } from "./selection-bridge";
import { createRegionSelect } from "./region-select";
import type { DrawingLayer, EngineTool, SelectionStyleEntry, SelectionStylePatch } from "./drawing-layer-types";
import { createPocketBlit } from "./pocket-blit";
import { createStrokePaint, type StrokePaintEngine } from "./stroke-paint";
import { createSelectionDragController } from "./selection-drag";
import { createReanchor, WORLD_SIZE_MIN } from "./re-anchor";
import type { AnchorState } from "./re-anchor";

// Re-export so callers that imported these from drawing-layer.ts keep working.
export type { DrawingLayer, SelectionStyleEntry, SelectionStylePatch };

/** Per-canvas memory cap. 4096×4096 = 16 MP. iPad-safe across the
 *  range; beyond it the backing DPR degrades rather than the canvas
 *  blowing up its context. The re-anchor controller (`re-anchor.ts`)
 *  picks worldSize relative to the camera; DPR follows from this cap.
 *  (A round-4C experiment halved this to 2896²: re-anchor stalls
 *  halved with the pixels, but full-surface ops kept a ~240 ms floor
 *  and the felt pan didn't improve — reverted; see NOTEBOOK-PERF.md.) */
const MAX_BACKING_PIXELS = 4096 * 4096;
const MAX_DPR = 2;

// Brush-runtime helpers (slot colour resolution, applySlot, renderSwatch,
// theme-retint) live in `brush-runtime.ts` so this file stays under the
// 700-line cap.
import { applySlotToEngine, renderSwatchToCanvas, renderDemoStrokeToCanvas, applyThemeAndRetint } from "./brush-runtime";

/** Construction options. `state` is Hush's DrawingState (kept
 *  structural to avoid a circular import). */
export function createDrawingLayer({
  container,
  state,
  theme,
  camera,
  onTouchGestureStart,
  onTouchPanStart,
  onTouchPanMove,
  onTouchPanEnd,
  onTouchPinchStart,
  onTouchPinchMove,
  onTouchPinchEnd,
  onFingerHold,
}: {
  container: HTMLElement;
  state: ShimState;
  theme: CanvasTheme;
  camera: Camera;
  /** Fired once when a touch burst is recognised as a gesture, ahead of
   *  any pan / pinch start. The host keeps its own frame of reference
   *  for these gestures (camera at gesture start, and which of pan /
   *  pinch owns it); rebuilding that frame from matched start/end pairs
   *  alone is fragile, because iPadOS can end a burst through paths that
   *  fire no end callback at all. Resetting on burst start means a leak
   *  can cost at most the gesture it happened in. */
  onTouchGestureStart?: () => void;
  /** Two-finger pan hooks — fired by the engine's gesture recogniser
   *  when the user drags two fingers inside the drawing surface. The
   *  notebook wires these into `state.camera` so iPad users can pan
   *  while a brush or eraser is active. */
  onTouchPanStart?: () => void;
  onTouchPanMove?: (dx: number, dy: number) => void;
  onTouchPanEnd?: () => void;
  /** Two-finger pinch hooks — fired alongside the pan hooks when the
   *  user spreads / squeezes / twists two fingers. Notebook drives the
   *  camera zoom (and opt-in rotation) from these. mid + dist are in
   *  client (screen) px; angle is the finger-pair angle in radians. */
  onTouchPinchStart?: (mid: { x: number; y: number }, dist: number, angle: number) => void;
  onTouchPinchMove?: (mid: { x: number; y: number }, dist: number, angle: number) => void;
  onTouchPinchEnd?: () => void;
  /** A finger held still in pen mode, at a client point. True takes the
   *  hold over (a proof's Split / Grab menu) instead of a marquee. */
  onFingerHold?: (client: { x: number; y: number }) => boolean;
}): DrawingLayer {
  // Mutable theme object: we mutate in place on setTheme so the
  // engine's atlas cache and our resolveAutoColor closure pick up new
  // values without reallocating.
  const themeRef = { ...theme };

  // ---------- DOM: transform wrapper + engine stage ----------

  // World-space anchor + size of the canvas backing. Initial values
  // come from the DOM factory (centered on the current viewport at
  // WORLD_SIZE_MIN); both shift over the lifetime of the layer as
  // the re-anchor controller follows the camera. Held in a single
  // mutable record so every closure reading origin / worldSize sees
  // the live values without indirection through individual getters.
  const dom = createDrawingDom(container, WORLD_SIZE_MIN);
  const {
    wrapper, hlWrapper, hlCanvas, hlBlitHelper,
    doneCanvas, previewCanvas, liveCanvas, blitHelper,
    pocketStash, pocketStashCtx,
    svg, eraserCursor, selectionLayer, selectHint,
  } = dom;
  const anchor: AnchorState = {
    originX: dom.originX,
    originY: dom.originY,
    worldSize: WORLD_SIZE_MIN,
  };

  let selectHintTimer: ReturnType<typeof setTimeout> | null = null;
  function flashSelectHint(localPt: { x: number; y: number }): void {
    // engine-local → container-screen coords: reverse of pointToLocal.
    const { x: cx, y: cy } = canvasToScreen(
      { x: localPt.x + anchor.originX, y: localPt.y + anchor.originY }, cameraRef);
    // Small gap so the pill doesn't overlap the cursor anchor.
    selectHint.style.left = (cx - 10) + "px";
    selectHint.style.top = cy + "px";
    selectHint.style.opacity = "1";
    if (selectHintTimer) clearTimeout(selectHintTimer);
    selectHintTimer = setTimeout(() => {
      selectHint.style.opacity = "0";
    }, 900);
  }

  // ---------- camera + transforms ----------

  const cameraRef: Camera = { x: camera.x, y: camera.y, zoom: camera.zoom, rotation: camera.rotation };

  function dprFor(worldSize: number): number {
    const native = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    return Math.min(native, Math.sqrt(MAX_BACKING_PIXELS / (worldSize * worldSize)));
  }
  function currentDpr(): number { return dprFor(anchor.worldSize); }

  // Pocket / done-canvas blit helpers live in pocket-blit.ts. Origin,
  // worldSize, and DPR are read via getters every call — the layer
  // re-anchors mid-session so any of these can shift between calls.
  // Created up here so the sync-shim's `engineAdapter` (further down)
  // can wire stash / unstash directly into the pocket pipeline.
  const {
    blitWorldRegion, blitDoneCanvasAtWorldOrigin, stashPocketRegion, unstashPocketRegion,
    ensurePocketStash, releasePocketStash,
  } = createPocketBlit({
    // Per-call resolve — delta #31 swaps the done role each re-anchor.
    getDoneCanvas: () => (strokeEngine ? strokeEngine.getDoneCanvas() : doneCanvas),
    pocketStash, pocketStashCtx,
    getOriginX: () => anchor.originX,
    getOriginY: () => anchor.originY,
    getWorldSize: () => anchor.worldSize,
    getDpr: currentDpr,
  });

  function pointToLocal(clientPt: { x: number; y: number }): { x: number; y: number } {
    const rect = container.getBoundingClientRect();
    // screenToCanvas handles the camera's optional rotation; local
    // coords are world coords shifted by the wrapper's anchor origin.
    const world = screenToCanvas({ x: clientPt.x - rect.left, y: clientPt.y - rect.top }, cameraRef);
    return { x: world.x - anchor.originX, y: world.y - anchor.originY };
  }

  function applyWrapperTransform(cam: Camera): void {
    // translate(camera) · rotate · scale(zoom) · translate(origin) —
    // matches canvasToScreen: screen = c + R·(zoom·world). rotate(0)
    // is a no-op so the unrotated case is unchanged.
    const t =
      `translate(${cam.x}px, ${cam.y}px) rotate(${cam.rotation || 0}rad) ` +
      `scale(${cam.zoom}) translate(${anchor.originX}px, ${anchor.originY}px)`;
    wrapper.style.transform = t;
    // The highlight group is a second wrapper on the same camera (see
    // drawing-layer-dom.ts) — it has to move in the same frame, or a pan
    // slides highlights out from under the ink they belong to.
    hlWrapper.style.transform = t;
  }

  function setCamera(next: Camera): void {
    cameraRef.x = next.x;
    cameraRef.y = next.y;
    cameraRef.zoom = next.zoom;
    cameraRef.rotation = next.rotation;
    // Hot path on every pan/zoom frame: re-anchor only when the viewport
    // drifts toward the backing's edge or the zoom wants another size;
    // otherwise this is just the GPU-composited wrapper transform.
    ensureCoverage(next);
    applyWrapperTransform(next);
  }
  // Apply the initial camera transform directly. ensureCoverage()
  // can't run yet because the stroke engine isn't constructed; the
  // first proper setCamera (or resize-driven re-anchor) takes care
  // of any drift once everything is wired.
  applyWrapperTransform(camera);

  // ---------- engine ----------

  // Forward-ref so onStrokeAdded can reach the shim, which is
  // constructed after the engine (since the shim needs the engine).
  const shimBox: { current: ReturnType<typeof createSyncShim> | null } = { current: null };
  // Same pattern for the selection engine — the stroke engine's
  // onLongPress handoff calls into it to promote a held stroke into
  // a lasso, but selection engine needs the stroke engine first.
  const selectionBox: { current: ReturnType<typeof createSelectionEngine> | null } = { current: null };

  // Pen-mode region selection + transient sub-tool + mixed-selection
  // drag glue. Lives in region-select.ts; see that file's header for
  // why the engine no longer decides what a lasso selected.
  const region = createRegionSelect({
    state, anchor, selectionBox, flashHint: flashSelectHint,
    // Forward refs: both engines are constructed below, and the pen
    // resume path needs them synchronously inside a pointerdown.
    setEngineTool: (t) => strokeEngine.setTool(t),
    setSelectionEventActive: (a) => selectionBox.current?.setEventActive(a),
    onFingerHold,
  });

  const atlasListeners = new Set<() => void>();
  const strokeEngine = createStrokeEngine({
    svg,
    doneCanvas,
    previewCanvas,
    liveCanvas,
    hlCanvas,
    hlBlitCanvas: hlBlitHelper,
    hlHost: hlWrapper,
    eraserCursor,
    getRect: () => svg.getBoundingClientRect(),
    pointToLocal,
    getDpr: currentDpr,
    brushUrl,
    blitCanvas: blitHelper,
    // The pen held still promotes its stroke into a lasso.
    onLongPress: region.onPenLongPress,
    // A brush PNG landed: the toolbar's previews redraw with it.
    onBrushAtlasLoaded: () => { for (const fn of atlasListeners) fn(); },
    // Hush delta #33: a finger dragged instead of holding — sweep a
    // rectangle marquee rather than a freehand loop.
    onFingerDragSelect: region.onFingerDragSelect,
    // Hush delta #33: the pencil always draws — a pen contact hands
    // back the brush a finger gesture borrowed and starts the stroke.
    onPenResumeDraw: region.onPenResumeDraw,
    // Hush delta #33: a bare finger tap deselects, the same as tapping
    // empty canvas under the Select tool or the Lasso sub-tool.
    onFingerTap: region.onFingerTap,
    // Hush delta #41: dragged before its hold, a finger pans.
    onFingerPan: region.onFingerPan,
    onStrokeAdded: (stroke: EngineStroke, _index: number) => {
      const shim = shimBox.current;
      if (!shim) return;
      // Skip during shim-driven sync (state→engine reflections of an
      // undo/redo or external mutation). Recording would clobber the
      // redo stack and double-up the snapshot the user just stepped
      // away from.
      if (shim.isDiffing()) return;
      shim.onEngineStrokeAdded(stroke);
      state.recordHistory();
    },
    onStrokesRemoved: (removed: { stroke: EngineStroke; index: number }[]) => {
      const shim = shimBox.current;
      if (!shim) return;
      if (shim.isDiffing()) {
        // Still refresh the engine selection's bbox so handles drop
        // when the strokes underneath them disappear.
        const sel = selectionBox.current;
        if (sel) sel.refreshBBox();
        return;
      }
      shim.onEngineStrokesRemoved(removed.map((r) => r.stroke.id));
      // Engine selection's bbox can outlive the strokes it points at
      // (Hush's trash, Delete shortcut, etc.). Recompute against the
      // current strokes list so handles drop when their target's gone.
      const sel = selectionBox.current;
      if (sel) sel.refreshBBox();
      state.recordHistory();
    },
    onStrokesTransformed: (entries: { id: number; before: EngineStroke["points"]; after: EngineStroke["points"] }[]) => {
      const shim = shimBox.current;
      if (!shim) return;
      if (shim.isDiffing()) return;
      shim.onEngineStrokesTransformed(entries.map((e) => e.id));
      state.recordHistory();
    },
    onStrokesSliced: ({ removed, added }: {
      removed: { stroke: EngineStroke; originalIndex: number }[];
      added: { stroke: EngineStroke; finalIndex: number }[];
    }) => {
      const shim = shimBox.current;
      if (!shim) return;
      if (shim.isDiffing()) return;
      shim.onEngineStrokesRemoved(removed.map((x) => x.stroke.id));
      for (const x of added) shim.onEngineStrokeAdded(x.stroke);
      state.recordHistory();
    },
  });

  // ---------- selection engine + gestures ----------

  const selectionEngine = createSelectionEngine({
    svg,
    layer: selectionLayer,
    getRect: () => svg.getBoundingClientRect(),
    pointToLocal,
    strokeEngine,
    isSelectable: (s: EngineStroke) => {
      const L = strokeEngine.getLayerById(s.layerId);
      return !!L && !L.locked && !L.hidden;
    },
    onExit: () => {
      // Escape pressed — selection engine already cleared itself.
      // Mirror into Hush's state.selectedIds so anything that reads
      // hush selection (selection toolbar, Cmd+G group, Delete, etc.)
      // sees the same state.
      state.selectedIds = new Set();
      state.notify("selectedIds");
      region.restoreTransientSubTool();
    },
    // Hush delta #32: the polygon comes up here instead of the engine
    // resolving it against strokes — Hush hit-tests every shape type
    // (see region-select.ts) and the bridge pushes the stroke subset
    // back down for the bbox.
    onLassoRegion: region.onLassoRegion,
    onSelectionDeleted: () => {
      // engine.removeStrokes fires its own onStrokesRemoved callback,
      // which pushes to history + removes from state.shapes. Also
      // clear state.selectedIds so Hush's selection toolbar hides.
      bridgeEngineSelectionToState();
      region.restoreTransientSubTool();
    },
    // Engine-driven drag (pen-mode bbox grab). Hides Hush's own
    // selection chrome for the duration, and carries the non-stroke
    // half of a mixed selection alongside the engine's stroke preview
    // — see region-select.ts.
    onDragStart: region.onEngineDragStart,
    onDragMove: region.onEngineDragMove,
    onDragEnd: region.onEngineDragEnd,
    // Hush delta #35: a finger grabbed the selection and let go without
    // dragging it — same tap, same dismissal as everywhere else.
    onRegionTap: region.onFingerTap,
    onFingerPan: region.onFingerPan, // Hush delta #41
    onFingerHold: flashSelectHint,
    // A second finger promoted the burst into a pan / pinch before the
    // region resolved — give the user back the brush the gesture
    // borrowed, or they're stuck in select mode with nothing selected.
    onRegionCancel: region.restoreTransientSubTool,
  });

  /** Mirror the drawing engine's current selected ids into Hush's
   *  state.selectedIds. Called on every engine-driven selection
   *  change (lasso complete, Escape, delete). Keeps Cmd+G, the
   *  selection toolbar, drag-in-box selector, and hush-level move /
   *  delete all consistent for drawing-mode selections.
   *
   *  Note this is one-way: engine → state. The reverse (state →
   *  engine) isn't wired because Hush's select tool runs outside
   *  drawing mode, and the engine's selection isn't active there. */
  function bridgeEngineSelectionToState(): void {
    const engineIds = selectionEngine.getSelectedIds();
    const hushIds = new Set<string>();
    for (const eid of engineIds) {
      const hid = shimBox.current?.getHushStrokeId(eid);
      if (hid) hushIds.add(hid);
    }
    // Skip if the set hasn't changed — avoids a render flap when
    // selection-preserving ops fire this callback.
    if (sameStringSet(hushIds, state.selectedIds)) return;
    state.selectedIds = hushIds;
    state.notify("selectedIds");
  }

  function sameStringSet(a: Set<string>, b: Set<string>): boolean {
    if (a.size !== b.size) return false;
    for (const x of a) if (!b.has(x)) return false;
    return true;
  }
  selectionBox.current = selectionEngine;

  // Two/three-finger touch → undo/redo on iPad. Two-finger drift
  // promotes the burst into a pan — forwarded up to the notebook so
  // state.camera picks up the motion.
  createGestures({
    getRect: () => svg.getBoundingClientRect(),
    pointToLocal,
    strokeEngine,
    selectionEngine,
    onUndo: () => state.undo(),
    onRedo: () => state.redo(),
    onGestureStart: () => { onTouchGestureStart && onTouchGestureStart(); },
    onPanStart: () => { onTouchPanStart && onTouchPanStart(); },
    onPanMove: (dx: number, dy: number) => { onTouchPanMove && onTouchPanMove(dx, dy); },
    onPanEnd: () => { onTouchPanEnd && onTouchPanEnd(); },
    onPinchStart: (mid: { x: number; y: number }, dist: number, angle: number) => { onTouchPinchStart && onTouchPinchStart(mid, dist, angle); },
    onPinchMove: (mid: { x: number; y: number }, dist: number, angle: number) => { onTouchPinchMove && onTouchPinchMove(mid, dist, angle); },
    onPinchEnd: () => { onTouchPinchEnd && onTouchPinchEnd(); },
  });

  // ---------- canvas sizing + re-anchoring ----------

  function sizeCanvases(): void {
    const dpr = currentDpr();
    const w = anchor.worldSize;
    const px = Math.round(w * dpr);
    // The highlight pair's *backing* is the engine's to allocate (it stays
    // 1x1 until a highlighter stroke exists); only its CSS box is set
    // here, alongside the wrapper it lives in.
    // Backed lazily by the engine and left at 1x1 until something paints
    // into them: the highlight pair (delta #38) and the live / preview
    // overlays (delta #39). Sizing them here would undo that and hand a
    // notebook nobody is drawing on four world-sized buffers it never
    // reads. Once backed they resize with everything else.
    const lazilyBacked = new Set([hlCanvas, hlBlitHelper, previewCanvas, liveCanvas]);
    for (const c of [doneCanvas, previewCanvas, liveCanvas, blitHelper, hlCanvas, hlBlitHelper]) {
      // Mirror engine delta #27: skip the backing write when unchanged
      // (re-assigning identical dimensions clears + can reallocate).
      if (!lazilyBacked.has(c) || c.width > 1) {
        if (c.width !== px) c.width = px;
        if (c.height !== px) c.height = px;
      }
      c.style.left = "0px";
      c.style.top = "0px";
      c.style.width = w + "px";
      c.style.height = w + "px";
    }
    wrapper.style.width = w + "px";
    wrapper.style.height = w + "px";
    hlWrapper.style.width = w + "px";
    hlWrapper.style.height = w + "px";
    svg.setAttribute("viewBox", `0 0 ${w} ${w}`);
    svg.style.width = w + "px";
    svg.style.height = w + "px";
    // Only if it is carrying something — an unbacked stash stays 1×1
    // and is re-created at the right size by `ensurePocketStash`.
    if (pocketStash.width > 1 && (pocketStash.width !== px || pocketStash.height !== px)) {
      pocketStash.width = px;
      pocketStash.height = px;
    }
  }
  sizeCanvases();
  strokeEngine.resize(anchor.worldSize, anchor.worldSize);

  // Re-anchor controller (`re-anchor.ts`): on every camera change,
  // checks whether the visible viewport is still well inside the
  // canvas backing. Cheap fast-path return when it is; otherwise
  // shifts origin, scales the canvas to the current zoom, translates
  // every stroke by the origin delta, and rebakes. The mutable
  // `anchor` record is shared with the layer's other closures so a
  // re-anchor's mutation propagates without re-binding callbacks.
  const reanchorCtl = createReanchor({
    anchor,
    strokeEngine: strokeEngine as unknown as Parameters<typeof createReanchor>[0]["strokeEngine"],
    // A re-anchor slides the engine's local origin, so the bridge's
    // cached non-stroke bounds (delta #34) go stale with it — re-derive
    // the whole selection rather than just recomputing stroke bounds.
    refreshSelectionBBox: () => selectionBridge.refresh(),
    pocketStash, pocketStashCtx,
    ensurePocketStash, releasePocketStash,
    sizeCanvases,
    getDpr: currentDpr,
    dprFor,
    isBusy: () => strokeEngine.hasActiveStroke(),
    onSettled: () => applyWrapperTransform(cameraRef),
    // The host box, not the window — a stack column or a pane is a
    // fraction of it, and the coverage math turns that difference into
    // canvas reallocations. Falls back to the window while the container
    // has no box of its own (mid-mount, or hidden).
    getViewportSize: () => ({
      w: container.clientWidth || window.innerWidth || 1200,
      h: container.clientHeight || window.innerHeight || 800,
    }),
  });
  function ensureCoverage(cam: Camera): void { reanchorCtl.ensureCoverage(cam); }

  // ---------- sync shim ----------
  //
  // `resolveAutoColor` reads from the mutable themeRef so theme
  // changes flow into newly-created strokes immediately.
  const engineAdapter: EngineAdapter = {
    getStrokes: () => strokeEngine.getStrokes() as EngineStroke[],
    insertStrokeAt: (stroke, index, opts) => strokeEngine.insertStrokeAt(stroke, index, opts),
    removeStrokes: (ids) => strokeEngine.removeStrokes(ids as number[]),
    setStrokesStyleMap: (m) => strokeEngine.setStrokesStyleMap(m as Map<number, object>),
    setStrokePoints: (id, points) => strokeEngine.setStrokePoints(id, points),
    fullRebake: () => strokeEngine.fullRebake(),
    getActiveLayerId: () => strokeEngine.getActiveLayerId(),
    setActiveLayer: (id) => strokeEngine.setActiveLayer(id),
    getLayerById: (id) => strokeEngine.getLayerById(id),
    getLayers: () => strokeEngine.getLayers(),
    createLayer: (opts) => strokeEngine.createLayer(opts),
    deleteLayer: (id) => strokeEngine.deleteLayer(id),
    renameLayer: (id, name) => strokeEngine.renameLayer(id, name),
    setLayerLocked: (id, locked) => strokeEngine.setLayerLocked(id, locked),
    setLayerHidden: (id, hidden) => strokeEngine.setLayerHidden(id, hidden),
    moveLayer: (from, to) => strokeEngine.moveLayer(from, to),
    stashPocketRegion,
    unstashPocketRegion,
    // Bulk replaces skip the incremental pocket stash/unstash dance,
    // so the shim repaints pocketed strokes into the stash wholesale
    // afterwards (same rebuild a re-anchor performs).
    rebuildPocketStash: () => reanchorCtl.restashPocketedStrokes(),
  };
  const shim = createSyncShim({
    state,
    engine: engineAdapter,
    resolveAutoColor: () => themeRef.foreground || "#111111",
    resolveHeadingColor: () => themeRef.headingColor || themeRef.foreground || "#111111",
    // Engine's coord space is wrapper-local (pointToLocal subtracts
    // origin). Hush DrawShapes must live in world coords so every
    // downstream Hush subsystem — box-select, getShapeBounds, file
    // I/O — can treat them like any other shape. Translate here at
    // the boundary.
    localToWorld: (p) => ({ x: p.x + anchor.originX, y: p.y + anchor.originY, pressure: p.pressure, t: p.t }),
    worldToLocal: (p) => ({ x: p.x - anchor.originX, y: p.y - anchor.originY, pressure: p.pressure, t: p.t }),
  });
  shimBox.current = shim;

  // Bridge Hush's selectedIds → engine selection so the bbox +
  // handles appear for strokes selected via Hush's regular Select
  // rectangle, not just the pen-mode lasso. Attached AFTER the shim
  // so a "shapes" notify flowing both listeners sees the shim update
  // engine.strokes first; the bridge's bbox recompute then lands on
  // the freshly-committed positions instead of pre-update ones.
  // Without this ordering, a flow-snap delta applied after pointerup
  // leaves the engine bbox at the pre-snap position until the next
  // selection change.
  const selectionBridge = createSelectionBridge({ state, selectionEngine, shimBox, anchor });

  // ---------- public API ----------

  function setInputEnabled(enabled: boolean): void {
    // Two iPad WebKit quirks fixed in lockstep:
    //   1. A parent with `pointer-events: none` blocks hit-testing into
    //      its children even when those children set `auto` — so the
    //      wrapper has to flip alongside the SVG.
    //   2. An empty `<svg>` with `pointer-events: auto` isn't a hit
    //      target on iPad — `bounding-box` makes the entire SVG box
    //      hit-testable regardless of (or absence of) children.
    svg.style.pointerEvents = enabled ? "bounding-box" : "none";
    wrapper.style.pointerEvents = enabled ? "auto" : "none";
    // The stroke engine's pointermove listener lives on `document.body`,
    // so disabling the SVG's pointer-events doesn't actually stop the
    // engine from extending an in-flight stroke when input is taken
    // away from us mid-gesture (e.g. user holds space to pan while
    // still pressing the pen). Cancel the in-flight stroke explicitly
    // so a desktop spacebar-drag pan can't keep stamping new stamps
    // along the cursor's screen path until the next pointerup.
    if (!enabled) (strokeEngine as unknown as { cancelActiveStroke: () => boolean }).cancelActiveStroke();
  }

  /** Engine delta #39: back / release the live + preview overlays, two
   *  world-sized canvases (134 MB at 4096², a quarter of what a
   *  fifty-page proof holds) that nothing but drawing fills. Not wired
   *  to `setInputEnabled`, which also flips off for a transient pan —
   *  assigning `canvas.width` reallocates, so that would churn 134 MB
   *  twice per pan for anyone holding the pen. */
  function setDrawingActive(on: boolean): void {
    (strokeEngine as unknown as { setOverlaysBacked: (v: boolean) => void }).setOverlaysBacked(on);
  }

  function setTheme(next: CanvasTheme): void {
    applyThemeAndRetint(strokeEngine, themeRef, next);
  }

  function rebake(): void {
    strokeEngine.fullRebake();
  }

  // Paint strokes into an arbitrary ctx (selection rasterizer, export
  // pipeline) — see stroke-paint.ts for why neither can use the blits.
  const { renderStrokesTo, renderAllStrokesTo } = createStrokePaint({
    engine: strokeEngine as unknown as StrokePaintEngine,
    anchor,
    engineStrokeId: (hid: string) => shim.getEngineStrokeId(hid),
  });

  // ----- hush select-drag integration -----
  //
  // Routes DrawShape moves through the engine's previewTransform — see
  // src/notebook/drawing/selection-drag.ts for the pause-shim, hide-
  // chrome, commit-on-release ladder. Naive per-frame setStrokePoints
  // craters above ~20 strokes; the controller keeps it O(1) per frame.
  const selectionDrag = createSelectionDragController({
    strokeEngine: strokeEngine as unknown as Parameters<typeof createSelectionDragController>[0]["strokeEngine"],
    selectionEngine,
    shim,
  });
  const beginSelectionDrag = selectionDrag.begin;
  const updateSelectionDrag = selectionDrag.update;
  const endSelectionDrag = selectionDrag.end;


  function setTool(tool: EngineTool): void {
    // Engine's setTool handles the draw/erase/slice/select branch for
    // pointer capture. Toggle the selection engine's event-capture
    // flag without clearing its selection — `deactivate()` would call
    // clearSelection(), which collides with the bridge that's trying
    // to keep the user's selection visible across brush-slot taps.
    strokeEngine.setTool(tool);
    selectionEngine.setEventActive(tool === "select");
  }

  function applySlot(slot: DrawingSlot): void {
    applySlotToEngine(strokeEngine, themeRef, slot);
  }

  function setHighlightBlendDefault(on: boolean): void {
    strokeEngine.setHighlightBlendDefault(!!on);
  }

  function setLassoHoldMs(ms: number): void {
    strokeEngine.setLongPressMs(ms);
  }

  function setPencilOnly(on: boolean): void {
    (strokeEngine as unknown as { setPencilOnly: (b: boolean) => void }).setPencilOnly(!!on);
  }

  const renderSwatch = (c: HTMLCanvasElement, slot: DrawingSlot) => renderSwatchToCanvas(strokeEngine, themeRef, c, slot);
  const renderDemoStroke = (c: HTMLCanvasElement, slot: DrawingSlot) => renderDemoStrokeToCanvas(strokeEngine, themeRef, c, slot);


  // Drawing undo / redo route through Hush's snapshot stack so 2- and
  // 3-finger gesture taps, ⌘Z, and any non-drawing notebook action all
  // share one history. The shim's isDiffing flag keeps engine
  // callbacks from re-recording during the resulting state→engine
  // reflection.
  function undo() { state.undo(); }
  function redo() { state.redo(); }
  function canUndo() { return (state as unknown as { canUndo: boolean }).canUndo; }
  function canRedo() { return (state as unknown as { canRedo: boolean }).canRedo; }

  // Retroactive selection styling — see selection-style.ts for the
  // snapshot → apply → commit pattern. Closed over the same engines
  // and shim this file uses for everything else.
  const selectionStyle = createSelectionStyleSession({
    selectionEngine, strokeEngine, shimBox, themeRef,
    recordHistory: () => state.recordHistory(),
  });
  const { hasSelection, snapshotSelectedStyle, applyStyleToSelection, commitStyleHistory } = selectionStyle;

  function destroy(): void {
    reanchorCtl.destroy();
    shim.destroy();
    region.destroy();
    selectionBridge.destroy();
    wrapper.remove();
    hlWrapper.remove();
    if (selectHintTimer) { clearTimeout(selectHintTimer); selectHintTimer = null; }
    selectHint.remove();
  }

  return {
    setCamera,
    setHighlightBlendDefault,
    setInputEnabled,
    setDrawingActive,
    setTheme,
    setTool,
    applySlot,
    setLassoHoldMs,
    setPencilOnly,
    renderSwatch,
    renderDemoStroke,
    onBrushAtlasLoaded: (fn: () => void) => { atlasListeners.add(fn); return () => atlasListeners.delete(fn); },
    undo,
    redo,
    canUndo,
    canRedo,
    rebake,
    blitWorldRegion,
    blitDoneCanvasAtWorldOrigin,
    renderStrokesTo,
    renderAllStrokesTo,
    hasActiveStroke: () => strokeEngine.hasActiveStroke(),
    beginSelectionDrag,
    updateSelectionDrag,
    endSelectionDrag,
    hasSelection,
    snapshotSelectedStyle,
    applyStyleToSelection,
    commitStyleHistory,
    destroy,
  };
}
