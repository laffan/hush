/**
 * Book view's tray, on the right edge: a search over the book and its
 * supporting material (the project's notes, notebooks, stacks and PDFs —
 * the Project Overview's), then split in two: the book's table of
 * contents above (book-contents.js; a click turns to a document), the
 * supporting material below.
 *
 * Closed, it is only an arrow, the files panel's own; open, a drawer
 * like a notebook's shelf, starting below the header so the style and
 * close buttons stay in reach, and never moving the pages. The arrow,
 * the right-sidebar shortcut and Escape open and close it; so does a
 * press anywhere outside it.
 *
 * Typing in the search swaps the list for results: passages of the book
 * (a click turns to the passage, selected) and the supporting material
 * that matches. A click or tap on an item opens it in a floating pane
 * that belongs to the book (context `bk:<projectId>`), so it is there
 * whenever the book is, can be docked to an edge, and goes away when the
 * book does.
 */
import { escHtml } from "../sidebar/files-panel-shared.js";
import { getIcon } from "../sidebar/files-panel-rows.js";
import { inboxPreviewFor } from "../sidebar/inbox-preview.js";
import { chevronSvg } from "../ui/chevron.js";
import { bookMaterials } from "./book-model.js";
import { parseQuery, snippetHtml, createMaterialSearch } from "./book-search.js";
import { renderContents } from "./book-contents.js";

const DEBOUNCE_MS = 140;
const SEARCH_GLYPH = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>`;

/**
 * `hooks`: `onOpen(node)` — open an item in a pane; `searchBook(terms)` —
 * the book's hits (book-reader.js `search`); `onReveal(fileId, from, to)`
 * — turn to one; `onGo(fileId)` — turn to a document's start (the
 * contents).
 */
export function createSupporting(hostEl, appState, hooks = {}) {
  const panel = document.createElement("aside");
  panel.className = "bk-support";
  panel.innerHTML = `<button type="button" class="bk-support-grip" aria-label="Search and supporting material" aria-expanded="false">${chevronSvg("left")}</button>
    <div class="bk-support-body">
      <label class="bk-support-search">${SEARCH_GLYPH}<input type="search" placeholder="Search" aria-label="Search the book and its material" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" /></label>
      <div class="bk-support-results" hidden></div>
      <div class="bk-support-split">
        <div class="bk-support-section">Contents</div>
        <nav class="bk-support-toc" aria-label="Contents"></nav>
        <div class="bk-support-section">Supporting material</div>
        <div class="bk-support-list"></div>
      </div>
    </div>`;
  hostEl.append(panel);
  const grip = panel.querySelector(".bk-support-grip");
  const input = panel.querySelector(".bk-support-search input");
  const results = panel.querySelector(".bk-support-results");
  const list = panel.querySelector(".bk-support-list");
  const split = panel.querySelector(".bk-support-split");
  const toc = panel.querySelector(".bk-support-toc");
  const materials = createMaterialSearch(appState);
  let project = null;
  let timer = 0;
  let token = 0;
  let closedAt = -Infinity;

  const isOpen = () => panel.classList.contains("open");
  function setOpen(on) {
    if (on === isOpen()) return;
    panel.classList.toggle("open", on);
    grip.setAttribute("aria-expanded", String(on));
    grip.innerHTML = chevronSvg(on ? "right" : "left");
    if (!on) {
      closedAt = performance.now();
      if (panel.contains(document.activeElement)) document.activeElement.blur();
    }
    hooks.onToggle?.(on);
  }
  grip.addEventListener("click", () => setOpen(!isOpen()));

  // A press outside closes it. Capture, so it is seen before the press
  // does whatever it does there (it still does it).
  const outside = (e) => {
    if (isOpen() && !panel.contains(e.target)) setOpen(false);
  };
  document.addEventListener("pointerdown", outside, true);

  function itemRow(node, hit) {
    const row = document.createElement("div");
    row.className = "bk-support-item";
    row.tabIndex = 0;
    row.dataset.fileId = node.fileId;
    row.innerHTML = `<div class="bk-support-name">${getIcon(node, appState)}<span>${escHtml(node.name || "Untitled")}</span></div>`;
    if (hit) {
      const s = document.createElement("div");
      s.className = "bk-support-snippet";
      s.innerHTML = snippetHtml(hit.snippet, escHtml);
      row.appendChild(s);
    } else if (hit === undefined) {
      try {
        const pv = inboxPreviewFor(appState, node);
        if (pv) { pv.classList.add("bk-support-preview"); row.appendChild(pv); }
      } catch { /* no preview */ }
    }
    const open = () => hooks.onOpen?.(node);
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); open(); } });
    return row;
  }

  function render(p) {
    project = p;
    renderContents(toc, project, (fileId) => { setOpen(false); hooks.onGo?.(fileId); });
    const items = project ? bookMaterials(project) : [];
    list.innerHTML = "";
    if (!items.length) list.innerHTML = `<div class="bk-support-note">No supporting material</div>`;
    for (const node of items) list.appendChild(itemRow(node, undefined));
    if (input.value.trim()) void run();
  }

  async function run() {
    const terms = parseQuery(input.value.trim());
    const my = ++token;
    if (!terms.length) {
      results.hidden = true;
      split.hidden = false;
      return;
    }
    const book = hooks.searchBook?.(terms) || [];
    const found = await materials.search(project ? bookMaterials(project) : [], terms);
    if (my !== token) return;
    results.innerHTML = "";
    if (book.length) {
      results.insertAdjacentHTML("beforeend", `<div class="bk-support-section">In the book</div>`);
      for (const doc of book) {
        for (const h of doc.hits) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "bk-support-hit";
          b.innerHTML = `<span class="bk-support-snippet">${snippetHtml(h.snippet, escHtml)}</span><span class="bk-support-where">${escHtml(doc.name || "Untitled")}</span>`;
          b.addEventListener("click", () => {
            setOpen(false);
            hooks.onReveal?.(doc.fileId, h.from, h.to);
          });
          results.appendChild(b);
        }
        if (doc.total > doc.hits.length) {
          results.insertAdjacentHTML("beforeend", `<div class="bk-support-more">${doc.total - doc.hits.length} more in ${escHtml(doc.name || "Untitled")}</div>`);
        }
      }
    }
    if (found.length) {
      results.insertAdjacentHTML("beforeend", `<div class="bk-support-section">Supporting material</div>`);
      for (const { node, hit } of found) results.appendChild(itemRow(node, hit));
    }
    if (!book.length && !found.length) results.innerHTML = `<div class="bk-support-note">No matches</div>`;
    results.hidden = false;
    split.hidden = true;
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), DEBOUNCE_MS);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && input.value) {
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      void run();
    } else if (e.key === "Enter") {
      e.preventDefault();
      results.querySelector(".bk-support-hit, .bk-support-item")?.click();
    }
  });

  return {
    render,
    isOpen,
    setOpen,
    /** Whether a press outside closed it just now — that press shouldn't
     *  also turn the page. */
    justClosed: () => performance.now() - closedAt < 500,
    destroy() {
      token++;
      clearTimeout(timer);
      document.removeEventListener("pointerdown", outside, true);
      panel.remove();
    },
  };
}
