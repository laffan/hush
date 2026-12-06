/**
 * Shortcuts settings tab — categories, conflict detection, and the
 * search-filtered render. Extracted from settings-tabs.js. Every entry
 * in `shortcutCategories` must have a matching field in `AppSettings`
 * (Rust) and a handler registered in `editor/editor.js` via
 * `buildCodeMirrorKeymap` so that edits in the settings UI actually
 * take effect.
 */

import { escHtml, escAttr } from "./settings-tabs.js";
import { TRIPLE_TAP_ACTIONS, TRIPLE_TAP_GESTURES, readTripleTaps } from "../ui/triple-tap-gestures.js";

export const shortcutCategories = [
  {
    name: "General",
    shortcuts: [
      { key: "shortcutOpenEditor", label: "Toggle editor" },
      { key: "shortcutOpenFullscreen", label: "Open fullscreen" },
      { key: "shortcutTogglePrivate", label: "Toggle private mode" },
      { key: "shortcutToggleSidebar", label: "Toggle sidebar" },
      { key: "shortcutToggleOverview", label: "Toggle right sidebar (overview / shelf)" },
      { key: "shortcutTypewriter", label: "Toggle typewriter mode" },
      { key: "shortcutToggleDry", label: "Toggle D.R.Y. highlighting" },
      { key: "shortcutToggleFocus", label: "Toggle focus mode" },
      { key: "shortcutZenFocus", label: "Toggle Zen Focus" },
      { key: "shortcutToggleSpellcheck", label: "Toggle spellcheck" },
      { key: "shortcutToggleWordCount", label: "Toggle word count" },
      { key: "shortcutToggleProperties", label: "View/Hide properties" },
      { key: "shortcutNewFile", label: "New document" },
      { key: "shortcutNewFilePane", label: "New document as pane" },
      { key: "shortcutNewNotebook", label: "New notebook" },
      { key: "shortcutNewNotebookPane", label: "New notebook as pane" },
      { key: "shortcutSave", label: "Save file" },
      { key: "shortcutQuickFind", label: "Quick find (current document)" },
      { key: "shortcutFind", label: "Find / replace (all files)" },
      { key: "shortcutFindNext", label: "Find next match" },
      { key: "shortcutFindPrev", label: "Find previous match" },
      { key: "shortcutZotero", label: "Zotero search" },
      { key: "shortcutShuffleSentences", label: "Shuffle Editor (sentences)" },
      { key: "shortcutSwitchDesks", label: "Open Desk Dashboard" },
    ],
  },
  {
    name: "Editing",
    shortcuts: [
      { key: "shortcutSelectSentence", label: "Select sentence" },
      { key: "shortcutSelectParagraph", label: "Select paragraph" },
      { key: "shortcutSelectParagraphUp", label: "Select to paragraph above" },
      { key: "shortcutSelectParagraphDown", label: "Select to paragraph below" },
      { key: "shortcutReduceSentence", label: "Reduce sentence selection" },
      { key: "shortcutSelectNext", label: "Select next instance" },
      { key: "shortcutSelectPrevious", label: "Select previous instance" },
      { key: "shortcutJumpNextSentence", label: "Jump to next sentence" },
      { key: "shortcutJumpPrevSentence", label: "Jump to previous sentence" },
      { key: "shortcutJumpNextParagraph", label: "Jump to next paragraph" },
      { key: "shortcutJumpPrevParagraph", label: "Jump to previous paragraph" },
      { key: "shortcutNextSentence", label: "Shift selection to next sentence" },
      { key: "shortcutPrevSentence", label: "Shift selection to previous sentence" },
      { key: "shortcutMoveSentenceForward", label: "Move sentence forward" },
      { key: "shortcutMoveSentenceBack", label: "Move sentence back" },
      { key: "shortcutDeleteSentence", label: "Delete sentence" },
      { key: "shortcutDeleteToSentenceStart", label: "Delete to sentence start" },
      { key: "shortcutDeleteToSentenceEnd", label: "Delete to sentence end" },
      { key: "shortcutJoinLines", label: "Join lines (remove next line break)" },
      { key: "shortcutJoinLinesUp", label: "Join lines (remove previous line break)" },
      { key: "shortcutInsertBreakAfter", label: "Add break after current line" },
      { key: "shortcutInsertBreakBefore", label: "Add break before current line" },
    ],
  },
  {
    name: "Formatting",
    shortcuts: [
      { key: "shortcutBold", label: "Bold" },
      { key: "shortcutItalic", label: "Italic" },
      { key: "shortcutHighlight", label: "Highlight" },
      { key: "shortcutComment", label: "Comment" },
      { key: "shortcutStrikethrough", label: "Strikethrough" },
      { key: "shortcutBlockquote", label: "Blockquote" },
      { key: "shortcutInsertFootnote", label: "Insert footnote" },
      { key: "shortcutTextSizeUp", label: "Larger text" },
      { key: "shortcutTextSizeDown", label: "Smaller text" },
      { key: "shortcutMakeCard", label: "Make a card from the selection (or an empty one)" },
      { key: "shortcutCopyCard", label: "Make a card from a copy of the selection (or an empty one)" },
    ],
  },
  {
    name: "Notebooks",
    shortcuts: [
      { key: "shortcutNbSelect", label: "Select tool" },
      { key: "shortcutNbText", label: "Text tool" },
      { key: "shortcutNbDragArea", label: "Drag Area tool" },
      { key: "shortcutNbBrainstorm", label: "Toggle Brainstorm" },
      { key: "shortcutNbDelete", label: "Delete selected" },
      { key: "shortcutNbUndo", label: "Undo" },
      { key: "shortcutNbRedo", label: "Redo" },
      { key: "shortcutNbGroup", label: "Group shapes" },
      { key: "shortcutNbUngroup", label: "Ungroup shapes" },
      { key: "shortcutNbResetZoom", label: "Reset zoom to 100%" },
      { key: "shortcutNbSplit", label: "Split tool" },
      { key: "shortcutNbGrab", label: "Grab tool" },
    ],
  },
  {
    name: "PDF",
    shortcuts: [
      { key: "shortcutPdfThumbnails", label: "Thumbnail view" },
      { key: "shortcutPdfOutline", label: "Outline" },
      { key: "shortcutPdfFolded", label: "Toggle the folded view" },
      { key: "shortcutPdfFoldFilters", label: "Folded view filters" },
      { key: "shortcutPdfExpandFold", label: "Open / close the fold under the pointer" },
      { key: "shortcutPdfHorizontal", label: "Horizontal scroll" },
      { key: "shortcutPdfVertical", label: "Vertical scroll" },
      { key: "shortcutPdfFit1", label: "Fit one page" },
      { key: "shortcutPdfFit2", label: "Fit two pages" },
      { key: "shortcutPdfFit3", label: "Fit three pages" },
      { key: "shortcutPdfPaged", label: "Paged view (sets of pages)" },
      { key: "shortcutPdfContinuous", label: "Continuous view" },
      { key: "shortcutPdfNextPage", label: "Next page (next fold, when folded)" },
      { key: "shortcutPdfPrevPage", label: "Previous page (previous fold, when folded)" },
    ],
  },
];

