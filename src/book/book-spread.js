/**
 * Book view's spread — the two pages on screen, and the editors in them.
 *
 * Each slice of a page (book-flow.js) is a box exactly the slice's
 * height holding an EditorView onto its document, scrolled so the
 * slice's first line sits at the box's top and clipped below its last:
 * the page *is* the Docs editor, so what you type lands where you see it
 * and the caret, selection, shortcuts and the rest behave as in a Doc.
 * The scroll offset is found in each view's own coordinates (from the
 * slice's starting text offset) and kept: a view that scrolls itself is
 * put back.
 *
 * `render` keeps the views it can. When the new spread shows the same
 * documents in the same boxes (the usual case while typing, as a line
 * moves between the pages), only heights and offsets change, so the
 * caret and an IME composition are left alone; otherwise the views are
 * rebuilt.
 */

const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

export function createSpread(spreadEl, hooks = {}) {
  const pages = [0, 1].map((side) => {
    const page = document.createElement("div");
    page.className = `bk-page ${side ? "bk-page-right" : "bk-page-left"}`;
    const folio = document.createElement("div");
    folio.className = "bk-folio";
    const text = document.createElement("div");
    text.className = "bk-page-text bk-text";
    page.append(text, folio);
    spreadEl.appendChild(page);
    // A press on the page below its text puts the caret at the end of
    // the page's last slice.
    page.addEventListener("pointerdown", (e) => {
      if (e.target !== page && e.target !== text) return;
      const slot = [...slots].reverse().find((s) => s.side === side);
      if (!slot) return;
      e.preventDefault();
      const at = Math.max(slot.slice.pos0, Math.min(slot.slice.pos1, slot.sd.length) - (slot.slice.pos1 < slot.sd.length ? 1 : 0));
      slot.sd.dispatch({ selection: { anchor: at } });
      slot.view.focus();
    });
    return { page, folio, text };
  });
  // The pages' cards hang here, over both pages and past their outer
  // edges (cardFloatHost, book-segment.js).
  const cardLayer = document.createElement("div");
  cardLayer.className = "bk-card-layer";
  spreadEl.appendChild(cardLayer);
  /** `{ side, sd, slice, box, view, want }` per slice on screen. */
  let slots = [];

  /** Where `slot`'s view must scroll to for its slice, read from what
   *  the view has drawn — or, when the slice's start isn't drawn, from
   *  its estimate of the line's block, which the loop then corrects. */
  function target(view, p, slice) {
    const c = view.coordsAtPos(p, 1);
    if (c) {
      const base = view.contentDOM.getBoundingClientRect().top;
      return Math.max(0, c.top - base + slice.delta0);
    }
    return Math.max(0, view.lineBlockAt(p).top + slice.delta0);
  }

  async function place(slot) {
    const { view, slice } = slot;
    if (!view.dom.isConnected) return;
    slot.placing = true;
    const sc = view.scrollDOM;
    const len = view.state.doc.length;
    const p = Math.min(slice.pos0, len);
    // The first guess must be the drawn position whenever there is one.
    // A slice that starts inside a wrapped paragraph — most pages of
    // prose — has its start below the top of its line's block, so a
    // guess from the block scrolled the page up by those lines for a
    // frame before the loop put it back: a blink on every keystroke.
    let want = target(view, p, slice);
    for (let i = 0; i < 5; i++) {
      slot.want = want;
      if (Math.abs(sc.scrollTop - want) > 0.5) sc.scrollTop = want;
      view.requestMeasure();
      await frame();
      if (!view.dom.isConnected) break;
      const base = view.contentDOM.getBoundingClientRect().top;
      const c = view.coordsAtPos(p, 1);
      if (!c) break;
      const next = Math.max(0, c.top - base + slice.delta0);
      if (Math.abs(next - sc.scrollTop) < 0.5) { slot.want = next; break; }
      want = next;
    }
    slot.placing = false;
  }

  /**
   * Put `view`'s slice back at the top of its box, now — called as the
   * view is redrawn, so a page is never painted scrolled off its slice.
   * An edit above a slice's start (on the facing page, say) moves the
   * text under it, and CodeMirror's scroll anchor moves it again in its
   * next measure; either, left for a frame, flashes the page.
   */
  function hold(view) {
    const slot = slots.find((s) => s.view === view);
    if (!slot || !view.dom.isConnected) return;
    const want = target(view, Math.min(slot.slice.pos0, view.state.doc.length), slot.slice);
    slot.want = want;
    if (Math.abs(view.scrollDOM.scrollTop - want) > 0.5) view.scrollDOM.scrollTop = want;
  }

  function makeSlot(side, slice) {
    const box = document.createElement("div");
    box.className = "bk-slice";
    box.style.height = slice.h + "px";
    pages[side].text.appendChild(box);
    const view = slice.sd.attach(box);
    const slot = { side, sd: slice.sd, slice, box, view, want: 0, placing: false };
    // Anything else that scrolls the view (the browser keeping a caret
    // in sight): put it right as the event comes, then check the place.
    let pending = false;
    view.scrollDOM.addEventListener("scroll", () => {
      const sc = view.scrollDOM;
      if (slot.placing || Math.abs(sc.scrollTop - slot.want) < 0.5) return;
      if (!view.dom.isConnected) return;
      slot.want = target(view, Math.min(slot.slice.pos0, view.state.doc.length), slot.slice);
      if (Math.abs(sc.scrollTop - slot.want) > 0.5) sc.scrollTop = slot.want;
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; void place(slot); });
    }, { passive: true });
    return slot;
  }

  function clear() {
    for (const s of slots) { s.sd.detach(s.view); s.box.remove(); }
    slots = [];
  }

  /**
   * Show `left` and `right` (pages, or null for none), numbered
   * `folios` (a number per side, or null while it isn't known).
   * Resolves once every view sits at its slice.
   */
  async function render(left, right, folios = [null, null]) {
    const want = [];
    [left, right].forEach((pg, side) => (pg?.slices || []).forEach((slice) => want.push({ side, slice })));
    const same = want.length === slots.length
      && want.every((w, i) => slots[i].side === w.side && slots[i].sd === w.slice.sd);
    if (same) {
      want.forEach((w, i) => {
        slots[i].slice = w.slice;
        slots[i].box.style.height = w.slice.h + "px";
      });
    } else {
      const focused = slots.find((s) => s.view.hasFocus)?.sd || null;
      clear();
      slots = want.map((w) => makeSlot(w.side, w.slice));
      if (focused) hooks.onRebuilt?.(focused);
    }
    [left, right].forEach((pg, side) => {
      const p = pages[side];
      p.page.classList.toggle("bk-page-blank", !pg || !pg.slices.length);
    });
    setFolios(folios);
    await Promise.all(slots.map(place));
  }

  /** Number the pages on screen; a blank page goes unnumbered. */
  function setFolios(folios) {
    pages.forEach((p, side) => {
      const n = p.page.classList.contains("bk-page-blank") ? null : folios[side];
      p.folio.textContent = n == null ? "" : String(n);
    });
  }

  /** The slot showing offset `pos` of document `sd`, or null. */
  function slotAt(sd, pos, assoc = 1) {
    const mine = slots.filter((s) => s.sd === sd);
    for (const s of mine) {
      const { pos0, pos1 } = s.slice;
      const end = pos1 >= sd.length;
      if (pos >= pos0 && (pos < pos1 || (end && pos <= pos1) || (pos === pos1 && assoc < 0))) return s;
    }
    return null;
  }

  return {
    render,
    setFolios,
    hold,
    slotAt,
    get slots() { return slots; },
    pageEls: () => pages.map((p) => p.page),
    focused: () => slots.find((s) => s.view.hasFocus) || null,
    blur: () => { for (const s of slots) if (s.view.hasFocus) s.view.contentDOM.blur(); },
    destroy: () => { clear(); for (const p of pages) p.page.remove(); cardLayer.remove(); },
  };
}
