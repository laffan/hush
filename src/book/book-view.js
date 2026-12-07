/**
 * Book view — a project read and written as a book: a two-page spread
 * with pages that turn, the documents' own editors set in the book's own
 * type (book-reader.js and the modules it names).
 *
 * Opened from a project's row menu ("Open Book View") and the command
 * palette. It takes over the window as the Project Overview does:
 * `body.book-view-active` hides what is underneath, `__hushBookViewId`
 * makes it a pane context of its own (`bk:<projectId>`), and
 * `book-view-opened` / `-closed` tell the pane manager. Unlike the
 * Overview it stays put when the files panel opens: the panel slides
 * over the book rather than pushing it aside. Docked panes do take their
 * edge, and the spread re-lays itself in what is left.
 *
 * Around the spread: the book's name across the top, with its style
 * ("Aa", book-style-panel.js) and a close button; the slider along the
 * foot (book-slider.js); a tray on the right edge (book-supporting.js;
 * the right-sidebar shortcut toggles it) with a search over the book and
 * its supporting material, which opens into panes of the book's own.
 *
 * Turning: → ← ↑ ↓, Page Up / Down and Space when no page has the
 * keyboard; Page Up / Down while writing; a tap or click beside the
 * pages; a swipe; a scroll or trackpad swipe. Escape lets go of the
 * keyboard, then closes the style popover or the material, then the book.
 *
 * Kept per desk (`settings.bookByDesk`): which book, where in it, and
 * whether it was open — so it is open again after a relaunch and on
 * coming back to the desk. The style is per book (`settings.bookStyles`).
 */
import { bookProject, readBookStyle, saveBookStyle, readBookPlace, saveBookPlace } from "./book-model.js";
import { createReader } from "./book-reader.js";
import { createStylePanel } from "./book-style-panel.js";
import { createSupporting } from "./book-supporting.js";

const PLACE_MS = 800;
const STYLE_SAVE_MS = 600;
const RESTYLE_MS = 120;

let state = null;
let wired = false;
let bookId = null;
let deskAtOpen = null;
let host = null;
let reader = null;
let stylePanel = null;
let supporting = null;
let resizeObs = null;
let placeTimer = null;
let pendingPlace = null;
let styleSaveTimer = null;
let restyleTimer = null;
let refreshTimer = null;
let relayoutTimer = null;
let style = null;

export const isBookViewOpen = () => !!bookId;
export const bookViewProjectId = () => bookId;

function somethingIsOpen() {
  return !!(state.currentFileId || state.currentProjectId || state.currentNotebookFileId
    || state.currentPdfFileId || state.currentStackFileId || state.currentLocalSync);
}

function wire() {
  if (wired) return;
  wired = true;
  // Opening a file, or the Project Overview, replaces the book.
  const close = () => { if (bookId && somethingIsOpen()) void closeBookView(); };
  for (const ev of ["file-opened", "notebook-open", "pdf-open", "stack-open"]) state.on(ev, close);
  state.on("project-overview-opened", () => { if (bookId) void closeBookView(); });
  state.on("multi-select-changed", () => { if (bookId && (state.selectedDocIds || []).length >= 2) void closeBookView(); });
  state.on("files-changed", scheduleRefresh);
  state.on("panes-changed", () => { if (bookId) markPanes(); });
  state.on("style-changed", () => reader?.recolor());
  // A desk switch puts the book away as it stands, open, for coming back.
  state.on("active-desk-changed", () => { if (bookId) void closeBookView({ keepOpen: true }); });
  state.on("desk-overview-restore", (deskId) => restoreForDesk(deskId || state.settings?.activeDeskId));
  // The right-sidebar shortcut (main.js's toggle-overview-panel).
  state.on("book-toggle-supporting", () => { if (supporting) supporting.setOpen(!supporting.isOpen()); });
  document.addEventListener("keydown", onKey, true);
}

/** At launch: the book this desk had open, open again. */
export function initBookView(appState) {
  state = appState;
  wire();
  if (state.isSecondaryWindow) return;
  setTimeout(() => restoreForDesk(state.settings?.activeDeskId), 0);
}

