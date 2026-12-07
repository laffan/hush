import type { Camera, Shape, Layer } from "./types";
import type { CanvasTheme } from "./themes";
import type { FlowchartLayer } from "./flowchart";
import { drawBackground } from "./renderer-background";
import { drawDragArea, drawTextShape, drawImageShape, drawOutlineShape } from "./renderer";
import { drawCardShape } from "./renderer-card";
import { flowBackdropIds, drawTextBackdrop, flowNodeIds } from "./renderer-flow-backdrop";

/** Paint shapes + (optional) background into an arbitrary ctx at an
 *  arbitrary camera. Skips every piece of editor chrome — selection
 *  highlights, creating-drag-area preview, selection box, pocket tray,
 *  pocketed cards. Used by the notebook export path. The caller owns
 *  the ctx's base transform; `outWidth`/`outHeight` describe the
 *  target surface in CSS pixels. Drawing strokes are NOT painted here —
 *  the export path blits them from the drawing layer's done canvas
 *  afterwards. */
export function renderForExport(
  ctx: CanvasRenderingContext2D,
  outWidth: number,
  outHeight: number,
  opts: {
    shapes: Shape[];
    camera: Camera;
    imageCache: Map<string, HTMLImageElement>;
    theme: CanvasTheme;
    backgroundPattern: "grid" | "dot-grid" | "lined" | "isometric" | "blank";
    gridSpacing: number;
    gridOpacity: number;
    fontFamily: string;
    layers?: Layer[];
    includeBackground: boolean;
    canvasBackgroundOverride?: string;
    flowchart?: FlowchartLayer<Shape>;
    /** Draw the flowchart's lines at this opacity (the notebook minimap's
     *  faint connections); 1 when left out. */
    flowchartAlpha?: number;
    /** Skip text glyphs (decorations stay). Used by the PDF exporter, which lays vector text on top. */
    omitTextGlyphs?: boolean;
    /** Optional flag colour map; mirrors the live renderer's flag-aware
     *  highlight tinting so exported PNG/JPG/PDF output matches the screen. */
    flagColors?: Record<string, string>;
  },
): void {
  const { shapes, camera, imageCache, theme, backgroundPattern, gridSpacing, gridOpacity, fontFamily, layers, includeBackground, canvasBackgroundOverride, flowchart, flowchartAlpha, omitTextGlyphs, flagColors } = opts;

  if (includeBackground) {
    ctx.fillStyle = canvasBackgroundOverride || theme.canvasBackground;
    ctx.fillRect(0, 0, outWidth, outHeight);
    if (backgroundPattern !== "blank" && gridOpacity > 0) {
      drawBackground(ctx, camera, outWidth, outHeight, theme.foreground, backgroundPattern, gridSpacing, gridOpacity * 0.8);
    }
  }

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const layerOrder: { id: string; hidden: boolean }[] = layers && layers.length
    ? [...layers].reverse().map((l) => ({ id: l.id, hidden: l.hidden }))
    : [{ id: "__single__", hidden: false }];
  const shapesByLayer = new Map<string, Shape[]>();
  for (const l of layerOrder) shapesByLayer.set(l.id, []);
  for (const s of shapes) {
    if (s.pocketed) continue;
    const bucketId = layers && layers.length ? (s.layerId || layerOrder[layerOrder.length - 1].id) : "__single__";
    const bucket = shapesByLayer.get(bucketId) || shapesByLayer.get(layerOrder[layerOrder.length - 1].id);
    if (bucket) bucket.push(s);
  }

  // Match the live render's z-order: drag-areas across every layer, then
  // flowchart arrows (so they emerge from behind text/image boxes), then
  // text/image shapes across every layer.
  for (const layer of layerOrder) {
    if (layer.hidden) continue;
    const layerShapes = shapesByLayer.get(layer.id);
    if (!layerShapes || !layerShapes.length) continue;
    for (const shape of layerShapes) {
      // Theme rides along so pinned boxes keep their opaque backing in
      // exports and rasters.
      if (shape.type === "drag-area") drawDragArea(ctx, shape, false, undefined, theme);
    }
  }

  if (flowchart) {
    flowchart.setArrowColor(theme.foreground);
    ctx.save();
    if (flowchartAlpha != null) ctx.globalAlpha = flowchartAlpha;
    flowchart.draw(ctx, shapes.filter((s) => !s.pocketed));
    ctx.restore();
  }
  // The live canvas's backdrop under text an arrow runs beneath — only
  // over a painted background: on a transparent export (a raster that
  // has to work in both appearances) a box in one theme's colour would
  // be a patch in the other.
  const backdropIds = includeBackground && flowchart
    ? flowBackdropIds(flowchart, shapes.filter((s) => !s.pocketed), fontFamily)
    : null;
  const backdropColor = canvasBackgroundOverride || theme.canvasBackground;
  const nodeIds = flowchart?.edges.length ? flowNodeIds(flowchart) : null;

  for (const layer of layerOrder) {
    if (layer.hidden) continue;
    const layerShapes = shapesByLayer.get(layer.id);
    if (!layerShapes || !layerShapes.length) continue;
    for (const shape of layerShapes) {
      if (shape.type === "drag-area") continue;
      if (shape.type === "draw") continue;
      // An outline exports as the framed block it is on the canvas. A
      // pinned one exports in its world position: an export has no frame
      // to pin to, and the alternative is leaving it out of the picture.
      if (shape.type === "text" && shape.card) drawCardShape(ctx, shape, theme, omitTextGlyphs, flagColors);
      else if (shape.type === "text" && shape.outline) drawOutlineShape(ctx, shape, theme, omitTextGlyphs, flagColors);
      else if (shape.type === "text") {
        if (backdropIds?.has(shape.id)) drawTextBackdrop(ctx, shape, fontFamily, backdropColor, nodeIds?.has(shape.id) ? theme.foreground : null);
        drawTextShape(ctx, shape, theme, fontFamily, omitTextGlyphs, flagColors, !!nodeIds?.has(shape.id));
      }
      else if (shape.type === "image") drawImageShape(ctx, shape, imageCache, false, theme);
    }
  }

  ctx.restore();
}
