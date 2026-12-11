/**
 * Desk switcher — sidebar header that surfaces the active desk's name
 * with a dropdown of every desk plus an "Add desk" entry. Hidden when
 * the user only has one desk (the structural default) so single-desk
 * sessions don't carry an empty-looking switcher.
 *
 * The header is mounted above the create-buttons row in the files
 * panel. Clicking the header toggles a popover with one row per desk
 * (active marker, click to switch) and an "Add desk" row that creates
 * a new "Untitled desk" and immediately puts its row into rename mode.
 *
 * The component listens for `desks-changed` and `active-desk-changed`
 * to refresh in place; outside clicks dismiss the popover.
 */

import { escHtml, DRAG_HANDLE_SVG, deskRatchetGlyph, deskRatchetBadge } from "./files-panel-shared.js";
import { isDesktopTauri } from "../command-palette-helpers.js";
import { chevronSvg } from "../ui/chevron.js";
import { customIconSvg, deskIconName, deskShowsName } from "../ui/custom-icons.js";
import { deskLayout, commitDeskLayout, addDeskSection, renameDeskSection, deleteDeskSection } from "../state/desk-sections.js";
import { createDragGhost, createDropLine } from "./desk-drag-ghost.js";

let _state = null;
let _container = null;
let _refreshHandlers = null;
let _outsideClickHandler = null;

const CHEVRON = chevronSvg("down");
const PLUS = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const GRID = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="4" width="6.5" height="6.5" rx="1.25"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.25"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.25"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.25"/></svg>`;
const CHECK = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
const PENCIL = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
// A heading bar (two short rules beside a long one) for Add section.
const SECTION = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="14" y2="12"/><line x1="4" y1="17" x2="14" y2="17"/></svg>`;
const TRASH = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;
// Archive box, not a trash can — a desk is put away here, not destroyed.
const ARCHIVE_BOX = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="4" rx="1"/><path d="M4 8v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>`;

export function mountDeskSwitcher(parent, state) {
  unmountDeskSwitcher();
  _state = state;
  _container = document.createElement("div");
  _container.className = "desk-switcher";
  parent.insertBefore(_container, parent.firstChild);
  render();
  attachListeners();
}

export function unmountDeskSwitcher() {
  detachListeners();
  if (_container?.parentNode) _container.parentNode.removeChild(_container);
  _container = null;
  _state = null;
}

function attachListeners() {
  if (!_state) return;
  const onDesks = () => render();
  const onActive = () => render();
  // The "show all desks" toggle lives in settings; re-render so the
  // switcher hides itself when that view takes over (the desk list in
  // the panel becomes the switcher there).
  const onSettings = () => render();
  _state.on("desks-changed", onDesks);
  _state.on("active-desk-changed", onActive);
  _state.on("settings-changed", onSettings);
  _state.on("desk-roots-changed", onDesks);
  _refreshHandlers = { onDesks, onActive, onSettings };
}

function detachListeners() {
  if (!_state || !_refreshHandlers) { _refreshHandlers = null; return; }
  _state.off("desks-changed", _refreshHandlers.onDesks);
  _state.off("active-desk-changed", _refreshHandlers.onActive);
  _state.off("settings-changed", _refreshHandlers.onSettings);
  _state.off("desk-roots-changed", _refreshHandlers.onDesks);
  _refreshHandlers = null;
  closePopover();
}

