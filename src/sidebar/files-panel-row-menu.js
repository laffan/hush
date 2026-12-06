/**
 * Hamburger row menu for the files-panel tree. Renders the hamburger
 * button HTML, builds the list of entries that apply to a given node,
 * and pops a floating dropdown anchored to the clicked button when the
 * user opens it.
 *
 * Split out of files-panel.js so the panel file stays under the 700-line
 * cap. Callers wire `dispatchRowAction` so the actual action handlers
 * (rename / duplicate / delete / …) keep living alongside the rest of
 * the panel's row-handling code.
 */

import { findNode, findParentOfNode, overviewDocFileIdOf } from "../state/tree-helpers.js";
import { AppState } from "../state/state.js";
import { multiWindowAvailable } from "../multi-window.js";
import { NEW_WINDOW_SVG, typeIcons } from "./files-panel-shared.js";

export const ROW_COLORS = [
  { key: "red",    rgba: "rgba(255, 82, 82, 0.13)",   swatch: "#ef5350" },
  { key: "orange", rgba: "rgba(255, 152, 0, 0.13)",   swatch: "#ff9800" },
  { key: "yellow", rgba: "rgba(255, 235, 59, 0.15)",  swatch: "#ffeb3b" },
  { key: "green",  rgba: "rgba(76, 175, 80, 0.13)",   swatch: "#4caf50" },
  { key: "teal",   rgba: "rgba(0, 188, 212, 0.13)",   swatch: "#00bcd4" },
  { key: "blue",   rgba: "rgba(66, 165, 245, 0.13)",  swatch: "#42a5f5" },
  { key: "indigo", rgba: "rgba(92, 107, 192, 0.15)",  swatch: "#5c6bc0" },
  { key: "purple", rgba: "rgba(171, 71, 188, 0.13)",  swatch: "#ab47bc" },
  { key: "pink",   rgba: "rgba(236, 64, 122, 0.13)",  swatch: "#ec407a" },
];

export function rowColorRgba(key) {
  if (!key) return null;
  const entry = ROW_COLORS.find(c => c.key === key);
  return entry ? entry.rgba : null;
}

/** The color palette's markup — a "clear" swatch, then one per
 *  ROW_COLORS entry, each carrying its key in `data-color-key` (empty
 *  for clear). `currentKey` highlights the active swatch (pass `null` to
 *  highlight "clear", or `undefined` to highlight nothing — used by the
 *  multi-select view when the selection has mixed colors). The To-do
 *  list draws it into its rows' markup (todo/todo-item-html.js). */
export function colorPaletteHtml(currentKey) {
  const swatch = (key, cls, title, style = "") => `<button type="button" class="tree-row-color-swatch${cls}${currentKey === key ? " active" : ""}" data-color-key="${key || ""}" title="${title}"${style}></button>`;
  return `<div class="tree-row-menu-colors">${swatch(null, " tree-row-color-clear", "Clear color")}${
    ROW_COLORS.map((c) => swatch(c.key, "", c.key[0].toUpperCase() + c.key.slice(1), ` style="--swatch-color: ${c.swatch}"`)).join("")
  }</div>`;
}

/** Build the color-palette element used by both the row menu and the
 *  multi-select view (`currentKey` as for `colorPaletteHtml`).
 *  `onPick(colorKey)` fires with the chosen key, or `null` for clear. */
export function createColorPalette(currentKey, onPick) {
  const wrap = document.createElement("div");
  wrap.innerHTML = colorPaletteHtml(currentKey);
  const palette = wrap.firstElementChild;
  palette.addEventListener("click", (e) => {
    const sw = e.target instanceof Element ? e.target.closest(".tree-row-color-swatch") : null;
    if (!sw) return;
    e.stopPropagation();
    onPick(sw.dataset.colorKey || null);
  });
  return palette;
}

