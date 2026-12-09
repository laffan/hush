/* src/notebook/drawing/tool-panel.ts
 *
 * Drawing-tools controller for the notebook bar. Appends the divider,
 * brush slots, and slice / erase buttons directly onto the bottom
 * toolbar so the bar reads as one continuous strip. The Lasso button is
 * the exception: it's inserted beside the rectangle Select button at
 * the head of the bar, since both are selection gestures over the same
 * region hit test rather than ink tools.
 *
 * After the toolbar redesign the only end-cap that lives next to the
 * bar is a drag handle. The orientation toggle, background-settings
 * popup, and collapse tab were removed:
 *   - Background settings now mount as a fixed bottom-right button
 *     (see `src/notebook/ui/bg-settings-fixed-button.ts`).
 *   - Orientation flips through drag-snap zones (top / bottom / left).
 *   - Collapse is gone — the responsive 2-row layout handles narrow
 *     viewports instead.
 *
 * Drag-snap: while the user drags the bar around, three highlighted
 * drop zones appear pinned to the top edge, the bottom edge, and the
 * left edge of the canvas. Dropping inside a zone snaps the toolbar to
 * that position. Dropping outside leaves it at the dragged offset.
 *
 * Responsive: when the bar's natural width would overflow the visible
 * canvas, every child icon shrinks to 75% and the bar wraps to two
 * rows via `flex-wrap`.
 */

import type { DrawingState } from "../state";
import type { DrawingLayer } from "./drawing-layer";
import type { DrawingSubTool } from "../types";
import { h } from "../ui/dom-helpers";
// @ts-ignore — sibling JS module
import { applyTooltip } from "../../tooltips.js";
import { icon } from "../ui/icons";
import { createBrushSlots } from "./brush-slots";
import { createSnapZones } from "./tool-panel-snap";
import { ensureFlyoutSliderStyle, applyFlyoutSliderTheme } from "./flyout-styles";
import { visibleInsets } from "../ui/visible-insets";

interface SubToolDef {
  id: DrawingSubTool;
  iconName: string;
  label: string;
  shortcut: string;
}

const SUB_TOOLS: SubToolDef[] = [
  { id: "slice",  iconName: "slice",  label: "Slice",  shortcut: "X" },
  { id: "erase",  iconName: "erase",  label: "Erase",  shortcut: "E" },
];

export interface DrawingToolPanelHandle {
  /** Drag tab — sits flush against the bar's opening edge. */
  dragTab: HTMLElement;
  /** Wrapper holding the drawing flyouts (brush edit, mini-palette,
   *  lasso settings). */
  flyout: HTMLElement;
  /** Recompute layout after the bar resizes / snap position changes. */
  relayout(): void;
}

const END_CAP_DEPTH = 32;
const BAR_HEIGHT_HORIZONTAL = 38;
const BAR_WIDTH_VERTICAL = 52;