function render() {
  if (!_container || !_state) return;
  const desks = _state.settings?.desks || [];
  const active = desks.find((d) => d.id === _state.settings.activeDeskId);
  // A desk with a custom icon shows the icon in the corner in place of
  // its name (sidebar/change-icon.js) — and shows it even as the only
  // desk, since there the icon is the one place the choice is visible.
  const iconName = active ? deskIconName(_state, active.id) : null;
  // Hidden when there's nothing to switch (single desk, no icon) or when
  // the all-desks panel view is active (the desk rows there replace it).
  if ((desks.length < 2 && !iconName) || _state.settings?.deskDisplayMode === "all") {
    _container.style.display = "none";
    _container.innerHTML = "";
    return;
  }
  _container.style.display = "";
  const label = active?.name || "Desk";
  // Update the header in place rather than nuking _container.innerHTML
  // — that would destroy any open popover (and the rename input inside
  // it). A sync apply firing desks-changed while the user is renaming
  // a desk would otherwise close the popover before they could press
  // Enter, losing the typed value.
  let header = _container.querySelector(".desk-switcher-header");
  if (!header) {
    header = document.createElement("button");
    header.className = "desk-switcher-header";
    header.type = "button";
    header.innerHTML = `<span class="desk-switcher-title"><span class="desk-switcher-icon"></span><span class="desk-switcher-name"></span><span class="desk-switcher-ratchet"></span></span><span class="desk-switcher-caret">${CHEVRON}</span>`;
    header.addEventListener("click", togglePopover);
    _container.insertBefore(header, _container.firstChild);
  }
  const nameSpan = header.querySelector(".desk-switcher-name");
  if (nameSpan && nameSpan.textContent !== label) nameSpan.textContent = label;
  const iconSpan = header.querySelector(".desk-switcher-icon");
  // With an icon, the Ratchet mark sits on it (a disc over its corner)
  // rather than after the name.
  const badge = iconName && active ? deskRatchetBadge(_state, active.id) : "";
  const iconKey = `${iconName || ""}|${badge ? "r" : ""}`;
  if (iconSpan && iconSpan.dataset.icon !== iconKey) {
    iconSpan.dataset.icon = iconKey;
    iconSpan.innerHTML = iconName ? customIconSvg(iconName) + badge : "";
  }
  header.classList.toggle("has-icon", !!iconName);
  // An icon replaces the name unless the desk asks for both ("View Desk
  // Name" in the palette). With the name gone it rides the button as
  // its tooltip and accessible name instead.
  const hideName = !!iconName && !deskShowsName(_state, active.id);
  header.classList.toggle("name-hidden", hideName);
  if (hideName) {
    header.dataset.tooltip = label;
    header.setAttribute("aria-label", label);
  } else {
    delete header.dataset.tooltip;
    header.removeAttribute("aria-label");
  }
  // Ratchet badge for the desk the header is showing — the mode is
  // persistent, so the closed switcher has to carry it too.
  const ratchetSpan = header.querySelector(".desk-switcher-ratchet");
  const ratchetMark = active && !iconName ? deskRatchetGlyph(_state, active.id) : "";
  if (ratchetSpan && ratchetSpan.innerHTML !== ratchetMark) ratchetSpan.innerHTML = ratchetMark;
  // Refresh the popover body too, but only when one is open AND no
  // rename input is active. The active-rename case is left alone so
  // typing isn't interrupted; the user's commit (Enter / blur / Esc)
  // closes the popover normally and the next open will pick up the
  // new desk list.
  const popover = _container.querySelector(".desk-switcher-popover");
  if (popover && !popover.querySelector(".desk-switcher-rename-input")) {
    const fresh = buildPopoverBody(_state);
    popover.innerHTML = "";
    popover.appendChild(fresh);
  }
}

function togglePopover(e) {
  e?.stopPropagation();
  const open = _container.querySelector(".desk-switcher-popover");
  if (open) { closePopover(); return; }
  openPopover();
}

function openPopover() {
  if (!_container || !_state) return;
  closePopover();
  const popover = document.createElement("div");
  popover.className = "desk-switcher-popover";
  popover.appendChild(buildPopoverBody(_state));
  _container.appendChild(popover);
  placePopover(popover);

  popover.addEventListener("click", (ev) => onPopoverClick(ev, popover));
  attachReorder(popover);

  // Capture-phase outside-click closes the popover. We attach on the
  // next tick so the click that opened it doesn't immediately close.
  setTimeout(() => {
    _outsideClickHandler = (e) => {
      if (!_container?.contains(e.target)) closePopover();
    };
    document.addEventListener("click", _outsideClickHandler, true);
  }, 0);
}

