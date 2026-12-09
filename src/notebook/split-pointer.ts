/**
 * Pointer routing for splits and grabs — the half of the split / grab
 * state machine that reads pointer events. The operations themselves
 * (cut, drag a line, lift, place) live in `state-splits.ts`.
 *
 * Every press that could cut a split or lift a grab is held as a
 * `SplitTapPending` until the pointer either lifts (a tap) or travels
 * (a drag), and the two readings do different things:
 *
 *   - Split tool. A tap cuts a closed split where it landed, as it always
 *     did. A drag cuts it at the press point and opens it in the same
 *     gesture — the line on the side the pointer travels toward follows
 *     the pointer — so the cut-then-drag-the-line round trip is one
 *     motion. Undo takes both back in one step.
 *   - Grab band. A press inside a swept band and a drag lifts the band
 *     (Apply) and carries it to wherever the pointer lets go (place). The
 *     Apply button and tap-to-place still work.
 *
 * Mouse and pen used to cut on pointer-down; they now wait for the up
 * like a finger does, because a press is no longer enough to know which
 * of the two gestures it starts.
 */

import type { Axis, SplitLine } from "./types";
import type { DrawingState } from "./state";
import {
  hitTestSplitActions, hitTestSplits, drawnLinePositions, splitActionRects,
  withinActionCluster, type SplitActionRect,
} from "./splits";
import {
  applyGrab, beginGrabBand, beginSplitDrag, cancelGrab, collapseSplit, createSplitAt, crossOf,
  deleteSplit, endGrabBand, endSplitDrag, grabSplit, placeGrab, toolOrientation,
  updateGrabBand, updateSplitDrag,
} from "./state-splits";

/**
 * A press held until we know whether it is a tap or a drag.
 *
 *   - `split` — the Split tool: a tap cuts, a drag cuts and opens.
 *   - `place` — a finger in the place stage. Mouse and pen place on
 *     pointer-down ("click and it happens"); a finger can't, because the
 *     first contact of a two-finger pan is an ordinary pointer-down, so it
 *     waits for the up and is abandoned if it travels or a second finger
 *     promotes the gesture (`cancelActiveInteraction`).
 *   - `lift` — a press inside a grab band: a drag lifts it, a tap leaves
 *     the band as it is.
 *   - `drop` — a lifted band being carried; `pos` follows the pointer and
 *     the release places it there.
 */
export interface SplitTapPending {
  kind: "split" | "place" | "lift" | "drop";
  orientation: Axis;
  pos: number;
  client: { x: number; y: number };
}

/** Client-px travel (squared) that turns a pending tap into a gesture.
 *  Matches TOUCH_SELECT_SLOP_2 in state.ts — one slop for the canvas. */
const TAP_SLOP_2 = 25;

/** Screen-space action rects for the current hover, or an empty list. */
export function hoverActionRects(state: DrawingState): SplitActionRect[] {
  const hv = state.splitHover;
  if (!hv) return [];
  const split = state.splits.find((s) => s.id === hv.splitId);
  if (!split) return [];
  return splitActionRects(split.orientation, hv.line, hv.lineScreen, hv.anchor);
}

/**
 * Pointer-down routing for splits and grabs. Runs ahead of the regular
 * tool logic in `DrawingState.handlePointerDown`.
 *
 * Order matters: a hovered action button wins over the line under it,
 * the line wins over creating a new split on top of it, and the place
 * bar wins over everything while a grab is waiting to land.
 */
export function splitPointerDown(
  state: DrawingState,
  screen: { x: number; y: number },
  world: { x: number; y: number },
  e: { pointerType: string; clientX: number; clientY: number },
): boolean {
  const touch = e.pointerType === "touch";
  const client = { x: e.clientX, y: e.clientY };
  state.splitTapPending = null;

  const g = state.grab;
  if (g && g.stage === "place") {
    if (touch) state.splitTapPending = { kind: "place", orientation: g.orientation, pos: crossOf(g.orientation, world), client };
    else placeGrab(state, crossOf(g.orientation, world));
    return true;
  }

  const action = hitTestSplitActions(hoverActionRects(state), screen.x, screen.y);
  if (action && state.splitHover) {
    const id = state.splitHover.splitId;
    state.splitHover = null;
    if (action === "collapse") collapseSplit(state, id);
    else if (action === "delete") deleteSplit(state, id);
    else grabSplit(state, id);
    return true;
  }

  if (g && g.stage === "band") {
    const edge = grabEdgeUnderPointer(state, world);
    if (edge) {
      state.grabBandDrag = { anchor: edge === "a" ? g.b : g.a, edge };
      return true;
    }
    // Inside the band: the start of a drag that lifts it and carries it.
    const p = crossOf(g.orientation, world);
    if (p > g.a && p < g.b) {
      state.splitTapPending = { kind: "lift", orientation: g.orientation, pos: p, client };
      return true;
    }
  }

  // Split lines are draggable from the Select tool too — once a split
  // exists the user shouldn't have to re-pick the tool that made it.
  if (state.tool === "select" || state.tool === "split" || state.tool === "grab") {
    const hit = hitTestSplits(state.splits, world, state.camera.zoom);
    if (hit) {
      beginSplitDrag(state, hit.split, hit.line, world);
      return true;
    }
  }

  if (state.tool === "split") {
    const orientation = toolOrientation(state);
    state.splitTapPending = { kind: "split", orientation, pos: crossOf(orientation, world), client };
    return true;
  }

  if (state.tool === "grab") {
    const orientation = toolOrientation(state);
    beginGrabBand(state, orientation, crossOf(orientation, world));
    return true;
  }

  return false;
}

