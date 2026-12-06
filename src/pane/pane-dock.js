/**
 * Pane Docking — pin a pane to one of four canvas edges (top / bottom /
 * left / right) so it fills the docked edge dimension and flexes with
 * window / sidebar resizes. The opposite edge stays user-resizable.
 *
 * Lifecycle:
 *   dockPane(pane, edge)    → snapshot current geometry, apply dock CSS
 *                             classes, fill the edge.
 *   undockPane(pane)        → restore pre-dock geometry.
 *   applyDockGeometry(pane) → re-flex docked dimensions (called on
 *                             window resize and sidebar inset changes).
 *
 * Drop-zone hit-testing + the dragging overlay live in `pane-drag.js`.
 * This module owns geometry only.
 */

import {
  panes,
  appState,
  containerEl,
  TITLEBAR_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
} from "./pane-state.js";

/** Pixels of canvas left visible past a docked pane (so the docked
 *  pane doesn't completely occlude the editor / other content). */
const DOCK_MIN_FREE = 200;

/** Default size for the user-controlled axis when a pane is first
 *  docked. Subsequent resizes overwrite this on the pane object. */
const DEFAULT_DOCK_HEIGHT = 240;
const DEFAULT_DOCK_WIDTH = 360;

export function isDocked(pane) {
  return !!(pane && pane.docked && pane.dockEdge);
}

export function dockPane(pane, edge) {
  if (!pane || !edge) return;
  if (!["left", "right", "top", "bottom"].includes(edge)) return;
  // Detach from any anchored mode — docking owns geometry. (A gutter pane
  // is *intentionally* docked: gutter.js drives dockPane itself and layers
  // its scroll-sync on top, so we don't tear gutter mode down here.)
  if (pane.attached) {
    pane.attached = false;
    const btn = pane.el?.querySelector(".fp-btn-attach");
    btn?.classList.remove("attach-active");
  }
  if (!pane._dockPrev) {
    pane._dockPrev = {
      x: pane.x, y: pane.y,
      width: pane.width, height: pane.height,
    };
  }
  pane.docked = true;
  pane.dockEdge = edge;
  // Default to half the visible canvas size on the docked axis if the
  // user hasn't sized this dock yet — keeps the editor + a docked
  // reference roughly balanced rather than the docked pane crowding
  // everything out. Width-axis for left/right, height-axis for top/bottom.
  // Half of what the docks already there leave, so a second column
  // splits the remaining width rather than claiming half the window.
  if (!pane.dockUserSize) {
    const others = collectDockFootprints(pane, edge === "left" || edge === "right" ? "horizontal" : "vertical");
    if (edge === "left" || edge === "right") {
      const visW = computeVisibleWidth() - others.left - others.right;
      pane.dockUserSize = Math.max(MIN_WIDTH, Math.min(visW * 0.5, visW - DOCK_MIN_FREE));
    } else {
      const visH = computeVisibleHeight() - others.top - others.bottom;
      pane.dockUserSize = Math.max(MIN_HEIGHT, Math.min(visH * 0.5, visH - DOCK_MIN_FREE));
    }
  }
  pane.el?.classList.add("docked", `docked-${edge}`);
  applyDockGeometry(pane);
  // Re-flex every existing dock so perpendicular siblings (e.g. a
  // left-dock when this is a top-dock) shrink to make room for the
  // new edge. applyDockGeometry above sized this pane against the
  // siblings' current footprints; this pass sizes the siblings
  // against the new pane's footprint.
  reflowAllDockedPanes();
  // Shift the editor column (doc text, notebook canvas, etc.) to make
  // room for the freshly-docked pane right away — without this the
  // host content stays put until the user resizes the pane, which is
  // what trips `applyDockGeometry` for the second time. Lazy-loaded to
  // dodge the pane-dock ↔ pane-manager circular import.
  import("./pane-manager.js").then(({ refreshPaneLayoutMetrics }) => {
    refreshPaneLayoutMetrics();
  });
}