const isInboxId = (id) => id === AppState.INBOX_ID || id?.startsWith(AppState.INBOX_ID + ":");
const isImagesId = (id) => id === AppState.IMAGES_ID || id?.startsWith(AppState.IMAGES_ID + ":");
const isPdfsId = (id) => id === AppState.PDFS_ID || id?.startsWith(AppState.PDFS_ID + ":");
const isArchiveId = (id) => id === AppState.ARCHIVE_ID || id?.startsWith(AppState.ARCHIVE_ID + ":");
const isTrashId = (id) => id === AppState.TRASH_ID || id?.startsWith(AppState.TRASH_ID + ":");

const HAMBURGER_SVG = `<svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`;

// Icon-row glyphs — flag / rename / archive / delete surfaced as a strip
// of icon buttons at the top of the row menu. Flag reuses the sidebar's
// wavy-flag glyph; archive and delete reuse typeIcons' box and trash-can.
const MENU_ICONS = {
  flag: `<svg viewBox="0 0 16 16"><path d="M3 10s1-1 3-1 4 2 6 2 3-1 3-1V2s-1 1-3 1-4-2-6-2-3 1-3 1z" /><line x1="3" y1="14" x2="3" y2="10" /></svg>`,
  rename: `<svg viewBox="0 0 16 16"><path d="M11 2l3 3-8.5 8.5L2 14l.5-3.5z" /><line x1="9.5" y1="3.5" x2="12.5" y2="6.5" /></svg>`,
  archive: typeIcons.archive,
  delete: `<svg viewBox="0 0 16 16"><polyline points="2 4 4 4 14 4" /><path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" /><path d="M12 4v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4" /></svg>`,
  "open-in-new-window": NEW_WINDOW_SVG,
};

// The actions promoted from labeled entries to the icon row. Only the
// standard single-word labels move up — context-specific delete labels
// ("Remove from Project") stay as labeled entries so their meaning
// isn't lost behind a trash glyph.
/** The "Add" row: a container's new-file actions as type icons,
 *  left-aligned, led by the footer's +. */
const ADD_ROW = {
  "new-doc-here": typeIcons.document,
  "new-notebook-here": typeIcons.notebook,
  "new-stack-here": typeIcons.stack,
};
const ICON_ROW_LABELS = {
  flag: ["Flag", "Unflag"], rename: ["Rename"], archive: ["Archive"], delete: ["Delete"],
  "open-in-new-window": ["Open in New Window"],
};
// temp/temp-icons/shelf-icon.svg, restroked to currentColor (2×2 grid).
export const SHELF_SVG = `<svg viewBox="0 0 24 24"><path d="M14 20.4V14.6C14 14.2686 14.2686 14 14.6 14H20.4C20.7314 14 21 14.2686 21 14.6V20.4C21 20.7314 20.7314 21 20.4 21H14.6C14.2686 21 14 20.7314 14 20.4Z"/><path d="M3 20.4V14.6C3 14.2686 3.26863 14 3.6 14H9.4C9.73137 14 10 14.2686 10 14.6V20.4C10 20.7314 9.73137 21 9.4 21H3.6C3.26863 21 3 20.7314 3 20.4Z"/><path d="M14 9.4V3.6C14 3.26863 14.2686 3 14.6 3H20.4C20.7314 3 21 3.26863 21 3.6V9.4C21 9.73137 20.7314 10 20.4 10H14.6C14.2686 10 14 9.73137 14 9.4Z"/><path d="M3 9.4V3.6C3 3.26863 3.26863 3 3.6 3H9.4C9.73137 3 10 3.26863 10 3.6V9.4C10 9.73137 9.73137 10 9.4 10H3.6C3.26863 10 3 9.73137 3 9.4Z"/></svg>`;

/** Render the actions cell for a row — a single hamburger button when
 *  there's at least one entry, empty string otherwise. The button only
 *  carries the open-menu intent; the full entry list is rebuilt on
 *  demand inside `openRowMenu`. PDFs folders (the desk special and a
 *  project's own) additionally get a dedicated shelf button to the
 *  left of the hamburger. */
