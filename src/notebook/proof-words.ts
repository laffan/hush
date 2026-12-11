/**
 * Click-to-find on a proofread notebook.
 *
 * Every proof page carries the source PDF's words with their boxes
 * (`ProofPage.words`, baked by pdf/pdf-proof-words.js when the proof is
 * made), in ten-thousandths of the page's width and height. A page
 * image — or a piece of it, after a split — maps a world point back to
 * the page through its `crop` window, so the words nearest any point on
 * the canvas are a lookup, not a guess.
 *
 * Those words go to the app through `window.__hushProofFind` (installed
 * by pane/proof-find.js), which looks for the passage in the document
 * panes open alongside, scrolls the first match to the middle and
 * flashes it.
 *
 * Two ways in:
 *   - a mouse or trackpad click on a page, with nothing selected and
 *     nothing under the pointer but the locked page (`installProofClickFind`);
 *   - "Find" in the menu a held finger opens (proof-hold.ts).
 */

import type { DrawingState } from "./state";
import type { ImageShape, ProofWord } from "./types";
import { screenToCanvas } from "./utils";
import { findShapeAtPoint } from "./state-helpers";

/** Words either side of the clicked one sent to the search. */
const SPAN = 8;

export interface ProofWordsHit {
  words: string[];
  /** Index in `words` of the word nearest the point. */
  center: number;
}

/** The page piece (an image carrying `proofPageIndex`) under a world
 *  point, topmost first. */
function pagePieceAt(state: DrawingState, x: number, y: number): ImageShape | null {
  for (let i = state.shapes.length - 1; i >= 0; i--) {
    const s = state.shapes[i];
    if (s.type !== "image" || typeof s.proofPageIndex !== "number") continue;
    if (x >= s.position.x && x <= s.position.x + s.width && y >= s.position.y && y <= s.position.y + s.height) return s;
  }
  return null;
}

/** Distance from a point to a word box, 0 inside it. Vertical distance
 *  counts double so the nearest word stays on the clicked line. */
function boxDistance(px: number, py: number, w: ProofWord): number {
  const dx = Math.max(w[1] - px, 0, px - (w[1] + w[3]));
  const dy = Math.max(w[2] - py, 0, py - (w[2] + w[4]));
  return dx + dy * 2;
}

/** The words around a world point, or null when no page with word
 *  positions lies under it. `noWords` is true when the page is there
 *  but was made before proofs kept their words. */
export function proofWordsAt(state: DrawingState, world: { x: number; y: number }): ProofWordsHit | { noWords: true } | null {
  const proof = state.proof;
  if (!proof) return null;
  const piece = pagePieceAt(state, world.x, world.y);
  if (!piece || typeof piece.proofPageIndex !== "number") return null;
  const page = proof.pages[piece.proofPageIndex];
  const words = page?.words;
  if (!words || !words.length) return { noWords: true };
  const crop = piece.crop || { x: 0, y: 0, w: 1, h: 1 };
  const fx = crop.x + ((world.x - piece.position.x) / piece.width) * crop.w;
  const fy = crop.y + ((world.y - piece.position.y) / piece.height) * crop.h;
  const px = fx * 10000;
  const py = fy * 10000;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < words.length; i++) {
    const d = boxDistance(px, py, words[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 0) return null;
  const from = Math.max(0, best - SPAN);
  const to = Math.min(words.length, best + SPAN + 1);
  return { words: words.slice(from, to).map((w) => w[0]), center: best - from };
}

type ProofFindHook = (words: string[], center: number, exclude?: Element | null) => boolean;

/** Look for the words at a world point in the panes open alongside.
 *  Shows a short notice when there is nothing to look for or nothing
 *  was found. */
export function findProofTextAt(state: DrawingState, world: { x: number; y: number }, client: { x: number; y: number }): void {
  const hit = proofWordsAt(state, world);
  if (!hit) return;
  if ("noWords" in hit) {
    showNotice(state, client, "Re-create this proof to find its words in open panes");
    return;
  }
  const hook = (window as unknown as { __hushProofFind?: ProofFindHook }).__hushProofFind;
  const found = typeof hook === "function" ? hook(hit.words, hit.center, state.canvasEl?.parentElement || null) : false;
  if (!found) showNotice(state, client, "No match in open panes");
}

let noticeEl: HTMLElement | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

function showNotice(state: DrawingState, client: { x: number; y: number }, text: string): void {
  if (!noticeEl) {
    noticeEl = document.createElement("div");
    noticeEl.className = "notebook-proof-find-notice";
    Object.assign(noticeEl.style, {
      position: "fixed", zIndex: "10000", padding: "6px 10px", borderRadius: "8px",
      fontSize: "12px", fontFamily: "var(--ui-font-family)", pointerEvents: "none",
      boxShadow: "0 4px 16px rgba(0,0,0,0.16)", transform: "translate(-50%, -130%)",
      transition: "opacity 0.25s", whiteSpace: "nowrap",
    } as Partial<CSSStyleDeclaration>);
    document.body.appendChild(noticeEl);
  }
  const theme = state.theme;
  noticeEl.textContent = text;
  noticeEl.style.background = theme.uiBackground;
  noticeEl.style.color = theme.foreground;
  noticeEl.style.border = `1px solid ${theme.uiBorder}`;
  noticeEl.style.left = `${client.x}px`;
  noticeEl.style.top = `${client.y}px`;
  noticeEl.style.opacity = "1";
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    if (noticeEl) noticeEl.style.opacity = "0";
  }, 1600);
}

/** Largest pointer travel (px) that still counts as a click. */
const CLICK_SLOP = 5;
/** Longest press (ms) that still counts as a click. */
const CLICK_MS = 400;

/** A plain mouse or trackpad click on a proof page looks up the words
 *  under it. Only when the click would otherwise do nothing: the Select
 *  tool, nothing selected, no modifier, and nothing but the locked page
 *  under the pointer. The listener only watches — it never stops the
 *  event — so every other gesture behaves as before. */
export function installProofClickFind(state: DrawingState, container: HTMLElement): () => void {
  let down: { x: number; y: number; t: number; id: number } | null = null;

  const onDown = (e: PointerEvent) => {
    down = null;
    if (!state.proof || e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (state.tool !== "select" || state.brainstormMode) return;
    if (state.selectedIds.size > 0 || state.grab || state.isPanning || state.croppingImageId || state.splitHover) return;
    const canvas = state.canvasEl;
    if (!canvas || !(e.target instanceof Node) || !canvas.contains(e.target)) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
  };

  const onUp = (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || e.pointerId !== d.id) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) return;
    if (performance.now() - d.t > CLICK_MS) return;
    if (state.selectedIds.size > 0) return;
    const canvas = state.canvasEl;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const world = screenToCanvas({ x: e.clientX - r.left, y: e.clientY - r.top }, state.camera);
    const solid = state._interactableShapes().filter((s) => s.type !== "drag-area");
    if (findShapeAtPoint(world, solid, state.fontFamily)) return;
    findProofTextAt(state, world, { x: e.clientX, y: e.clientY });
  };

  container.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointerup", onUp, true);
  return () => {
    container.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("pointerup", onUp, true);
  };
}
