/**
 * One document of a book — its editor state, the views onto it, and its
 * saving.
 *
 * A page of the book is a window onto a document's text (book-flow.js):
 * an EditorView whose scroller is exactly as tall as the page's share of
 * the text and scrolled to where that share starts. A spread can show
 * one document on both pages, and a measuring view reads the layout
 * further on, so a document has several views at once — all of them on
 * **one** EditorState. Every transaction, from whichever view, goes
 * through `apply`, which updates every view with it; they all start from
 * the same state, so each accepts it, and the history is the document's,
 * whichever page you typed on.
 *
 * The extensions are the Docs editor's own (createBaseExtensions), so the
 * book edits as a Doc does — its shortcuts, live markdown, focus mode,
 * the campfire. These are the book's:
 *
 *   - **Titles**: a chapter opens under its document's name, a section
 *     under its own, and a nested project's name heads its first
 *     section. When the document's first line already is that name (the
 *     usual case — a document is named after its first line) or is a
 *     heading, the line itself is set as the title; otherwise the name is
 *     drawn above it.
 *   - **No scrolling**: a page never scrolls to bring the caret into view
 *     (the scroll handler swallows it); the book turns to the caret's
 *     page instead (book-view.js, through `onCaret`).
 *   - **Edges**: ↑ on the first line and ↓ on the last go on into the
 *     document before or after (`onEdge`).
 *   - **Cards** hang in the page's outer margin, past its edge, and never
 *     narrow the text (`cardFloatHost`, cards/card-doc-float.js); a
 *     heading's # shows only while its line is being edited
 *     (`headingMarksNeedFocus`).
 */
import { EditorView, Decoration, WidgetType, keymap } from "@codemirror/view";
import { EditorState, StateField, StateEffect, Prec } from "@codemirror/state";
import { syntaxHighlighting } from "@codemirror/language";
import { createBaseExtensions, isProgrammaticUpdate, programmaticAnnotations } from "../editor/base-extensions.js";
import { headingMarksNeedFocus } from "../editor/heading-indent.js";
import { cardFloatHost } from "../cards/card-facet.js";
import { getMarkdownHighlight, resolveHeaderColorOverride } from "../editor/markdown-highlight.js";
import { getActiveTheme } from "../themes/index.js";
import { logActivity } from "../activity-log.js";

const IS_TAURI = typeof window !== "undefined" && !!window.__TAURI_INTERNALS__;
const SAVE_MS = 900;

class TitleWidget extends WidgetType {
  constructor(text, cls) { super(); this.text = text; this.cls = cls; }
  eq(o) { return o.text === this.text && o.cls === this.cls; }
  toDOM() {
    const el = document.createElement("div");
    el.className = `bk-title ${this.cls}`;
    el.textContent = this.text;
    return el;
  }
  ignoreEvent() { return true; }
}

