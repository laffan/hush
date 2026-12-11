/**
 * Word positions for a proof page.
 *
 * A proof's pages are baked to JPEG (pdf-proofread.js), which keeps the
 * look and loses the text. This pulls the text back out of the PDF at
 * bake time, one entry per word, so a click on a proof page can name the
 * words under it (notebook/proof-words.ts) and find them in the Docs
 * open alongside (pane/proof-find.js).
 *
 * Each word is `[text, x, y, w, h]`, its box as whole ten-thousandths of
 * the page's width and height (top-left origin), so the same numbers
 * index the page however large it is drawn and survive split crops the
 * way the rail's thumbnails do. Integers rather than fractions because
 * this rides in the notebook's JSON: `1234` is shorter than `0.1234`,
 * and a dense page is several hundred words.
 *
 * Positions inside a text run are apportioned by character count — the
 * PDF gives a run's start and width, not each glyph's — which is close
 * enough for "the word nearest the click". Rotated runs are skipped.
 */

const UNITS = 10000;

/** `[text, x, y, w, h][]` in reading order (as the PDF stores it). */
export async function extractPageWords(pdfjs, page) {
  let content;
  try { content = await page.getTextContent(); } catch (_) { return []; }
  const vp = page.getViewport({ scale: 1 });
  const W = Math.max(1, vp.width), H = Math.max(1, vp.height);
  const q = (v, total) => Math.max(0, Math.min(UNITS, Math.round((v / total) * UNITS)));
  const out = [];
  for (const item of content.items || []) {
    const str = item && typeof item.str === "string" ? item.str : "";
    if (!str.trim()) continue;
    const tx = pdfjs.Util.transform(vp.transform, item.transform);
    // Skip rotated text: an apportioned box along a slanted baseline
    // would point at the wrong part of the page.
    if (Math.abs(tx[1]) > Math.abs(tx[0]) * 0.1 || Math.abs(tx[2]) > Math.abs(tx[3]) * 0.1) continue;
    const fontH = Math.hypot(tx[2], tx[3]) || Math.abs(item.height || 0);
    const runW = Math.abs((item.width || 0) * vp.scale);
    if (!fontH || !runW) continue;
    const left = tx[4];
    const top = tx[5] - fontH * 0.85; // baseline → roughly the ascender line
    const len = str.length;
    for (const m of str.matchAll(/\S+/g)) {
      const text = m[0].normalize("NFKC");
      const x = left + (m.index / len) * runW;
      const w = (m[0].length / len) * runW;
      out.push([text, q(x, W), q(top, H), Math.max(1, q(w, W)), Math.max(1, q(fontH, H))]);
    }
  }
  return out;
}