export function undockPane(pane) {
  if (!pane || !pane.docked) return;
  pane.el?.classList.remove(
    "docked", "docked-top", "docked-bottom", "docked-left", "docked-right",
  );
  pane.docked = false;
  pane.dockEdge = null;
  pane.dockUserSize = null;
  if (pane._dockPrev) {
    pane.x = pane._dockPrev.x;
    pane.y = pane._dockPrev.y;
    pane.width = pane._dockPrev.width;
    pane.height = pane._dockPrev.height;
    pane._dockPrev = null;
  }
  if (pane.el) {
    Object.assign(pane.el.style, {
      left: pane.x + "px",
      top: pane.y + "px",
      width: pane.width + "px",
      height: pane.height + "px",
    });
  }
  publishDockCssVars();
  // The pill title bar goes back in flow on undock, so the canvas gets
  // its top edge back.
  syncPaneChromeInset(pane);
  // Remaining docked panes may have been shrunk on the cross axis to
  // make room for this one — re-flex them all so they reclaim the
  // freed space.
  reflowAllDockedPanes();
  // Undock also needs to flow the column back to where it was — same
  // story as `dockPane`. Lazy-loaded for the same circular-import reason.
  import("./pane-manager.js").then(({ refreshPaneLayoutMetrics }) => {
    refreshPaneLayoutMetrics();
  });
}

/** Recompute and apply geometry for a docked pane. Call after a window
 *  resize or sidebar inset shift. */
export function applyDockGeometry(pane) {
  if (!pane || !pane.docked || !pane.el || !containerEl) return;
  const cr = containerEl.getBoundingClientRect();
  const leftInset = getLeftInset();
  const rightInset = getRightInset();
  const topInset = getTopInset();
  const bottomInset = getBottomInset();
  const winW = cr.width;
  const winH = cr.height;
  const visW = Math.max(0, winW - leftInset - rightInset);
  const visH = Math.max(0, winH - topInset - bottomInset);

  // Columns win over rows: a left or right dock runs the full height of
  // the window, and a top or bottom dock spans only the width between
  // them — the host document's width. The two axes still carve
  // mutually-exclusive territory, and no corner is left as dead space
  // between a column and a row that both stopped short of it.
  const horizDock = collectDockFootprints(pane, "horizontal");
  const vertDock = collectDockFootprints(pane, "vertical");

  switch (pane.dockEdge) {
    case "left": {
      // Clamped against the opposite column too, so the two can't meet.
      const w = Math.max(MIN_WIDTH, Math.min(visW - DOCK_MIN_FREE - horizDock.right, pane.dockUserSize || (visW * 0.5)));
      pane.dockUserSize = w;
      pane.x = leftInset;
      pane.y = topInset;
      pane.width = w;
      pane.height = Math.max(MIN_HEIGHT, winH - topInset - bottomInset);
      break;
    }
    case "right": {
      const w = Math.max(MIN_WIDTH, Math.min(visW - DOCK_MIN_FREE - horizDock.left, pane.dockUserSize || (visW * 0.5)));
      pane.dockUserSize = w;
      pane.x = winW - w - rightInset;
      pane.y = topInset;
      pane.width = w;
      pane.height = Math.max(MIN_HEIGHT, winH - topInset - bottomInset);
      break;
    }
    case "top": {
      const h = Math.max(MIN_HEIGHT, Math.min(visH - DOCK_MIN_FREE - vertDock.bottom, pane.dockUserSize || (visH * 0.5)));
      pane.dockUserSize = h;
      pane.x = leftInset + horizDock.left;
      pane.y = topInset;
      pane.width = Math.max(MIN_WIDTH, winW - leftInset - rightInset - horizDock.left - horizDock.right);
      pane.height = h;
      break;
    }
    case "bottom": {
      const h = Math.max(MIN_HEIGHT, Math.min(visH - DOCK_MIN_FREE - vertDock.top, pane.dockUserSize || (visH * 0.5)));
      pane.dockUserSize = h;
      pane.x = leftInset + horizDock.left;
      pane.y = winH - h - bottomInset;
      pane.width = Math.max(MIN_WIDTH, winW - leftInset - rightInset - horizDock.left - horizDock.right);
      pane.height = h;
      break;
    }
  }
  // A collapsed dock carves only its title bar along the dock axis so the
  // host surface reclaims the rest. Top/bottom shrink height; left/right
  // shrink width. Bottom/right re-pin to stay flush against their edge.
  // This runs after the switch so the released dimension overrides the
  // full size everything downstream reads (footprints, CSS vars, insets).
  if (pane.collapsed) {
    switch (pane.dockEdge) {
      case "top":
        pane.height = TITLEBAR_HEIGHT;
        break;
      case "bottom":
        pane.height = TITLEBAR_HEIGHT;
        pane.y = winH - TITLEBAR_HEIGHT - bottomInset;
        break;
      case "left":
        pane.width = TITLEBAR_HEIGHT;
        break;
      case "right":
        pane.width = TITLEBAR_HEIGHT;
        pane.x = winW - TITLEBAR_HEIGHT - rightInset;
        break;
    }
  }
  Object.assign(pane.el.style, {
    left: pane.x + "px",
    top: pane.y + "px",
    width: pane.width + "px",
    height: pane.height + "px",
  });
  publishDockCssVars();
  syncPaneChromeInset(pane);
}