export function renderRowMenuButton(nodeId, nodeType, inTrash, item, inProject) {
  const entries = getMenuEntries(nodeId, nodeType, inTrash, item, inProject);
  const isShelfRow = !inTrash && (isPdfsId(nodeId) || item?.pdfFolder === true);
  const isOverviewRow = hasProjectOverview(nodeId, nodeType, inTrash, item);
  const shelfBtn = isShelfRow
    ? `<button class="tree-action-shelf" data-tree-action="view-shelf" data-tooltip="View Shelf" aria-label="View Shelf">${SHELF_SVG}</button>`
    : isOverviewRow
      ? `<button class="tree-action-shelf" data-tree-action="view-project-overview" data-tooltip="View Project Overview" aria-label="View Project Overview">${OVERVIEW_SVG}</button>`
      : "";
  if (entries.length === 0 && !shelfBtn) return "";
  const menuBtn = entries.length
    ? `<button class="tree-action-menu" data-tree-action="open-menu" data-tooltip="Menu" aria-label="Menu">${HAMBURGER_SVG}</button>`
    : "";
  return `<span class="tree-actions" data-node-id="${nodeId}">
    ${shelfBtn}${menuBtn}
  </span>`;
}

/** The Project Overview's button: a globe drawn as a grid — lens
 *  meridians, the equator and two parallels (files-panel.css draws it
 *  12 px, stroked). */
const OVERVIEW_SVG = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3c-2.6 2.4-4 5.6-4 9s1.4 6.6 4 9M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9"/><path d="M3 12h18"/><path d="M4.6 7.5h14.8M4.6 16.5h14.8"/></svg>`;

/** Real projects carry a Project Overview button in the shelf slot —
 *  the overview of everything inside them. The specials are internally
 *  typed as projects but have no Overview. (Desk-wide Desktops, as the
 *  Overview was called then, were tried and shelved — the Overview is a
 *  project feature for now.) */
export function hasProjectOverview(nodeId, nodeType, inTrash, item) {
  return !inTrash
    && nodeType === "project" && !isInboxId(nodeId) && !isImagesId(nodeId)
    && !isArchiveId(nodeId) && !item?.pdfFolder && !item?.syncFolderId;
}

/** Flagged-folder rows surface only the unflag action behind the same
 *  hamburger affordance for visual consistency. */
export function renderFlagOnlyMenuButton(nodeId) {
  return `<span class="tree-actions" data-node-id="${nodeId}">
    <button class="tree-action-menu" data-tree-action="open-menu" data-menu-flag-only="1" data-tooltip="Menu" aria-label="Menu">${HAMBURGER_SVG}</button>
  </span>`;
}

// The PDF registry, for whether a PDF row is still waiting for its file.
// Loaded lazily (the rows load it on first render too — files-panel-rows
// .js); until it lands, no row is treated as waiting.
let _pdfSync = null;
function pdfAwaitingFile(fileId) {
  if (!_pdfSync) {
    import("../sync/pdf-sync.js").then((m) => { _pdfSync = m; }).catch(() => {});
    return false;
  }
  return !!fileId && !_pdfSync.isPdfDownloaded(fileId);
}

/** Compute the list of menu entries that apply to a given tree row.
 *  Each entry: `{ action, label, targetType?, convertTargets? }`. */