/** Categories whose bare keys only listen on one kind of surface — a
 *  notebook's tool keys and a PDF's view keys can share a key without
 *  ever meeting, so they aren't a conflict. */
const SURFACE_OF_CATEGORY = { Notebooks: "notebook", PDF: "pdf" };
const surfaceOf = new Map(shortcutCategories.flatMap((c) =>
  c.shortcuts.map((d) => [d.key, SURFACE_OF_CATEGORY[c.name] || null])));

// Flat list for conflict detection
export const shortcutDefs = shortcutCategories.flatMap(cat => cat.shortcuts);

// --- Filetype grouping (shared with the Show Shortcuts modal) ---
// General-category keys that are really pane / panel toggles.
export const PANE_SHORTCUT_KEYS = ["shortcutToggleSidebar", "shortcutToggleOverview"];
// General-category keys that are doc-surface "modes" — filetype-specific
// to documents rather than truly app-wide.
export const DOC_MODE_SHORTCUT_KEYS = [
  "shortcutTogglePrivate",
  "shortcutTypewriter",
  "shortcutToggleDry",
  "shortcutToggleFocus",
  "shortcutZenFocus",
  "shortcutToggleWordCount",
  "shortcutToggleProperties",
  "shortcutQuickFind",
  "shortcutToggleSpellcheck",
];

// Dropdown options for the filetype filter (Shortcuts settings tab + modal).
export const SHORTCUT_FILETYPES = [
  ["all", "All filetypes"],
  ["document", "Document"],
  ["notebook", "Notebook"],
  ["stack", "Stack"],
  ["pdf", "PDF"],
];