/** Gap between the pane's floating title pill and whatever the canvas
 *  parks beneath it. */
const PILL_CLEARANCE = 8;

/**
 * Tell a pane's content how much of its own top edge the pane's chrome
 * is sitting on.
 *
 * On iPad a docked pane wears its title as a pill floating *over* the
 * content (the full-width bar would land under the system menu band —
 * see floating-pane.css), and anything at the content's top edge would
 * otherwise sit underneath it. Measured rather than derived: the overlap
 * is however far the title bar's box reaches past the top of the content
 * box, which is zero for an in-flow title bar and follows the pill
 * wherever the CSS puts it, at whatever height its text wraps to.
 *
 * Published two ways: `--pane-top-inset` on the pane element, which a
 * docked Doc pane's scroller pads its top by (floating-pane.css), and
 * `hostTopInset` on a notebook's canvas state for its top-pinned chrome.
 * A pane that isn't laid out (hidden with its context) measures nothing
 * and keeps what it had.
 */
export function syncPaneChromeInset(pane) {
  const bar = pane?.el?.querySelector(".floating-pane-titlebar");
  const content = pane?._content;
  if (!bar || !content) return;
  const barRect = bar.getBoundingClientRect();
  const contentRect = content.getBoundingClientRect();
  if (!contentRect.height) return;
  const overlap = barRect.bottom - contentRect.top;
  const inset = overlap > 0 && barRect.height ? Math.round(overlap + PILL_CLEARANCE) : 0;
  pane.el.style.setProperty("--pane-top-inset", inset + "px");
  const canvas = pane.notebook;
  if (!canvas?.state || canvas.state.hostTopInset === inset) return;
  canvas.state.hostTopInset = inset;
  canvas.state.notify("theme");
}

/** Track the left sidebar (file panel) so docked panes start past it. */
export function getLeftInset() {
  const overlay = document.getElementById("panel-overlay");
  if (!overlay) return 0;
  if (overlay.classList.contains("hidden")) {
    const grip = overlay.querySelector(".sidebar-grip");
    return grip ? grip.getBoundingClientRect().width : 0;
  }
  return overlay.getBoundingClientRect().width;
}

/** Right inset for dock POSITIONING — docked panes sit flush against
 *  the absolute right edge of the container, with the editor's own
 *  right-side chrome (shelf, outline, annotation shelf) sliding left
 *  to stay associated with the editor. So this is always 0 (or just
 *  the safe-area). Kept as a function rather than a constant so future
 *  edges (notch / sidebar overlap) can opt in. */
export function getRightInset() {
  return 0;
}

/** Top/bottom positioning insets. Like getRightInset, return 0 today —
 *  the host editor's vertical chrome (toolbar, traffic lights) doesn't
 *  reserve absolute viewport space at the container level. Function
 *  form so future safe-area / chrome-edge work can opt in. */
export function getTopInset() {
  return 0;
}
export function getBottomInset() {
  return 0;
}

/** Sum the footprints of docked panes on the axis perpendicular to
 *  `pane`. Used by `applyDockGeometry` so a top-dock spans only the
 *  editor width that isn't already covered by a left- or right-dock
 *  (and vice versa for left/right-docks against top/bottom). */
function collectDockFootprints(pane, axis) {
  let left = 0, right = 0, top = 0, bottom = 0;
  for (const [, p] of panes) {
    if (p === pane) continue;
    if (!p.docked) continue;
    if (p.el?.style.display === "none") continue;
    if (axis === "horizontal") {
      if (p.dockEdge === "left") left = Math.max(left, p.width || 0);
      if (p.dockEdge === "right") right = Math.max(right, p.width || 0);
    } else {
      if (p.dockEdge === "top") top = Math.max(top, p.height || 0);
      if (p.dockEdge === "bottom") bottom = Math.max(bottom, p.height || 0);
    }
  }
  return { left, right, top, bottom };
}

/** Width of the editor's right-side chrome (notebook shelf, doc
 *  outline, PDF annotation shelf). Used only for computing a sensible
 *  default size when a pane is freshly docked — the dock itself
 *  occupies space carved out of the editor, not the chrome. */