function restoreForDesk(deskId) {
  if (!state || state.isSecondaryWindow || bookId) return;
  const pl = readBookPlace(state.settings, deskId);
  if (pl?.open && bookProject(state, pl.projectId)) void openBookView(state, pl.projectId, { place: pl, restore: true });
}

/** Open a project as a book. `opts.place` (`{ fileId, offset }`) opens it
 *  there; otherwise where this desk last left it. Opened by hand (not
 *  `opts.restore`, a desk or a launch bringing it back), it closes the
 *  files panel: the book wants the window. */
export async function openBookView(appState, projectId, opts = {}) {
  state = appState;
  wire();
  const project = bookProject(state, projectId);
  if (!project || bookId === projectId) return;
  if (bookId) await closeBookView();
  if (state.selectedDocIds?.length) state.clearSelectedDocs();
  try {
    const m = await import("../project-overview/project-overview.js");
    if (m.isProjectOverviewOpen()) m.closeProjectOverview();
  } catch { /* Overview not loaded */ }
  import("../pdf/pdf-shelf.js").then((m) => m.closePdfShelf()).catch(() => {});
  if (state.dirty) await state.saveCurrentFile();
  await state.clearActiveFile();

  if (!opts.restore && !document.getElementById("panel-overlay")?.classList.contains("hidden")) state.emit("hide-panel");

  bookId = projectId;
  deskAtOpen = state.settings?.activeDeskId || null;
  window.__hushBookViewId = projectId;
  document.body.classList.add("book-view-active");
  style = readBookStyle(state.settings, projectId);
  const els = buildHost(project);
  const stored = readBookPlace(state.settings, deskAtOpen);
  const place = opts.place || (stored?.projectId === projectId ? stored : null);
  persistPlace({ projectId, open: true, fileId: place?.fileId || null, offset: place?.offset || 0 });
  reader = createReader(state, els, {
    project,
    style,
    onPlace: (pl) => { pendingPlace = pl; clearTimeout(placeTimer); placeTimer = setTimeout(flushPlace, PLACE_MS); },
  });
  state.emit("book-view-opened", projectId);
  markPanes();
  const mine = reader;
  await reader.open(place);
  if (reader !== mine) return;
  host.classList.toggle("bk-empty", reader.empty);
  resizeObs = new ResizeObserver(() => {
    clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(() => void reader?.relayout(), 120);
  });
  resizeObs.observe(els.stage);
}

function buildHost(project) {
  host = document.createElement("div");
  host.className = "book-view";
  host.innerHTML = `
    <header class="bk-head">
      <div class="bk-head-title"></div>
      <div class="bk-head-tools">
        <button type="button" class="bk-tool bk-style-btn" aria-label="Book style" aria-expanded="false">Aa</button>
        <button type="button" class="bk-tool bk-close" aria-label="Close Book View">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        </button>
      </div>
    </header>
    <div class="bk-stage"><div class="bk-spread"></div><div class="bk-empty-note">This project has no documents to read yet.</div></div>
    <div class="bk-foot"></div>
    <div class="bk-measure" aria-hidden="true"></div>`;
  host.querySelector(".bk-head-title").textContent = project.name || "Book";
  document.getElementById("app")?.appendChild(host);
  host.querySelector(".bk-close").addEventListener("click", () => void closeBookView({ back: true }));
  stylePanel = createStylePanel(host.querySelector(".bk-style-btn"), { onChange: onStyle });
  stylePanel.setStyle(style);
  supporting = createSupporting(host, state, {
    onOpen: openPane,
    searchBook: (terms) => reader?.search(terms) || [],
    onReveal: (fileId, from, to) => reader?.reveal(fileId, from, to),
  });
  supporting.render(project);
  const stage = host.querySelector(".bk-stage");
  wireGestures(stage);
  return {
    root: host,
    stage,
    spread: host.querySelector(".bk-spread"),
    measure: host.querySelector(".bk-measure"),
    slider: host.querySelector(".bk-foot"),
  };
}