export function splitPointerMove(
  state: DrawingState,
  screen: { x: number; y: number },
  world: { x: number; y: number },
  client?: { x: number; y: number },
): boolean {
  const pending = state.splitTapPending;
  if (pending && pending.kind === "drop") {
    state.splitTapPending = { ...pending, pos: crossOf(pending.orientation, world) };
  } else if (pending && client) {
    const dx = client.x - pending.client.x, dy = client.y - pending.client.y;
    if (dx * dx + dy * dy > TAP_SLOP_2) {
      state.splitTapPending = null;
      if (pending.kind === "split") openSplitByDrag(state, pending, world);
      else if (pending.kind === "lift") liftByDrag(state, pending, world);
    }
  }
  if (state.splitDrag) { updateSplitDrag(state, world); return true; }
  if (state.grabBandDrag && state.grab) {
    updateGrabBand(state, crossOf(state.grab.orientation, world));
    return true;
  }

  // Tool preview line under the cursor.
  if ((state.tool === "split" || state.tool === "grab") && !state.grab) {
    const orientation = toolOrientation(state);
    state.splitPreview = { orientation, pos: crossOf(orientation, world) };
    state.notify("interaction");
  } else if (state.grab?.stage === "place") {
    state.splitPreview = { orientation: state.grab.orientation, pos: crossOf(state.grab.orientation, world) };
    state.notify("interaction");
  } else if (state.splitPreview) {
    state.splitPreview = null;
    state.notify("interaction");
  }

  updateSplitHover(state, screen, world);
  return false;
}

/** A split-tool press that travelled: cut where it landed, then drag the
 *  line on the side the pointer went toward. Downward (or rightward)
 *  opens the gap by pushing what follows; the other way pushes what
 *  came before. The cut is not recorded on its own — the drag's release
 *  records the cut and the opening as one step — and the pre-cut canvas
 *  rides the drag so a second finger can take the whole thing back. */
function openSplitByDrag(state: DrawingState, pending: SplitTapPending, world: { x: number; y: number }): void {
  const before = { shapes: state.shapes, splits: state.splits, bookmarks: state.bookmarks };
  const split = createSplitAt(state, pending.orientation, pending.pos, false);
  const line: SplitLine = crossOf(pending.orientation, world) >= pending.pos ? "b" : "a";
  const anchor = pending.orientation === "horizontal" ? { x: world.x, y: pending.pos } : { x: pending.pos, y: world.y };
  beginSplitDrag(state, split, line, anchor);
  if (state.splitDrag) state.splitDrag.created = before;
}

/** A press inside the band that travelled: lift it now (the Apply step)
 *  and carry it; the release places it. */
function liftByDrag(state: DrawingState, pending: SplitTapPending, world: { x: number; y: number }): void {
  applyGrab(state);
  const g = state.grab;
  if (!g || g.stage !== "place") return;
  const pos = crossOf(g.orientation, world);
  state.splitTapPending = { kind: "drop", orientation: g.orientation, pos, client: pending.client };
  state.splitPreview = { orientation: g.orientation, pos };
  state.notify("interaction");
}

export function splitPointerUp(
  state: DrawingState,
  screen?: { x: number; y: number },
  world?: { x: number; y: number },
  pointerType?: string,
): boolean {
  const pending = state.splitTapPending;
  if (pending) {
    state.splitTapPending = null;
    if (pending.kind === "split") createSplitAt(state, pending.orientation, pending.pos);
    else if (pending.kind === "place" || pending.kind === "drop") placeGrab(state, pending.pos);
    // A tap inside the band ("lift" that never moved) leaves it as it is.
    return true;
  }
  if (state.splitDrag) {
    const drag = state.splitDrag;
    endSplitDrag(state);
    // A finger that touched a split line and let go without travelling
    // is asking to see the line's actions, not to move it — the same
    // tap-to-reveal the flowchart edge badges use, and the only way a
    // touch device can reach a hover affordance at all.
    if (!drag.moved && pointerType === "touch" && screen && world) {
      revealHoverAt(state, drag.splitId, drag.line, screen, world);
    }
    return true;
  }
  if (state.grabBandDrag) { endGrabBand(state); return true; }
  return false;
}

