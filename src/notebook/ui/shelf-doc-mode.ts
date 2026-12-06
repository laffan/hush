// Shelf "Doc mode": the shelf read as a document.
//
// The toggle beside the shelf's search swaps the one-line outline for a
// reading list. Every text shape shows its whole content at the Docs
// font and size (`--font-family` / `--font-size` / `--line-height`, the
// same variables the markdown editor uses), and every image and every
// cluster of handwriting is scaled to the shelf's width. Items run top to
// bottom, then left to right, the order the canvas reads in; a click on
// one centres it on the canvas exactly as an outline row does.
//
// Search and the tag bar still narrow the list. Handwriting has no text,
// so it drops out while either is active; an image stays when its name
// matches the search.

import type { DrawingState } from "../state";
import type { Shape, TextShape, ImageShape, DrawShape } from "../types";
import type { CanvasTheme } from "../themes";
import { getShapeBounds } from "../utils";
import { h } from "./dom-helpers";
import { renderLabelInline, getHushFlagColors } from "./shelf-label";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Strokes whose boxes come within this many canvas px of each other
 *  read as one piece of handwriting (a word, a sketch). */
const CLUSTER_GAP = 40;

interface Box { minX: number; minY: number; maxX: number; maxY: number }
interface Block { minX: number; minY: number; el: HTMLElement }

export interface ShelfDocModeOpts {
  search: string;
  activeTag: string | null;
  searchHlBg: string;
  /** Centre the shape(s) on the canvas, as an outline row's click does. */
  onFocus: (shapeId: string) => void;
}

/** Fill `host` with the reading list. Returns how many items it drew. */
export function renderShelfDocMode(
  host: HTMLElement,
  state: DrawingState,
  shapes: Shape[],
  opts: ShelfDocModeOpts,
): number {
  const theme = state.theme;
  const q = opts.search.trim();
  const ql = q.toLowerCase();
  const filtering = !!ql || !!opts.activeTag;
  const hiddenLayers = new Set(state.layers.filter((l) => l.hidden).map((l) => l.id));
  const blocks: Block[] = [];
  const live = shapes.filter((s) => !s.pocketed && !(s.layerId && hiddenLayers.has(s.layerId)));

  for (const s of live) {
    if (s.type === "text") {
      if (!s.text.trim()) continue;
      if (ql && !s.text.toLowerCase().includes(ql)) continue;
      if (opts.activeTag && !s.text.includes(`#${opts.activeTag}`)) continue;
      const b = getShapeBounds(s);
      blocks.push({ minX: b.minX, minY: b.minY, el: textBlock(s, theme, q, opts) });
    } else if (s.type === "image") {
      if (opts.activeTag) continue;
      if (ql && !(s.name || "").toLowerCase().includes(ql)) continue;
      const b = getShapeBounds(s);
      blocks.push({ minX: b.minX, minY: b.minY, el: imageBlock(s, theme, opts) });
    }
  }

  if (!filtering) {
    for (const cluster of clusterStrokes(live.filter((s): s is DrawShape => s.type === "draw" && s.points.length > 0))) {
      const box = strokesBox(cluster);
      blocks.push({ minX: box.minX, minY: box.minY, el: inkBlock(cluster, box, theme, opts) });
    }
  }

  blocks.sort((a, b) => a.minY - b.minY || a.minX - b.minX);
  // Same selected tint the outline rows use, and a softer one on hover.
  const dark = theme.variant === "dark";
  const selectedBg = dark ? "rgba(120, 180, 255, 0.14)" : "rgba(66, 133, 244, 0.12)";
  const hoverBg = dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)";
  for (const b of blocks) {
    const rest = state.selectedIds.has(b.el.dataset.shapeId || "") ? selectedBg : "transparent";
    b.el.style.background = rest;
    b.el.addEventListener("mouseenter", () => { b.el.style.background = rest === "transparent" ? hoverBg : rest; });
    b.el.addEventListener("mouseleave", () => { b.el.style.background = rest; });
    host.appendChild(b.el);
  }
  return blocks.length;
}

function blockShell(shapeId: string, opts: ShelfDocModeOpts): HTMLElement {
  const el = h("div", {
    style: { padding: "10px 8px", borderRadius: "6px", cursor: "pointer", marginBottom: "4px" },
    onClick: () => opts.onFocus(shapeId),
  });
  el.classList.add("notebook-shelf-doc-item");
  el.dataset.shapeId = shapeId;
  return el;
}

