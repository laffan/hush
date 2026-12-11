/**
 * Lets the proofread page rail (proof-thumbnails.ts) come off the right
 * edge and float.
 *
 * A shallow header across the rail's top is its handle. Dragged, the
 * rail lifts off the edge at the size it had and follows the pointer;
 * floating, it resizes from its left, right and bottom edges and both
 * bottom corners, as a pane does. Dragged back over the right edge —
 * where it docks — a dashed outline shows the docked spot, and letting
 * go there puts it back. A click on the header that doesn't move does
 * nothing, so it can't be knocked loose by accident.
 *
 * Where it floats is app-wide (`notebookProofRailFloat`, `{ x, y, w, h }`
 * in px from the top-left of the box hosting the canvas; null = docked),
 * like the docked width beside it: it is a reading preference, not
 * something a proof carries. Read once on mount and clamped back inside
 * a host that has since shrunk.
 */

import type { DrawingState } from "../state";
import { h } from "./dom-helpers";

export interface RailFloatRect { x: number; y: number; w: number; h: number }

/** Height of the drag header. */
export const RAIL_HEADER_PX = 14;
/** How far in from the docked edge a drop still docks. */
const DOCK_ZONE_PX = 56;
/** Pointer travel before a header press becomes a drag. */
const DRAG_SLOP = 4;
const MIN_W = 60;
const MAX_W = 480;
const MIN_H = 140;
/** Thickness of a floating resize edge. */
const EDGE_PX = 6;

export interface RailFloat {
  header: HTMLElement;
  isFloating(): boolean;
  /** The floating box's width, or null while docked. */
  floatWidth(): number | null;
  /** Write the floating box; a no-op while docked or unchanged. */
  place(): void;
  destroy(): void;
}

interface Opts {
  state: DrawingState;
  root: HTMLElement;
  /** The docked rail's left-edge resizer, hidden while floating. */
  dockedResizer: HTMLElement;
  /** Width the rail docks at. */
  dockedWidth(): number;
  /** Lay the rail out at a new width. */
  relayout(width: number): void;
  /** The rail went back to the edge — restore docked placement. */
  onDock(): void;
}

type AppHandle = {
  settings?: { notebookProofRailFloat?: unknown };
  updateSettings?: (p: Record<string, unknown>) => void;
};
const app = () => (window as unknown as { __hushState__?: AppHandle }).__hushState__;

function readSaved(): RailFloatRect | null {
  const v = app()?.settings?.notebookProofRailFloat as Partial<RailFloatRect> | null | undefined;
  if (!v || typeof v !== "object") return null;
  const { x, y, w, h: hh } = v;
  if (![x, y, w, hh].every((n) => typeof n === "number" && isFinite(n))) return null;
  return { x: x as number, y: y as number, w: w as number, h: hh as number };
}