/** The popover is as wide as its longest desk name needs, not as wide as
 *  the sidebar, so it can't sit in the sidebar's flow: `#panel-overlay`
 *  clips its overflow. It is `position: fixed` (nothing between it and
 *  the viewport makes a containing block) and placed from the header,
 *  where the old absolute box sat: under the switcher, 8 px in, at least
 *  as wide as the switcher, and never past the window's right edge. */
function placePopover(popover) {
  const r = _container.getBoundingClientRect();
  const left = r.left + 8;
  popover.style.top = `${r.bottom}px`;
  popover.style.left = `${left}px`;
  popover.style.minWidth = `${Math.max(0, r.width - 16)}px`;
  popover.style.maxWidth = `${Math.max(160, window.innerWidth - left - 12)}px`;
}

function buildPopoverBody(state) {
  const desks = state.settings.desks || [];
  const activeId = state.settings.activeDeskId;
  // The last desk stays: the tree must always carry at least one.
  const canArchive = desks.length > 1;
  const wrap = document.createElement("div");
  wrap.className = "desk-switcher-popover-body";
  const roots = _state?.deskRoots || {};
  // Desks with a custom icon wear it before their name. Once any desk
  // has one, every row keeps the slot, so the names stay in a column.
  const iconSlots = desks.some((d) => deskIconName(state, d.id));
  wrap.classList.toggle("has-icons", iconSlots);
  // Same rule for the local-desk pin: once any desk is local, every row
  // keeps its slot.
  const pinSlots = desks.some((d) => !!roots[d.id]);
  // Sections sit between the desks as full-width heading bars. Under
  // Add desk: Add section, then the Desk Dashboard (two desks or more).
  wrap.innerHTML = deskLayout(state, desks).map((it) => (it.kind === "section"
    ? sectionRowHtml(it.section)
    : deskRowHtml(it.desk, activeId, canArchive, !!roots[it.desk.id], iconSlots, pinSlots))).join("")
    + addRowHtml(iconSlots, pinSlots)
    + addSectionRowHtml(iconSlots, pinSlots)
    + (desks.length > 1 ? dashboardRowHtml(iconSlots, pinSlots) : "");
  return wrap;
}

/** A map pin — a circle drawn down to a point at the bottom — in outline. */
const LOCAL_PIN_PATH = `<path d="M8 14.75C8 14.75 3.75 10.4 3.75 6.75a4.25 4.25 0 0 1 8.5 0c0 3.65-4.25 8-4.25 8Z" />`;

function deskRowHtml(d, activeId, canArchive, isLocal = false, iconSlot = false, pinSlot = false) {
  const isActive = d.id === activeId;
  const mark = isActive ? CHECK : "";
  // Desks in Ratchet mode wear the ratchet glyph after their name — or,
  // with an icon, on it.
  const rowIcon = iconSlot ? deskIconName(_state, d.id) : null;
  const ratchetGlyph = rowIcon ? "" : deskRatchetGlyph(_state, d.id);
  // Local desks (operating from a user-picked folder) wear a small
  // outlined map pin before the name. Only here: the dropdown is the one
  // place a desk's kind is shown.
  const localGlyph = isLocal
    ? `<svg viewBox="0 0 16 16" class="desk-switcher-local-glyph" data-tooltip="Local desk" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">${LOCAL_PIN_PATH}</svg>`
    : "";
  const pinHtml = pinSlot ? `<span class="desk-switcher-row-pin">${localGlyph}</span>` : "";
  // A local desk is named by its folder, so renaming one renames the
  // folder too — which is something iOS won't let Hush do from in here
  // (it grants a scope for the folder, not for its parent). The pencil
  // is dropped there rather than shown about to fail; Move Local Folder
  // is the way to put the desk somewhere with the right name.
  const pencilBtn = (isLocal && !isDesktopTauri())
    ? ""
    : `<button class="desk-switcher-action" type="button" data-action="rename" data-tooltip="${isLocal ? "Rename (renames the folder too)" : "Rename"}">${PENCIL}</button>`;
  const archiveBtn = canArchive
    ? `<button class="desk-switcher-action" type="button" data-action="archive" data-tooltip="Archive">${ARCHIVE_BOX}</button>`
    : "";
  const handle = `<span class="desk-switcher-drag-handle" data-action="drag" data-tooltip="Drag to reorder">${DRAG_HANDLE_SVG}</span>`;
  return `<div class="desk-switcher-row${isActive ? " active" : ""}" data-desk-id="${d.id}">
    <button class="desk-switcher-row-pick" type="button" data-action="pick">
      <span class="desk-switcher-row-mark">${mark}</span>
      ${pinHtml}${iconSlot ? `<span class="desk-switcher-row-icon">${customIconSvg(rowIcon)}${rowIcon ? deskRatchetBadge(_state, d.id) : ""}</span>` : ""}<span class="desk-switcher-row-name">${escHtml(d.name || "Untitled desk")}</span>${ratchetGlyph}
    </button>
    <span class="desk-switcher-row-actions">${pencilBtn}${archiveBtn}${handle}</span>
  </div>`;
}

