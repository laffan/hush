/**
 * Book view's supporting sidebar — the project's notes, notebooks,
 * stacks and PDFs (the Project Overview's supporting material) — as a
 * drawer on the right edge, like a notebook's shelf: a grip that is
 * always there, and a panel that widens out of it over the book. It
 * starts below the header, so the style and close buttons stay in reach,
 * and never moves the pages. The right-sidebar shortcut toggles it.
 *
 * A click or tap on an item opens it in a floating pane that belongs to
 * the book (context `bk:<projectId>`), so it is there whenever the book
 * is, can be docked to an edge, and goes away when the book does.
 */
import { escHtml } from "../sidebar/files-panel-shared.js";
import { getIcon } from "../sidebar/files-panel-rows.js";
import { inboxPreviewFor } from "../sidebar/inbox-preview.js";
import { bookMaterials } from "./book-model.js";

export function createSupporting(hostEl, appState, hooks = {}) {
  const panel = document.createElement("aside");
  panel.className = "bk-support";
  panel.innerHTML = `<button type="button" class="bk-support-grip" aria-label="Supporting material" aria-expanded="false"><span aria-hidden="true">\u2039</span></button><div class="bk-support-body"><header class="bk-support-head">Supporting material</header><div class="bk-support-list"></div></div>`;
  hostEl.append(panel);
  const grip = panel.querySelector(".bk-support-grip");
  const list = panel.querySelector(".bk-support-list");
  let project = null;

  const isOpen = () => panel.classList.contains("open");
  function setOpen(on) {
    if (on && panel.classList.contains("empty")) on = false;
    panel.classList.toggle("open", on);
    grip.setAttribute("aria-expanded", String(on));
    grip.firstElementChild.textContent = on ? "\u203a" : "\u2039";
    hooks.onToggle?.(on);
  }
  grip.addEventListener("click", () => setOpen(!isOpen()));

  function render(p) {
    project = p;
    const items = project ? bookMaterials(project) : [];
    panel.classList.toggle("empty", !items.length);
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
      row.addEventListener("click", open);
      row.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); open(); } });
      list.appendChild(row);
    }
  }

  return {
    render,
    isOpen,
    setOpen,
    destroy() { panel.remove(); },
  };
}