function getEditorChromeRightWidth() {
  let inset = 0;
  const shelf = document.querySelector(".notebook-shelf");
  if (shelf) {
    const isOpen = shelf.__isShelfOpen ? shelf.__isShelfOpen() : false;
    if (isOpen && shelf.__getShelfWidth) inset = Math.max(inset, shelf.__getShelfWidth());
    else inset = Math.max(inset, shelf.getBoundingClientRect().width);
  }
  const overview = document.getElementById("right-panel-overlay");
  if (overview && !overview.classList.contains("hidden")) {
    inset = Math.max(inset, overview.getBoundingClientRect().width);
  }
  const pdfShelf = document.querySelector(".pdf-annot-shelf.open");
  if (pdfShelf) inset = Math.max(inset, pdfShelf.getBoundingClientRect().width);
  return inset;
}

function computeVisibleWidth() {
  const cr = containerEl?.getBoundingClientRect();
  if (!cr) return 800;
  // Default-size calculation: visible space the user sees BETWEEN
  // sidebar + chrome (where the editor sits). Half of that becomes
  // the dock's default width so the editor and dock split the space.
  return Math.max(200, cr.width - getLeftInset() - getEditorChromeRightWidth());
}

function computeVisibleHeight() {
  const cr = containerEl?.getBoundingClientRect();
  if (!cr) return 600;
  // Top/bottom docks haven't got any vertical chrome to dodge today;
  // returning the raw container height keeps the default size symmetric
  // with the horizontal axis (half-the-height becomes the initial size).
  return Math.max(200, cr.height - getTopInset() - getBottomInset());
}

/** Publish the docked footprints as CSS custom properties so chrome
 *  elements (shelf, outline, bg-button) can shift away from a dock
 *  via plain CSS. Called from applyDockGeometry + undockPane +
 *  closePane (so a closed dock pane fully clears the var). */
export function publishDockCssVars() {
  let leftW = 0, rightW = 0, topH = 0, bottomH = 0;
  let leftEdge = 0, rightEdge = 0, topEdge = 0, bottomEdge = 0;
  // A Project Overview replaces whatever file was open and hides the
  // panes that aren't its own, so no dock reserves space while it's up.
  // Without this a doc's docked gutter keeps its width reserved and
  // shoves chrome that offsets by these vars across the Overview.
  const suppressed = document.body.classList.contains("project-overview-active");
  // Book View hides every pane but its own (`.bk-away`, visibility only,
  // so the pane is still "displayed"). A docked pane from the Doc the
  // book replaced kept its width reserved here, and the book — placed by
  // these vars — stood off the window's edge by that much, leaving a
  // band of the window's background beside it. Only the book's own panes
  // count while it is up.
  const bookCtx = typeof window !== "undefined" && window.__hushBookViewId ? "bk:" + window.__hushBookViewId : null;
  for (const [, p] of panes) {
    if (suppressed) break;
    if (!p.docked) continue;
    if (p.el?.style.display === "none") continue;
    if (bookCtx && p.ownerContext !== bookCtx) continue;
    if (p.dockEdge === "left") {
      leftW = Math.max(leftW, p.width || 0);
      // Absolute viewport x where the left dock ends (pane.x already
      // sits past the sidebar). Used by containers that need to clear
      // sidebar+dock, e.g. #stack-container and #pdf-container.
      leftEdge = Math.max(leftEdge, (p.x || 0) + (p.width || 0));
    }
    if (p.dockEdge === "right") {
      rightW = Math.max(rightW, p.width || 0);
      rightEdge = Math.max(rightEdge, p.width || 0);
    }
    if (p.dockEdge === "top") {
      topH = Math.max(topH, p.height || 0);
      topEdge = Math.max(topEdge, (p.y || 0) + (p.height || 0));
    }
    if (p.dockEdge === "bottom") {
      bottomH = Math.max(bottomH, p.height || 0);
      bottomEdge = Math.max(bottomEdge, p.height || 0);
    }
  }
  const root = document.documentElement;
  root.style.setProperty("--pane-dock-left-width", leftW + "px");
  root.style.setProperty("--pane-dock-right-width", rightW + "px");
  root.style.setProperty("--pane-dock-left-edge", leftEdge + "px");
  root.style.setProperty("--pane-dock-right-edge", rightEdge + "px");
  root.style.setProperty("--pane-dock-top-height", topH + "px");
  root.style.setProperty("--pane-dock-bottom-height", bottomH + "px");
  root.style.setProperty("--pane-dock-top-edge", topEdge + "px");
  root.style.setProperty("--pane-dock-bottom-edge", bottomEdge + "px");
  document.dispatchEvent(new CustomEvent("pane-dock-changed", {
    detail: {
      leftWidth: leftW, rightWidth: rightW, leftEdge, rightEdge,
      topHeight: topH, bottomHeight: bottomH, topEdge, bottomEdge,
    },
  }));
}

