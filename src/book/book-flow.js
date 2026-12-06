/**
 * Book view's pages — where each page of a chapter starts and ends.
 *
 * A chapter's documents (book-segment.js) are laid out as the Docs
 * editor lays them out, each in a column exactly a page's text width,
 * and the pages are windows onto those columns: a page is a list of
 * **slices** `{ sd, si, pos0, delta0, pos1, h }` — document `si` from
 * text offset `pos0` (and `delta0` px off that offset's line top, for a
 * break between a line's leading and its text) for `h` px, up to
 * `pos1`. Positions, not pixels, mark where a slice starts, because each
 * view of a document has its own idea of the heights of lines it has not
 * drawn; the height of a slice is the same in all of them. A page usually holds one slice; where a
 * section ends part-way down it the next section's opening follows on
 * the same page, and a chapter always starts a page of its own.
 *
 * Breaks are read from the real layout, never estimated. Each document
 * has a **measuring view** — one more EditorView on its state, as wide
 * as the page and as tall as its text, invisible behind the spread — and
 * finding where a page ends scrolls it there, lets CodeMirror draw that
 * stretch, and reads the line boxes out of the DOM: a page ends at the
 * last boundary between lines that fits (a wrapped paragraph breaks
 * between its visual lines), and a heading left last on a page goes over
 * to the next. A block taller than a whole page (a large image) is cut.
 *
 * Pages are found in order and only as far as they are asked for
 * (`ensure`), so opening a chapter reads its first spread and no more;
 * an edit re-reads from the page it is on (`reflowFrom`). All of it runs
 * one job at a time (`queue`), since the measuring views are shared.
 */

const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

/** The boxes of a line element's visual lines, top to bottom. */
function visualLines(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = [...range.getClientRects()].filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
  const out = [];
  for (const r of rects) {
    const last = out[out.length - 1];
    if (last && r.top < last.bottom - 1) {
      last.top = Math.min(last.top, r.top);
      last.bottom = Math.max(last.bottom, r.bottom);
    } else out.push({ top: r.top, bottom: r.bottom });
  }
  return out;
}

