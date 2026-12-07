/**
 * Book view's page turn — a leaf that swings over the spine.
 *
 * A turn is played over the live pages, which change underneath it:
 * before the change, still copies of both pages are laid on top (each
 * clone's editor scrolled as the original was, and inert); the spread is
 * then rendered; then the leaf — the old right-hand page on its front,
 * the new left-hand page on its back — turns 180° about the spine,
 * uncovering the new right-hand page and coming to rest over the left.
 * Turning back is the same, mirrored. With one page on screen the leaf
 * is the old page, turning away to bare paper over the new one.
 *
 * A turn can also be driven (`control()`): a finger or a trackpad swipe
 * sets how far over the leaf is, and on letting go it settles — on over,
 * or back to where it started, the old spread rendered again under it.
 *
 * Under `prefers-reduced-motion` the pages just change. A turn asked for
 * while one is playing finishes that one at once.
 */

const DURATION = 560;
const EASE = "cubic-bezier(.45,.05,.25,1)";

const reduced = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

/** A still copy of `page`, its editors scrolled as they are now. */
function still(page) {
  const clone = page.cloneNode(true);
  const from = page.querySelectorAll(".cm-scroller");
  const to = clone.querySelectorAll(".cm-scroller");
  from.forEach((sc, i) => {
    const c = to[i];
    if (!c) return;
    c.style.overflow = "hidden";
    for (const child of c.children) child.style.transform = `translateY(${-sc.scrollTop}px)`;
  });
  // The copy stays editable, as the page is: WebKit can lay out editable
  // and static text differently (hyphenation among it), so a copy made
  // static broke its lines at other places than the page under it, and
  // the text visibly shifted when the turn ended and the page showed
  // again. `inert` below is what keeps it from taking focus or input.
  clone.querySelectorAll(".cm-cursorLayer, .cm-selectionLayer").forEach((el) => el.remove());
  clone.setAttribute("inert", "");
  clone.setAttribute("aria-hidden", "true");
  clone.classList.add("bk-still");
  return clone;
}

/** `el` laid exactly over `rect`, inside `layer` (whose own rect is `base`). */
function over(el, rect, base) {
  Object.assign(el.style, {
    position: "absolute",
    left: rect.left - base.left + "px",
    top: rect.top - base.top + "px",
    width: rect.width + "px",
    height: rect.height + "px",
    margin: "0",
  });
  return el;
}

/**
 * A handle for a driven turn. The gesture holds `handle`: `move(f)` puts
 * the leaf `f` of the way over (0 to 1), `end(commit)` lets go. The turn
 * itself reads `progress`, listens through `onMove`, and awaits
 * `released` (whether to go on over).
 */
export function control() {
  let settle;
  let done = false;
  const ctl = {
    progress: 0,
    onMove: null,
    released: new Promise((r) => { settle = r; }),
    handle: {
      move(f) {
        if (done) return;
        ctl.progress = Math.max(0, Math.min(1, f));
        ctl.onMove?.(ctl.progress);
      },
      end(commit) {
        if (done) return;
        done = true;
        settle(!!commit);
      },
    },
  };
  return ctl;
}

