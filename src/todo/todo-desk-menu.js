/**
 * The To-do list's desk menu — "Unassigned", a rule, then the desks — as
 * it drops from a desk button. Two buttons use it: the composer's desk
 * line (todo-composer.js), which says where a new to-do goes, and the
 * desk button at the foot of an open to-do (todo-item-html.js), which
 * moves the to-do to another desk (todo-list.js).
 *
 * `wireDeskMenu` takes the button and an empty element positioned under
 * it (the caller's markup places it; todo.css `.todo-desk-menu`), and
 * fills, opens and closes it. ↑ / ↓ step through the rows, Enter or a
 * click picks one, Escape closes it (and is not let through to the list,
 * whose Escape would close the panel), a press outside closes it.
 */
import { escHtml, typeIcons } from "../sidebar/files-panel-shared.js";
import { UNASSIGNED, UNASSIGNED_SVG } from "./todo-item-html.js";

export { CHEVRON } from "./todo-item-html.js";

/** The desks a to-do can go to, in the user's order. */
export function deskChoices(state) {
  const onTree = new Set((state.fileTree || []).filter((n) => n.type === "desk").map((n) => n.id));
  return (state.settings?.desks || []).filter((d) => onTree.has(d.id))
    .map((d) => ({ deskId: d.id, name: d.name || "Untitled desk" }));
}

/**
 * @param {object} state
 * @param {object} o
 * @param {HTMLElement} o.button  The desk button.
 * @param {HTMLElement} o.menu    The (hidden) menu element under it.
 * @param {() => (string|null)} o.current  The desk now chosen (null: Unassigned).
 * @param {(deskId: string|null) => void} o.onPick
 * @param {(how: "escape"|"outside"|"tab") => void} [o.onDismiss]  Closed without a pick.
 * @returns {{ open(): void, close(): void, toggle(): void, isOpen(): boolean }}
 */
export function wireDeskMenu(state, { button, menu, current, onPick, onDismiss = null }) {
  let rows = [];

  function open() {
    rows = [{ deskId: null, name: UNASSIGNED }, ...deskChoices(state)];
    const now = current() || null;
    menu.innerHTML = rows.map((d, i) => `<button type="button" class="todo-search-row${d.deskId === now ? " picked" : ""}${d.deskId ? "" : " is-unassigned"}" data-i="${i}" role="option" aria-selected="${d.deskId === now}">
        ${d.deskId ? typeIcons.desk : UNASSIGNED_SVG}<span class="todo-search-name">${escHtml(d.name)}</span>
      </button>${i === 0 && rows.length > 1 ? `<div class="todo-desk-menu-sep" role="separator"></div>` : ""}`).join("");
    menu.hidden = false;
    menu.classList.remove("above", "end");
    // Below the button, unless the list's scroller would cut it off there
    // and there is more room above; from its left edge, unless that runs
    // past the list's right edge.
    const scroller = button.closest(".todo-scroll");
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      const r = menu.getBoundingClientRect();
      const b = button.getBoundingClientRect();
      if (r.bottom > box.bottom && b.top - box.top > box.bottom - b.bottom) menu.classList.add("above");
      if (r.right > box.right) menu.classList.add("end");
    }
    button.setAttribute("aria-expanded", "true");
    (menu.querySelector(".picked") || menu.querySelector("button"))?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", onOutside, true);
  }

  function close() {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutside, true);
  }

  function onOutside(e) {
    if (menu.contains(e.target) || button.contains(e.target)) return;
    close();
    onDismiss?.("outside");
  }

  function pick(i) {
    const d = rows[i];
    if (!d) return;
    close();
    onPick(d.deskId);
  }

  menu.addEventListener("click", (e) => {
    const b = e.target instanceof Element ? e.target.closest(".todo-search-row") : null;
    if (b) pick(Number(b.dataset.i));
  });
  menu.addEventListener("keydown", (e) => {
    const btns = [...menu.querySelectorAll(".todo-search-row")];
    const i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      btns[Math.max(0, Math.min(btns.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      onDismiss?.("escape");
    } else if (e.key === "Tab") {
      close();
      onDismiss?.("tab");
    }
  });

  return {
    open,
    close,
    toggle() { if (menu.hidden) open(); else { close(); onDismiss?.("outside"); } },
    isOpen: () => !menu.hidden,
  };
}
