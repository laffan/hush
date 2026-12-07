/**
 * Book view's reader — the book on screen: its documents, the spread,
 * turning pages, and keeping the pages true while you write in them.
 *
 * **Geometry.** The stage keeps a generous outer margin; inside it the
 * spread is as large as fits at a page's proportions (about 5 : 7). Two
 * pages when the stage is wider than tall, one when it stands upright
 * (an iPad held portrait). The page's inner margin is the book's style.
 * A page's text box is what book-flow.js lays the text into.
 *
 * **Where the reader is** is a chapter and the page on the left. It is
 * kept, and handed out (`onPlace`), as a document and character offset
 * at the top of that page, so a change of type size, margins or window
 * finds the same words.
 *
 * **Writing.** Every change re-reads the pages from the one on the left
 * (pages before it can't have moved) and redraws the spread in place,
 * once per frame however fast the typing. Then the caret is followed: if
 * it now sits on the other page, that page's editor takes the keyboard;
 * if it has run off the spread, the book turns to it. ↑ on a document's
 * first line and ↓ on its last go on into its neighbour.
 */
import { textHits } from "./book-search.js";
import { bookChapters, bookSegments, wordCount } from "./book-model.js";
import { createSegmentDoc, readSegmentText } from "./book-segment.js";
import { createFlow } from "./book-flow.js";
import { createSpread } from "./book-spread.js";
import { createTurner, control } from "./book-turn.js";
import { createSlider } from "./book-slider.js";
import { fontFallbacks } from "../theme-colors.js";

const PAGE_RATIO = 0.7; // width : height

/**
 * `els`: `{ root, stage, spread, measure, slider }`. `opts`: `{ project,
 * style, onPlace({ fileId, offset }) }`.
 */
