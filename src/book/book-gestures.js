/**
 * Book view's gestures on the stage.
 *
 * - A tap or click beside the pages turns them: right half on, left back.
 * - A finger (or pen) dragged sideways turns the page with it: the leaf
 *   follows the finger, and on letting go goes on over (dragged far
 *   enough, or flicked) or falls back.
 * - A sideways trackpad swipe does the same, the leaf following the
 *   swipe, and settles when the swipe (and its glide) stops.
 * - An up-and-down scroll wheel or trackpad scroll turns a page per
 *   gesture, as the arrow keys do.
 */

/** `ctx`: `{ reader(), spread, justClosed() }`. */
export function wireGestures(stage, ctx) {
  const travel = (scale = 1) => Math.max(160, (ctx.spread.getBoundingClientRect().width || 600) * scale);

  stage.addEventListener("click", (e) => {
    const reader = ctx.reader();
    if (e.target !== stage || !reader) return;
    // The press that closed the tray only closes it.
    if (ctx.justClosed()) return;
    const r = stage.getBoundingClientRect();
    void (e.clientX > r.left + r.width / 2 ? reader.next() : reader.prev());
  });

  // ── A finger ─────────────────────────────────────────────────────
  let touch = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || touch) return;
    touch = { id: e.pointerId, x: e.clientX, y: e.clientY, h: null, dir: 0, span: 1, f: 0, trail: [] };
  });
  stage.addEventListener("pointermove", (e) => {
    if (!touch || e.pointerId !== touch.id) return;
    const dx = e.clientX - touch.x;
    const dy = e.clientY - touch.y;
    touch.trail.push({ x: e.clientX, t: performance.now() });
    if (touch.trail.length > 6) touch.trail.shift();
    if (!touch.dir) {
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) { touch = null; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      touch.dir = dx < 0 ? 1 : -1;
      touch.h = ctx.reader()?.drag(touch.dir) || null;
      touch.span = travel();
      try { stage.setPointerCapture(e.pointerId); } catch { /* gone */ }
    }
    touch.f = (-dx * touch.dir) / touch.span;
    touch.h?.move(touch.f);
  });
  const lift = (e, cancelled) => {
    if (!touch || e.pointerId !== touch.id) return;
    const { h, dir, f, trail } = touch;
    touch = null;
    if (!h) return;
    if (cancelled) { h.end(false); return; }
    const a = trail[0];
    const b = trail[trail.length - 1];
    const v = a && b && b.t > a.t ? ((a.x - b.x) * dir) / (b.t - a.t) : 0; // px/ms toward turning
    h.end(v < -0.3 ? false : f > 0.4 || v > 0.3);
  };
  stage.addEventListener("pointerup", (e) => lift(e, false));
  stage.addEventListener("pointercancel", (e) => lift(e, true));

  // ── A wheel or trackpad ─────────────────────────────────────────
  let acc = 0;
  let lockUntil = 0;
  let idle = null;
  let swipe = null;
  const settle = () => {
    const s = swipe;
    swipe = null;
    acc = 0;
    lockUntil = performance.now() + 250;
    s?.h?.end(s.f > 0.35);
  };
  stage.addEventListener("wheel", (e) => {
    const reader = ctx.reader();
    if (e.ctrlKey || !reader) return;
    e.preventDefault();
    const now = performance.now();
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (swipe || (sideways && now >= lockUntil)) {
      clearTimeout(idle);
      idle = setTimeout(settle, 160);
      if (!swipe) {
        acc += e.deltaX;
        if (Math.abs(acc) < 8) return;
        const dir = Math.sign(acc);
        swipe = { dir, h: reader.drag(dir), span: travel(0.6), sum: acc, f: 0 };
      } else {
        swipe.sum += e.deltaX;
      }
      swipe.f = (swipe.sum * swipe.dir) / swipe.span;
      swipe.h?.move(swipe.f);
      return;
    }
    // Up and down: one turn per gesture.
    clearTimeout(idle);
    idle = setTimeout(() => { acc = 0; }, 220);
    if (now < lockUntil) return;
    acc += sideways ? e.deltaX : e.deltaY;
    if (Math.abs(acc) < 90) return;
    const dir = Math.sign(acc);
    acc = 0;
    lockUntil = now + 500;
    void (dir > 0 ? reader.next() : reader.prev());
  }, { passive: false });
}