function addRowHtml(iconSlot = false, pinSlot = false) {
  return `<button class="desk-switcher-row desk-switcher-add" type="button" data-action="add">
    <span class="desk-switcher-row-mark">${PLUS}</span>
    ${pinSlot ? `<span class="desk-switcher-row-pin"></span>` : ""}${iconSlot ? `<span class="desk-switcher-row-icon"></span>` : ""}<span class="desk-switcher-row-name">Add desk</span>
  </button>`;
}

/** A section heading: a full-width label bar with rename, delete and a
 *  drag handle on hover (state/desk-sections.js). */
function sectionRowHtml(section) {
  return `<div class="desk-switcher-row desk-switcher-section" data-section-id="${escHtml(section.id)}">
    <span class="desk-switcher-row-name desk-switcher-section-name">${escHtml(section.name || "Section")}</span>
    <span class="desk-switcher-row-actions">
      <button class="desk-switcher-action" type="button" data-action="rename-section" data-tooltip="Rename">${PENCIL}</button>
      <button class="desk-switcher-action" type="button" data-action="delete-section" data-tooltip="Delete section">${TRASH}</button>
      <span class="desk-switcher-drag-handle" data-action="drag" data-tooltip="Drag to reorder">${DRAG_HANDLE_SVG}</span>
    </span>
  </div>`;
}

function addSectionRowHtml(iconSlot = false, pinSlot = false) {
  return `<button class="desk-switcher-row desk-switcher-add desk-switcher-add-section" type="button" data-action="add-section">
    <span class="desk-switcher-row-mark">${SECTION}</span>
    ${pinSlot ? `<span class="desk-switcher-row-pin"></span>` : ""}${iconSlot ? `<span class="desk-switcher-row-icon"></span>` : ""}<span class="desk-switcher-row-name">Add section</span>
  </button>`;
}

function dashboardRowHtml(iconSlot = false, pinSlot = false) {
  return `<button class="desk-switcher-row desk-switcher-add desk-switcher-dashboard" type="button" data-action="dashboard">
    <span class="desk-switcher-row-mark">${GRID}</span>
    ${pinSlot ? `<span class="desk-switcher-row-pin"></span>` : ""}${iconSlot ? `<span class="desk-switcher-row-icon"></span>` : ""}<span class="desk-switcher-row-name">Dashboard</span>
  </button>`;
}

