/**
 * To-do list — the markup: the rows, the desk groups, the top block,
 * the Completed section and the file section, as strings for
 * todo-list.js to put in place. Pure apart from reading the state;
 * todo-list.js does the wiring.
 *
 * A row is a to-do: a head line (its title, and its hover tools at the
 * right), and under it, the full width of the row, its note (a rendered
 * preview when closed, the editor's slot when open — todo-notes.js), its
 * sub-to-dos, a line of meta (its desk, its file, a sub-to-do count,
 * Start timer) and a foot (Create Document, the desk button, the colour
 * palette). All of
 * it is in the markup; CSS shows what each state wants — an open row
 * everything, a closed one its note in full and the meta, plus its
 * sub-to-dos while it is active — so opening and closing a row never
 * needs a render.
 */
import { escHtml, leafIcon, typeIcons, DRAG_HANDLE_SVG } from "../sidebar/files-panel-shared.js";
import { colorPaletteHtml, rowColorRgba } from "../sidebar/files-panel-row-menu.js";
import { readTodos, linkedNode, subsOf, isLiveDesk } from "./todo-store.js";
import { statusOf, rankOf, clickAction, statusIcon, statusLabel, parseDuration, todoTimerRunning } from "./todo-status.js";
import { notesPreviewHtml } from "./todo-notes.js";
import { DRAFT_ID } from "./todo-file-context.js";

export const SEARCH = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.25"/><path d="M10.25 10.25 13.5 13.5"/></svg>`;
export const PLUS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>`;
export const CROSS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>`;
const CHECKS = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5l1.3 1.3 2.2-2.4M2.5 10.5l1.3 1.3 2.2-2.4M8.5 4.5h5M8.5 10.5h5"/></svg>`;

/** "No desk": the to-dos that belong to none, wherever a desk is named
 *  or picked — the list's first group, the composer's desk menu, the
 *  magnifying glass. Its glyph is an empty, dotted ring. */
export const UNASSIGNED = "Unassigned";
export const UNASSIGNED_SVG = `<svg viewBox="0 0 24 24" class="tree-type-icon" aria-hidden="true"><circle cx="12" cy="12" r="7.5" stroke-dasharray="2.6 2.6"/></svg>`;

/** The desk buttons' drop-down mark (todo-desk-menu.js). */
export const CHEVRON = `<svg viewBox="0 0 16 16" class="todo-desk-chevron" aria-hidden="true"><path d="M5 6.5l3 3 3-3"/></svg>`;

const DRAFT_TIP = "Add a note or a sub-to-do to keep this to-do";

export function deskName(state, deskId) {
  if (!deskId) return UNASSIGNED;
  return (state.settings?.desks || []).find((d) => d.id === deskId)?.name
    || (state.fileTree || []).find((n) => n.type === "desk" && n.id === deskId)?.name
    || "Untitled desk";
}

/** The block at the top: the active to-do, then the primed ones, from
 *  every desk, in list order — each counted by its rank, so a to-do with
 *  a sub-to-do under way is here too. `skipId` is the file section's. */
export function nowItems(state, skipId = null) {
  const todos = readTodos(state).filter((t) => t.id !== skipId);
  return [...todos.filter((t) => rankOf(t) === "active"), ...todos.filter((t) => rankOf(t) === "primed")];
}

/** The groups to show, in order: Unassigned — the to-dos with no desk,
 *  and any whose desk is gone — then each desk with a to-do on it, the
 *  desk in front first and the rest in the user's desk order. A group
 *  with nothing in it isn't shown. Only to-dos not yet started: primed
 *  and active ones are in the top block, completed ones in the Completed
 *  section at the foot. */
