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

export function createTurner(stageEl) {
  let playing = null;

  /**
   * Turn from the spread on screen to the one `change()` renders.
   * `pages()` gives the live page elements `[left, right]` (right null
   * or hidden with one page up); `dir` is 1 forward, -1 back.
   */
  async function turn(dir, pages, change) {
    if (playing) playing.finish();
    if (reduced() || !stageEl.isConnected) { await change(); return; }
    const [L, R] = pages();
    const single = !R || R.offsetParent === null;
    const layer = document.createElement("div");
    layer.className = "bk-turn-layer";
    stageEl.appendChild(layer);
    const base = layer.getBoundingClientRect();
    const rectL = L.getBoundingClientRect();
    const rectR = single ? null : R.getBoundingClientRect();

    // Cover both pages while they change underneath.
    const oldL = over(still(L), rectL, base);
    const oldR = single ? null : over(still(R), rectR, base);
    layer.append(oldL);
    if (oldR) layer.append(oldR);
    try { await change(); } catch (e) { layer.remove(); throw e; }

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
    const anim = leaf.animate(
      [{ transform: `${persp} rotateY(0deg)` }, { transform: `${persp} rotateY(${to}deg)` }],
      { duration: single ? DURATION * 0.8 : DURATION, easing: EASE, fill: "forwards" },
    );
    shade.animate([{ opacity: 0 }, { opacity: 0.35, offset: 0.5 }, { opacity: 0 }], { duration: DURATION, easing: "ease-in-out" });
    if (single) layer.querySelectorAll(".bk-still").forEach((s) => { if (s !== front && s !== back) s.remove(); });
    playing = anim;
    try { await anim.finished; } catch { /* cancelled */ }
    if (playing === anim) playing = null;
    layer.remove();
  }

  return {
    turn,
    get busy() { return !!playing; },
    finish: () => playing?.finish(),
  };
}
