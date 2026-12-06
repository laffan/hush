/**
 * Book view's style — the popover behind the "Aa" button: the book's
 * face (four serifs, each named in itself), type size, line height,
 * heading size and the page's inner margin. Every change shows at once;
 * book-view.js re-lays the pages and writes the style, debounced.
 */
import { BOOK_FONTS, BOOK_STYLE_LIMITS, BOOK_STYLE_DEFAULTS } from "./book-model.js";
import { fontFallbacks } from "../theme-colors.js";

const ROWS = [
  { key: "fontSize", label: "Size", step: 1, fmt: (v) => `${v}px` },
  { key: "lineHeight", label: "Line height", step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: "headingSize", label: "Headings", step: 0.05, fmt: (v) => (v ? `${Math.round(v * 100)}%` : "Body size") },
  { key: "margin", label: "Margins", step: 2, fmt: (v) => `${v}px` },
];

export function createStylePanel(anchorEl, hooks) {
  const pop = document.createElement("div");
  pop.className = "bk-style-pop hidden";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Book style");
  anchorEl.parentElement.appendChild(pop);
  let style = { ...BOOK_STYLE_DEFAULTS };

  const fonts = document.createElement("div");
  fonts.className = "bk-style-fonts";
  for (const f of BOOK_FONTS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "bk-style-font";
    b.dataset.font = f;
    b.textContent = f;
    b.style.fontFamily = fontFallbacks[f] || f;
    b.addEventListener("click", () => set({ font: f }));
    fonts.appendChild(b);
  }
  pop.appendChild(fonts);

  const inputs = {};
  for (const row of ROWS) {
    const [lo, hi] = BOOK_STYLE_LIMITS[row.key];
    const wrap = document.createElement("label");
    wrap.className = "bk-style-row";
    wrap.innerHTML = `<span class="bk-style-label">${row.label}</span><input type="range" min="${lo}" max="${hi}" step="${row.step}"><span class="bk-style-value"></span>`;
    const input = wrap.querySelector("input");
    input.addEventListener("input", () => set({ [row.key]: Number(input.value) }));
    inputs[row.key] = { input, out: wrap.querySelector(".bk-style-value"), row };
    pop.appendChild(wrap);
  }
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "bk-style-reset";
  reset.textContent = "Reset";
  reset.addEventListener("click", () => set({ ...BOOK_STYLE_DEFAULTS }));
  pop.appendChild(reset);

  function paint() {
    for (const b of fonts.children) b.classList.toggle("is-active", b.dataset.font === style.font);
    for (const { input, out, row } of Object.values(inputs)) {
      input.value = String(style[row.key]);
      out.textContent = row.fmt(style[row.key]);
    }
  }

  function set(patch) {
    style = { ...style, ...patch };
    paint();
    hooks.onChange?.(style);
  }

  const isOpen = () => !pop.classList.contains("hidden");
  function open() { paint(); pop.classList.remove("hidden"); anchorEl.setAttribute("aria-expanded", "true"); }
  function close() { pop.classList.add("hidden"); anchorEl.setAttribute("aria-expanded", "false"); }

  anchorEl.addEventListener("click", () => (isOpen() ? close() : open()));
  const outside = (e) => {
    if (isOpen() && !pop.contains(e.target) && !anchorEl.contains(e.target)) close();
  };
  document.addEventListener("pointerdown", outside, true);

  return {
    setStyle(s) { style = { ...s }; if (isOpen()) paint(); },
    isOpen,
    close,
    destroy() { document.removeEventListener("pointerdown", outside, true); pop.remove(); },
  };
}
