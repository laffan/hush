/**
 * Book view's slider — the book's length along the foot of the stage, a
 * dot for every document in it.
 *
 * Dots sit where their documents start, measured in words, so a long
 * chapter takes up as much of the slider as it does of the book; a
 * chapter's dot is larger than a section's. Pointing at a dot names its
 * document; a click on one opens the book there. A click elsewhere on
 * the track goes to that far through the book. A ring marks where the
 * reader is (the top of the left-hand page); at the start of a document
 * it rings that document's dot. While the pointer is over the foot, a
 * small tick marks the start of every page laid out so far; pointing at
 * one names its page number.
 */
import { escHtml } from "../sidebar/files-panel-shared.js";

export function createSlider(el, hooks = {}) {
  el.classList.add("bk-slider");
  el.innerHTML = `<div class="bk-slider-track"><div class="bk-slider-fill"></div><div class="bk-slider-ticks"></div><div class="bk-slider-thumb"></div></div>`;
  const track = el.querySelector(".bk-slider-track");
  const fill = el.querySelector(".bk-slider-fill");
  const thumb = el.querySelector(".bk-slider-thumb");
  const ticks = el.querySelector(".bk-slider-ticks");
  let pageList = [];
  /** `[{ name, words, kind, start, share }]`, `start` and `share` as
   *  fractions of the book. */
  let items = [];

  /** `segs`: `[{ name, kind, words }]` in reading order. */
  function setSegments(segs) {
    const total = Math.max(1, segs.reduce((n, s) => n + Math.max(1, s.words || 0), 0));
    let at = 0;
    items = segs.map((s) => {
      const share = Math.max(1, s.words || 0) / total;
      const it = { ...s, start: at, share };
      at += share;
      return it;
    });
    for (const d of track.querySelectorAll(".bk-slider-dot")) d.remove();
    items.forEach((it, i) => {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `bk-slider-dot bk-slider-dot-${it.kind}`;
      dot.style.left = it.start * 100 + "%";
      dot.setAttribute("aria-label", it.name);
      dot.dataset.index = String(i);
      dot.innerHTML = `<span class="bk-slider-label">${escHtml(it.name)}</span>`;
      track.insertBefore(dot, thumb);
    });
    drawPages();
  }

  /** `pages`: `[{ index, frac, n }]`, a page starting `frac` of the way
   *  through segment `index`, numbered `n` (or null while unknown). */
  function setPages(pages) {
    pageList = pages;
    drawPages();
  }

  function drawPages() {
    const out = [];
    for (const pg of pageList) {
      const it = items[pg.index];
      if (!it) continue;
      const x = (it.start + it.share * Math.max(0, Math.min(1, pg.frac))) * 100;
      const label = pg.n == null ? "" : `<span class="bk-slider-label">Page ${pg.n}</span>`;
      out.push(`<span class="bk-slider-tick" style="left:${x.toFixed(3)}%">${label}</span>`);
    }
    ticks.innerHTML = out.join("");
  }

  /** The reader is `frac` of the way through segment `index`. */
  function setPosition(index, frac = 0) {
    const it = items[index];
    const x = it ? it.start + it.share * Math.max(0, Math.min(1, frac)) : 0;
    thumb.style.left = x * 100 + "%";
    fill.style.width = x * 100 + "%";
    track.querySelectorAll(".bk-slider-dot").forEach((d, i) => d.classList.toggle("is-current", i === index));
  }

  track.addEventListener("click", (e) => {
    const dot = e.target.closest(".bk-slider-dot");
    if (dot) { hooks.onJump?.(Number(dot.dataset.index), 0); return; }
    const r = track.getBoundingClientRect();
    if (!r.width || !items.length) return;
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    let i = items.findIndex((it) => x < it.start + it.share);
    if (i < 0) i = items.length - 1;
    hooks.onJump?.(i, (x - items[i].start) / items[i].share);
  });

  return { setSegments, setPosition, setPages, el };
}
