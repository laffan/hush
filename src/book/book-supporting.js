/**
 * Book view's supporting sidebar — the project's notes, notebooks,
 * stacks and PDFs (the Project Overview's supporting material), down the
 * right edge as the files panel shows them in its expanded view: icon,
 * name, and a preview. It slides over the book from a tab on the edge
 * and never moves the pages.
 *
 * A double-click on an item — a tap, with a finger or pencil — opens it
 * in a floating pane that belongs to the book (context `bk:<projectId>`),
 * so it is there whenever the book is, can be docked to an edge, and
 * goes away when the book does.
 */
import { escHtml } from "../sidebar/files-panel-shared.js";
import { getIcon } from "../sidebar/files-panel-rows.js";
import { inboxPreviewFor } from "../sidebar/inbox-preview.js";
import { bookMaterials } from "./book-model.js";

export function createSupporting(hostEl, appState, hooks = {}) {
  const tab = document.createElement("button");
  tab.type = "button";
  tab.className = "bk-support-tab";
  tab.setAttribute("aria-label", "Supporting material");
  tab.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const panel = document.createElement("aside");
  panel.className = "bk-support";
  panel.innerHTML = `<header class="bk-support-head"><span>Supporting material</span><button type="button" class="bk-support-close" aria-label="Close">×</button></header><div class="bk-support-list"></div>`;
  hostEl.append(tab, panel);
  const list = panel.querySelector(".bk-support-list");
  let project = null;

  const isOpen = () => panel.classList.contains("open");
  function setOpen(on) {
    panel.classList.toggle("open", on);
    tab.classList.toggle("is-open", on);
    hooks.onToggle?.(on);
  }
  tab.addEventListener("click", () => setOpen(!isOpen()));
  panel.querySelector(".bk-support-close").addEventListener("click", () => setOpen(false));

  function render(p) {
    project = p;
    const items = project ? bookMaterials(project) : [];
    tab.classList.toggle("hidden", !items.length);
    if (!items.length && isOpen()) setOpen(false);
    list.innerHTML = "";
    for (const node of items) {
      const row = document.createElement("div");
      row.className = "bk-support-item";
      row.tabIndex = 0;
      row.dataset.fileId = node.fileId;
      row.innerHTML = `<div class="bk-support-name">${getIcon(node, appState)}<span>${escHtml(node.name || "Untitled")}</span></div>`;
      try {
        const pv = inboxPreviewFor(appState, node);
        if (pv) { pv.classList.add("bk-support-preview"); row.appendChild(pv); }
      } catch { /* no preview */ }
      const open = () => hooks.onOpen?.(node);
      row.addEventListener("dblclick", open);
      // A tap is a finger's double-click: one is enough to open.
      row.addEventListener("pointerup", (e) => {
        if (e.pointerType === "touch" || e.pointerType === "pen") { e.preventDefault(); open(); }
      });
      row.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); open(); } });
      list.appendChild(row);
    }
  }

  return {
    render,
    isOpen,
    setOpen,
    destroy() { tab.remove(); panel.remove(); },
  };
}
