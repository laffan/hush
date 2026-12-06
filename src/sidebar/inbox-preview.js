/**
 * Preview cards, for the files of any container in the expanded view
 * (expanded-view.js — the Inbox by default). Under a file row's own line
 * (icon, name, menu) sits a glimpse of where the work on it left off:
 *
 *   - A **Doc** shows the stretch around its last caret position — up to
 *     the 24 words before it and the 5 after, run together on one line —
 *     within three lines, cut from the top so the end nearest the caret
 *     is the part that shows. There is no caret mark: opening the
 *     document puts the caret there and makes that stretch glow for a
 *     moment (inbox-flash.js), which says where it was.
 *   - A **Notebook** shows a snapshot of its view as last saved,
 *     transparent so the sidebar shows through, in the appearance on
 *     screen.
 *   - A **Stack** lists its files, each with its type's icon, in an
 *     outline, the one edited last picked out.
 *
 * The item is framed in a light border, its last-edited line moved below
 * the preview (files-panel.js).
 *
 * What a card needs that the tree doesn't hold — a caret, a snapshot —
 * comes from inbox-preview-store.js; a stack's file list is read once
 * and cached until the stack's file changes.
 */
import { escHtml } from "./files-panel-shared.js";
import { findNodeByFileId } from "../state/tree-helpers.js";
import { getIcon } from "./files-panel-rows.js";
import { docCaret, notebookThumb } from "./inbox-preview-store.js";
import { hexToRgba } from "../editor/flag-highlight.js";

const IS_TAURI = typeof window !== "undefined" && !!window.__TAURI_INTERNALS__;
/** About what the preview's three lines hold, so the text that glows
 *  when the document opens (inbox-flash.js) is the text the preview
 *  showed. */
const WORDS_BEFORE = 24;
const WORDS_AFTER = 5;

/** The words around `caret` in `content`: `{ before, after, from, to }`
 *  — the text with front matter left out and line breaks flattened to
 *  spaces, and where that stretch lies in `content` (whitespace at its
 *  ends left out). The caret defaults to the end of the document. */
export function docExcerpt(content, caret) {
  let text = String(content || "");
  let pos = Number.isFinite(caret) ? Math.max(0, Math.min(caret, text.length)) : text.length;
  const fm = /^---\n[\s\S]*?\n---\n?/.exec(text);
  const base = fm ? fm[0].length : 0;
  if (fm) {
    text = text.slice(base);
    pos = Math.max(0, pos - base);
  }
  const beforeTokens = text.slice(0, pos).split(/(\s+)/);
  let words = 0;
  let start = beforeTokens.length;
  while (start > 0 && words < WORDS_BEFORE) {
    start--;
    if (beforeTokens[start].trim()) words++;
  }
  const afterTokens = text.slice(pos).split(/(\s+)/);
  let end = 0;
  words = 0;
  while (end < afterTokens.length && (words < WORDS_AFTER || !afterTokens[end].trim())) {
    if (afterTokens[end].trim()) words++;
    end++;
    if (words >= WORDS_AFTER) break;
  }
  // Where the stretch lies in `content`, its outer whitespace trimmed.
  const rawBefore = beforeTokens.slice(start).join("");
  const rawAfter = afterTokens.slice(0, end).join("");
  let from = base + pos - rawBefore.length;
  let to = base + pos + rawAfter.length;
  const all = String(content || "");
  while (from < to && /\s/.test(all[from])) from++;
  while (to > from && /\s/.test(all[to - 1])) to--;
  // One run of text: line breaks and runs of space become one space.
  let before = beforeTokens.slice(start).join("").replace(/\s+/g, " ").trimStart();
  let after = afterTokens.slice(0, end).join("").replace(/\s+/g, " ").trimEnd();
  // A caret in the space between words — past the last line, on a blank
  // line — sits against the word before it.
  if (/\s$/.test(before) && (!after || /^\s/.test(after))) {
    before = before.trimEnd();
    if (after) after = ` ${after.trimStart()}`;
  }
  return { before, after, from, to };
}