export function createRailFloat(opts: Opts): RailFloat {
  const { state, root, dockedResizer } = opts;
  let rect: RailFloatRect | null = readSaved();
  let placedKey = "";
  let preview: HTMLElement | null = null;

  const grip = h("div", { cls: "notebook-proof-rail-header-grip" });
  const header = h("div", {
    cls: "notebook-proof-rail-header",
    title: "Drag to move. Drop on the right edge to dock.",
    style: {
      height: `${RAIL_HEADER_PX}px`, flexShrink: "0", display: "flex",
      alignItems: "center", justifyContent: "center", cursor: "grab",
      touchAction: "none", position: "relative", zIndex: "3",
    },
    children: [grip],
  });

  const edges: Record<string, Partial<CSSStyleDeclaration>> = {
    l: { left: "0", top: `${RAIL_HEADER_PX}px`, bottom: `${EDGE_PX}px`, width: `${EDGE_PX}px`, cursor: "ew-resize" },
    r: { right: "0", top: `${RAIL_HEADER_PX}px`, bottom: `${EDGE_PX}px`, width: `${EDGE_PX}px`, cursor: "ew-resize" },
    b: { left: `${EDGE_PX}px`, right: `${EDGE_PX}px`, bottom: "0", height: `${EDGE_PX}px`, cursor: "ns-resize" },
    bl: { left: "0", bottom: "0", width: `${EDGE_PX * 2}px`, height: `${EDGE_PX * 2}px`, cursor: "nesw-resize" },
    br: { right: "0", bottom: "0", width: `${EDGE_PX * 2}px`, height: `${EDGE_PX * 2}px`, cursor: "nwse-resize" },
  };
  const handles: HTMLElement[] = [];
  for (const [edge, style] of Object.entries(edges)) {
    const el = h("div", {
      cls: "notebook-proof-rail-edge",
      style: { position: "absolute", zIndex: "4", display: "none", touchAction: "none", ...style },
    });
    el.addEventListener("pointerdown", (e) => startResize(e, edge, el));
    handles.push(el);
    root.appendChild(el);
  }

  const save = () => {
    const r = rect;
    app()?.updateSettings?.({
      notebookProofRailFloat: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } : null,
    });
  };

  function hostBox(): DOMRect | null {
    const host = root.parentElement;
    return host ? host.getBoundingClientRect() : null;
  }

  /** Keep the box inside the host and within its size limits. */
  function clampRect(r: RailFloatRect): RailFloatRect {
    const hb = hostBox();
    let w = Math.max(MIN_W, Math.min(MAX_W, r.w));
    let hh = Math.max(MIN_H, r.h);
    let { x, y } = r;
    if (hb && hb.width > 0 && hb.height > 0) {
      w = Math.min(w, hb.width);
      hh = Math.min(hh, hb.height);
      x = Math.max(0, Math.min(hb.width - w, x));
      y = Math.max(0, Math.min(hb.height - hh, y));
    }
    return { x, y, w, h: hh };
  }

  function place() {
    if (!rect) return;
    const r = clampRect(rect);
    const key = `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`;
    if (key === placedKey) return;
    placedKey = key;
    Object.assign(root.style, {
      left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`,
      right: "auto", bottom: "auto", borderRadius: "10px",
      border: "1px solid var(--proof-rail-border, rgba(0,0,0,0.12))",
    });
  }

  /** Show the float handles and hide the docked resizer, or back. */
  function setChrome(floating: boolean) {
    for (const el of handles) el.style.display = floating ? "block" : "none";
    dockedResizer.style.display = floating ? "none" : "";
    root.classList.toggle("is-floating", floating);
  }

  function dock() {
    rect = null;
    placedKey = "";
    Object.assign(root.style, { left: "", top: "", height: "", right: "", bottom: "", border: "", borderRadius: "10px 0 0 10px" });
    setChrome(false);
    save();
    opts.onDock();
  }

  function dockZoneHit(clientX: number): boolean {
    const hb = hostBox();
    if (!hb) return false;
    return clientX >= hb.right - Math.max(0, state.rightInset || 0) - DOCK_ZONE_PX;
  }

  function showPreview(on: boolean) {
    if (!on) { preview?.remove(); preview = null; return; }
    const host = root.parentElement;
    if (!host) return;
    if (!preview) {
      preview = h("div", {
        cls: "notebook-proof-rail-dock-preview",
        style: {
          position: "absolute", top: `${20 + (state.hostTopInset || 0)}px`, bottom: "62px",
          borderRadius: "10px 0 0 10px", pointerEvents: "none", zIndex: "88", boxSizing: "border-box",
        },
      });
      host.appendChild(preview);
    }
    preview.style.right = `${Math.max(0, state.rightInset || 0)}px`;
    preview.style.width = `${opts.dockedWidth()}px`;
    preview.style.border = `2px dashed ${state.theme.accent}`;
  }

  header.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const box = root.getBoundingClientRect();
    const grabDX = e.clientX - box.left;
    const grabDY = e.clientY - box.top;
    const startX = e.clientX, startY = e.clientY;
    let moved = false;
    let overDock = false;
    header.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_SLOP) return;
        moved = true;
        document.body.classList.add("notebook-proof-rail-moving");
        if (!rect) {
          const hb = hostBox();
          const hostH = hb?.height || window.innerHeight;
          rect = {
            x: box.left - (hb?.left || 0), y: box.top - (hb?.top || 0),
            w: box.width, h: Math.min(box.height, Math.max(MIN_H, hostH * 0.6)),
          };
          setChrome(true);
        }
      }
      const hb = hostBox();
      rect = { ...rect!, x: ev.clientX - (hb?.left || 0) - grabDX, y: ev.clientY - (hb?.top || 0) - grabDY };
      place();
      overDock = dockZoneHit(ev.clientX);
      showPreview(overDock);
    };
    const onUp = () => {
      header.removeEventListener("pointermove", onMove);
      header.removeEventListener("pointerup", onUp);
      header.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("notebook-proof-rail-moving");
      showPreview(false);
      if (!moved) return;
      if (overDock) { dock(); return; }
      if (rect) rect = clampRect(rect);
      save();
    };
    header.addEventListener("pointermove", onMove);
    header.addEventListener("pointerup", onUp);
    header.addEventListener("pointercancel", onUp);
  });

  function startResize(e: PointerEvent, edge: string, el: HTMLElement) {
    if (!rect) return;
    e.preventDefault();
    e.stopPropagation();
    const start = clampRect(rect);
    const sx = e.clientX, sy = e.clientY;
    el.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      let { x, w, h: hh } = start;
      if (edge.includes("r")) w = Math.max(MIN_W, Math.min(MAX_W, start.w + dx));
      if (edge.includes("l")) {
        w = Math.max(MIN_W, Math.min(MAX_W, start.w - dx));
        x = start.x + (start.w - w);
      }
      if (edge.includes("b")) hh = Math.max(MIN_H, start.h + dy);
      const prevW = rect?.w;
      rect = clampRect({ x, y: start.y, w, h: hh });
      place();
      if (rect.w !== prevW) opts.relayout(rect.w);
    };
    const onUp = () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      save();
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  }

  if (rect) setChrome(true);

  return {
    header,
    isFloating: () => !!rect,
    floatWidth: () => (rect ? clampRect(rect).w : null),
    place,
    destroy() {
      showPreview(false);
      document.body.classList.remove("notebook-proof-rail-moving");
    },
  };
}