export function groups(state, skipId = null) {
  const todos = readTodos(state).filter((t) => t.id !== skipId && rankOf(t) === "inactive");
  const active = state.settings?.activeDeskId;
  const desks = (state.settings?.desks || []).map((d) => d.id);
  const order = [...new Set([active, ...desks])].filter((id) => isLiveDesk(state, id));
  const known = new Set(order);
  const out = [];
  const unassigned = todos.filter((t) => !known.has(t.deskId));
  if (unassigned.length) out.push({ deskId: "", name: UNASSIGNED, items: unassigned });
  for (const deskId of order) {
    const items = todos.filter((t) => t.deskId === deskId);
    if (items.length) out.push({ deskId, name: deskName(state, deskId), items });
  }
  return out;
}

/** Draw a status onto its row — a to-do's or a sub-to-do's — and its
 *  toggle. */
export function paintStatus(row, status) {
  for (const s of ["inactive", "primed", "active", "complete"]) row.classList.toggle(`is-${s}`, s === status);
  row.classList.toggle("done", status === "complete");
  const btn = row.querySelector(":scope > .todo-status");
  if (!btn) return;
  btn.innerHTML = statusIcon(status);
  btn.classList.remove("previewing", "will-delete", "no-action");
  btn.dataset.tooltip = statusLabel(status);
  btn.setAttribute("aria-label", statusLabel(status));
}

/** Hovering a toggle shows what a click will do — the state it would
 *  move to, as ⌘ / ⇧ say (back) or don't (forward); the red trash can
 *  on a completed one; the icon dimmed where a click does nothing
 *  (back from inactive). */
export function previewStatus(btn, status, back) {
  const action = clickAction(status, back);
  btn.innerHTML = statusIcon(action || status);
  btn.classList.add("previewing");
  btn.classList.toggle("will-delete", action === "delete");
  btn.classList.toggle("no-action", !action);
  btn.dataset.tooltip = statusLabel(status, back);
  btn.setAttribute("aria-label", statusLabel(status, back));
}

/** An active item whose title ends in a length offers its timer. */
function timerHtml(state, item) {
  const length = statusOf(item) === "active" ? parseDuration(item.title) : null;
  if (!length) return "";
  const running = todoTimerRunning(state, item);
  return `<button type="button" class="todo-timer" data-act="start-timer"${running ? " disabled" : ""}>${running ? "Timer running" : "Start timer"}</button>`;
}

function toggleHtml(status, draft = false) {
  const tip = draft ? DRAFT_TIP : statusLabel(status);
  return `<button type="button" class="todo-status${draft ? " no-action" : ""}" data-act="cycle" data-tooltip="${tip}" aria-label="${tip}"${draft ? ' aria-disabled="true"' : ""}>${statusIcon(status)}</button>`;
}

/** One sub-to-do: a toggle, a title, Start timer when it asks for one,
 *  and an × on hover. */
export function subHtml(state, s) {
  const status = statusOf(s);
  const cls = ["todo-sub", `is-${status}`];
  if (status === "complete") cls.push("done");
  return `<li class="${cls.join(" ")}" data-sub-id="${escHtml(s.id)}">
    ${toggleHtml(status)}
    <textarea class="todo-sub-title" rows="1" placeholder="Sub-to-do" spellcheck="false" aria-label="Sub-to-do">${escHtml(s.title || "")}</textarea>
    ${timerHtml(state, s)}
    <button type="button" class="todo-sub-delete" data-act="sub-delete" data-tooltip="Delete" aria-label="Delete sub-to-do">${CROSS}</button>
  </li>`;
}

/**
 * A to-do's row.
 *
 * @param {object} [o]
 * @param {boolean} [o.open]      Open: the note's editor and every sub-to-do.
 * @param {boolean} [o.showDesk]  Away from its desk's heading (the top
 *   block, Completed): say which desk it belongs to (nothing for an
 *   unassigned one).
 * @param {boolean} [o.pinned]    The file section's: always open, its
 *   file named in the section's head rather than under the title.
 * @param {boolean} [o.draft]     The file section's draft (`DRAFT_ID`).
 */