function getMenuEntries(nodeId, nodeType, inTrash, item, inProject) {
  // Desk rows (only rendered in the all-desks view) carry their own
  // small action set — set-active is the headline action since the
  // active desk owns theme / Cmd+N / which Local Folders show.
  if (nodeType === "desk") {
    return [
      { action: "set-active-desk", label: "Set as Active" },
      { action: "rename-desk", label: "Rename" },
      { action: "change-icon", label: "Change icon" },
      // Archive, not Delete: the desk is zipped into an internal archive
      // and can be brought back as a new desk at any time (see
      // sidebar/desk-archive.js).
      { action: "archive-desk", label: "Archive" },
    ];
  }
  if (isTrashId(nodeId)) return [{ action: "empty-trash", label: "Empty Trash" }];
  // An Archive left as it came with its folder (sync/desk-adopt-settle.js)
  // offers its tidying back.
  if (isArchiveId(nodeId)) {
    return [
      ...(item?.archiveUntidied ? [{ action: "organize-archive", label: "Organize Archive" }] : []),
      { action: "export-archive", label: "Export Archive" },
    ];
  }
  // The Archive's month and year folders belong to its tidying
  // (state/archive-groups.js), which names, fills and removes them.
  if (item?.archiveGroup) return [];
  if (item?.syncFolderId && item.type === "folder") return [];

  if (inTrash) {
    return [
      { action: "restore", label: "Remove from trash" },
      { action: "permanent-delete", label: "Permanently Delete" },
    ];
  }

  // A project's own PDFs folder holds aliases only — the shelf lives on
  // the row's dedicated button (Delete just drops the references).
  if (item?.pdfFolder) {
    return [{ action: "delete", label: "Remove from Project" }];
  }
  // A PDF alias row is a reference — removing it never touches the
  // desk's copy, so no Flag / Delete-to-Trash noise.
  if (item?.pdfAlias) {
    return [{ action: "delete", label: "Remove from Project" }];
  }

  const isSpecial = isInboxId(nodeId) || isImagesId(nodeId) || isPdfsId(nodeId) || isArchiveId(nodeId);
  const isDoc = nodeType === "document";
  const isImage = nodeType === "image";
  const isPdf = nodeType === "pdf";
  const isContainer = nodeType === "folder" || nodeType === "project";
  // Docs auto-derive their name from first line while still "Untitled".
  // Once content has locked in a name, expose rename like notebooks do.
  const docRenameable = isDoc && item?.name && item.name !== "Untitled";

  const entries = [];
  // Containers carry the new-file actions, drawn as the menu's second
  // icon row ("Add": Doc, Notebook, Stack — see ADD_ROW). Inbox is
  // internally typed as a project so it lands here too — natural since
  // it's where new files live by default. Images is also typed as
  // project but the new-here actions don't make sense there (it only
  // holds image refs), so it's explicitly skipped — as is the PDFs
  // folder (PDFs arrive via Zotero only).
  if (isContainer && !isImagesId(nodeId) && !isPdfsId(nodeId) && !isArchiveId(nodeId)) {
    entries.push({ action: "new-doc-here", label: "New Doc" });
    entries.push({ action: "new-notebook-here", label: "New Notebook" });
    entries.push({ action: "new-stack-here", label: "New Stack" });
  }

  if (isPdf && !item?.pdfAlias) {
    // A PDF with no file behind it yet — its Zotero download pending, or
    // failed offline — can take one from disk (pdf/pdf-manual-import.js).
    if (pdfAwaitingFile(item?.fileId)) {
      entries.push({ action: "import-pdf-file", label: "Import PDF File\u2026" });
      entries.push({ action: "import-pdf-clipboard", label: "Paste PDF from Clipboard" });
    } else entries.push({ action: "proofread-pdf", label: "Create Proofread Notebook" });
  }
  if (!isSpecial && !isImage) {
    entries.push({ action: "flag", label: item?.flagged ? "Unflag" : "Flag" });
  }
  if (!(isSpecial || isPdf || (isDoc && !docRenameable))) {
    entries.push({ action: "rename", label: "Rename" });
  }
  // A tiny-icons glyph in place of the stock folder / triangle
  // (sidebar/change-icon.js). Not the specials: their glyphs say what
  // they are.
  if (!isSpecial && isContainer && !item?.pdfFolder) {
    entries.push({ action: "change-icon", label: "Change icon" });
  }
  if (isDoc && inProject) {
    entries.push({ action: "use-as-note", label: item?.useAsNote ? "Stop using as note" : "Use as note" });
  }
  // A project's conversions — to a folder, to a desk of its own, to one
  // tabbed document — sit behind a single "Convert to…", which opens the
  // Convert Project chooser (files-panel-actions.js#handleConvertProject)
  // with whichever of them apply. A folder keeps its two in the menu.
  const isProject = nodeType === "project" && !isSpecial;
  const convertTargets = [];
  if (!isSpecial && isContainer && !item?.syncFolderId) {
    if (isProject) convertTargets.push("folder");
    else entries.push({ action: "convert-container", label: "Convert to project", targetType: "project" });
  }
  // A folder or project can become a desk of its own, or move whole to
  // another desk (state-desks-ops.js / send-to-desk-modal.js). Move needs
  // somewhere to go, which only `openRowMenu` can see, so it drops the
  // entry again while there is one desk.
  const deskable = !isSpecial && isContainer && !item?.syncFolderId && !item?.pdfFolder;
  if (deskable) {
    if (isProject) convertTargets.push("desk");
    else entries.push({ action: "convert-to-desk", label: "Convert to Desk" });
  }
  if (isProject) {
    convertTargets.push("doc");
    entries.push({ action: "convert-project", label: "Convert to\u2026", convertTargets });
  }
  if (deskable) entries.push({ action: "move-to-desk", label: "Move to Desk\u2026" });
  if (isProject) {
    entries.push({ action: "open-book-view", label: "Open Book View" });
    entries.push({ action: "toggle-numbering", label: item?.showNumbers ? "Hide numbers" : "Show numbers" });
  }
  // Convert to Project, Split Headings to Files and Convert Headings to
  // Tabs live in the command palette only (command-palette-commands.js).
  if (isContainer && !isImagesId(nodeId) && !isArchiveId(nodeId)) {
    entries.push({ action: "open-as-stack", label: "Open as Stack" });
  }
  // Every file type opens in a window of its own — docs, notebooks,
  // stacks, PDFs, and projects (which open as their concatenated
  // buffer). A plain folder isn't a surface, and neither is an image or
  // one of the desk specials, so they sit this one out. Native
  // multi-window is desktop + iPad only, so `multiWindowAvailable()`
  // decides whether the entry is offered at all.
  const opensAsSurface = isDoc || isPdf || nodeType === "notebook" || nodeType === "stack"
    || (nodeType === "project" && !isSpecial);
  if (opensAsSurface && multiWindowAvailable()) {
    entries.push({ action: "open-in-new-window", label: "Open in New Window" });
  }
  // The palette's Export, for this row's file: it opens the file first if
  // it isn't the one in front (files-panel-actions.js#handleExportNode).
  if (isDoc || nodeType === "notebook" || nodeType === "stack" || isProject) {
    entries.push({ action: "export", label: "Export" });
  }
  if (!(isSpecial || isImage || isPdf)) {
    entries.push({ action: "duplicate", label: "Duplicate" });
  }
  // Into the desk's Archive, beside Delete — not for what is there
  // already, and not for PDFs or images, whose places are fixed.
  if (!isSpecial && !isPdf && !isImage && !item?.inArchive) {
    entries.push({ action: "archive", label: "Archive" });
  }
  if (!isSpecial) {
    entries.push({ action: "delete", label: "Delete" });
  }
  return entries;
}