/** A second finger turned the gesture into a pan or pinch. A pending
 *  press is dropped. A split that this gesture cut and was opening is
 *  taken back entirely — the user was reaching for the canvas, not
 *  cutting it — while a drag of a line that already existed keeps what
 *  it moved (rewinding a half-finished concertina is more surprising). A
 *  band carried by a drag stays lifted, waiting in the place stage. */
export function abandonSplitGesture(state: DrawingState): void {
  state.splitTapPending = null;
  const drag = state.splitDrag;
  if (drag?.created) {
    state.splitDrag = null;
    state.shapes = drag.created.shapes;
    state.splits = drag.created.splits;
    state.bookmarks = drag.created.bookmarks;
    state.notify("shapes");
    state.notify("splits");
    state.notify("bookmarks");
    state.notify("interaction");
  }
  splitPointerUp(state);
}

/** Pin the action cluster to a specific line at a screen position. */
function revealHoverAt(
  state: DrawingState, splitId: string, line: SplitLine,
  screen: { x: number; y: number }, world: { x: number; y: number },
): void {
  const split = state.splits.find((s) => s.id === splitId);
  if (!split) return;
  const drawn = drawnLinePositions(split, state.camera.zoom);
  const horiz = split.orientation === "horizontal";
  const lineScreen = horiz
    ? screen.y + (drawn[line] - world.y) * state.camera.zoom
    : screen.x + (drawn[line] - world.x) * state.camera.zoom;
  state.splitHover = { splitId, line, anchor: horiz ? screen.x : screen.y, lineScreen, active: null };
  state.notify("interaction");
}

/** Hover bookkeeping for the action cluster. The anchor follows the
 *  pointer along the line, but freezes once the pointer enters the
 *  cluster — otherwise the buttons would slide away from the hand
 *  reaching for them. */
function updateSplitHover(
  state: DrawingState,
  screen: { x: number; y: number },
  world: { x: number; y: number },
): void {
  if (state.grab || state.splitDrag) {
    if (state.splitHover) { state.splitHover = null; state.notify("interaction"); }
    return;
  }
  const prev = state.splitHover;
  const rects = hoverActionRects(state);
  if (prev && withinActionCluster(rects, screen.x, screen.y)) {
    const active = hitTestSplitActions(rects, screen.x, screen.y);
    if (active !== prev.active) { state.splitHover = { ...prev, active }; state.notify("interaction"); }
    return;
  }

  const hit = hitTestSplits(state.splits, world, state.camera.zoom);
  if (!hit) {
    if (prev) { state.splitHover = null; state.notify("interaction"); }
    return;
  }
  const drawn = drawnLinePositions(hit.split, state.camera.zoom);
  const horiz = hit.split.orientation === "horizontal";
  // The cluster is chrome: it stays upright and screen-sized, so its
  // anchor is measured in screen px even when the camera is rotated.
  const lineWorld = drawn[hit.line];
  const lineScreen = horiz
    ? screen.y + (lineWorld - world.y) * state.camera.zoom
    : screen.x + (lineWorld - world.x) * state.camera.zoom;
  const anchor = horiz ? screen.x : screen.y;
  if (prev && prev.splitId === hit.split.id && prev.line === hit.line
    && Math.abs(prev.anchor - anchor) < 1 && Math.abs(prev.lineScreen - lineScreen) < 1) return;
  state.splitHover = { splitId: hit.split.id, line: hit.line, anchor, lineScreen, active: null };
  state.notify("interaction");
}

/** Which band edge (if any) a world point is close enough to grab. */
function grabEdgeUnderPointer(state: DrawingState, world: { x: number; y: number }): SplitLine | null {
  const g = state.grab;
  if (!g) return null;
  const r = 8 / Math.max(state.camera.zoom, 0.01);
  const p = crossOf(g.orientation, world);
  if (Math.abs(p - g.a) <= r) return "a";
  if (Math.abs(p - g.b) <= r) return "b";
  return null;
}

/** Escape / tool switch teardown. Returns true when something was
 *  actually dismissed, so callers can swallow the key. */
export function dismissSplitInteraction(state: DrawingState): boolean {
  if (state.splitTapPending) { state.splitTapPending = null; return true; }
  if (state.grab) { cancelGrab(state); return true; }
  if (state.splitDrag) { endSplitDrag(state); return true; }
  if (state.splitHover) { state.splitHover = null; state.notify("interaction"); return true; }
  return false;
}