async function onPopoverClick(ev, popover) {
  // While a rename input is open, route everything to it. The input
  // lives inside the row's `<button data-action="pick">`, and browsers
  // synthesize a click on that button when Space is pressed on a child
  // input — without this guard the synthesized click bubbles here and
  // closes the popover mid-rename.
  if (popover.querySelector(".desk-switcher-rename-input")) {
    ev.stopPropagation();
    return;
  }
  const actionEl = ev.target.closest("[data-action]");
  if (!actionEl) return;
  ev.stopPropagation();
  const action = actionEl.dataset.action;
  if (action === "add") {
    // The Internal / Local fork owns creation now (see new-desk-flow.js).
    // The popover has to close first — the flow's modal takes over the
    // screen. A created desk is already named (and switched to), so the
    // popover stays shut; it used to reopen on the new row in rename
    // mode, asking for the name the prompt had just been given.
    closePopover();
    const { startNewDeskFlow } = await import("./new-desk-flow.js");
    const newId = await startNewDeskFlow(_state);
    // Backed out — put the popover back where it was.
    if (!newId) setTimeout(() => openPopover(), 0);
    return;
  }
  if (action === "dashboard") {
    closePopover();
    (await import("./desk-dashboard.js")).openDeskDashboard(_state);
    return;
  }
  if (action === "add-section") {
    // A new heading lands at the end of the list, already being named.
    const id = await addDeskSection(_state);
    beginInlineRename(`.desk-switcher-section[data-section-id="${id}"]`,
      (name) => renameDeskSection(_state, id, name));
    return;
  }
  const sectionId = actionEl.closest(".desk-switcher-section")?.dataset.sectionId;
  if (sectionId) {
    if (action === "rename-section") {
      beginInlineRename(`.desk-switcher-section[data-section-id="${sectionId}"]`,
        (name) => renameDeskSection(_state, sectionId, name));
    } else if (action === "delete-section") {
      await deleteDeskSection(_state, sectionId);
    }
    return;
  }
  const row = actionEl.closest(".desk-switcher-row");
  const deskId = row?.dataset.deskId;
  if (!deskId) return;
  if (action === "pick") {
    await _state.setActiveDesk(deskId);
    closePopover();
  } else if (action === "rename") {
    beginInlineRename(`.desk-switcher-row[data-desk-id="${deskId}"]`,
      (name) => _state.renameDesk(deskId, name));
  } else if (action === "archive") {
    closePopover();
    import("./desk-archive.js").then((m) => m.confirmArchiveDesk(_state, deskId));
  }
}

/** Wire pointer-drag reordering off the per-row drag handles — desks
 *  and section headings alike. The rows stay put during the drag: a
 *  ghost of what is moving rides the cursor and a line marks where it
 *  will land (desk-drag-ghost.js, the file sidebar's look). The drop
 *  moves the rows and commits the new order through `commitDeskLayout`
 *  (desk order plus each heading's place; its desks-changed rebuilds the
 *  popover body in the committed order). Escape cancels. */
function attachReorder(popover) {
  popover.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".desk-switcher-drag-handle");
    if (!handle) return;
    const row = handle.closest(".desk-switcher-row[data-desk-id], .desk-switcher-section");
    if (!row) return;
    // While a rename input is open we leave reordering alone.
    if (popover.querySelector(".desk-switcher-rename-input")) return;
    e.preventDefault();
    e.stopPropagation();
    startRowDrag(popover, row, e);
  });
}

/** A section heading drags its desks with it: the heading plus every
 *  desk row after it up to the next heading. A desk drags alone. */
function dragGroup(rows, row) {
  if (!row.dataset.sectionId) return [row];
  const group = [row];
  for (let i = rows.indexOf(row) + 1; i < rows.length && !rows[i].dataset.sectionId; i++) group.push(rows[i]);
  return group;
}