export function createReader(appState, els, opts) {
  let project = opts.project;
  let style = opts.style;
  let chapters = [];
  let segs = []; // segment docs, reading order
  const docs = new Map(); // fileId → segment doc
  let per = 2; // pages on screen
  let at = { ci: 0, p: 0 };
  let destroyed = false;
  let mute = false;

  const flow = createFlow(appState, els.measure);
  const spread = createSpread(els.spread);
  const turner = createTurner(els.stage);
  const slider = createSlider(els.slider, { onJump: (i, frac) => jump(i, frac) });

  const hooks = {
    onChange: (sd, changes) => {
      if (mute) return;
      reflowAt = Math.min(reflowAt, flow.mapEdit(sd.seg.chapter, sd, changes));
      needReflow = true;
      kick();
    },
    onCaret: (sd, view) => { caret = { sd, view, force: false }; kick(); },
    onEdge: (sd, dir) => edge(sd, dir),
    onDrawn: (view) => spread.hold(view),
  };

  // ── Documents ────────────────────────────────────────────────────

  /** Read the project's chapters and make (or keep) a document for each
   *  segment. Returns whether anything that lays out pages changed. */
  async function build(proj) {
    project = proj;
    const next = bookChapters(proj);
    const flat = bookSegments(next);
    const keep = new Map();
    const out = [];
    let changed = flat.length !== segs.length;
    for (const s of flat) {
      let sd = docs.get(s.fileId);
      if (sd) {
        if (sd.setSeg(s)) changed = true;
      } else {
        const text = await readSegmentText(appState, s.fileId);
        if (destroyed) return false;
        sd = createSegmentDoc(appState, { ...s }, text, style, hooks);
        changed = true;
      }
      keep.set(s.fileId, sd);
      if (segs[out.length] !== sd) changed = true;
      out.push(sd);
    }
    for (const [id, sd] of docs) {
      if (keep.has(id)) continue;
      await sd.save();
      await flow.queue(() => flow.dropMeasure(sd));
      sd.destroy();
    }
    docs.clear();
    for (const [k, v] of keep) docs.set(k, v);
    chapters = next;
    segs = out;
    chapters.forEach((c, ci) => flow.setChapter(ci, segs.filter((sd) => sd.seg.chapter === ci)));
    slider.setSegments(segs.map((sd) => ({ name: sd.seg.name, kind: sd.seg.kind, words: wordCount(sd.text()) })));
    return changed;
  }

  // ── Geometry and type ────────────────────────────────────────────

  function applyType() {
    const r = els.root.style;
    r.setProperty("--font-family", fontFallbacks[style.font] || `'${style.font}', Georgia, serif`);
    r.setProperty("--font-size", style.fontSize + "px");
    r.setProperty("--line-height", String(style.lineHeight));
  }

  /** Size the spread to the stage. Returns whether the text box (or the
   *  number of pages) changed — every page must then be read again. */
  function geometry() {
    const r = els.stage.getBoundingClientRect();
    if (r.width < 120 || r.height < 120) return false;
    const outer = Math.round(Math.max(20, Math.min(64, Math.min(r.width, r.height) * 0.06)));
    const aw = r.width - 2 * outer;
    const ah = r.height - 2 * outer;
    const n = aw / ah < 1.05 ? 1 : 2;
    const pw = Math.floor(Math.min(aw / n, ah * PAGE_RATIO));
    const ph = Math.floor(Math.min(ah, pw / 0.6));
    const m = Math.round(Math.min(style.margin, pw * 0.3, ph * 0.2));
    const s = els.spread.style;
    s.width = pw * n + "px";
    s.height = ph + "px";
    s.left = Math.round((r.width - pw * n) / 2) + "px";
    s.top = Math.round((r.height - ph) / 2) + "px";
    // On the stage, not the spread: the page turn's copies of the pages
    // live beside the spread and need them too.
    const st = els.stage.style;
    st.setProperty("--bk-page-w", pw + "px");
    st.setProperty("--bk-page-h", ph + "px");
    st.setProperty("--bk-margin", m + "px");
    els.stage.classList.toggle("bk-single", n === 1);
    const changedN = n !== per;
    per = n;
    const changed = flow.setGeometry(pw - 2 * m, ph - 2 * m, style.fontSize * style.lineHeight);
    if (changedN && !changed) flow.invalidate();
    return changed || changedN;
  }

  // ── Showing a spread ─────────────────────────────────────────────

  let navChain = Promise.resolve();
  let navDepth = 0;
  /** Run `fn` after every navigation before it. */
  function navigate(fn) {
    const run = navChain.then(fn, fn);
    navChain = run.catch((e) => console.warn("Book view:", e));
    return run;
  }

  function placeOf(ci, p) {
    const c = flow.chapter(ci);
    const st = c?.pages[p]?.start;
    const sd = st ? c.segs[st.si] : c?.segs[0] || segs[0];
    return sd ? { sd, fileId: sd.seg.fileId, offset: st && c.segs[st.si] === sd ? st.pos : 0 } : null;
  }

  /** Show chapter `ci` from page `p` (on the left). */
  async function show(ci, p) {
    if (destroyed || !chapters[ci]) return;
    let pages = await flow.ensure(ci, p + per + 1);
    if (!pages.length) return;
    if (p >= pages.length) p = Math.floor((pages.length - 1) / per) * per;
    p = Math.floor(p / per) * per;
    const leaving = at.ci !== ci;
    at = { ci, p };
    const typing = spread.focused()?.sd || null;
    await spread.render(pages[p] || null, per === 2 ? pages[p + 1] || null : null, folios());
    // A rebuilt spread drops the editor being written in: give the
    // keyboard back to whichever editor now shows its caret.
    if (typing && !spread.focused()) {
      const sel = typing.state.selection.main;
      spread.slotAt(typing, sel.head, sel.assoc || 1)?.view.focus();
    }
    if (leaving) {
      // Measuring views are only kept for the chapter on screen.
      const mine = new Set(flow.chapter(ci)?.segs || []);
      void flow.queue(() => { for (const sd of segs) if (!mine.has(sd)) flow.dropMeasure(sd); });
    }
    void count();
    markPages();
    const place = placeOf(ci, p);
    if (place) {
      slider.setPosition(segs.indexOf(place.sd), place.offset / Math.max(1, place.sd.length));
      opts.onPlace?.({ fileId: place.fileId, offset: place.offset });
    }
  }

  // ── Page numbers ─────────────────────────────────────────────────
  // A chapter's pages are numbered on from the chapters before it, each
  // filling its last spread. Those chapters are laid out in the
  // background, a page at a time between the reader's own jobs; until
  // they are, the pages on screen go unnumbered.

  let counting = false;
  let lastKick = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** The number of the page before chapter `ci`'s first, or null. */
  function firstFolio(ci) {
    let n = 0;
    for (let k = 0; k < ci; k++) {
      const c = flow.chapter(k);
      if (!c?.done) return null;
      n += Math.ceil(c.pages.length / per) * per;
    }
    return n;
  }

  /** The numbers of the pages on screen. */
  function folios() {
    const n = firstFolio(at.ci);
    if (n == null) return [null, null];
    return [n + at.p + 1, per === 2 ? n + at.p + 2 : null];
  }

  /** Mark every page laid out so far on the slider, numbered where the
   *  chapters before it are laid out too. */
  function markPages() {
    const out = [];
    chapters.forEach((_, ci) => {
      const c = flow.chapter(ci);
      if (!c) return;
      const n = firstFolio(ci);
      c.pages.forEach((pg, i) => {
        const sd = c.segs[pg.start?.si];
        if (!sd) return;
        out.push({ index: segs.indexOf(sd), frac: pg.start.pos / Math.max(1, sd.length), n: n == null ? null : n + i + 1 });
      });
    });
    slider.setPages(out);
  }

  /** Lay out the chapters before the one on screen, so its pages can be
   *  numbered, then the rest, so the slider can mark every page. Runs
   *  until they are (again, after the type changes). */
  async function count() {
    if (counting) return;
    counting = true;
    try {
      while (!destroyed) {
        const open = (i) => flow.chapter(i) && !flow.chapter(i).done;
        let k = chapters.findIndex((_, i) => i <= at.ci && open(i));
        if (k < 0) k = chapters.findIndex((_, i) => open(i));
        if (k < 0) break;
        const c = flow.chapter(k);
        await flow.ensure(k, c.pages.length + 1);
        if (c.done) {
          spread.setFolios(folios());
          markPages();
          // Measuring views are only kept for the chapter on screen.
          void flow.queue(() => {
            const mine = new Set(flow.chapter(at.ci)?.segs || []);
            for (const sd of c.segs) if (!mine.has(sd)) flow.dropMeasure(sd);
          });
        }
        // Out of the way of writing: a page laid out here holds up the
        // reflow of the page being written on.
        do await sleep(30); while (!destroyed && performance.now() - lastKick < 700);
      }
    } finally { counting = false; }
    if (!destroyed) { spread.setFolios(folios()); markPages(); }
  }

  /** Turn (or, with `dir` 0, just go) to chapter `ci`, page `p`. */
  function go(ci, p, dir) {
    if (!dir) return show(ci, p);
    return turner.turn(dir, () => spread.pageEls(), () => show(ci, p));
  }

  /** The spread that holds document `sd` at offset `pos`. */
  async function spreadOf(sd, pos) {
    const ci = sd.seg.chapter;
    const si = flow.chapter(ci)?.segs.indexOf(sd) ?? -1;
    if (si < 0) return null;
    const page = await flow.pageOfPos(ci, si, Math.min(pos, sd.length));
    return { ci, p: Math.floor(page / per) * per };
  }

  const dirTo = (t) => (t.ci > at.ci || (t.ci === at.ci && t.p > at.p) ? 1 : t.ci === at.ci && t.p === at.p ? 0 : -1);

  /** Open at a document and offset (a stored place; a slider jump). */
  function goToPlace(fileId, offset, animate = false) {
    return navigate(async () => {
      const sd = docs.get(fileId) || segs[0];
      if (!sd) return;
      const t = await spreadOf(sd, fileId === sd.seg.fileId ? offset || 0 : 0);
      if (t) await go(t.ci, t.p, animate ? dirTo(t) : 0);
    });
  }

  function jump(i, frac) {
    const sd = segs[i];
    if (sd) void goToPlace(sd.seg.fileId, Math.round(frac * sd.length), true);
  }

  /** Where a turn in direction `dir` lands: the next spread (1) or the
   *  one before (-1), across chapters; null at either end of the book. */
  async function neighbour(dir) {
    const { ci, p } = at;
    if (dir > 0) {
      const pages = await flow.ensure(ci, p + 2 * per);
      if (pages[p + per]) return { ci, p: p + per };
      if (ci + 1 < chapters.length) return { ci: ci + 1, p: 0 };
    } else if (p - per >= 0) {
      return { ci, p: p - per };
    } else if (ci > 0) {
      const pages = await flow.ensureAll(ci - 1);
      return { ci: ci - 1, p: Math.floor((pages.length - 1) / per) * per };
    }
    return null;
  }

  /** The next spread (`dir` 1) or the one before (-1), across chapters. */
  function turn(dir) {
    // Held keys don't queue up turns: one waiting is enough.
    if (navDepth > 1) { turner.finish(); return Promise.resolve(); }
    navDepth++;
    return navigate(async () => {
      try {
        const t = await neighbour(dir);
        if (t) await go(t.ci, t.p, dir);
      } finally { navDepth--; }
    });
  }

  /** A turn that a gesture drives: returns its handle (`move(f)`,
   *  `end(commit)`, see book-turn.js), or null while another turn or
   *  jump is under way. */
  function drag(dir) {
    if (destroyed || navDepth > 0) return null;
    const ctl = control();
    navDepth++;
    void navigate(async () => {
      try {
        const t = await neighbour(dir);
        if (!t) { ctl.handle.end(false); return; }
        const from = { ...at };
        await turner.turn(dir, () => spread.pageEls(), () => show(t.ci, t.p), ctl, () => show(from.ci, from.p));
      } finally { navDepth--; }
    });
    return ctl.handle;
  }

  // ── Writing ──────────────────────────────────────────────────────

  let needReflow = false;
  let reflowAt = Infinity; // the first page an edit since the last re-read touched
  let caret = null;
  let running = false;
  let again = false;

  /** Re-read the pages and follow the caret, once per frame. */
  function kick() {
    lastKick = performance.now();
    if (running) { again = true; return; }
    running = true;
    requestAnimationFrame(async () => {
      try {
        do {
          again = false;
          if (needReflow) {
            needReflow = false;
            const from = reflowAt;
            reflowAt = Infinity;
            await navigate(async () => {
              const { ci, p } = at;
              const q = Math.max(0, Math.min(from, p));
              await flow.reflowFrom(ci, q, p - q + per + 1);
              await show(ci, p);
            });
          }
          if (caret) {
            const c = caret;
            caret = null;
            await follow(c.sd, c.view, c.force);
          }
        } while (again && !destroyed);
      } catch (e) {
        console.warn("Book view:", e);
      } finally { running = false; }
    });
  }

  /** Keep the caret of `sd` on screen and in the editor that shows it. */
  async function follow(sd, view, force) {
    if (destroyed || (!force && !view?.hasFocus)) return;
    const sel = sd.state.selection.main;
    const slot = spread.slotAt(sd, sel.head, sel.assoc || 1);
    if (slot) {
      if (slot.view !== view || force) slot.view.focus();
      return;
    }
    await navigate(async () => {
      const t = await spreadOf(sd, sel.head);
      if (!t) return;
      await go(t.ci, t.p, dirTo(t));
      spread.slotAt(sd, sd.state.selection.main.head, sel.assoc || 1)?.view.focus();
    });
  }

  function edge(sd, dir) {
    const t = segs[segs.indexOf(sd) + dir];
    if (!t) return;
    t.dispatch({ selection: { anchor: dir > 0 ? 0 : t.length } });
    caret = { sd: t, view: null, force: true };
    kick();
  }

  /** What Zen Focus opens on (editor/zen-focus.js): the document being
   *  written in, at its caret — or, with no page focused, the document at
   *  the top of the left-hand page, from there. `write(spec)` puts Zen's
   *  text and selection back and turns to the caret, focused. */
  function zenSource() {
    const f = spread.focused();
    const pl = f ? null : placeOf(at.ci, at.p);
    const sd = f?.sd || pl?.sd;
    if (!sd || destroyed) return null;
    const sel = sd.state.selection.main;
    const off = pl ? Math.min(pl.offset, sd.length) : 0;
    return {
      fileId: sd.seg.fileId,
      focused: !!f,
      content: sd.state.sliceDoc(),
      anchor: f ? sel.anchor : off,
      head: f ? sel.head : off,
      write(spec) {
        if (destroyed || !docs.has(sd.seg.fileId)) return;
        // Measured now: a save or a sync may have moved the text since.
        if (spec.changes) spec = { ...spec, changes: { ...spec.changes, from: 0, to: sd.state.doc.length } };
        sd.dispatch(spec);
        caret = { sd, view: null, force: true };
        kick();
      },
    };
  }

  /** Select `from`–`to` of document `fileId` and turn to it. */
  function reveal(fileId, from, to) {
    const sd = docs.get(fileId);
    if (!sd) return;
    const len = sd.length;
    sd.dispatch({ selection: { anchor: Math.min(from, len), head: Math.min(to, len) } });
    caret = { sd, view: null, force: true };
    kick();
  }

  /** The book's documents, in reading order, with their hits for
   *  `terms` (book-search.js): `[{ fileId, name, hits }]`, only those
   *  that match. */
  function search(terms, limit = 5) {
    const out = [];
    for (const sd of segs) {
      const { hits, total } = textHits(sd.text(), terms, limit);
      if (hits.length) out.push({ fileId: sd.seg.fileId, name: sd.seg.name, hits, total });
    }
    return out;
  }

  /** Turn a spread with the keyboard while writing: the caret goes to
   *  the top of the new left-hand page. */
  async function turnWithCaret(dir) {
    await turn(dir);
    const s = spread.slots[0];
    if (!s) return;
    s.sd.dispatch({ selection: { anchor: Math.min(s.slice.pos0, s.sd.length) } });
    s.view.focus();
  }

  // ── Outside changes ──────────────────────────────────────────────

  /** Same place, pages read again (after a change of size or type). */
  async function reread() {
    const place = placeOf(at.ci, at.p);
    flow.invalidate();
    if (place) await goToPlace(place.fileId, place.offset);
  }

  return {
    /** Load the book and open it at `place` (`{ fileId, offset }`). */
    async open(place) {
      applyType();
      await build(project);
      try { await document.fonts?.ready; } catch { /* no font loading API */ }
      geometry();
      if (!segs.length) return;
      await goToPlace(place?.fileId || segs[0].seg.fileId, place?.offset || 0);
    },

    /** The project changed (files-changed): rebuild what moved, and take
     *  text written elsewhere into documents with nothing unsaved. */
    async refresh(proj, { disk = false } = {}) {
      const place = placeOf(at.ci, at.p);
      let changed = await build(proj);
      const texts = new Map();
      for (const sd of segs) {
        if (sd.dirty) continue;
        const f = (appState.files || []).find((x) => x.id === sd.seg.fileId);
        const text = disk ? await readSegmentText(appState, sd.seg.fileId, true) : f?.content;
        if (typeof text === "string" && text !== sd.text()) texts.set(sd, text);
      }
      mute = true;
      try {
        for (const [sd, text] of texts) { sd.setFromDisk(text); changed = true; }
      } finally { mute = false; }
      if (!changed || destroyed) return;
      flow.invalidate();
      const anchor = place && docs.get(place.fileId) ? place : { fileId: segs[0]?.seg.fileId, offset: 0 };
      if (anchor.fileId) await goToPlace(anchor.fileId, anchor.offset);
    },

    async restyle(next) {
      style = next;
      applyType();
      for (const sd of segs) sd.restyle(style);
      try { await document.fonts?.ready; } catch { /* no font loading API */ }
      const place = placeOf(at.ci, at.p);
      if (!geometry()) flow.invalidate();
      if (place) await goToPlace(place.fileId, place.offset);
    },

    /** The stage changed size (window, docked panes). */
    async relayout() {
      const place = placeOf(at.ci, at.p);
      if (geometry() && place) await goToPlace(place.fileId, place.offset);
    },

    /** The desk's colours changed. */
    recolor() { for (const sd of segs) sd.restyle(style); },

    reread,
    reveal,
    search,
    /** Turn to the start of document `fileId` (the contents). */
    goTo: (fileId) => goToPlace(fileId, 0, true),
    drag,
    next: () => turn(1),
    prev: () => turn(-1),
    turnWithCaret,
    hasFocus: () => !!spread.focused(),
    blur: () => spread.blur(),
    zenSource,
    place: () => { const pl = placeOf(at.ci, at.p); return pl ? { fileId: pl.fileId, offset: pl.offset } : null; },
    get empty() { return !segs.length; },

    /** Write every unsaved document now. */
    flush: () => Promise.all(segs.map((sd) => sd.save())),

    async destroy() {
      destroyed = true;
      turner.finish();
      await Promise.all(segs.map((sd) => sd.save()));
      spread.destroy();
      flow.destroy();
      for (const sd of segs) sd.destroy();
      segs = [];
      docs.clear();
    },
  };
}