export function createTurner(stageEl) {
  let playing = null;

  /**
   * Turn from the spread on screen to the one `change()` renders.
   * `pages()` gives the live page elements `[left, right]` (right null
   * or hidden with one page up); `dir` is 1 forward, -1 back. With `ctl`
   * (from `control()`) the gesture drives the leaf, and `revert()`
   * renders the old spread again if it lets go short of turning.
   */
  async function turn(dir, pages, change, ctl = null, revert = null) {
    if (playing) playing.finish();
    if (reduced() || !stageEl.isConnected) {
      if (!ctl || (await ctl.released)) await change();
      return;
    }
    const [L, R] = pages();
    const single = !R || R.offsetParent === null;
    const layer = document.createElement("div");
    layer.className = "bk-turn-layer";
    stageEl.appendChild(layer);
    // Cards hang past the pages' edges, where the copies don't reach:
    // they sit the turn out (book-view.css).
    stageEl.classList.add("bk-turning");
    const close = () => { layer.remove(); if (!stageEl.querySelector(".bk-turn-layer")) stageEl.classList.remove("bk-turning"); };
    const base = layer.getBoundingClientRect();
    const rectL = L.getBoundingClientRect();
    const rectR = single ? null : R.getBoundingClientRect();

    // Cover both pages while they change underneath.
    const oldL = over(still(L), rectL, base);
    const oldR = single ? null : over(still(R), rectR, base);
    layer.append(oldL);
    if (oldR) layer.append(oldR);
    try { await change(); } catch (e) { close(); throw e; }

    // The page that stays put until the leaf lands on it, and the leaf.
    let leafRect, front, back, origin, to;
    if (single) {
      leafRect = rectL;
      front = oldL;
      back = document.createElement("div");
      back.className = "bk-page bk-still bk-page-blank";
      origin = dir > 0 ? "left center" : "right center";
      to = dir > 0 ? -180 : 180;
    } else if (dir > 0) {
      leafRect = rectR;
      front = oldR;
      back = still(L); // the new left page
      origin = "left center";
      to = -180;
    } else {
      leafRect = rectL;
      front = oldL;
      back = still(R); // the new right page
      origin = "right center";
      to = 180;
    }
    const leaf = over(document.createElement("div"), leafRect, base);
    leaf.className = "bk-leaf";
    leaf.style.transformOrigin = origin;
    for (const face of [front, back]) {
      Object.assign(face.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" });
      face.classList.add("bk-leaf-face");
    }
    back.style.transform = "rotateY(180deg)";
    const shade = document.createElement("div");
    shade.className = "bk-leaf-shade";
    leaf.append(front, back, shade);
    layer.appendChild(leaf);

    const persp = `perspective(${Math.round(Math.max(1600, leafRect.width * 4))}px)`;
    if (single) layer.querySelectorAll(".bk-still").forEach((s) => { if (s !== front && s !== back) s.remove(); });
    if (ctl) {
      try { await driven(ctl, leaf, shade, persp, to, revert); } finally { close(); }
      return;
    }
    const anim = leaf.animate(
      [{ transform: `${persp} rotateY(0deg)` }, { transform: `${persp} rotateY(${to}deg)` }],
      { duration: single ? DURATION * 0.8 : DURATION, easing: EASE, fill: "forwards" },
    );
    shade.animate([{ opacity: 0 }, { opacity: 0.35, offset: 0.5 }, { opacity: 0 }], { duration: DURATION, easing: "ease-in-out" });
    playing = anim;
    try { await anim.finished; } catch { /* cancelled */ }
    if (playing === anim) playing = null;
    close();
  }

  /** The leaf follows the gesture, then settles over or back. */
  async function driven(ctl, leaf, shade, persp, to, revert) {
    const angle = (f) => `${persp} rotateY(${to * f}deg)`;
    const set = (f) => {
      leaf.style.transform = angle(f);
      shade.style.opacity = String(0.35 * Math.sin(Math.PI * f));
    };
    set(ctl.progress);
    ctl.onMove = set;
    const hold = { finish: () => ctl.handle.end(true) };
    playing = hold;
    const commit = await ctl.released;
    ctl.onMove = null;
    const from = ctl.progress;
    const end = commit ? 1 : 0;
    const duration = Math.max(140, DURATION * 0.8 * Math.abs(end - from));
    const opts = { duration, easing: "cubic-bezier(.25,.6,.3,1)", fill: "forwards" };
    const anim = leaf.animate([{ transform: angle(from) }, { transform: angle(end) }], opts);
    shade.animate([{ opacity: shade.style.opacity || "0" }, { opacity: 0 }], opts);
    playing = anim;
    try { await anim.finished; } catch { /* cancelled */ }
    if (playing === anim) playing = null;
    if (!commit) {
      try { await revert?.(); } catch (e) { console.warn("Book view:", e); }
    }
  }

  return {
    turn,
    get busy() { return !!playing; },
    finish: () => playing?.finish(),
  };
}
