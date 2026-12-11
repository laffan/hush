/**
 * The app side of click-to-find on a proofread notebook
 * (notebook/proof-words.ts). The notebook sends the words around the
 * clicked point, in reading order, and the index of the word nearest
 * the click; this looks for that passage in every document editor on
 * screen — the main editor, Doc panes and stack columns alike — other
 * than the notebook's own, scrolls the first match to the middle of its
 * editor and lights it for a moment (editor/flash-range.js).
 *
 * The proof's words come from the PDF, the documents are Markdown, so
 * the match is loose: case is ignored, each word is matched on its
 * letters and digits alone, and anything that isn't a letter or digit —
 * spaces, line breaks, punctuation, Markdown marks — may sit between
 * two words. A word the PDF broke at a line end ("exam-" "ple") may
 * also run straight on.
 *
 * Longer passages are tried first, so a phrase that occurs once wins
 * over a lone word that occurs everywhere; every passage tried contains
 * the clicked word, nearest the middle first.
 */

import { EditorView } from "@codemirror/view";
import { flashRange } from "../editor/flash-range.js";

/** Longest passage tried, in words. */
const MAX_WINDOW = 9;
/** A lone word is tried only when it is at least this long. */
const MIN_SINGLE = 5;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The pattern for one PDF word, or null when it has no letters or
 *  digits. `joined` is true when the word ends in a hyphen. */
function wordPattern(word) {
  const runs = word.normalize("NFKC").match(/[\p{L}\p{N}]+/gu);
  if (!runs) return null;
  return { src: runs.map(escapeRe).join("[^\\p{L}\\p{N}]{0,3}"), joined: /[-­‐]$/.test(word) };
}

function passagePattern(words) {
  const parts = words.map(wordPattern);
  if (parts.some((p) => !p)) return null;
  let src = "";
  parts.forEach((p, i) => {
    if (i > 0) src += parts[i - 1].joined ? "[^\\p{L}\\p{N}]{0,24}" : "[^\\p{L}\\p{N}]{1,24}";
    src += p.src;
  });
  // Whole words only: no letter or digit right before or after.
  return new RegExp(`(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`, "iu");
}

/** Passages of `words` that contain `center`, longest first and, at
 *  each length, the most centred first. */
function* passages(words, center) {
  const top = Math.min(MAX_WINDOW, words.length);
  for (let size = top; size >= 1; size--) {
    if (size === 1 && (words[center] || "").replace(/[^\p{L}\p{N}]/gu, "").length < MIN_SINGLE) return;
    const starts = [];
    for (let s = Math.max(0, center - size + 1); s <= center && s + size <= words.length; s++) starts.push(s);
    const mid = (s) => Math.abs(s + (size - 1) / 2 - center);
    starts.sort((a, b) => mid(a) - mid(b));
    for (const s of starts) yield words.slice(s, s + size);
  }
}

/** Every CodeMirror document editor on screen, outside `exclude`. */
function visibleEditors(exclude) {
  const out = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  for (const el of document.querySelectorAll(".cm-editor")) {
    if (exclude && exclude.contains(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    const view = EditorView.findFromDOM(el);
    if (!view || view.state.doc.length === 0) continue;
    out.push(view);
  }
  return out;
}

/** Find the passage around `words[center]` in the editors on screen.
 *  True when one was found and shown. */
export function proofFind(words, center, exclude) {
  if (!Array.isArray(words) || !words.length) return false;
  const views = visibleEditors(exclude);
  if (!views.length) return false;
  const texts = views.map((v) => v.state.doc.toString());
  for (const passage of passages(words, Math.max(0, Math.min(words.length - 1, center | 0)))) {
    const re = passagePattern(passage);
    if (!re) continue;
    for (let i = 0; i < views.length; i++) {
      const m = re.exec(texts[i]);
      if (!m) continue;
      const view = views[i];
      const from = m.index, to = m.index + m[0].length;
      view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
      flashRange(view, from, to);
      return true;
    }
  }
  return false;
}

export function installProofFind() {
  if (typeof window === "undefined") return;
  window.__hushProofFind = (words, center, exclude) => {
    try { return proofFind(words, center, exclude instanceof Element ? exclude : null); }
    catch (err) { console.warn("[proof-find]", err); return false; }
  };
}