/** Put the book away. `keepOpen` (a desk switch) remembers it as open.
 *  `back` (closed by hand: its close button or Escape) goes back to the
 *  writing: the document the page on screen belongs to opens with that
 *  page's first line at the top, and the files panel opens. */
export async function closeBookView(opts = {}) {
  if (!bookId) return;
  const closed = bookId;
  const r = reader;
  const h = host;
  const place = r?.place();
  clearTimeout(placeTimer);
  clearTimeout(restyleTimer);
  clearTimeout(refreshTimer);
  clearTimeout(relayoutTimer);
  if (styleSaveTimer) { clearTimeout(styleSaveTimer); styleSaveTimer = null; void saveBookStyle(state, closed, style); }
  persistPlace({ projectId: closed, open: !!opts.keepOpen, ...(place || pendingPlace || {}) }, deskAtOpen);
  pendingPlace = null;
  bookId = null;
  reader = null;
  host = null;
  window.__hushBookViewId = null;
  document.body.classList.remove("book-view-active");
  resizeObs?.disconnect();
  resizeObs = null;
  stylePanel?.destroy();
  supporting?.destroy();
  stylePanel = supporting = null;
  state.emit("book-view-closed", closed);
  markPanes();
  try { await r?.destroy(); } finally { h?.remove(); }
  if (opts.back) await backToWriting(place);
}

async function backToWriting(place) {
  state.emit("show-files-panel");
  if (!place?.fileId || somethingIsOpen()) return;
  await state.openFile(place.fileId);
  const view = state.currentFileId === place.fileId ? state.editor?.view : null;
  if (!view) return;
  const { EditorView } = await import("@codemirror/view");
  const at = Math.max(0, Math.min(place.offset || 0, view.state.doc.length));
  requestAnimationFrame(() => view.dispatch({
    selection: { anchor: at },
    effects: EditorView.scrollIntoView(at, { y: "start" }),
  }));
}

/** Write the book's unsaved words now (the background flush). */
export const flushBookView = () => reader?.flush() || Promise.resolve();

/** A sync changed files on disk: documents with nothing unsaved take the
 *  new text (sync/desk-reload.js). */
export async function refreshBookFromDisk() {
  const project = bookId ? bookProject(state, bookId) : null;
  if (project) await reader?.refresh(project, { disk: true });
}

// ── Persistence ────────────────────────────────────────────────────

function persistPlace(place, deskId = deskAtOpen) {
  if (!deskId) return;
  // A second window shows a book without making it the desk's.
  const patch = state.isSecondaryWindow ? { ...place, open: undefined } : place;
  if (patch.open === undefined) delete patch.open;
  void saveBookPlace(state, deskId, patch);
}

function flushPlace() {
  placeTimer = null;
  if (!bookId || !pendingPlace) return;
  persistPlace({ projectId: bookId, ...pendingPlace });
  pendingPlace = null;
}

function onStyle(next) {
  style = next;
  clearTimeout(restyleTimer);
  restyleTimer = setTimeout(() => void reader?.restyle(style), RESTYLE_MS);
  clearTimeout(styleSaveTimer);
  const id = bookId;
  styleSaveTimer = setTimeout(() => { styleSaveTimer = null; void saveBookStyle(state, id, style); }, STYLE_SAVE_MS);
}

function scheduleRefresh() {
  if (!bookId) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (!bookId) return;
    const project = bookProject(state, bookId);
    if (!project) { if ((state.fileTree || []).length) void closeBookView(); return; }
    host?.querySelector(".bk-head-title")?.replaceChildren(document.createTextNode(project.name || "Book"));
    supporting?.render(project);
    void reader?.refresh(project).then(() => host?.classList.toggle("bk-empty", !!reader?.empty));
  }, 250);
}

// ── Panes ──────────────────────────────────────────────────────────