/** Iterate every docked pane and re-apply geometry. Called from the
 *  window resize handler and from sidebar open/close listeners. */
export function reflowAllDockedPanes() {
  for (const [, p] of panes) {
    if (p.docked) applyDockGeometry(p);
  }
}

/** Install window resize + chrome observers so docked panes re-flex
 *  automatically. Watches the left sidebar plus every known right-edge
 *  panel; only the active context's chrome will actually be in the DOM
 *  at any one moment. Returns a cleanup function. */
export function installDockReflowListeners() {
  const onResize = () => reflowAllDockedPanes();
  window.addEventListener("resize", onResize);
  const observers = [];
  function watchAttrs(el) {
    if (!el) return;
    const mo = new MutationObserver(() => reflowAllDockedPanes());
    mo.observe(el, { attributes: true, attributeFilter: ["class", "style"] });
    observers.push(mo);
  }
  function watchSize(el) {
    if (!el || typeof ResizeObserver === "undefined") return;
    // Sidebar width rides a CSS custom property on documentElement, so
    // the panel's inline `style` attribute never changes during a drag-
    // resize. A ResizeObserver catches the actual layout-width change
    // and fires on every frame the user keeps dragging.
    const ro = new ResizeObserver(() => reflowAllDockedPanes());
    ro.observe(el);
    observers.push(ro);
  }
  const sidebar = document.getElementById("panel-overlay");
  watchAttrs(sidebar);
  watchSize(sidebar);
  watchAttrs(document.getElementById("right-panel-overlay"));
  watchSize(document.getElementById("right-panel-overlay"));
  // The shelf is mounted dynamically inside the notebook container.
  // A MutationObserver on the body catches its mount and we then
  // observe the shelf node directly so width changes flow through.
  const bodyObs = new MutationObserver(() => {
    const shelf = document.querySelector(".notebook-shelf");
    if (shelf && !shelf.__dockObserved) {
      shelf.__dockObserved = true;
      watchAttrs(shelf);
      watchSize(shelf);
      reflowAllDockedPanes();
    }
    const pdfShelf = document.querySelector(".pdf-annot-shelf");
    if (pdfShelf && !pdfShelf.__dockObserved) {
      pdfShelf.__dockObserved = true;
      watchAttrs(pdfShelf);
      watchSize(pdfShelf);
      reflowAllDockedPanes();
    }
  });
  bodyObs.observe(document.body, { childList: true, subtree: true });
  observers.push(bodyObs);

  let stopAppSettings = null;
  if (appState && appState.on) {
    const handler = () => reflowAllDockedPanes();
    appState.on("settings-changed", handler);
    stopAppSettings = () => appState.off("settings-changed", handler);
  }
  return () => {
    window.removeEventListener("resize", onResize);
    for (const m of observers) m.disconnect();
    if (stopAppSettings) stopAppSettings();
  };
}

/** Hit-test client coords against a docked-zone overlay. Returns the
 *  edge name or null. Trapezoidal zones meet on a 45° diagonal at
 *  each corner, so the rule is simply "which edge are you closest to,
 *  and is that distance under ZONE?" — ties at the diagonal fall back
 *  to insertion order (left / right / top / bottom). */
export function dropZoneAt(clientX, clientY) {
  if (!containerEl) return null;
  const r = containerEl.getBoundingClientRect();
  const leftInset = getLeftInset();
  const rightInset = getRightInset();
  const topInset = getTopInset();
  const bottomInset = getBottomInset();
  const ZONE = 50;
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
  const dx = clientX - r.left;
  const dy = clientY - r.top;
  const fromLeft = dx - leftInset;
  const fromRight = r.width - rightInset - dx;
  const fromTop = dy - topInset;
  const fromBottom = r.height - bottomInset - dy;
  if (fromLeft < 0 || fromRight < 0 || fromTop < 0 || fromBottom < 0) return null;
  const min = Math.min(fromLeft, fromRight, fromTop, fromBottom);
  if (min >= ZONE) return null;
  if (min === fromLeft) return "left";
  if (min === fromRight) return "right";
  if (min === fromTop) return "top";
  if (min === fromBottom) return "bottom";
  return null;
}