function textBlock(s: TextShape, theme: CanvasTheme, q: string, opts: ShelfDocModeOpts): HTMLElement {
  const el = blockShell(s.id, opts);
  el.style.fontFamily = "var(--font-family)";
  el.style.fontSize = "var(--font-size)";
  el.style.lineHeight = "var(--line-height, 1.6)";
  el.style.color = theme.foreground;
  el.style.overflowWrap = "anywhere";
  if (s.backgroundColor) el.style.boxShadow = `inset 3px 0 0 ${s.backgroundColor}`;
  const flagColors = getHushFlagColors();
  for (const raw of s.text.split("\n")) {
    const line = h("div", { style: { minHeight: "1lh", whiteSpace: "pre-wrap" } });
    let text = raw;
    const hm = text.match(/^(#{1,6})\s+(.*)$/);
    const bq = text.match(/^>+\s?(.*)$/);
    if (hm) {
      text = hm[2];
      line.style.fontWeight = "700";
      line.style.color = theme.headingColor;
      line.style.fontSize = `calc(var(--font-size) * ${[1.5, 1.3, 1.15, 1.05, 1, 1][hm[1].length - 1]})`;
    } else if (bq) {
      text = bq[1];
      line.style.borderLeft = `3px solid ${theme.variant === "dark" ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.2)"}`;
      line.style.paddingLeft = "10px";
      line.style.fontStyle = "italic";
    }
    if (text) line.appendChild(renderLabelInline(text, flagColors, q, opts.searchHlBg));
    el.appendChild(line);
  }
  return el;
}

function imageBlock(s: ImageShape, theme: CanvasTheme, opts: ShelfDocModeOpts): HTMLElement {
  const el = blockShell(s.id, opts);
  const src = theme.variant === "dark" && s.dataUrlDark ? s.dataUrlDark : s.dataUrl;
  const img = h("img", {
    attrs: { src, alt: s.name || "Image", draggable: "false" },
    style: { display: "block", width: "100%", height: "auto", borderRadius: "4px" },
  }) as HTMLImageElement;
  const c = s.crop;
  if (c && (c.w < 1 || c.h < 1 || c.x > 0 || c.y > 0)) {
    // Show only the cropped window: an aspect box with the full image
    // scaled and shifted inside it.
    const frame = h("div", { style: { position: "relative", width: "100%", overflow: "hidden", borderRadius: "4px", aspectRatio: `${s.width} / ${s.height}` } });
    img.style.position = "absolute";
    img.style.width = `${100 / c.w}%`;
    img.style.left = `${(-c.x / c.w) * 100}%`;
    img.style.top = `${(-c.y / c.h) * 100}%`;
    img.style.borderRadius = "0";
    frame.appendChild(img);
    el.appendChild(frame);
  } else {
    el.appendChild(img);
  }
  return el;
}

function strokeBox(s: DrawShape): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of s.points) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const r = Math.max(0.5, s.size);
  return { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
}

function strokesBox(strokes: DrawShape[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of strokes) {
    const b = strokeBox(s);
    box.minX = Math.min(box.minX, b.minX); box.minY = Math.min(box.minY, b.minY);
    box.maxX = Math.max(box.maxX, b.maxX); box.maxY = Math.max(box.maxY, b.maxY);
  }
  return box;
}

/** Group strokes into pieces of handwriting. Strokes in one drag area or
 *  one group always go together; the rest join when their boxes come
 *  within CLUSTER_GAP of each other. */
function clusterStrokes(strokes: DrawShape[]): DrawShape[][] {
  const parent = strokes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const byKey = new Map<string, number>();
  strokes.forEach((s, i) => {
    const key = s.parentId ? `p:${s.parentId}` : s.groupId ? `g:${s.groupId}` : "";
    if (!key) return;
    const prev = byKey.get(key);
    if (prev === undefined) byKey.set(key, i); else join(prev, i);
  });
  const boxes = strokes.map(strokeBox);
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].minX - boxes[b].minX);
  // Sweep on x so a busy page doesn't compare every pair.
  for (let oi = 0; oi < order.length; oi++) {
    const a = boxes[order[oi]];
    for (let oj = oi + 1; oj < order.length; oj++) {
      const b = boxes[order[oj]];
      if (b.minX > a.maxX + CLUSTER_GAP) break;
      if (b.minY <= a.maxY + CLUSTER_GAP && a.minY <= b.maxY + CLUSTER_GAP) join(order[oi], order[oj]);
    }
  }
  const groups = new Map<number, DrawShape[]>();
  strokes.forEach((s, i) => {
    const r = find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(s);
  });
  return [...groups.values()];
}

function strokeColor(s: DrawShape, theme: CanvasTheme): string {
  if (s.colorIsAuto) return theme.foreground;
  if (s.colorIsHeading) return theme.headingColor;
  return s.color || theme.foreground;
}

function inkBlock(strokes: DrawShape[], box: Box, theme: CanvasTheme, opts: ShelfDocModeOpts): HTMLElement {
  const el = blockShell(strokes[0].id, opts);
  const w = Math.max(1, box.maxX - box.minX);
  const ht = Math.max(1, box.maxY - box.minY);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `${box.minX} ${box.minY} ${w} ${ht}`);
  svg.setAttribute("width", "100%");
  svg.style.display = "block";
  svg.style.height = "auto";
  svg.style.aspectRatio = `${w} / ${ht}`;
  for (const s of strokes) {
    const color = strokeColor(s, theme);
    const width = Math.max(1, s.size * 2);
    let node: SVGElement;
    if (s.points.length === 1) {
      node = document.createElementNS(SVG_NS, "circle");
      node.setAttribute("cx", String(s.points[0].x));
      node.setAttribute("cy", String(s.points[0].y));
      node.setAttribute("r", String(width / 2));
      node.setAttribute("fill", color);
    } else {
      node = document.createElementNS(SVG_NS, "polyline");
      node.setAttribute("points", s.points.map((p) => `${p.x},${p.y}`).join(" "));
      node.setAttribute("fill", "none");
      node.setAttribute("stroke", color);
      node.setAttribute("stroke-width", String(width));
      node.setAttribute("stroke-linecap", "round");
      node.setAttribute("stroke-linejoin", "round");
    }
    if (s.mode === "highlighter") node.setAttribute("opacity", "0.35");
    svg.appendChild(node);
  }
  el.appendChild(svg);
  return el;
}