/** True when the node sits anywhere under a desk's Archive. */
function isInsideArchive(tree, nodeId) {
  for (let p = findParentOfNode(tree, nodeId); p; p = findParentOfNode(tree, p.id)) {
    if (isArchiveId(p.id)) return true;
  }
  return false;
}

let openMenuEl = null;

export function closeRowMenu() {
  if (!openMenuEl) return;
  openMenuEl.remove();
  openMenuEl = null;
  document.removeEventListener("mousedown", onDocMousedownCloseMenu, true);
  document.removeEventListener("keydown", onDocKeydownCloseMenu, true);
  window.removeEventListener("blur", closeRowMenu);
}

function onDocMousedownCloseMenu(e) {
  if (openMenuEl && !openMenuEl.contains(e.target)) closeRowMenu();
}
function onDocKeydownCloseMenu(e) {
  if (e.key === "Escape") closeRowMenu();
}

/** Open the labeled dropdown for `nodeId`, anchored beneath the clicked
 *  hamburger button. `dispatchRowAction` is the panel's own action
 *  router — keeping the dispatch path single-source so menu clicks and
 *  any future inline button clicks land in the same handler table. */
export function openRowMenu(anchorBtn, nodeId, state, flagOnly, dispatchRowAction) {
  closeRowMenu();
  let entries;
  let node = null;
  if (flagOnly) {
    entries = [{ action: "flag", label: "Unflag" }];
  } else if (isTrashId(nodeId)) {
    entries = [{ action: "empty-trash", label: "Empty Trash" }];
  } else {
    node = findNode(state.fileTree, nodeId);
    if (!node) return;
    const inTrash = state.isInTrash(nodeId);
    const parent = node.type === "document" ? findParentOfNode(state.fileTree, nodeId) : null;
    const inProject = !!parent && parent.type === "project"
      && parent.id !== "__inbox__" && !parent.id?.startsWith("__inbox__:");
    const inArchive = isInsideArchive(state.fileTree, nodeId);
    entries = getMenuEntries(nodeId, node.type, inTrash, inArchive ? { ...node, inArchive } : node, inProject);
    // A project's Overview Doc stays a note: as part of the text it would
    // be a chapter, not the Overview.
    if (parent && node.fileId && overviewDocFileIdOf(parent) === node.fileId) {
      entries = entries.filter((e) => e.action !== "use-as-note");
    }
    if ((state.settings?.desks || []).length < 2) entries = entries.filter((e) => e.action !== "move-to-desk");
    // Local-desk actions need runtime state (the roots map), so they
    // join here rather than in the static entry builder.
    if (node.type === "desk" && typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
      const isLocal = !!state.deskRoots?.[nodeId];
      // Desktop-only actions: there is no Finder to reveal into on iOS,
      // and renaming a local desk renames its folder — which writes to
      // that folder's *parent*, outside the security scope iOS grants.
      const isDesktop = !/iPad|iPhone|iPod/.test(navigator.userAgent || "")
        && !(/Mac/i.test(navigator.platform || "") && (navigator.maxTouchPoints || 0) > 0);
      // Renaming a local desk means renaming its folder; on iPad, where
      // that can't be done from in here, Move Local Folder is the way to
      // put the desk somewhere with the right name.
      if (isLocal && !isDesktop) entries = entries.filter((e) => e.action !== "rename-desk");
      const insertAt = entries.findIndex((e) => e.action === "archive-desk");
      const extra = isLocal
        ? [
            ...(isDesktop ? [{ action: "reveal-desk-folder", label: "Reveal Folder" }] : []),
            { action: "move-desk-folder", label: "Move Local Folder…" },
            { action: "make-desk-internal", label: "Make Internal…" },
          ]
        : [{ action: "make-desk-local", label: "Make Local…" }];
      entries.splice(insertAt < 0 ? entries.length : insertAt, 0, ...extra);
    }
  }
  if (!entries.length) return;

  const menu = document.createElement("div");
  menu.className = "tree-row-menu";

  // Partition: the standard flag / rename / delete actions render as a
  // strip of icon buttons at the top; everything else keeps its labeled
  // list entry below.
  const iconEntries = [];
  const addEntries = [];
  const listEntries = [];
  for (const ent of entries) {
    if (ADD_ROW[ent.action]) { addEntries.push(ent); continue; }
    const iconable = ICON_ROW_LABELS[ent.action]?.includes(ent.label);
    (iconable ? iconEntries : listEntries).push(ent);
  }
  // Open in New Window rides at the row's right end (files-panel.css
  // pushes it there), so it goes last whatever its place in the list.
  iconEntries.sort((a, b) => (a.action === "open-in-new-window") - (b.action === "open-in-new-window"));

  if (iconEntries.length) {
    const iconRow = document.createElement("div");
    iconRow.className = "tree-row-menu-icons";
    for (const ent of iconEntries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tree-row-menu-icon-btn tree-row-menu-icon-${ent.action}`;
      if (ent.action === "flag" && ent.label === "Unflag") btn.classList.add("active");
      btn.dataset.treeAction = ent.action;
      btn.title = ent.label;
      btn.setAttribute("aria-label", ent.label);
      btn.innerHTML = MENU_ICONS[ent.action];
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeRowMenu();
        dispatchRowAction(ent.action, nodeId, { anchor: anchorBtn, targetType: ent.targetType, convertTargets: ent.convertTargets });
      });
      iconRow.appendChild(btn);
    }
    menu.appendChild(iconRow);
  }

  if (addEntries.length) {
    const addRow = document.createElement("div");
    addRow.className = "tree-row-menu-icons tree-row-menu-add";
    addRow.setAttribute("aria-label", "Add");
    const plus = document.createElement("span");
    plus.className = "tree-row-menu-add-plus";
    plus.setAttribute("aria-hidden", "true");
    plus.textContent = "+";
    addRow.appendChild(plus);
    for (const ent of addEntries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tree-row-menu-icon-btn tree-row-menu-icon-${ent.action}`;
      btn.dataset.treeAction = ent.action;
      btn.title = ent.label;
      btn.setAttribute("aria-label", ent.label);
      btn.innerHTML = ADD_ROW[ent.action];
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeRowMenu();
        dispatchRowAction(ent.action, nodeId, { anchor: anchorBtn });
      });
      addRow.appendChild(btn);
    }
    menu.appendChild(addRow);
  }

  for (const ent of listEntries) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tree-row-menu-item";
    item.dataset.treeAction = ent.action;
    if (ent.targetType) item.dataset.targetType = ent.targetType;
    item.textContent = ent.label;
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      closeRowMenu();
      dispatchRowAction(ent.action, nodeId, { anchor: anchorBtn, targetType: ent.targetType, convertTargets: ent.convertTargets });
    });
    menu.appendChild(item);
  }

  // Color palette — last row of the menu for all non-trash nodes
  // (skipped for trashed items too — their menu is just destructive
  // actions, coloring them adds noise)
  // The Archive's menu is Export Archive (and Organize Archive) alone.
  if (node && !isTrashId(nodeId) && !isArchiveId(nodeId) && !flagOnly && !state.isInTrash(nodeId)) {
    menu.appendChild(createColorPalette(node.bgColor || null, (colorKey) => {
      closeRowMenu();
      dispatchRowAction("set-color", nodeId, { colorKey });
    }));
  }

  document.body.appendChild(menu);
  const rect = anchorBtn.getBoundingClientRect();
  // Position the menu just below the hamburger, right-aligned to it,
  // and clamped inside the viewport.
  const menuW = menu.offsetWidth;
  const menuH = menu.offsetHeight;
  let top = rect.bottom + 4;
  if (top + menuH > window.innerHeight - 6) top = Math.max(6, rect.top - menuH - 4);
  let left = rect.right - menuW;
  if (left < 6) left = 6;
  if (left + menuW > window.innerWidth - 6) left = window.innerWidth - menuW - 6;
  menu.style.top = top + "px";
  menu.style.left = left + "px";
  openMenuEl = menu;

  // Defer the listeners by one frame so the click that opened the menu
  // doesn't immediately close it via the mousedown-outside handler.
  requestAnimationFrame(() => {
    document.addEventListener("mousedown", onDocMousedownCloseMenu, true);
    document.addEventListener("keydown", onDocKeydownCloseMenu, true);
    window.addEventListener("blur", closeRowMenu);
  });
}