export function itemHtml(state, t, { open = false, showDesk = false, pinned = false, draft = false } = {}) {
  const node = pinned || draft ? null : linkedNode(state, t);
  const notes = t.notes || "";
  const status = statusOf(t);
  const rank = rankOf(t);
  const subs = subsOf(t);
  const cls = ["todo-item", `is-${status}`];
  if (rank !== status) cls.push("is-lifted");
  // Active — itself, or through a sub-to-do: its sub-to-dos show even
  // while it is closed.
  if (rank === "active") cls.push("is-under-way");
  if (status === "complete") cls.push("done");
  if (open || pinned || draft) cls.push("open");
  if (notes) cls.push("has-notes");
  if (pinned || draft) cls.push("is-pinned");
  if (draft) cls.push("is-draft");
  const tint = draft ? null : rowColorRgba(t.color);
  const file = node
    ? `<span class="todo-file"><button type="button" class="todo-file-open" data-act="open-file" data-tooltip="Open">${leafIcon({ ...node, type: node.type })}<span class="todo-file-name">${escHtml(node.name)}</span></button><button type="button" class="todo-file-unlink" data-act="unlink" data-tooltip="Unlink" aria-label="Unlink file">${CROSS}</button></span>`
    : "";
  const desk = showDesk && isLiveDesk(state, t.deskId) ? `<span class="todo-desk-tag">${escHtml(deskName(state, t.deskId))}</span>` : "";
  const finished = subs.filter((s) => statusOf(s) === "complete").length;
  const count = subs.length
    ? `<span class="todo-sub-count" data-tooltip="Sub-to-dos done">${CHECKS}${finished}/${subs.length}</span>` : "";
  const timer = timerHtml(state, t);
  const meta = file || desk || count || timer ? `<span class="todo-meta">${desk}${file}${count}${timer}</span>` : "";
  const grip = rank === status && (status === "inactive" || status === "primed") && !pinned && !draft
    ? `<span class="todo-grip" data-act="drag" data-tooltip="Drag to reorder" aria-hidden="true">${DRAG_HANDLE_SVG}</span>` : "";
  const tools = draft ? "" : `<span class="todo-tools">
      <button type="button" data-act="search" data-tooltip="Find a desk or file" aria-label="Find a desk or file">${SEARCH}</button>
      ${grip}
      <button type="button" data-act="delete" data-tooltip="Delete" aria-label="Delete">${CROSS}</button>
    </span>`;
  // The foot, shown on the open row: Create Document while there is no
  // file, beside it the desk the to-do is on (a button that drops the
  // desk menu — todo-desk-menu.js — to move it), and the colour palette
  // (the files panel's, from its row menu). The file section's to-do has
  // no desk button: its desk is its file's.
  const createDoc = node || pinned || draft ? ""
    : `<button type="button" class="todo-create-doc" data-act="new-file" data-tooltip="A new document in the desk's Inbox, linked to this to-do">${typeIcons.document}<span>Create Document</span></button>`;
  const actions = createDoc + (pinned || draft ? "" : deskPickHtml(state, t));
  const foot = draft ? "" : `<div class="todo-foot">${actions ? `<div class="todo-foot-actions">${actions}</div>` : ""}${colorPaletteHtml(t.color || null)}</div>`;
  return `<li class="${cls.join(" ")}" data-id="${escHtml(draft ? DRAFT_ID : t.id)}"${tint ? ` style="--todo-tint: ${tint}"` : ""}>
    ${toggleHtml(status, draft)}
    <div class="todo-main">
      <div class="todo-head">
        <textarea class="todo-title" rows="1" placeholder="New To-Do" spellcheck="false" aria-label="To-do">${escHtml(t.title || "")}</textarea>
        ${tools}
      </div>
      <div class="todo-notes-preview">${notesPreviewHtml(notes)}</div>
      <div class="todo-notes-field"></div>
      <ul class="todo-checklist">${subs.map((s) => subHtml(state, s)).join("")}</ul>
      <button type="button" class="todo-sub-add" data-act="sub-add">${PLUS}<span>Sub-to-do</span></button>
      ${meta}
      ${foot}
    </div>
  </li>`;
}