function startRowDrag(popover, row, e) {
  const body = row.parentElement;
  if (!body) return;
  const dataRows = () => [...body.querySelectorAll(".desk-switcher-row[data-desk-id], .desk-switcher-section")];
  const rows = dataRows();
  const group = dragGroup(rows, row);
  const isSection = !!row.dataset.sectionId;
  group.forEach((r) => r.classList.add("dragging"));
  const name = row.querySelector(".desk-switcher-row-name")?.textContent?.trim() || "";
  const carried = group.length - 1;
  const ghost = createDragGhost(
    isSection && carried ? `${name} + ${carried} desk${carried === 1 ? "" : "s"}` : name,
    row.getBoundingClientRect().width, e,
  );
  const line = createDropLine();
  const others = rows.filter((r) => !group.includes(r));
  const afterGroup = rows[rows.indexOf(group[group.length - 1]) + 1] || null;
  // Where the drop lands: before this row, or null for the end. undefined
  // until the pointer has said; then the last answer stands in a gap.
  let target;
  const noop = (before) => before === group[0] || before === afterGroup;
  const showLine = () => {
    if (target === undefined || noop(target)) { line.hide(); return; }
    const box = body.getBoundingClientRect();
    const last = others[others.length - 1];
    const y = target ? target.getBoundingClientRect().top : (last ? last.getBoundingClientRect().bottom : box.top);
    line.show(box.left + 6, y, box.width - 12);
  };
  const onMove = (ev) => {
    ghost.move(ev);
    // A heading only lands at another heading (or the end): dropped among
    // another heading's desks, it would take the desks below the drop
    // point as its own.
    const hit = others.find((r) => {
      if (isSection && !r.dataset.sectionId) return false;
      const rect = r.getBoundingClientRect();
      return ev.clientY < rect.top + rect.height / 2;
    });
    if (hit) target = hit;
    else if (!isSection) target = null;
    else {
      // The end only once the pointer is past the last row, so a short
      // drag inside the last section doesn't throw the group down.
      const last = others[others.length - 1];
      if (!last || ev.clientY >= last.getBoundingClientRect().bottom) target = null;
    }
    showLine();
  };
  const finish = (commit) => {
    group.forEach((r) => r.classList.remove("dragging"));
    ghost.remove();
    line.remove();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    if (!commit || target === undefined || noop(target)) return;
    const addRow = body.querySelector(".desk-switcher-add");
    for (const r of group) {
      if (target) body.insertBefore(r, target);
      else if (addRow) body.insertBefore(r, addRow);
      else body.appendChild(r);
    }
    const items = dataRows().map((r) => (r.dataset.sectionId
      ? { kind: "section", id: r.dataset.sectionId }
      : { kind: "desk", id: r.dataset.deskId }));
    if (_state) void commitDeskLayout(_state, items);
  };
  const onUp = () => finish(true);
  const onCancel = () => finish(false);
  const onKey = (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}

/** Put a name field over the row `selector` finds; `rename(name)`
 *  commits a changed name (a desk's or a section's). */
function beginInlineRename(selector, rename) {
  if (!_container) return;
  const row = _container.querySelector(selector);
  if (!row) return;
  const nameEl = row.querySelector(".desk-switcher-row-name");
  const current = nameEl?.textContent || "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "desk-switcher-rename-input";
  input.value = current;
  // Hold the name's width so the popover — sized to its contents —
  // doesn't jump narrower when the input stands in for the name.
  input.style.width = `${Math.max(120, nameEl.getBoundingClientRect().width)}px`;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  // The input lives inside the row's `<button data-action="pick">`,
  // so a click that lands on it would otherwise bubble up to the
  // popover handler and be interpreted as "pick this desk" — closing
  // the popover before the user can press Enter. Stop click /
  // mousedown / keydown from bubbling so the row's pick / outside-click
  // chain doesn't fire while the user is editing.
  const stop = (ev) => ev.stopPropagation();
  input.addEventListener("click", stop);
  input.addEventListener("mousedown", stop);
  let committing = false;
  const commit = async (save) => {
    if (committing) return;
    committing = true;
    const next = input.value.trim();
    if (save && next && next !== current) {
      // A local desk's rename goes out to the filesystem, so it can
      // fail in ways the user has to hear about (a name already taken,
      // a folder the provider hasn't delivered) — not just a console line.
      try { await rename(next); }
      catch (e) {
        console.warn("rename failed:", e);
        window.alert(String(e?.message || e));
      }
    }
    // The desks-changed listener re-renders the header; reopen the
    // popover after a save so the user sees the result.
    closePopover();
    if (save) openPopover();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commit(true); }
    else if (e.key === "Escape") { e.preventDefault(); commit(false); }
  });
  input.addEventListener("blur", () => commit(true));
}

function closePopover() {
  if (!_container) return;
  const popover = _container.querySelector(".desk-switcher-popover");
  if (popover) popover.remove();
  if (_outsideClickHandler) {
    document.removeEventListener("click", _outsideClickHandler, true);
    _outsideClickHandler = null;
  }
}