function keysInCategory(name) {
  return (shortcutCategories.find((c) => c.name === name)?.shortcuts || []).map((d) => d.key);
}

/** Setting keys relevant to a filetype — the editable shortcuts the Show
 *  Shortcuts modal lists for that surface. Returned as a Set so callers
 *  can filter the settings list (and the modal) by filetype. */
export function filetypeShortcutKeys(filetype) {
  const editing = keysInCategory("Editing");
  const formatting = keysInCategory("Formatting");
  const notebook = keysInCategory("Notebooks");
  const general = keysInCategory("General");
  const appWide = general.filter((k) => !PANE_SHORTCUT_KEYS.includes(k) && !DOC_MODE_SHORTCUT_KEYS.includes(k));
  const docModes = general.filter((k) => DOC_MODE_SHORTCUT_KEYS.includes(k));
  const panes = general.filter((k) => PANE_SHORTCUT_KEYS.includes(k));

  let keys;
  if (filetype === "notebook") keys = [...notebook, ...editing, ...formatting];
  else if (filetype === "pdf") keys = keysInCategory("PDF");
  else if (filetype === "stack") keys = [...editing, ...formatting];
  else keys = [...docModes, ...editing, ...formatting]; // document / project
  return new Set([...keys, ...panes, ...appWide]);
}


export function normalizeShortcut(s) {
  if (!s) return "";
  return s.replace(/CmdOrCtrl|Mod/g, "Cmd").toLowerCase();
}

export function findConflict(settings, key) {
  const val = settings[key];
  if (!val) return null;
  const normalized = normalizeShortcut(val);
  const surface = surfaceOf.get(key);
  for (const def of shortcutDefs) {
    if (def.key === key) continue;
    const other = surfaceOf.get(def.key);
    if (surface && other && surface !== other) continue;
    if (settings[def.key] && normalizeShortcut(settings[def.key]) === normalized) return def.label;
  }
  return null;
}

export function renderShortcutsTab(settings, searchQuery = "", filetype = "all") {
  const q = (searchQuery || "").trim().toLowerCase();
  const ft = filetype || "all";
  // When a filetype is picked, restrict the list to the shortcuts that
  // surface on that surface (same grouping the Show Shortcuts modal uses).
  const ftKeys = ft === "all" ? null : filetypeShortcutKeys(ft);

  // Collect all shortcuts with conflict + category info
  const all = [];
  for (const category of shortcutCategories) {
    for (const def of category.shortcuts) {
      all.push({
        ...def,
        categoryName: category.name,
        conflict: findConflict(settings, def.key),
      });
    }
  }

  const matchesQuery = (item) => {
    if (!q) return true;
    if (item.label.toLowerCase().includes(q)) return true;
    const val = settings[item.key];
    if (val && val.toLowerCase().includes(q)) return true;
    return false;
  };
  const matchesFiletype = (item) => !ftKeys || ftKeys.has(item.key);

  // Conflicts are a global concern — surface them whatever the filter.
  const conflictItems = all.filter((s) => s.conflict);
  const conflictKeys = new Set(conflictItems.map((s) => s.key));

  const filetypeOptions = SHORTCUT_FILETYPES
    .map(([id, label]) => `<option value="${id}"${ft === id ? " selected" : ""}>${escHtml(label)}</option>`)
    .join("");

  let html = `
    <div class="settings-section shortcut-search-section">
      <div class="shortcut-search-row">
        <input type="text" id="shortcut-search-input" placeholder="Search shortcuts…" value="${escAttr(searchQuery)}" autocomplete="off" spellcheck="false" />
        <select id="shortcut-filetype-filter" class="shortcut-filetype-filter" title="Filter shortcuts by filetype">${filetypeOptions}</select>
      </div>
    </div>
  `;

  html += renderTripleTaps(settings, q);

  // Pinned conflicts — always visible at the top when any exist.
  if (conflictItems.length > 0) {
    html += `<div class="settings-section shortcut-conflicts-section"><h2>Conflicts</h2>`;
    for (const item of conflictItems) {
      html += renderShortcutRow(settings, item, q, item.categoryName);
    }
    html += `</div>`;
  }

  // Regular categories — exclude items already shown in the Conflicts section
  // and filter by search query.
  let anyMatches = false;
  for (const category of shortcutCategories) {
    const items = category.shortcuts
      .filter((def) => !conflictKeys.has(def.key))
      .map((def) => ({ ...def, conflict: null }))
      .filter(matchesFiletype)
      .filter(matchesQuery);
    if (items.length === 0) continue;
    anyMatches = true;
    html += `<div class="settings-section"><h2>${category.name}</h2>`;
    for (const item of items) {
      html += renderShortcutRow(settings, item, q);
    }
    html += `</div>`;
  }

  if (q && !anyMatches && conflictItems.filter(matchesQuery).length === 0) {
    html += `<div class="settings-section"><p class="settings-help">No shortcuts match "${escHtml(searchQuery)}".</p></div>`;
  }

  return html;
}