const plain = (s) => String(s || "").replace(/^#{1,6}\s+/, "").replace(/[*_=~`]/g, "").trim().toLowerCase();

/** The titles' decorations for `doc`, as `seg` asks. */
function titleDecorations(doc, seg) {
  const ranges = [];
  if (seg.opens) ranges.push(Decoration.widget({ widget: new TitleWidget(seg.opens, "bk-title-chapter"), block: true, side: -3 }).range(0));
  for (const g of seg.groups || []) {
    ranges.push(Decoration.widget({ widget: new TitleWidget(g, "bk-title-group"), block: true, side: -2 }).range(0));
  }
  const cls = seg.kind === "chapter" ? "bk-title-chapter" : "bk-title-section";
  const first = doc.line(1);
  const a = plain(first.text);
  const b = plain(seg.name);
  // The first line is the title when it is a heading or reads as the
  // name — or nearly: while it is being retyped the name (which follows
  // the first line when saved) lags a few letters behind.
  if (first.length && (/^#{1,6}\s/.test(first.text) || a === b || (a && b && (a.startsWith(b) || b.startsWith(a))))) {
    ranges.push(Decoration.line({ class: `bk-title ${cls} bk-title-line` }).range(0));
  } else {
    ranges.push(Decoration.widget({ widget: new TitleWidget(seg.name, cls), block: true, side: -1 }).range(0));
  }
  return Decoration.set(ranges, true);
}

/** Where a view's cards hang (cardFloatHost): in the spread's card layer,
 *  in its page's outer margin (the right one with a single page up),
 *  shown while their lines are in the view's slice. A measuring view
 *  shows none — and, like a page, keeps its full text width. */
function cardHost(view) {
  const page = view.dom.closest(".bk-page");
  const layer = page?.parentElement?.querySelector(":scope > .bk-card-layer");
  const box = view.dom.parentElement;
  if (!layer || !box) return { layer: null };
  const left = page.classList.contains("bk-page-left") && !page.closest(".bk-single");
  return { layer, side: left ? "left" : "right", clip: box.getBoundingClientRect() };
}

/** The segment's name, kind or groups changed (setSeg): redraw titles. */
const retitle = StateEffect.define();

function titlesField(seg) {
  return StateField.define({
    create: (state) => titleDecorations(state.doc, seg),
    update: (deco, tr) => (tr.docChanged || tr.effects.some((e) => e.is(retitle)) ? titleDecorations(tr.state.doc, seg) : deco),
    provide: (f) => EditorView.decorations.from(f),
  });
}

/** The book's heading highlight: the desk's colours, the book's size. */
export function bookHighlight(appState, headingSize) {
  const s = appState.settings || {};
  const style = s.activeStyleId ? (s.styles || []).find((x) => x.id === s.activeStyleId) : null;
  const nhc = style?.suppressHeaderColor ?? s.normalizeHeaderColor;
  const color = nhc ? undefined : (resolveHeaderColorOverride(appState, style) || getActiveTheme(s)?.headingColor);
  return syntaxHighlighting(getMarkdownHighlight(false, color, headingSize));
}

/**
 * A book document. `hooks`:
 *   onChange(segDoc, changes)   — its text changed (a ChangeSet)
 *   onCaret(segDoc, view)       — the selection moved, in `view`
 *   onEdge(segDoc, dir)         — ↑ / ↓ past its first / last line
 *   onDrawn(view)               — one of its views was redrawn (after
 *                                 an edit, once the pages' offsets
 *                                 have followed it)
 */
export function createSegmentDoc(appState, seg, content, style, hooks) {
  const { extensions, themeComp, highlightComp } = createBaseExtensions(appState, null, {
    flushLineIndicator: true,
    lineIndicator: false,
    getFileId: () => seg.fileId,
  });
  const edges = Prec.high(keymap.of([
    { key: "ArrowUp", run: (v) => edgeMove(v, -1) },
    { key: "ArrowDown", run: (v) => edgeMove(v, 1) },
  ]));
  function edgeMove(view, dir) {
    const sel = view.state.selection.main;
    if (!sel.empty) return false;
    const line = view.state.doc.lineAt(sel.head);
    const atEdge = dir < 0 ? line.number === 1 : line.number === view.state.doc.lines;
    if (!atEdge) return false;
    // The caret's visual line must be the line's first / last too.
    const c = view.coordsAtPos(sel.head);
    const end = view.coordsAtPos(dir < 0 ? line.from : line.to);
    if (c && end && Math.abs(c.top - end.top) > 2) return false;
    hooks.onEdge?.(doc, dir);
    return true;
  }

  let state = EditorState.create({
    doc: content,
    extensions: [
      edges,
      ...extensions,
      titlesField(seg),
      headingMarksNeedFocus.of(true),
      cardFloatHost.of(cardHost),
      EditorView.scrollHandler.of(() => true),
      // An edit reaches onDrawn from apply(), after onChange; this is for
      // CodeMirror's own redraws (its measuring, its scroll anchor).
      EditorView.updateListener.of((u) => { if (!u.docChanged) hooks.onDrawn?.(u.view); }),
    ],
  });
  // Body at the book's heading size (the desk's own is in the extensions).
  const views = new Set();
  let saveTimer = null;
  let keystrokes = 0;

  const doc = {
    seg,
    views,
    dirty: false,
    get state() { return state; },
    get length() { return state.doc.length; },
    text: () => state.doc.toString(),

    /** A new view onto the document, in `parent`. */
    attach(parent) {
      const view = new EditorView({
        state,
        parent,
        dispatchTransactions: (trs, v) => doc.apply(trs, v),
      });
      views.add(view);
      return view;
    },

    detach(view) {
      if (!views.delete(view)) return;
      view.destroy();
    },

    apply(trs, from) {
      if (!trs.length) return;
      for (const v of views) v.update(trs);
      state = trs[trs.length - 1].state;
      const changed = trs.some((tr) => tr.docChanged);
      if (changed) {
        const programmatic = isProgrammaticUpdate({ transactions: trs });
        if (!programmatic) {
          doc.dirty = true;
          keystrokes++;
          clearTimeout(saveTimer);
          saveTimer = setTimeout(() => void doc.save(), SAVE_MS);
        }
        let changes = null;
        for (const tr of trs) if (tr.docChanged) changes = changes ? changes.compose(tr.changes) : tr.changes;
        hooks.onChange?.(doc, changes);
        for (const v of views) hooks.onDrawn?.(v);
      }
      if (from && trs.some((tr) => tr.selection || tr.docChanged)) hooks.onCaret?.(doc, from);
    },

    dispatch(spec) {
      doc.apply([state.update(spec)], null);
    },

    /** The project was rearranged or renamed: take `next`'s name, kind,
     *  groups and place, and redraw the titles if they changed. Returns
     *  whether they did. */
    setSeg(next) {
      const same = seg.name === next.name && seg.kind === next.kind && seg.opens === next.opens
        && JSON.stringify(seg.groups || []) === JSON.stringify(next.groups || []);
      Object.assign(seg, next);
      if (!next.opens) delete seg.opens;
      if (!same) doc.dispatch({ effects: retitle.of(null), annotations: programmaticAnnotations() });
      return !same;
    },

    /** The book's style changed, or the desk's colours did. */
    restyle(nextStyle) {
      const t = getActiveTheme(appState.settings);
      doc.dispatch({
        effects: [
          themeComp.reconfigure(t ? t.extension : []),
          highlightComp.reconfigure(bookHighlight(appState, nextStyle.headingSize)),
        ],
        annotations: programmaticAnnotations(),
      });
    },

    /** The file changed under us (a sync): take its text, unless there
     *  are words here not yet written. */
    setFromDisk(text) {
      if (doc.dirty || typeof text !== "string" || text === state.doc.toString()) return;
      doc.dispatch({ changes: { from: 0, to: state.doc.length, insert: text }, annotations: programmaticAnnotations() });
    },

    async save() {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (!doc.dirty) return;
      doc.dirty = false;
      const text = state.doc.toString();
      try {
        await writeSegment(appState, seg.fileId, text, keystrokes >= 30);
        if (keystrokes >= 30) keystrokes = 0;
      } catch (e) {
        doc.dirty = true;
        logActivity("book", "warn", `Couldn't save "${seg.name}" from Book view`, { fileId: seg.fileId, error: String(e?.message || e) });
      }
    },

    destroy() {
      for (const v of [...views]) doc.detach(v);
    },
  };
  doc.restyle(style);
  return doc;
}

/** A document's text: the library's copy, else (or, `fresh`, always)
 *  read from disk. */
export async function readSegmentText(appState, fileId, fresh = false) {
  const f = (appState.files || []).find((x) => x.id === fileId);
  if (!fresh && typeof f?.content === "string" && (f.content.length || !IS_TAURI)) return f.content;
  if (!IS_TAURI) return "";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const content = (await invoke("load_file", { id: fileId }))?.content;
    if (typeof content === "string") {
      if (f) f.content = content;
      return content;
    }
  } catch { /* fall through */ }
  return typeof f?.content === "string" ? f.content : "";
}

/** Write a document the book edited, as a pane writes one: to disk, into
 *  the library's copy, to any pane showing it, and on to a name that
 *  follows its first line. */
async function writeSegment(appState, fileId, text, snapshot) {
  const f = (appState.files || []).find((x) => x.id === fileId);
  if (IS_TAURI) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_file", { id: fileId, content: text });
    appState.syncFileToExternal?.(fileId, text);
    if (snapshot) { try { await invoke("create_snapshot", { documentId: fileId, content: text }); } catch { /* optional */ } }
  }
  if (f) {
    f.content = text;
    f.modified = Math.floor(Date.now() / 1000);
    if (!IS_TAURI) appState._saveFilesLocal?.();
  }
  try {
    const { panes } = await import("../pane/pane-state.js");
    for (const [, p] of panes) {
      if (p.fileId === fileId && p.editor && !p.dirty) p.editor.setContent(text);
    }
  } catch { /* panes not loaded */ }
  if (fileId !== appState.currentFileId) await appState.maybeRenameFileFromContent?.(fileId, text);
}