/** The foot's desk button — the to-do's desk by name, or Unassigned —
 *  and the menu it drops, which todo-list.js wires on the first click. */
function deskPickHtml(state, t) {
  const live = isLiveDesk(state, t.deskId);
  const name = escHtml(deskName(state, live ? t.deskId : null));
  return `<span class="todo-desk-line">
      <button type="button" class="todo-desk-pick${live ? "" : " is-unassigned"}" data-act="desk" aria-haspopup="listbox" aria-expanded="false" data-tooltip="Move to another desk" aria-label="Desk: ${name}">${live ? typeIcons.desk : UNASSIGNED_SVG}<span class="todo-desk-pick-name">${name}</span>${CHEVRON}</button>
      <div class="todo-desk-menu" role="listbox" hidden></div>
    </span>`;
}

export function groupHtml(state, g, openId) {
  const items = g.items.map((t) => itemHtml(state, t, { open: t.id === openId })).join("");
  return `<section class="todo-group${g.deskId ? "" : " is-unassigned"}" data-desk-id="${escHtml(g.deskId)}">
    <div class="todo-group-head">
      <span class="todo-group-name">${escHtml(g.name)}</span>
      <button type="button" class="todo-group-add" data-act="add-here" data-tooltip="New To-Do" aria-label="New To-Do in ${escHtml(g.name)}">${PLUS}</button>
    </div>
    <ul class="todo-items">${items}</ul>
  </section>`;
}

/** Completed to-dos, the most recently completed first. */
export function completedItems(state, skipId = null) {
  return readTodos(state).filter((t) => t.id !== skipId && statusOf(t) === "complete")
    .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
}

/** The foot of the list: "Completed · n", and — while open — the
 *  completed to-dos, each tagged with its desk. Nothing when there are
 *  none. */
export function completedHtml(state, openId, shown, skipId = null) {
  const items = completedItems(state, skipId);
  if (!items.length) return "";
  return `<section class="todo-completed${shown ? " shown" : ""}">
    <button type="button" class="todo-completed-toggle" data-act="toggle-completed" aria-expanded="${shown}">Completed · ${items.length}</button>
    ${shown ? `<ul class="todo-items">${items.map((t) => itemHtml(state, t, { open: t.id === openId, showDesk: true })).join("")}</ul>` : ""}
  </section>`;
}

/** The whole body: the top block, the desks, Completed. */
export function bodyHtml(state, openId, showCompleted, skipId = null) {
  const now = nowItems(state, skipId);
  return (now.length
    ? `<ul class="todo-items todo-now">${now.map((t) => itemHtml(state, t, { open: t.id === openId, showDesk: true })).join("")}</ul>`
    : "") + groups(state, skipId).map((g) => groupHtml(state, g, openId)).join("")
    + completedHtml(state, openId, showCompleted, skipId);
}

/**
 * The file section, over the composer when the panel is opened over a
 * file (todo-file-context.js): the file's name, and under it the file's
 * to-do — `pinned`, the newest open one linked to it — or, without one,
 * the draft (`{ title }`).
 */
export function fileSectionHtml(state, ctx, pinned, draft) {
  const row = pinned
    ? itemHtml(state, pinned, { pinned: true })
    : itemHtml(state, { id: DRAFT_ID, title: draft.title, notes: "", status: "inactive", checklist: [] }, { draft: true });
  return `<section class="todo-file-ctx" aria-label="To-do for ${escHtml(ctx.name)}">
    <div class="todo-file-ctx-head">${leafIcon(ctx.node)}<span class="todo-file-ctx-name">${escHtml(ctx.name)}</span></div>
    <ul class="todo-items">${row}</ul>
  </section>`;
}