/** Triple taps — which gesture runs which action (ui/triple-tap-
 *  gestures.js). A gesture picked here is taken from whichever action
 *  had it (settings-window.js). Shown unless a search matches none of
 *  them. */
function renderTripleTaps(settings, q) {
  const taps = readTripleTaps(settings);
  const rows = TRIPLE_TAP_ACTIONS.filter((a) => !q || "modifier taps triple tap five".includes(q) || a.label.toLowerCase().includes(q));
  if (!rows.length) return "";
  const options = (current) => [`<option value=""${current ? "" : " selected"}>None</option>`,
    ...TRIPLE_TAP_GESTURES.map((g) => `<option value="${g.id}"${current === g.id ? " selected" : ""}>${escHtml(g.label)}</option>`)].join("");
  return `<div class="settings-section"><h2>Modifier taps</h2>
    <p class="settings-help">Three (or five) quick taps of a modifier key, with nothing else pressed — or, for the ⇧ + … and ⌥ + … gestures, with that key held while the other is tapped. A key with a five-tap action waits a moment after its third tap to see whether more are coming. Campfire Cursor and Edge Lights turn on with the settings last used on this desk, or off.</p>
    ${rows.map((a) => `<div class="settings-row">
      <label>${highlightMatch(a.label, q)}</label>
      <select class="triple-tap-select" data-triple-action="${a.id}">${options(taps[a.id])}</select>
    </div>`).join("")}
  </div>`;
}

function renderShortcutRow(settings, def, query, categoryLabel) {
  const labelHtml = highlightMatch(def.label, query);
  const categoryTag = categoryLabel
    ? ` <span class="shortcut-category-tag">${escHtml(categoryLabel)}</span>`
    : "";
  return `<div class="shortcut-row-wrap" data-shortcut-key="${escAttr(def.key)}">
    <div class="shortcut-row-inner">
      <label>${labelHtml}${categoryTag}</label>
      <div class="shortcut-display">
        ${renderShortcutKeys(settings[def.key])}
      </div>
    </div>
    ${def.conflict ? `<div class="shortcut-conflict">Conflicts with "${escHtml(def.conflict)}"</div>` : ""}
  </div>`;
}

function highlightMatch(text, query) {
  if (!query) return escHtml(text);
  const lower = text.toLowerCase();
  const idx = lower.indexOf(query);
  if (idx < 0) return escHtml(text);
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + query.length);
  const after = text.slice(idx + query.length);
  return `${escHtml(before)}<mark class="shortcut-search-hit">${escHtml(match)}</mark>${escHtml(after)}`;
}

// Arrow-key tokens → glyphs (matches the command palette's keycaps).
const ARROW_GLYPHS = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

export function renderShortcutKeys(shortcut) {
  if (!shortcut) return `<span class="shortcut-keys"><kbd>None</kbd></span>`;
  const isMac = navigator.platform.includes("Mac");
  const parts = shortcut.split("+").map((p) => {
    let d = ARROW_GLYPHS[p] || p;
    if (/^(CmdOrCtrl|Mod)$/.test(d)) d = isMac ? "⌘" : "Ctrl";
    else if (/^(Cmd|Meta)$/.test(d)) d = isMac ? "⌘" : "Win";
    else if (/^Ctrl$/.test(d)) d = isMac ? "⌃" : "Ctrl";
    else d = d.replace("Shift", "⇧").replace("Alt", isMac ? "⌥" : "Alt");
    return `<kbd>${d}</kbd>`;
  });
  return `<span class="shortcut-keys">${parts.join("")}</span>`;
}
