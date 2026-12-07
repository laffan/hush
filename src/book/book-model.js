/**
 * Book view's model — what a project reads as when it is a book, the
 * book's own style, and where the reader is, as stored.
 *
 * **Chapters** are the project's top-level documents, in reading order
 * (the documents that feed the joined buffer: not "Use as note"), each
 * opening on a fresh spread under its name. A **nested project**, at any
 * depth, runs on inside the chapter before it: its name is a section
 * heading, and each of its documents a section under its own name. A
 * nested project that comes before any top-level document opens a
 * chapter of its own, named after it. Folders are see-through, as they
 * are to the joined buffer. Every document the book shows is a
 * **segment**: one file, its own editor state (book-segment.js).
 *
 * **Supporting material** is the Project Overview's: notes, notebooks,
 * stacks and PDFs (board-model.js#materials).
 *
 * **Style** is per book (`settings.bookStyles[projectId]`), apart from
 * the desk's style: a serif face, the type size, line height, heading
 * size and the page's inner margin.
 *
 * **Where the reader is** is per desk (`settings.bookByDesk[deskId]`):
 * `{ projectId, open, fileId, offset }` — the book, whether it was open
 * when last seen, and the segment and character offset at the top of the
 * left-hand page. An offset survives a change of type size, which a page
 * number would not.
 */
import { isRealProjectNode, findNode } from "../state/tree-helpers.js";
import { materials } from "../project-overview/board/board-model.js";

const isTextDoc = (n) => n?.type === "document" && n.fileId && !n.useAsNote;
const isNested = (n) => isRealProjectNode(n);

/** The book's chapters: `[{ title, segments: [segment] }]`, where a
 *  segment is `{ fileId, nodeId, name, kind: "chapter" | "section",
 *  groups: [name], opens? }` — `groups` the nested projects' names to
 *  set as section headings just above it (those it is the first document
 *  of), `opens` a chapter title above those (a nested project that opens
 *  the book). */
export function bookChapters(project) {
  const chapters = [];
  let current = null;
  let entering = [];
  const walk = (container, depth) => {
    for (const n of container?.children || []) {
      if (isTextDoc(n)) {
        let groups = entering;
        entering = [];
        if (depth === 0) {
          current = { title: n.name || "Untitled", segments: [] };
          chapters.push(current);
          current.segments.push({ fileId: n.fileId, nodeId: n.id, name: n.name || "Untitled", kind: "chapter", groups: [] });
          continue;
        }
        let opens = null;
        if (!current) {
          // A nested project before any chapter opens one, named after it
          // (`opens`: its document sets that name as the chapter's title).
          opens = groups[0] || n.name || "Untitled";
          current = { title: opens, segments: [] };
          chapters.push(current);
          groups = groups.slice(1);
        }
        current.segments.push({ fileId: n.fileId, nodeId: n.id, name: n.name || "Untitled", kind: "section", groups, ...(opens ? { opens } : {}) });
      } else if (isNested(n)) {
        entering = [...entering, n.name || "Untitled"];
        walk(n, depth + 1);
      } else if (n.type === "folder" && n.children?.length) {
        walk(n, depth);
      }
    }
  };
  walk(project, 0);
  return chapters;
}

/** Every segment, in reading order, with its chapter's index. */
export function bookSegments(chapters) {
  const out = [];
  chapters.forEach((c, ci) => c.segments.forEach((s, si) => out.push({ ...s, chapter: ci, index: si })));
  return out;
}

/** The project's supporting material (the Overview's). */
export const bookMaterials = (project) => materials(project);

/** The project node, or null when it isn't a real project. */
export function bookProject(state, projectId) {
  const n = projectId ? findNode(state.fileTree || [], projectId) : null;
  return isRealProjectNode(n) ? n : null;
}

// ── Style ─────────────────────────────────────────────────────────────

export const BOOK_FONTS = ["EB Garamond", "Libre Baskerville", "Lora", "Source Serif Pro"];

export const BOOK_STYLE_LIMITS = {
  fontSize: [13, 26],
  lineHeight: [1.2, 2.2],
  headingSize: [0, 1.6],
  margin: [24, 150],
};

export const BOOK_STYLE_DEFAULTS = Object.freeze({
  font: "EB Garamond",
  fontSize: 21,
  lineHeight: 1.5,
  headingSize: 0.6,
  margin: 80,
});

const clamp = (v, [lo, hi], d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** A book's style, every field checked and filled in. */
export function readBookStyle(settings, projectId) {
  const all = settings?.bookStyles && typeof settings.bookStyles === "object" ? settings.bookStyles : {};
  const raw = (projectId && all[projectId]) || {};
  return {
    font: BOOK_FONTS.includes(raw.font) ? raw.font : BOOK_STYLE_DEFAULTS.font,
    fontSize: clamp(raw.fontSize, BOOK_STYLE_LIMITS.fontSize, BOOK_STYLE_DEFAULTS.fontSize),
    lineHeight: clamp(raw.lineHeight, BOOK_STYLE_LIMITS.lineHeight, BOOK_STYLE_DEFAULTS.lineHeight),
    headingSize: clamp(raw.headingSize, BOOK_STYLE_LIMITS.headingSize, BOOK_STYLE_DEFAULTS.headingSize),
    margin: clamp(raw.margin, BOOK_STYLE_LIMITS.margin, BOOK_STYLE_DEFAULTS.margin),
  };
}

export function saveBookStyle(state, projectId, style) {
  const all = state.settings?.bookStyles && typeof state.settings.bookStyles === "object" ? state.settings.bookStyles : {};
  const clean = readBookStyle({ bookStyles: { [projectId]: style } }, projectId);
  return state.updateSettings({ bookStyles: { ...all, [projectId]: clean } });
}

// ── Where the reader is, per desk ─────────────────────────────────────

/** `{ projectId, open, fileId, offset }` for `deskId`, or null. */
export function readBookPlace(settings, deskId) {
  const all = settings?.bookByDesk;
  const raw = deskId && all && typeof all === "object" ? all[deskId] : null;
  if (!raw || typeof raw !== "object" || typeof raw.projectId !== "string") return null;
  return {
    projectId: raw.projectId,
    open: !!raw.open,
    fileId: typeof raw.fileId === "string" ? raw.fileId : null,
    offset: Number.isFinite(raw.offset) ? Math.max(0, raw.offset) : 0,
  };
}

export function saveBookPlace(state, deskId, place) {
  if (!deskId) return Promise.resolve();
  const all = state.settings?.bookByDesk && typeof state.settings.bookByDesk === "object" ? state.settings.bookByDesk : {};
  const prev = all[deskId];
  const next = { ...(prev && typeof prev === "object" ? prev : {}), ...place };
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return Promise.resolve();
  return state.updateSettings({ bookByDesk: { ...all, [deskId]: next } });
}

/** Words in `text`, for the slider's spacing. */
export const wordCount = (text) => (String(text || "").match(/\S+/g) || []).length;