export function createDrawingToolPanel(
  state: DrawingState,
  drawingLayer: DrawingLayer,
  bottomToolbar: HTMLElement,
): DrawingToolPanelHandle {
  ensureFlyoutSliderStyle();

  function activateDrawingSubTool(sub: DrawingSubTool): void {
    if (state.isPanning) { state.isPanning = false; state.notify("isPanning"); }
    if (state.tool !== "pen") {
      state.tool = "pen";
      state.notify("tool");
      state.notify("drawingMode");
    }
    state.setDrawingSubTool(sub);
  }

  const separator = h("div", {
    style: { width: "1px", height: "24px", background: "currentColor", opacity: "0.15", margin: "0 4px" },
  });
  bottomToolbar.appendChild(separator);

  const slots = createBrushSlots(state, drawingLayer);
  bottomToolbar.appendChild(slots.root);

  const subToolBtns = new Map<DrawingSubTool, HTMLButtonElement>();
  for (const def of SUB_TOOLS) {
    const btn = h("button", {
      title: `${def.label} (${def.shortcut})`,
      style: {
        width: "36px", height: "36px", display: "flex",
        alignItems: "center", justifyContent: "center",
        border: "none", borderRadius: "8px", cursor: "pointer",
        background: "transparent", transition: "all 0.15s",
      },
      children: [icon(def.iconName, 20)],
      onClick: () => activateDrawingSubTool(def.id),
    }) as HTMLButtonElement;
    subToolBtns.set(def.id, btn);
    bottomToolbar.appendChild(btn);
  }

  const lassoBtn = h("button", {
    title: "Lasso select",
    style: {
      width: "36px", height: "36px", display: "flex",
      alignItems: "center", justifyContent: "center",
      border: "none", borderRadius: "8px", cursor: "pointer",
      background: "transparent", transition: "all 0.15s",
    },
    children: [icon("lasso", 20)],
    onClick: () => {
      const alreadyActive = state.tool === "pen" && state.drawingSubTool === "select";
      if (alreadyActive) {
        if (lassoFlyoutOpen) closeLassoFlyout(); else openLassoFlyout();
        return;
      }
      activateDrawingSubTool("select");
      if (lassoFlyoutOpen) closeLassoFlyout();
    },
  });
  // Lasso sits immediately right of the rectangle Select button rather
  // than at the end of the drawing tools. Both are selection gestures
  // over the same region hit test (selection-region.ts) — rectangle vs.
  // freehand — so they belong side by side, ahead of the divider that
  // starts the ink tools. Falls back to appending if the host bar has
  // no Select button (a capability-reduced canvas).
  const selectBtn = bottomToolbar.querySelector('[data-nb-tool="select"]');
  if (selectBtn) bottomToolbar.insertBefore(lassoBtn, selectBtn.nextSibling);
  else bottomToolbar.appendChild(lassoBtn);

  // ----- Drag handle (the grip on the canvas-facing edge) -----------
  // Sits flush against the edge that faces the canvas — bottom edge for
  // a top-pinned bar, top edge for a bottom-pinned bar, right edge for a
  // left-pinned (vertical) bar — centred on the bar, and only as long as
  // its visible grip plus a margin (DRAG_HANDLE_LENGTH). It used to span
  // the whole edge, which is also the edge the quick-edit strip
  // (mini-palette.ts) hangs from: pressing the strip's size number to
  // drag it picked up the toolbar instead.

  const dragTab = document.createElement("button") as HTMLButtonElement;
  applyTooltip(dragTab, "Drag toolbar");
  Object.assign(dragTab.style, {
    position: "absolute",
    border: "none",
    background: "transparent",
    cursor: "grab",
    touchAction: "none",
    zIndex: "86", // over the bar (85), under floating panes (90)
    padding: "0",
    margin: "0",
    userSelect: "none",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  } as Partial<CSSStyleDeclaration>);
  dragTab.classList.add("notebook-tool-panel-drag-tab");
  const dragGrip = document.createElement("span");
  dragGrip.className = "notebook-tool-panel-drag-grip";
  dragTab.appendChild(dragGrip);

  // ----- Snap-zone overlays (tool-panel-snap.ts) --------------------

  const snapZones = createSnapZones(state, bottomToolbar);

  // ----- Drag-to-reposition wiring + clamp --------------------------

  function clampOffset(desiredX: number, desiredY: number): { x: number; y: number } {
    const parent = bottomToolbar.parentElement;
    if (!parent) return { x: desiredX, y: desiredY };
    const parentRect = parent.getBoundingClientRect();
    const tbRect = bottomToolbar.getBoundingClientRect();
    if (tbRect.width === 0) return { x: desiredX, y: desiredY };
    // A parent with no box has no bounds to clamp against, and the
    // `minX > maxX` collapse below then answers with a midpoint that
    // never settles: `applyLayout` writes it back through
    // `setDrawingToolbarOffset`, that notifies, the notify re-runs
    // `applyLayout`, and sub-pixel drift means the next answer differs
    // again. Measured at ~700 notifies a second per canvas, each one
    // running every `change` listener the notebook has — the image
    // budget, the proof rail's whole-document walk, the shelf. A
    // notebook whose container measures zero (mid-mount, hidden, a
    // detached stack column) is exactly where that happens, and on a
    // fifty-page proof it is enough on its own to take the tab down.
    if (parentRect.width === 0 || parentRect.height === 0) return { x: desiredX, y: desiredY };
    const rects = [tbRect, dragTab.getBoundingClientRect()];
    const cur = state.drawingToolbarOffset || { x: 0, y: 0 };
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const natLeft = (left - parentRect.left) - cur.x;
    const natRight = (right - parentRect.left) - cur.x;
    const natTop = (top - parentRect.top) - cur.y;
    const natBottom = (bottom - parentRect.top) - cur.y;
    const leftBound = state.leftInset || 0;
    let minX = leftBound - natLeft;
    let maxX = parentRect.width - natRight;
    if (minX > maxX) { const m = (minX + maxX) / 2; minX = maxX = m; }
    let minY = -natTop;
    let maxY = parentRect.height - natBottom;
    if (minY > maxY) { const m = (minY + maxY) / 2; minY = maxY = m; }
    return {
      x: Math.max(minX, Math.min(maxX, desiredX)),
      y: Math.max(minY, Math.min(maxY, desiredY)),
    };
  }

  // Click vs drag detection: a pointerdown that releases within ~5 px and
  // ~250 ms is a click (toggle minimized state); anything beyond either
  // threshold is treated as a drag (existing behaviour). The minimized
  // state hides every toolbar child except this handle so only the strip
  // remains visible; clicking it again restores the bar.
  const CLICK_THRESHOLD_PX = 5;
  const CLICK_THRESHOLD_MS = 250;
  let dragStartClient: { x: number; y: number } | null = null;
  let dragStartOffset: { x: number; y: number } = { x: 0, y: 0 };
  let dragPointerId: number | null = null;
  let pointerDownAt = 0;
  let dragMovedPastClickThreshold = false;
  function toggleMinimized() {
    const wasMinimized = bottomToolbar.classList.contains("notebook-toolbar-minimized");
    // Capture the bar's edge proximity before display:none zeroes its
    // bbox — once the class is on, getBoundingClientRect would just
    // return zeros and we'd snap to the default "top" branch.
    if (!wasMinimized) captureMinimizedAnchor();
    bottomToolbar.classList.toggle("notebook-toolbar-minimized", !wasMinimized);
    // The drag tab is mounted at the canvas-container level (not as a
    // child of the bar), so mirror the minimized state on the tab so
    // CSS can style the grip when the bar is collapsed.
    dragTab.classList.toggle("notebook-tool-panel-drag-tab-minimized", !wasMinimized);
    // Keep the state flag in lockstep with the DOM, bypassing
    // `setDrawingToolbarMinimized`'s tool side-effects (which would flip
    // the user out of the pen) so a programmatic minimize (e.g. gutter
    // init) and this button stay consistent. The notify still has to
    // fire: the bar's satellites — the mini-palette strip, the brush and
    // lasso flyouts — are siblings of the toolbar rather than children,
    // so the `notebook-toolbar-minimized` class never reaches them and
    // they read the flag themselves off this event.
    state.drawingToolbarMinimized = !wasMinimized;
    state.notify("drawingToolbarMinimized");
    applyLayout();
  }
  /** Apply `state.drawingToolbarMinimized` to the DOM. Driven both at setup
   *  (so a flag set before the toolbar mounted — e.g. a gutter promotion —
   *  takes effect) and on the matching state notify. */
  function applyMinimizedFromState() {
    const min = !!state.drawingToolbarMinimized;
    const was = bottomToolbar.classList.contains("notebook-toolbar-minimized");
    if (min === was) return;
    if (min) captureMinimizedAnchor();
    bottomToolbar.classList.toggle("notebook-toolbar-minimized", min);
    dragTab.classList.toggle("notebook-tool-panel-drag-tab-minimized", min);
    applyLayout();
  }
  /** Lazily promote a snapped position to "custom" only once a real
   *  drag is underway. The previous implementation promoted on every
   *  pointerdown, which silently flipped a left-docked bar to
   *  custom-horizontal *before* the click handler could read it — so a
   *  click-to-minimize on the left bar ended up using the wrong axis. */
  function promoteToCustomForDrag() {
    const parent = bottomToolbar.parentElement;
    if (!parent || state.drawingToolbarPosition === "custom") return;
    const parentRect = parent.getBoundingClientRect();
    const tbRect = bottomToolbar.getBoundingClientRect();
    const sc = {
      x: tbRect.left + tbRect.width / 2 - parentRect.left,
      y: tbRect.top + tbRect.height / 2 - parentRect.top,
    };
    state.drawingToolbarPosition = "custom";
    state.notify("drawingToolbarPosition");
    state.notify("drawingToolbarVertical");
    queueMicrotask(() => {
      const pr = parent.getBoundingClientRect();
      const tr = bottomToolbar.getBoundingClientRect();
      const cur = state.drawingToolbarOffset || { x: 0, y: 0 };
      const natCx = (tr.left + tr.width / 2 - pr.left) - cur.x;
      const natCy = (tr.top + tr.height / 2 - pr.top) - cur.y;
      const desired = clampOffset(sc.x - natCx, sc.y - natCy);
      state.setDrawingToolbarOffset(desired.x, desired.y);
      dragStartOffset = { ...state.drawingToolbarOffset };
    });
  }

  function onDragPointerDown(e: PointerEvent) {
    if (e.button !== undefined && e.button !== 0) return;
    dragPointerId = e.pointerId;
    dragStartClient = { x: e.clientX, y: e.clientY };
    pointerDownAt = performance.now();
    dragMovedPastClickThreshold = false;
    dragStartOffset = { ...state.drawingToolbarOffset };
    try { dragTab.setPointerCapture(e.pointerId); } catch { /* noop */ }
    dragTab.style.cursor = "grabbing";
    e.preventDefault();
  }
  function onDragPointerMove(e: PointerEvent) {
    if (dragStartClient === null || e.pointerId !== dragPointerId) return;
    const dx = e.clientX - dragStartClient.x;
    const dy = e.clientY - dragStartClient.y;
    if (!dragMovedPastClickThreshold &&
        (Math.abs(dx) > CLICK_THRESHOLD_PX || Math.abs(dy) > CLICK_THRESHOLD_PX)) {
      dragMovedPastClickThreshold = true;
      if (!bottomToolbar.classList.contains("notebook-toolbar-minimized")) {
        // Now that we know this is a drag (not a click), promote a
        // snapped position to custom so the drag delta paints live.
        // Re-read dragStartOffset since promote may schedule an update.
        promoteToCustomForDrag();
        dragStartOffset = { ...state.drawingToolbarOffset };
        snapZones.show(true);
      }
    }
    // While minimized, suppress drag-to-reposition — a small slip during
    // a click shouldn't yank the bar into custom-positioned mode.
    if (bottomToolbar.classList.contains("notebook-toolbar-minimized")) return;
    const clamped = clampOffset(dragStartOffset.x + dx, dragStartOffset.y + dy);
    state.setDrawingToolbarOffset(clamped.x, clamped.y);
    snapZones.highlight(snapZones.hitTest(e.clientX, e.clientY));
  }
  function onDragPointerUp(e: PointerEvent) {
    if (dragStartClient === null || e.pointerId !== dragPointerId) return;
    try { dragTab.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    const elapsed = performance.now() - pointerDownAt;
    const isClick = !dragMovedPastClickThreshold && elapsed < CLICK_THRESHOLD_MS;
    if (isClick) {
      toggleMinimized();
    } else if (!bottomToolbar.classList.contains("notebook-toolbar-minimized")) {
      const zone = snapZones.hitTest(e.clientX, e.clientY);
      if (zone) state.setDrawingToolbarPosition(zone);
    }
    dragStartClient = null;
    dragPointerId = null;
    dragTab.style.cursor = "grab";
    snapZones.show(false);
  }
  dragTab.addEventListener("pointerdown", onDragPointerDown);
  dragTab.addEventListener("pointermove", onDragPointerMove);
  dragTab.addEventListener("pointerup", onDragPointerUp);
  dragTab.addEventListener("pointercancel", onDragPointerUp);

  // ----- Lasso flyout (hold-duration slider) ------------------------

  let lassoFlyoutOpen = false;
  const lassoFlyout = h("div", {
    style: {
      position: "absolute", display: "none", minWidth: "220px",
      padding: "12px 14px", borderRadius: "12px",
      boxShadow: "0 4px 20px rgba(0,0,0,0.15)", zIndex: "200",
      backdropFilter: "blur(8px)", userSelect: "none",
    },
  });
  lassoFlyout.addEventListener("pointerdown", (e) => e.stopPropagation());

  lassoFlyout.appendChild(h("div", {
    text: "Hold to select",
    style: { fontSize: "11px", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.04em", opacity: "0.7", marginBottom: "6px" },
  }));

  const lassoSliderRow = h("div", {
    style: { display: "grid", gridTemplateColumns: "1fr 48px", alignItems: "center", gap: "10px" },
  });
  const lassoSlider = h("input", {
    attrs: { type: "range", min: "500", max: "2000", step: "50" },
    style: { width: "100%" },
  }) as HTMLInputElement;
  lassoSlider.classList.add("notebook-flyout-slider");
  lassoSlider.value = String(state.lassoHoldMs);
  const lassoReadout = h("span", {
    text: formatHoldMs(state.lassoHoldMs),
    style: { fontSize: "11px", textAlign: "right", fontVariantNumeric: "tabular-nums", opacity: "0.7" },
  });
  lassoSlider.addEventListener("input", () => {
    const ms = parseInt(lassoSlider.value, 10);
    lassoReadout.textContent = formatHoldMs(ms);
    state.setLassoHoldMs(ms);
  });
  lassoSliderRow.appendChild(lassoSlider);
  lassoSliderRow.appendChild(lassoReadout);
  lassoFlyout.appendChild(lassoSliderRow);

  function formatHoldMs(ms: number): string {
    const s = ms / 1000;
    return (Math.round(s * 10) / 10).toFixed(s === Math.round(s) ? 0 : 1) + "s";
  }

  function applyLassoFlyoutTheme(): void {
    const theme = state.theme;
    lassoFlyout.style.background = theme.uiBackground;
    lassoFlyout.style.border = `1px solid ${theme.uiBorder}`;
    lassoFlyout.style.color = theme.foreground;
    applyFlyoutSliderTheme(lassoSlider, theme.accent, theme.variant);
  }

  function positionLassoFlyout(): void {
    const parent = lassoFlyout.parentElement;
    if (!parent) return;
    const parentRect = parent.getBoundingClientRect();
    const btnRect = lassoBtn.getBoundingClientRect();
    lassoFlyout.style.left = "auto";
    lassoFlyout.style.right = "auto";
    lassoFlyout.style.top = "auto";
    lassoFlyout.style.bottom = "auto";
    if (state.drawingToolbarVertical) {
      const centerY = btnRect.top + btnRect.height / 2 - parentRect.top;
      lassoFlyout.style.top = `${centerY}px`;
      lassoFlyout.style.transform = "translateY(-50%)";
      const cx = btnRect.left + btnRect.width / 2;
      if (cx < window.innerWidth / 2) {
        lassoFlyout.style.left = `${btnRect.right - parentRect.left + 8}px`;
      } else {
        lassoFlyout.style.right = `${parentRect.right - btnRect.left + 8}px`;
      }
    } else {
      const centerX = btnRect.left + btnRect.width / 2 - parentRect.left;
      lassoFlyout.style.left = `${centerX}px`;
      lassoFlyout.style.transform = "translateX(-50%)";
      const cy = btnRect.top + btnRect.height / 2;
      if (cy < window.innerHeight / 2) {
        lassoFlyout.style.top = `${btnRect.bottom - parentRect.top + 8}px`;
      } else {
        lassoFlyout.style.bottom = `${parentRect.bottom - btnRect.top + 8}px`;
      }
    }
  }

  function openLassoFlyout(): void {
    lassoFlyoutOpen = true;
    lassoFlyout.style.display = "block";
    applyLassoFlyoutTheme();
    lassoSlider.value = String(state.lassoHoldMs);
    lassoReadout.textContent = formatHoldMs(state.lassoHoldMs);
    positionLassoFlyout();
  }
  function closeLassoFlyout(): void {
    lassoFlyoutOpen = false;
    lassoFlyout.style.display = "none";
  }

  document.addEventListener("keydown", (e) => {
    if (lassoFlyoutOpen && e.key === "Escape") closeLassoFlyout();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!lassoFlyoutOpen) return;
    const t = e.target as Node;
    if (lassoFlyout.contains(t) || lassoBtn.contains(t)) return;
    let el: HTMLElement | null = t as HTMLElement;
    while (el && el !== document.body) {
      const cls = el.classList;
      if (cls && (cls.contains("notebook-toolbar") || cls.contains("notebook-tool-panel") ||
                  cls.contains("status-bar") || cls.contains("shelf") ||
                  cls.contains("selection-toolbar"))) return;
      el = el.parentElement;
    }
    closeLassoFlyout();
  });

  // ----- Active-state classes + layout ------------------------------

  function updateActiveClasses(): void {
    const theme = state.theme;
    const drawing = state.tool === "pen";
    const lassoActive = drawing && state.drawingSubTool === "select";
    lassoBtn.style.color = lassoActive ? theme.accent : theme.foreground;
    lassoBtn.style.opacity = lassoActive ? "1" : "0.6";
    lassoBtn.style.background = lassoActive ? "rgba(66, 133, 244, 0.08)" : "transparent";
    for (const [id, btn] of subToolBtns) {
      const active = drawing && state.drawingSubTool === id;
      btn.style.color = active ? theme.accent : theme.foreground;
      btn.style.opacity = active ? "1" : "0.6";
      btn.style.background = active ? "rgba(66, 133, 244, 0.08)" : "transparent";
    }
  }

  function applyActiveSlot(): void {
    const slot = state.brushSlots[state.activeBrushSlot];
    // `blend` is resolved here, not in the drawing layer: an untouched
    // slot inherits the notebook's answer, and only DrawingState knows
    // whether this canvas is a proof.
    if (slot) drawingLayer.applySlot({ ...slot, blend: state.resolveSlotBlend(slot) });
  }

  const DRAG_STRIP_THICKNESS = 14;
  /** Main-axis length of the handle: the 36 px grip and a margin. */
  const DRAG_HANDLE_LENGTH = 64;

  function styleDragTab(vertical: boolean): void {
    if (vertical) {
      dragTab.style.width = `${DRAG_STRIP_THICKNESS}px`;
      dragTab.style.height = "100%";
      separator.style.width = "24px";
      separator.style.height = "1px";
      separator.style.margin = "4px 0";
    } else {
      dragTab.style.width = "100%";
      dragTab.style.height = `${DRAG_STRIP_THICKNESS}px`;
      separator.style.width = "1px";
      separator.style.height = "24px";
      separator.style.margin = "0 4px";
    }
    dragTab.dataset.vertical = vertical ? "1" : "0";
  }

  /** When the bar is collapsed, the toolbar element is display:none and
   *  the drag handle is the only thing on screen. We park it 15 px in
   *  from whichever edge the bar was sitting closest to, so a bar
   *  docked at the bottom collapses *to* the bottom rather than springing
   *  back to the top. The detection runs at minimize-time so the
   *  decision survives even after display:none zeroes the bar's bbox. */
  const MINIMIZED_EDGE_OFFSET = 15;
  /** Inside a pane — whose edges are interior chrome, not the screen's —
   *  and against the bottom edge (where the safe tokens already model
   *  the reserved iPadOS band) the pill parks much tighter. */
  const MINIMIZED_EDGE_OFFSET_TIGHT = 6;
  const MINIMIZED_HANDLE_LENGTH_HORIZONTAL = 220;
  const MINIMIZED_HANDLE_LENGTH_VERTICAL = 220;

  type MinimizedEdge = "top" | "bottom" | "left" | "right";
  let minimizedEdge: MinimizedEdge = "top";
  let minimizedAxisCenter = 0; // X (horizontal bar) or Y (vertical bar) in parent coords

  function captureMinimizedAnchor(): void {
    const parent = bottomToolbar.parentElement;
    if (!parent) return;
    const parentRect = parent.getBoundingClientRect();
    const tbRect = bottomToolbar.getBoundingClientRect();
    const vertical = state.drawingToolbarVertical;
    // A programmatic minimize (gutter promote, Desktop-pane mount) can
    // land before the bar has ever been laid out — its rect reads 0×0,
    // and the captured centre would park the pill in the corner. Fall
    // back to the parent's own centre, which is where a snapped bar
    // would have sat anyway.
    if (!tbRect.width && !tbRect.height) {
      minimizedEdge = vertical ? "left"
        : state.drawingToolbarPosition === "bottom" ? "bottom" : "top";
      minimizedAxisCenter = vertical ? parentRect.height / 2 : parentRect.width / 2;
      return;
    }
    if (vertical) {
      // Vertical bar: snap to left or right edge based on which side of
      // the parent its centre falls in.
      const cx = tbRect.left + tbRect.width / 2 - parentRect.left;
      minimizedEdge = cx < parentRect.width / 2 ? "left" : "right";
      minimizedAxisCenter = tbRect.top + tbRect.height / 2 - parentRect.top;
    } else {
      const cy = tbRect.top + tbRect.height / 2 - parentRect.top;
      minimizedEdge = cy < parentRect.height / 2 ? "top" : "bottom";
      minimizedAxisCenter = tbRect.left + tbRect.width / 2 - parentRect.left;
    }
  }

  function placeMinimizedDragTab(parent: HTMLElement): void {
    const parentRect = parent.getBoundingClientRect();
    const vertical = state.drawingToolbarVertical;
    dragTab.style.left = "auto";
    dragTab.style.right = "auto";
    dragTab.style.top = "auto";
    dragTab.style.bottom = "auto";
    dragTab.style.transform = "none";
    const paneEdgeOff = MINIMIZED_EDGE_OFFSET_TIGHT;
    if (vertical) {
      const handleH = Math.min(MINIMIZED_HANDLE_LENGTH_VERTICAL, parentRect.height);
      // Clamp within the parent so a pane resized after minimizing
      // can't strand the pill half outside its bounds.
      const maxTop = Math.max(0, parentRect.height - handleH);
      dragTab.style.top = `${Math.min(Math.max(0, minimizedAxisCenter - handleH / 2), maxTop)}px`;
      dragTab.style.width = `${DRAG_STRIP_THICKNESS}px`;
      dragTab.style.height = `${handleH}px`;
      const edgeOff = state.paneHosted ? paneEdgeOff : MINIMIZED_EDGE_OFFSET;
      // Park at the visible canvas edge — clear of the sidebar, docks
      // and shelf as they are on screen (visible-insets.ts) — instead
      // of springing to the window edge and hiding under them.
      const ins = visibleInsets(state, parent);
      if (minimizedEdge === "right") {
        dragTab.style.right = `${edgeOff + ins.right}px`;
      } else {
        dragTab.style.left = `${edgeOff + ins.left}px`;
      }
    } else {
      const handleW = Math.min(MINIMIZED_HANDLE_LENGTH_HORIZONTAL, parentRect.width);
      const maxLeft = Math.max(0, parentRect.width - handleW);
      // The pill centres where the bar would — on the visible canvas,
      // plus a dragged bar's offset (toolbar.ts) — measured now rather
      // than when it was minimized, so it shifts with the sidebar as the
      // full bar does instead of staying where it was left.
      const ins = visibleInsets(state, parent);
      const usableW = Math.max(0, parentRect.width - ins.left - ins.right);
      const dx = state.drawingToolbarPosition === "custom" ? (state.drawingToolbarOffset?.x || 0) : 0;
      const axisCenter = parentRect.width && usableW ? ins.left + usableW / 2 + dx : minimizedAxisCenter;
      dragTab.style.left = `${Math.min(Math.max(0, axisCenter - handleW / 2), maxLeft)}px`;
      dragTab.style.width = `${handleW}px`;
      dragTab.style.height = `${DRAG_STRIP_THICKNESS}px`;
      if (state.paneHosted) {
        // Pane edges are interior — park the pill tight against them.
        if (minimizedEdge === "bottom") dragTab.style.bottom = `${paneEdgeOff}px`;
        else dragTab.style.top = `${paneEdgeOff}px`;
      } else if (minimizedEdge === "bottom") {
        // The safe tokens already model the reserved iPadOS bands (and
        // resolve to 0 off iPad), so past them the pill only needs a
        // whisker of its own margin.
        dragTab.style.bottom = `calc(max(env(safe-area-inset-bottom, 0px), var(--ipad-safe-bottom, 0px)) + ${MINIMIZED_EDGE_OFFSET_TIGHT}px)`;
      } else {
        dragTab.style.top = `calc(max(env(safe-area-inset-top, 0px), var(--ipad-safe-top, 0px)) + ${MINIMIZED_EDGE_OFFSET}px)`;
      }
    }
  }

  function applyLayout(): void {
    const parent = bottomToolbar.parentElement;
    if (!parent) return;
    const vertical = state.drawingToolbarVertical;
    styleDragTab(vertical);
    const minimized = bottomToolbar.classList.contains("notebook-toolbar-minimized");

    const place = () => {
      if (minimized) { placeMinimizedDragTab(parent); return; }
      const parentRect = parent.getBoundingClientRect();
      const tbRect = bottomToolbar.getBoundingClientRect();
      dragTab.style.left = "auto";
      dragTab.style.right = "auto";
      dragTab.style.top = "auto";
      dragTab.style.bottom = "auto";
      dragTab.style.transform = "none";
      const tbLeft = tbRect.left - parentRect.left;
      const tbTop = tbRect.top - parentRect.top;
      const tbW = tbRect.width;
      const tbH = tbRect.height;
      const pos = state.drawingToolbarPosition;
      if (vertical) {
        // Vertical bar pinned to the left edge → handle on right edge.
        const len = Math.min(DRAG_HANDLE_LENGTH, tbH);
        dragTab.style.left = (tbLeft + tbW) + "px";
        dragTab.style.top = (tbTop + (tbH - len) / 2) + "px";
        dragTab.style.width = `${DRAG_STRIP_THICKNESS}px`;
        dragTab.style.height = `${len}px`;
      } else {
        // Horizontal bar — handle on the canvas-facing edge.
        // `top` and `custom` face the canvas downward; `bottom` upward.
        const onBottomEdge = pos !== "bottom";
        const len = Math.min(DRAG_HANDLE_LENGTH, tbW);
        dragTab.style.left = (tbLeft + (tbW - len) / 2) + "px";
        dragTab.style.width = `${len}px`;
        dragTab.style.height = `${DRAG_STRIP_THICKNESS}px`;
        dragTab.style.top = (onBottomEdge ? (tbTop + tbH) : (tbTop - DRAG_STRIP_THICKNESS)) + "px";
      }
    };
    place();
    requestAnimationFrame(() => {
      place();
      const cur = state.drawingToolbarOffset || { x: 0, y: 0 };
      const c = clampOffset(cur.x, cur.y);
      if (c.x !== cur.x || c.y !== cur.y) {
        state.setDrawingToolbarOffset(c.x, c.y);
      }
    });
    if (lassoFlyoutOpen) positionLassoFlyout();
  }

  state.addEventListener("change", ((e: CustomEvent) => {
    const keys: string[] = (e.detail && e.detail.keys) || [];
    if (keys.includes("theme") || keys.includes("drawingMode") ||
        keys.includes("tool") || keys.includes("drawingSubTool")) {
      applyActiveSlot();
      drawingLayer.setTool(state.drawingSubTool);
    }
    if (keys.includes("activeBrushSlot") || keys.includes("brushSlots")) {
      applyActiveSlot();
    }
    if (lassoFlyoutOpen) {
      const lassoLive = state.tool === "pen" && state.drawingSubTool === "select" &&
        !state.drawingToolbarMinimized;
      if (!lassoLive) closeLassoFlyout();
    }
    if (keys.includes("drawingToolbarMinimized")) applyMinimizedFromState();
    updateActiveClasses();
    applyLayout();
  }) as EventListener);

  updateActiveClasses();
  applyMinimizedFromState();
  applyLayout();
  applyActiveSlot();
  drawingLayer.setTool(state.drawingSubTool);

  const flyoutGroup = h("div", { style: { position: "relative" } });
  flyoutGroup.appendChild(slots.flyout);
  flyoutGroup.appendChild(slots.miniPalette);
  flyoutGroup.appendChild(lassoFlyout);
  for (const z of snapZones.elements) flyoutGroup.appendChild(z);

  return { dragTab, flyout: flyoutGroup, relayout: applyLayout };
}