/** Highlights as a Doc draws them (editor/flag-highlight.js): the same
 *  match, the same yellow, a flag's own colour when it has one. */
const HIGHLIGHT_RE = /==[^=]+==/g;
const FLAG_RE = /^==([A-Za-z][A-Za-z0-9_-]{0,24})(?::[^=]*)?==$/;
const HIGHLIGHT_BG = "rgba(255, 208, 0, 0.3)";

function highlightBg(state, match) {
  const flag = FLAG_RE.exec(match);
  const hex = flag && (state.settings?.flagColors || {})[flag[1].toUpperCase()];
  return hex ? hexToRgba(hex, 0.3) : HIGHLIGHT_BG;
}

/** The excerpt `content[from, to)` as HTML, run together on one line —
 *  with its `==highlights==` drawn as highlights and their marks left
 *  out. The highlights are found in the whole document, not in the
 *  excerpt, so one the excerpt cuts into (its opening `==` before the
 *  excerpt starts, or its closing one after it ends) is still drawn,
 *  for the part that shows. */
export function excerptHtml(state, content, from, to) {
  const marks = [];
  HIGHLIGHT_RE.lastIndex = 0;
  for (let m; (m = HIGHLIGHT_RE.exec(content)) && m.index < to;) {
    const end = m.index + m[0].length;
    if (end > from) marks.push({ s: m.index, e: end, bg: highlightBg(state, m[0]) });
  }
  let html = "";
  let open = null; // the bg of the <mark> open, if any
  let lastSpace = true; // drops leading space and runs of it
  let k = 0;
  for (let i = from; i < to; i++) {
    while (k < marks.length && marks[k].e <= i) k++;
    const mk = marks[k] && i >= marks[k].s ? marks[k] : null;
    if (mk && (i < mk.s + 2 || i >= mk.e - 2)) continue; // a highlight's own `==`
    let ch = content[i];
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      ch = " ";
      lastSpace = true;
    } else lastSpace = false;
    const bg = mk ? mk.bg : null;
    if (bg !== open) {
      if (open) html += "</mark>";
      if (bg) html += `<mark class="inbox-preview-hl" style="background-color: ${bg}">`;
      open = bg;
    }
    html += escHtml(ch);
  }
  if (open) html += "</mark>";
  return html.replace(/ (<\/mark>)?$/, "$1");
}

/** fileId → { modified, content } — a document's text read from disk for
 *  its preview when the library listing holds no body for it (a file not
 *  opened this session), re-read when the file changes. */
const docCache = new Map();
/** fileId → the read in flight, so a re-render asks once, not again. */
const inFlight = new Map();
/** Reads go one at a time. `load_file` holds the file manager's lock and
 *  looks the id up in every desk index, so a burst of them (a sidebar of
 *  card previews) queued ahead of the document being opened is what made
 *  opening it wait. One at a time, the open is never more than one read
 *  behind. */
let queue = Promise.resolve();

/** The cached text of `fileId` if it is current, else undefined. Never
 *  reads. */
export function cachedDocContent(fileId, modified) {
  const hit = docCache.get(fileId);
  return hit && hit.modified === modified ? hit.content : undefined;
}