async function openPane(node) {
  if (!bookId) return;
  const { createPane } = await import("../pane/pane-manager.js");
  await createPane(node.fileId, node.name, node.type,
    window.innerWidth * 0.62, window.innerHeight * 0.2, { ownerContext: "bk:" + bookId });
  markPanes();
}

/** Panes that aren't the book's are kept off it — the pane manager hides
 *  all but pinned ones already; `.bk-away` covers those (book-view.css). */
function markPanes() {
  const ctx = bookId ? "bk:" + bookId : null;
  import("../pane/pane-state.js").then(({ panes }) => {
    for (const [, p] of panes) p.el?.classList.toggle("bk-away", !!ctx && p.ownerContext !== ctx);
  }).catch(() => {});
  // The dock space the book is placed by counts only its own panes while
  // it's up (pane-dock.js#publishDockCssVars): re-publish on the way in
  // and out, and re-lay the docked panes that are back.
  import("../pane/pane-dock.js").then((m) => { m.publishDockCssVars(); if (!ctx) m.reflowAllDockedPanes(); }).catch(() => {});
}

// ── Keys and gestures ──────────────────────────────────────────────

function stop(e) { e.preventDefault(); e.stopPropagation(); }

function onKey(e) {
  if (!bookId || !reader || e.defaultPrevented) return;
  const a = document.activeElement;
  // The keyboard is elsewhere — a pane, the files panel, the palette.
  if (a && a !== document.body && !host?.contains(a)) return;
  const writing = reader.hasFocus();
  // The tray's search field: Escape clears it (its own handler), then
  // closes the tray.
  if (a?.matches?.(".bk-support-search input")) {
    if (e.key === "Escape" && !a.value) { stop(e); supporting?.setOpen(false); }
    return;
  }
  if (e.key === "Escape") {
    stop(e);
    if (stylePanel?.isOpen()) stylePanel.close();
    else if (writing || (a && a !== document.body)) { reader.blur(); a?.blur?.(); }
    else if (supporting?.isOpen()) supporting.setOpen(false);
    else void closeBookView({ back: true });
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (writing) {
    if (e.key === "PageDown" || e.key === "PageUp") { stop(e); void reader.turnWithCaret(e.key === "PageDown" ? 1 : -1); }
    return;
  }
  if (a?.matches?.("input, textarea, select, [contenteditable='true']")) return;
  const fwd = ["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) || (e.key === " " && !e.shiftKey);
  const back = ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) || (e.key === " " && e.shiftKey);
  if (!fwd && !back) return;
  if (a && a !== document.body && a.matches?.("button") && e.key === " ") return;
  stop(e);
  void (fwd ? reader.next() : reader.prev());
}

function wireGestures(stage) {
  // A tap or click beside the pages turns them: right half on, left back.
  stage.addEventListener("click", (e) => {
    if (e.target !== stage || !reader) return;
    // The press that closed the tray only closes it.
    if (supporting?.justClosed()) return;
    const r = stage.getBoundingClientRect();
    void (e.clientX > r.left + r.width / 2 ? reader.next() : reader.prev());
  });
  // A sideways swipe with a finger.
  let start = null;
  stage.addEventListener("pointerdown", (e) => {
    start = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  });
  stage.addEventListener("pointerup", (e) => {
    if (!start || !reader) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const quick = performance.now() - start.t < 700;
    start = null;
    if (quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) void (dx < 0 ? reader.next() : reader.prev());
  });
  stage.addEventListener("pointercancel", () => { start = null; });
  // A scroll wheel or a trackpad swipe: one turn per gesture.
  let acc = 0;
  let lockUntil = 0;
  let idle = null;
  stage.addEventListener("wheel", (e) => {
    if (e.ctrlKey || !reader) return;
    e.preventDefault();
    clearTimeout(idle);
    idle = setTimeout(() => { acc = 0; }, 220);
    const now = performance.now();
    if (now < lockUntil) return;
    acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(acc) < 90) return;
    const dir = Math.sign(acc);
    acc = 0;
    lockUntil = now + 500;
    void (dir > 0 ? reader.next() : reader.prev());
  }, { passive: false });
}