export function createFlow(appState, measureHost) {
  let W = 400;
  let H = 600;
  let minRoom = 24;
  /** chapter index → { segs, pages, next, done } */
  const chapters = new Map();
  const measureViews = new Map(); // sd → { view, box }
  let chain = Promise.resolve();

  /** Run `fn` after every job queued before it. */
  function queue(fn) {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  }

  function measureView(sd) {
    let m = measureViews.get(sd);
    if (m && m.box.isConnected) return m.view;
    const box = document.createElement("div");
    box.className = "bk-measure-slice bk-text";
    box.style.width = W + "px";
    box.style.height = H + "px";
    measureHost.appendChild(box);
    const view = sd.attach(box);
    m = { view, box };
    measureViews.set(sd, m);
    return view;
  }

  function dropMeasure(sd) {
    const m = measureViews.get(sd);
    if (!m) return;
    sd.detach(m.view);
    m.box.remove();
    measureViews.delete(sd);
  }

  /** Scroll the measuring view to `y` and wait until CodeMirror has drawn
   *  everything from there to `y + span`. */
  async function settleAt(view, y, span) {
    const sc = view.scrollDOM;
    for (let i = 0; i < 6; i++) {
      if (Math.abs(sc.scrollTop - y) > 0.5) sc.scrollTop = y;
      view.requestMeasure();
      await frame();
      await frame();
      const base = view.contentDOM.getBoundingClientRect().top;
      const gap = [...view.contentDOM.children].some((el) => {
        if (!el.classList.contains("cm-gap")) return false;
        const r = el.getBoundingClientRect();
        return r.bottom - base > y && r.top - base < y + span;
      });
      if (!gap) return base;
    }
    return view.contentDOM.getBoundingClientRect().top;
  }

  /** `y` px down document `sd`'s measuring view for text offset `pos`
   *  (plus `delta`), drawn there. */
  async function yOf(sd, pos, delta) {
    const view = measureView(sd);
    const p = Math.max(0, Math.min(pos, view.state.doc.length));
    let y = Math.max(0, view.lineBlockAt(p).top + delta);
    for (let i = 0; i < 4; i++) {
      const base = await settleAt(view, Math.max(0, y - H / 2), H);
      const c = view.coordsAtPos(p, 1);
      if (!c) break;
      const next = c.top - base + delta;
      if (Math.abs(next - y) < 0.5) return next;
      y = next;
    }
    return y;
  }

  /** Text offset at `y` px down the (drawn) measuring view, and how far
   *  `y` is above or below that offset's line top. */
  function posAtY(view, base, y) {
    const left = view.contentDOM.getBoundingClientRect().left;
    let pos = 0;
    try { pos = view.posAtCoords({ x: left + 2, y: base + y + 2 }, false) ?? 0; } catch { pos = 0; }
    const c = view.coordsAtPos(pos, 1);
    return { pos, delta: c ? y - (c.top - base) : 0 };
  }

  function isHeading(view, el) {
    if (el.classList.contains("bk-title")) return true;
    if (!el.classList.contains("cm-line")) return false;
    try {
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      return /^#{1,6}\s/.test(line.text);
    } catch { return false; }
  }

  /**
   * Where a page that takes document `sd` from `y`, with `room` px left
   * on it, ends: `{ b, ended, next }` — `b` the break (null when not one
   * line fits and the page already holds something), `ended` when the
   * document ends on it, `next` the offset (and delta) the following
   * page starts at.
   */
  async function breakAfter(sd, y, room, fresh) {
    const view = measureView(sd);
    const base = await settleAt(view, y, room);
    const limit = y + room + 0.5;
    const cands = [];
    const boxes = [];
    let lastBottom = 0;
    for (const el of view.contentDOM.children) {
      if (el.classList.contains("cm-gap")) continue;
      const r = el.getBoundingClientRect();
      const top = r.top - base;
      const bottom = r.bottom - base;
      if (bottom > lastBottom) lastBottom = bottom;
      if (bottom < y - 0.5 || top > limit) continue;
      boxes.push({ el, top, bottom });
      cands.push(top, bottom);
      if (el.classList.contains("cm-line")) {
        const vl = visualLines(el);
        for (let k = 0; k + 1 < vl.length; k++) cands.push((vl[k].bottom + vl[k + 1].top) / 2 - base);
      }
    }
    // The document ends on this page: its end is drawn and fits (or
    // nothing of it is left below `y`).
    const drawnToEnd = view.viewport.to >= view.state.doc.length;
    if (lastBottom <= y + 0.5 || (drawnToEnd && lastBottom <= limit)) {
      return { b: Math.max(y, lastBottom), ended: true, next: null };
    }
    const fits = cands.filter((c) => c > y + 0.5 && c <= limit);
    if (!fits.length) {
      if (!fresh) return { b: null, ended: false, next: null };
      return { b: y + room, ended: false, next: posAtY(view, base, y + room) };
    }
    let b = Math.max(...fits);
    // A heading never ends a page when something above it could.
    const ending = boxes.filter((x) => x.top < b - 0.5 && x.bottom <= b + 0.5).pop();
    if (ending && isHeading(view, ending.el) && ending.top > y + 0.5) b = ending.top;
    return { b, ended: false, next: posAtY(view, base, b) };
  }

  function chapter(ci) {
    return chapters.get(ci) || null;
  }

  /** Lay out chapter `ci` over its documents (`segs`, book-segment docs). */
  function setChapter(ci, segs) {
    const old = chapters.get(ci);
    if (old && old.segs.length === segs.length && old.segs.every((s, i) => s === segs[i])) return old;
    const c = { segs, pages: [], next: segs.length ? { si: 0, pos: 0, delta: 0 } : null, done: !segs.length };
    chapters.set(ci, c);
    return c;
  }

  async function computePage(c) {
    let { si, pos, delta } = c.next;
    const start = { si, pos, delta };
    const slices = [];
    let used = 0;
    let y = await yOf(c.segs[si], pos, delta);
    while (si < c.segs.length) {
      const sd = c.segs[si];
      const room = H - used;
      if (slices.length && room < minRoom) break;
      const r = await breakAfter(sd, y, room, !slices.length);
      if (r.b == null) break;
      const slice = { sd, si, pos0: pos, delta0: delta, h: r.b - y, pos1: r.ended ? sd.length : r.next.pos };
      slices.push(slice);
      used += r.b - y;
      if (r.ended) { si++; pos = 0; delta = 0; y = 0; continue; }
      pos = r.next.pos;
      delta = r.next.delta;
      break;
    }
    c.pages.push({ slices, start });
    c.next = si < c.segs.length ? { si, pos, delta } : null;
    c.done = !c.next;
  }

  /** At least `n` pages of chapter `ci` (fewer if it has fewer). */
  function ensure(ci, n) {
    return queue(async () => {
      const c = chapter(ci);
      if (!c) return [];
      while (c.pages.length < n && !c.done) await computePage(c);
      return c.pages;
    });
  }

  /** Every page of chapter `ci`. */
  const ensureAll = (ci) => ensure(ci, Infinity);

  /** Forget chapter `ci`'s pages from page `p` on, and re-read them up
   *  to page `p + count`. Earlier pages stand: an edit only moves text
   *  after it. */
  function reflowFrom(ci, p, count = 2) {
    return queue(async () => {
      const c = chapter(ci);
      if (!c) return [];
      const st = c.pages[p]?.start;
      if (st) {
        c.pages.length = p;
        c.next = { ...st };
        c.done = false;
      }
      while (c.pages.length < p + count && !c.done) await computePage(c);
      return c.pages;
    });
  }

  /**
   * Document `sd` of chapter `ci` was edited (`changes`, a ChangeSet):
   * carry every page's offsets in it through the edit, so pages before
   * the one being written on stay where they were, and return the first
   * page the edit can have changed — the one it starts on.
   */
  function mapEdit(ci, sd, changes) {
    const c = chapter(ci);
    const si = c ? c.segs.indexOf(sd) : -1;
    if (si < 0 || !changes) return Infinity;
    let from = Infinity;
    changes.iterChangedRanges((fromA) => { from = Math.min(from, fromA); });
    let first = Infinity;
    c.pages.forEach((pg, i) => {
      const st = pg.start;
      if (first === Infinity && (st.si > si || (st.si === si && st.pos > from))) first = Math.max(0, i - 1);
      if (st.si === si) st.pos = changes.mapPos(st.pos, -1);
      for (const sl of pg.slices) {
        if (sl.sd !== sd) continue;
        sl.pos0 = changes.mapPos(sl.pos0, -1);
        sl.pos1 = changes.mapPos(sl.pos1, -1);
      }
    });
    if (c.next?.si === si) c.next.pos = changes.mapPos(c.next.pos, -1);
    return first === Infinity ? Math.max(0, c.pages.length - 1) : first;
  }

  /** The page of chapter `ci` holding offset `pos` of document `si`. */
  function pageOfPos(ci, si, pos) {
    return queue(async () => {
      const c = chapter(ci);
      if (!c) return 0;
      const after = (st) => st.si > si || (st.si === si && (st.pos ?? 0) > pos);
      for (let p = 0; ; p++) {
        while (c.pages.length <= p + 1 && !c.done) await computePage(c);
        const nextPage = c.pages[p + 1];
        if (!nextPage || after(nextPage.start)) return Math.min(p, Math.max(0, c.pages.length - 1));
      }
    });
  }

  // The size the next queued job will lay out at. A change is applied in
  // the queue, never under a job that is measuring: a page read half at
  // the old size and half at the new is how text ends up clipped.
  let wantW = W;
  let wantH = H;
  let wantRoom = minRoom;

  /** The page's text box, or the type's line height, changed: every
   *  page is read again. Returns at once whether anything changed. */
  function setGeometry(w, h, lineHeight) {
    const room = Math.max(12, lineHeight || 24);
    const sized = Math.abs(w - wantW) >= 0.5 || Math.abs(h - wantH) >= 0.5;
    if (!sized && Math.abs(room - wantRoom) < 0.5) return false;
    wantW = w;
    wantH = h;
    wantRoom = room;
    queue(() => {
      W = wantW;
      H = wantH;
      minRoom = wantRoom;
      for (const { box } of measureViews.values()) {
        box.style.width = W + "px";
        box.style.height = H + "px";
      }
      forget();
    });
    return true;
  }

  /** Forget every chapter's pages (the type changed), once the job
   *  under way is done. */
  function invalidate() {
    return queue(forget);
  }

  function forget() {
    for (const c of chapters.values()) {
      c.pages = [];
      c.next = c.segs.length ? { si: 0, pos: 0, delta: 0 } : null;
      c.done = !c.segs.length;
    }
  }

  function destroy() {
    for (const sd of [...measureViews.keys()]) dropMeasure(sd);
    chapters.clear();
  }

  return {
    get width() { return W; },
    get height() { return H; },
    setChapter, chapter, ensure, ensureAll, reflowFrom, pageOfPos, mapEdit,
    setGeometry, invalidate, dropMeasure, destroy, queue,
  };
}