export function loadDocContent(fileId, modified) {
  const hit = cachedDocContent(fileId, modified);
  if (hit !== undefined) return Promise.resolve(hit);
  const key = `${fileId}@${modified}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const read = queue.then(async () => {
    let content = null;
    try {
      if (IS_TAURI) {
        const { invoke } = await import("@tauri-apps/api/core");
        content = (await invoke("load_file", { id: fileId }))?.content ?? null;
      }
    } catch { content = null; }
    if (typeof content === "string") docCache.set(fileId, { modified, content });
    return content;
  });
  queue = read.catch(() => null);
  inFlight.set(key, read);
  void read.finally(() => inFlight.delete(key));
  return read;
}

function paintDoc(state, el, item, content) {
  if (typeof content !== "string" || !content.trim()) return false;
  const { before, after, from, to } = docExcerpt(content, docCaret(item.fileId));
  if (!before.trim() && !after.trim()) return false;
  el.innerHTML = `<div class="inbox-preview-text">${excerptHtml(state, content, from, to)}</div>`;
  return true;
}

function docPreview(state, item) {
  const f = (state.files || []).find((x) => x.id === item.fileId);
  const el = document.createElement("div");
  el.className = "inbox-preview inbox-preview-doc";
  if (typeof f?.content === "string") return paintDoc(state, el, item, f.content) ? el : null;
  // The listing has no body for it yet — the usual case for a document
  // not opened since launch, which is why a card used to stay empty until
  // the document had been opened. Read it, and fill the card in place.
  const modified = f?.modified || 0;
  const cached = docCache.get(item.fileId);
  if (cached && cached.modified === modified) return paintDoc(state, el, item, cached.content) ? el : null;
  void loadDocContent(item.fileId, modified).then((content) => {
    if (!paintDoc(state, el, item, content)) el.remove();
  });
  return el;
}

function notebookPreview(item) {
  const thumbs = notebookThumb(item.fileId);
  if (!thumbs) return null;
  const el = document.createElement("div");
  el.className = "inbox-preview inbox-preview-notebook";
  el.dataset.fileId = item.fileId;
  // Both appearances, transparent: the stylesheet shows the one for the
  // page on screen, so an appearance change needs no new snapshot.
  for (const variant of ["light", "dark"]) {
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.className = `inbox-thumb-${variant}`;
    img.src = thumbs[variant];
    el.appendChild(img);
  }
  return el;
}

// fileId → { modified, ids } — a stack's member fileIds, re-read when the
// stack's own file changes.
const stackCache = new Map();

async function stackMembers(fileId, modified) {
  const hit = stackCache.get(fileId);
  if (hit && hit.modified === modified) return hit.ids;
  let ids = [];
  try {
    let raw = null;
    if (IS_TAURI) {
      const { invoke } = await import("@tauri-apps/api/core");
      raw = (await invoke("load_file", { id: fileId }))?.content;
    }
    const { decodeStackContent } = await import("../stack/stack-content.js");
    ids = decodeStackContent(raw).items.map((x) => x.fileId).filter(Boolean);
  } catch { ids = []; }
  stackCache.set(fileId, { modified, ids });
  return ids;
}

function stackPreview(state, item) {
  const modified = (state.files || []).find((f) => f.id === item.fileId)?.modified || 0;
  const el = document.createElement("div");
  el.className = "inbox-preview inbox-preview-stack";
  const paint = (ids) => {
    const rows = ids.map((id) => {
      const node = findNodeByFileId(state.fileTree, id);
      const f = (state.files || []).find((x) => x.id === id);
      return { id, node, name: node?.name || f?.name || "Untitled", modified: f?.modified || 0 };
    });
    if (!rows.length) { el.remove(); return; }
    const newest = rows.reduce((a, b) => (b.modified > a.modified ? b : a), rows[0]);
    el.innerHTML = rows.map((r) => `<div class="inbox-preview-stack-file${r === newest && r.modified ? " latest" : ""}">`
      + `${r.node ? getIcon(r.node, state) : ""}<span class="inbox-preview-stack-name">${escHtml(r.name)}</span></div>`).join("");
  };
  const cached = stackCache.get(item.fileId);
  if (cached && cached.modified === modified) paint(cached.ids);
  else void stackMembers(item.fileId, modified).then(paint);
  return el;
}

/** The preview card body for a file's row in an expanded view
 *  (expanded-view.js decides which rows), or null when there is nothing
 *  to show. */
export function inboxPreviewFor(state, item) {
  if (!item?.fileId) return null;
  if (item.type === "document") return docPreview(state, item);
  if (item.type === "notebook") return notebookPreview(item);
  if (item.type === "stack") return stackPreview(state, item);
  return null;
}
