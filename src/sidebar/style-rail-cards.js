/**
 * The style editor's list (style-editor-modal.js): one card per style —
 * its name at the top, and under it the style twice, light then dark,
 * each the card's full width and 50 px high: a few lines of lorem ipsum
 * in the style's own font, on its background, in its text colour, with
 * its caret three words in — on the first line even in a wide monospace
 * face — drawn in the caret's mode
 * (bar, thick, block, underline), colour and glow for that appearance.
 * The text runs on past the box and is clipped, as a page would be.
 *
 * The caret is drawn by the preview pane's own `applyPreviewCursorMode`
 * and coloured by the same chain `updatePreview` uses
 * (style-modal-preview.js), so a card and the pane can't disagree. It
 * holds still: a column of carets blinking at once is noise, and the
 * pane beside the list shows the idle animation.
 */
import { escAttr, escHtml, themeBackgrounds, themeForegrounds, resolveCursorMode, applyPreviewCursorMode } from "./styles-panel-shared.js";
import { resolveStyleForAppearance } from "./styles-panel.js";
import { fontFallback } from "./style-modal-preview.js";
import { getThemeById } from "../themes/index.js";
import { glowForAppearance, definesGlow, glowIntensity } from "../editor/cursor-options.js";

const LOREM_BEFORE = "Lorem ipsum dolor";
const LOREM_AFTER = " sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore.";

/** One appearance of a style, resolved for its card: background, text,
 *  and the caret's mode, colour and glow. `settings` stands in for the
 *  Default style and for anything a style leaves to it. */
function appearanceOf(style, mode, settings) {
  const resolved = resolveStyleForAppearance(style, mode);
  const colors = resolved.colors || {};
  const bg = colors.bg || themeBackgrounds[resolved.themeId] || (mode === "dark" ? "#2d2f3f" : "#ffffff");
  const fg = colors.fg || themeForegrounds[resolved.themeId] || (mode === "dark" ? "#f8f8f2" : "#000000");
  const cursor = colors.cursor || fg;
  const accent = colors.cursor || getThemeById(resolved.themeId)?.headingColor || cursor;
  const cursorMode = resolveCursorMode(style, settings);
  const glowSource = definesGlow(style) ? style : settings;
  const glow = cursorMode !== "system" && glowForAppearance(glowSource, mode) ? (colors.cursorGlow || accent) : null;
  return { bg, fg, cursor, accent, cursorMode, glow, glowScale: glowIntensity(glowSource) };
}

function previewHtml(mode, a, fontCss, lineHeight) {
  return `<div class="style-card-preview is-${mode}" data-mode="${mode}" aria-hidden="true" style="background:${escAttr(a.bg)};color:${escAttr(a.fg)};${fontCss}line-height:${lineHeight};">`
    + `${LOREM_BEFORE}<span class="preview-cursor style-card-caret"></span>${LOREM_AFTER}</div>`;
}

/**
 * A card's markup.
 *
 * @param {object} state
 * @param {string} id     The style's id ("__default__" for Default).
 * @param {string} name
 * @param {boolean} isActive
 * @param {object} style  The style (for Default, one made from settings).
 */
export function styleCardHtml(state, id, name, isActive, style) {
  const fam = (style && style.fontFamily) || state.settings.fontFamily || "EB Garamond";
  const fontCss = `font-family:${escAttr(fontFallback(fam))};`;
  const lh = Math.min(2, Math.max(1.2, Number(style?.lineHeight || state.settings.lineHeight) || 1.6));
  const light = appearanceOf(style, "light", state.settings);
  const dark = appearanceOf(style, "dark", state.settings);
  const actions = id === "__default__"
    ? ""
    : `<span class="style-card-actions"><button type="button" data-action="duplicate" data-id="${escAttr(id)}" title="Duplicate" aria-label="Duplicate">&plus;</button></span>`;
  return `<div class="style-card${isActive ? " active" : ""}" data-id="${escAttr(id)}" role="button" tabindex="0" aria-pressed="${isActive}">
    <div class="style-card-head"><span class="style-card-name">${escHtml(name)}</span>${actions}</div>
    ${previewHtml("light", light, fontCss, lh)}
    ${previewHtml("dark", dark, fontCss, lh)}
  </div>`;
}

/** Paint each card's two carets (mode, colour, glow) — inline styles,
 *  which the markup leaves to this so the preview pane's painter does
 *  it. `styleOf(id)` gives a card's style back. */
export function paintStyleCards(listEl, state, styleOf) {
  for (const card of listEl.querySelectorAll(".style-card")) {
    const style = styleOf(card.dataset.id);
    for (const box of card.querySelectorAll(".style-card-preview")) {
      const a = appearanceOf(style, box.dataset.mode, state.settings);
      const caret = box.querySelector(".style-card-caret");
      if (!caret) continue;
      applyPreviewCursorMode(caret, a.cursorMode, a.accent, a.cursor, a.glow, a.glowScale);
      caret.dataset.idle = "none";
    }
  }
}
