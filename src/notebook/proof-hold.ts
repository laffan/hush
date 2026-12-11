/**
 * A finger held still on a proofread notebook asks "Split, Grab or Find?".
 *
 * Splitting and grabbing are the two things a proof is for, and on an
 * iPad both tools sat at the far end of the toolbar. A long press is the
 * finger's one free gesture on a proof — a pan is a drag and a tap is a
 * tap — so on a proof it opens a small menu at the finger
 * (`ui/proof-hold-menu.ts`) instead of the marquee it starts elsewhere:
 *
 *   - Split cuts a split right where the finger was and arms the Split
 *     tool, so the line can be dragged open at once (or the next drag
 *     cuts and opens another).
 *   - Grab arms the Grab tool; the next drag sweeps the band.
 *   - Find looks up the words under the finger in the document panes
 *     open alongside (proof-words.ts).
 *
 * Only with nothing selected: a live selection turns a held finger into
 * the selection's mover (README-NOTEBOOK, "Selection"), and that stays.
 *
 * Both routes reach this — the canvas's touch gate (Select, Text, …)
 * and the drawing layer's finger hold (pen mode), since in pen mode the
 * drawing overlay, not the canvas, receives the touches.
 */

import type { DrawingState } from "./state";
import { screenToCanvas } from "./utils";
import { createSplitAt } from "./state-splits";
import { findProofTextAt } from "./proof-words";

export interface ProofHoldMenu {
  /** Where the finger was, in client px — the menu's anchor. */
  client: { x: number; y: number };
  /** The same point in world coordinates — where Split cuts. */
  world: { x: number; y: number };
}

/** Open the menu for a finger held at a client point. False when this
 *  canvas doesn't offer it (not a proof, or something is selected or
 *  mid-grab), so the caller carries on with the ordinary hold. */
export function offerProofHoldMenu(state: DrawingState, clientX: number, clientY: number): boolean {
  if (!state.proof || state.selectedIds.size > 0 || state.grab) return false;
  const canvas = state.canvasEl;
  if (!canvas) return false;
  const r = canvas.getBoundingClientRect();
  const world = screenToCanvas({ x: clientX - r.left, y: clientY - r.top }, state.camera);
  state.proofHoldMenu = { client: { x: clientX, y: clientY }, world };
  state.notify("proofHoldMenu");
  return true;
}

export function dismissProofHoldMenu(state: DrawingState): void {
  if (!state.proofHoldMenu) return;
  state.proofHoldMenu = null;
  state.notify("proofHoldMenu");
}

/** Act on the menu's choice. */
export function chooseProofHoldAction(state: DrawingState, kind: "split" | "grab" | "find"): void {
  const menu = state.proofHoldMenu;
  if (!menu) return;
  state.proofHoldMenu = null;
  state.notify("proofHoldMenu");
  if (kind === "find") { findProofTextAt(state, menu.world, menu.client); return; }
  if (state.tool !== kind) state.dismissSplits();
  if (state.isPanning) { state.isPanning = false; state.notify("isPanning"); }
  state.tool = kind;
  state.brainstormMode = false;
  state.notify("tool");
  state.notify("drawingMode");
  state.notify("brainstormMode");
  if (kind === "split") createSplitAt(state, "horizontal", menu.world.y);
}
