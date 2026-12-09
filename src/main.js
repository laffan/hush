import { preserveWindowSettings } from "./state/session-state.js";
import { createEditor } from "./editor/editor.js";
import { createSidebar } from "./sidebar/sidebar.js";
import { findNodeByFileId } from "./state/tree-helpers.js";
import { setupTauriIntegration } from "./tauri-bridge.js";
import { isIOS } from "./settings/settings-ui.js";
import { getThemeById } from "./themes/index.js";
import { resolveStyleForAppearance } from "./sidebar/styles-panel.js";
import { setupFileDrop } from "./editor/file-drop.js";
import { initZenFocus } from "./editor/zen-focus.js";
import { initSelectionFocus } from "./editor/selection-focus.js";
import { initShuffleEditor } from "./editor/shuffle-editor.js";
import { dispatchDomShortcut, matchesDomEvent } from "./shortcuts.js";
import { buildEditorCommands } from "./editor/commands.js";
import { toggleCommandPalette, openFilePalette } from "./command-palette.js";
import { fontFallbacks, themeBackgrounds, themeForegrounds, hexLuminance, updatePrivateBoxColor, applyFontFamily } from "./theme-colors.js";
import { applyNotebookSettings, previewNotebookStyle, setNotebookLeftInset } from "./notebook/notebook-bridge.js";
import { setupModeSwitching } from "./main-modes.js";
import { installAppListeners } from "./main-listeners.js";
import { initPaneManager } from "./pane/pane-manager.js";
import { initCmdButton } from "./cmd-button.js";
import { initCmdHeldSliders } from "./cmd-held-sliders.js";
import { applyActiveStyle, applyFocusModeOpacity, syncWindowStyle, handleOAuthCode } from "./style-application.js";
import { installWindowShortcuts, installActivationFocus } from "./window-shortcuts.js";
import { installInlineTextCommands } from "./editor/textarea-commands.js";
import { installTripleTapTriggers } from "./triple-tap-triggers.js";
import { setTooltipsEnabled } from "./tooltips.js";
import { installBackgroundFlush } from "./state/background-flush.js";
import { setupMultiWindow } from "./multi-window.js";
import { bootAppState } from "./main-boot.js";
import { phase, phaseSync, finishStartupTrace, installStartupTraceBridge } from "./startup-trace.js";
import "./font-imports.js";
import { setPinnedOutlineEditorFactory } from "./editor/plugins/outline-view.js";
import { createPinnedOutlineEditor } from "./editor/outline-pinned-editor.js";
import { initCards } from "./cards/cards-init.js";
import { initOutlineCanvas } from "./outline/outline-canvas-element.js";
import { isMidnightActive } from "./midnight/midnight-mode.js";
import { wireSystemTextChecks } from "./editor/system-text-checks.js";

// A pinned outline's panel holds a full doc surface built by the pane
// editor factory; outline-view.js can't import that without closing an
// import cycle through the shared extension list, so it is handed over
// here, before the first editor exists.
setPinnedOutlineEditorFactory(createPinnedOutlineEditor);
// Cards hold the same kind of editor, and the canvas reaches them
// through a window bridge (cards/cards-init.js) — as it reaches the
// outline it draws in place of painting one.
initCards();
initOutlineCanvas();

async function init() {
  const IS_TAURI = typeof window !== "undefined" && window.__TAURI_INTERNALS__;
  // Reads settings + the library, starts the logs, paints the shell in
  // the user's colours. See main-boot.js.
  const state = await bootAppState(IS_TAURI);

  const editorContainer = document.getElementById("editor-container");
  const notebookContainer = document.getElementById("notebook-container");
  const stackContainer = document.getElementById("stack-container");
  const editor = phaseSync("create editor", () => createEditor(editorContainer, state));
  state.setEditor(editor);

  // "In the trash" banner — pinned above the editor whenever the active
  // file is a doc that lives in a Trash folder. Pairs with the editor's
  // setReadOnly() lock so trashed content can be read but not edited
  // (autosave would otherwise quietly write changes into a file the
  // user has already chosen to throw away). Restore (Remove from trash)
  // or Permanently Delete actions live on the sidebar row's menu.
  const trashBanner = document.createElement("div");
  trashBanner.id = "trash-banner";
  trashBanner.className = "trash-banner hidden";
  trashBanner.textContent = "In the Trash — read only";
  editorContainer.parentElement?.insertBefore(trashBanner, editorContainer);

  // Synchronous on purpose. This runs off teardown events, where the
  // surface pointers are mid-flight by design (an unmount event is
  // emitted *before* the matching `current*` is nulled), so it has to
  // read them in the same tick it was called in — an `await` here let a
  // banner computed from the outgoing file land after the pass that had
  // already cleared it. `findNodeByFileId` is imported at the top of
  // this module, so there was never anything to wait for.
  function syncTrashLock() {
    if (!state.editor) return;
    const fileId = state.currentNotebookFileId || state.currentFileId;
    let inTrash = false;
    if (fileId) {
      const node = findNodeByFileId(state.fileTree, fileId);
      if (node && state.isInTrash(node.id)) inTrash = true;
    }
    // Only the doc editor carries the readOnly compartment; the notebook
    // canvas gates input via the body-level class instead.
    state.editor.setReadOnly(inTrash && !state.currentNotebookFileId);
    trashBanner.classList.toggle("hidden", !inTrash);
    document.body.classList.toggle("file-in-trash", inTrash);
  }
  for (const ev of [
    "file-opened", "notebook-open", "notebook-unmount",
    // `clearActiveFile` ends on "no-file-state" — the event a deleted
    // open file arrives on. Without it the banner raised while the file
    // was still open, on its way into the Trash, had nothing to take it
    // back down again.
    "no-file-state",
    // Restore / Permanently Delete fire `files-changed` after the move —
    // re-evaluate so a file restored back into the inbox loses the banner
    // without needing to be re-opened.
    "files-changed",
  ]) state.on(ev, syncTrashLock);
  syncTrashLock();

  import("./google-docs/link-bar.js").then((m) => m.initLinkBar(state)).catch((e) => console.warn("[google-docs] link-bar mount failed", e));

  // Cmd-drag a selection out of the main editor to drop into a pane or
  // notebook canvas (same behaviour as pane editors).
  const { attachEditorTextDrag } = await phase("text drag", () => import("./pane/text-drag.js"));
  attachEditorTextDrag(editor.view, editorContainer);
  // Cmd-drag also works on image chips / raw image refs — route them via
  // the same text-drag pipeline so the markdown ref is inserted at the
  // drop point (the receiving editor re-decorates it).
  const { attachImageDrag } = await phase("image drag", () => import("./editor/plugins/image-decorator.js"));
  attachImageDrag(editor.view, editorContainer, state);

  // Emit content-change events so floating panes can sync.
  // Patch markDirty to also fire "doc-content-changed" — this is called
  // by the editor's updateListener on every docChanged event.
  const _origMarkDirty = state.markDirty.bind(state);
  state.markDirty = function() {
    _origMarkDirty();
    state.emit("doc-content-changed");
  };
  await phase("mount initial surface", () => setupModeSwitching(state));

  // Restore mode states (typewriter, DRY) that were loaded from settings
  if (state.typewriterMode || state.dryMode || state.ratchetMode) {
    state.emit("mode-changed");
  }

  // Restore scroll position after content is loaded
  if (state.runtime.pendingScrollPosition != null && state.editor) {
    requestAnimationFrame(() => {
      state.editor.view.scrollDOM.scrollTop = state.runtime.pendingScrollPosition;
      state.runtime.pendingScrollPosition = null;
    });
  }

  installActivationFocus(state, notebookContainer);

  // Track CMD held state on the body so the column resizers (and any
  // future modifier-gated affordance) can reveal themselves only while
  // the user is intentionally reaching for them.
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey) document.body.classList.add("cmd-held");
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === "Meta" || e.key === "Control" || (!e.metaKey && !e.ctrlKey)) {
      document.body.classList.remove("cmd-held");
    }
  });
  window.addEventListener("blur", () => document.body.classList.remove("cmd-held"));

  // Window-level keyboard shortcut fallback (for when focus is outside editor)
  const windowCommands = buildEditorCommands();
  installWindowShortcuts(state, windowCommands);
  installInlineTextCommands(state);
  // From anywhere: triple-tap Shift opens Courier, Option runs Write Now,
  // Command toggles Edge Lights.
  installTripleTapTriggers(state);

  // Sidebar toggle (left panel) — single Files panel now.
  state.on("toggle-left-panel", () => {
    const po = document.getElementById("panel-overlay");
    if (!po) return;
    if (!po.classList.contains("hidden")) {
      state.emit("hide-panel");
    } else {
      state.emit("show-files-panel");
    }
  });

  state.on("toggle-overview-panel", async () => {
    // Project Overview takeover: there is no Overview panel of its own
    // to toggle, and the surface underneath is hidden — leave it alone.
    if (document.body.classList.contains("project-overview-active")) return;
    // Book View: its supporting-material drawer. The book's own panes
    // float over it, so the book keeps the shortcut even when one of
    // them was last active.
    if (document.body.classList.contains("book-view-active")) { state.emit("book-toggle-supporting"); return; }
    // A focused docked pane owns the shortcut: its own sidebar — the
    // Overview for a doc, the shelf for a notebook or a PDF.
    {
      const { panes, activePaneId } = await import("./pane/pane-state.js");
      const ap = activePaneId ? panes.get(activePaneId) : null;
      if (ap && ap.docked && !ap.gutter) {
        if (ap.editor?.view) {
          const { togglePaneOverview } = await import("./pane/pane-overview.js");
          if (togglePaneOverview(ap, state)) return;
        } else if (ap.pdfViewer?.toggleShelf) { ap.pdfViewer.toggleShelf(); return; }
        else {
          const grip = ap.el?.querySelector(".notebook-shelf button");
          if (grip) { grip.click(); return; }
        }
      }
    }
    // Stack mode: toggle the active item's sidebar
    if (state.currentStackFileId) {
      import("./stack/stack-bridge.js").then(async ({ getStackInstance }) => {
        const inst = getStackInstance(); const a = inst?.getActiveItem(); if (!a) return;
        const ld = inst._liveColumns.get(a.id);
        if (a.fileType === "notebook" && ld?.canvas) { const g = ld.canvas.container?.querySelector(".notebook-shelf button"); if (g) g.click(); }
        else if (a.fileType === "pdf" && ld?.pdfViewer?.toggleShelf) ld.pdfViewer.toggleShelf();
        else if ((a.fileType === "document" || a.fileType === "project") && ld?.editor?.view) {
          const col = document.querySelector(`.stack-column[data-item-id="${a.id}"] .stack-column-content`);
          if (col) { const { toggleStackDocOverview } = await import("./stack/stack-doc-overview.js"); toggleStackDocOverview(col, ld.editor.view); }
        }
      });
      return;
    }
    if (state.currentPdfFileId) { state.emit("pdf-toggle-shelf"); return; }
    if (state.currentNotebookFileId) { state.emit("notebook-toggle-shelf"); return; }
    // In a doc / project that has a gutter, the shelf shortcut targets the
    // GUTTER's shape shelf — the gutter is the notebook surface the user
    // annotates with, so that's the intended target regardless of which pane
    // currently holds focus. The doc / project Overview stays reachable via its
    // edge trigger and the "Overview" command.
    {
      const { panes } = await import("./pane/pane-state.js");
      const ctx = state.currentProjectId ? "pj:" + state.currentProjectId
        : state.currentFileId ? "doc:" + state.currentFileId : "";
      let gutterPane = null;
      if (ctx) {
        for (const [, p] of panes) {
          if (p.gutter && p.ownerContext === ctx) { gutterPane = p; break; }
        }
      }
      if (gutterPane) {
        const grip = gutterPane.notebook?.container?.querySelector(".notebook-shelf button")
          || gutterPane.el?.querySelector(".notebook-shelf button");
        if (grip) { grip.click(); return; }
      }
    }
    const rp = document.getElementById("right-panel-overlay");
    if (!rp) return;
    if (rp.classList.contains("hidden")) state.emit("show-overview");
    else state.emit("hide-overview");
  });

  // Initial focus
  editor.focus();

  phaseSync("create sidebar", () => createSidebar(state));
  setupFileDrop(state);
  initZenFocus(state);
  initSelectionFocus(state);
  initShuffleEditor(state);
  // Listing view shown when 2+ docs are multi-selected in the sidebar.
  import("./multi-select-view.js").then(({ initMultiSelectView }) => initMultiSelectView(state));
  // PDF Shelf — editor-area gallery opened from a PDFs folder's row menu.
  import("./pdf/pdf-shelf.js").then(({ initPdfShelf }) => initPdfShelf(state));
  // PDF bookmarks — deep-link navigation + the notebook link-click hook.
  import("./pdf/pdf-bookmarks.js").then(({ initPdfBookmarks }) => initPdfBookmarks(state));
  // Notebook bookmarks — `hush-nb://` links from Docs and canvases.
  import("./notebook/bookmark-links.js").then(({ initNotebookBookmarkLinks }) => initNotebookBookmarkLinks(state));
  // Zotero link menu — Cmd+click on a zotero:// link offers "Open in
  // Zotero" / "Open in Hush" / "Download to Hush" (+ notebook hook).
  import("./links/zotero-link-menu.js").then(({ initZoteroLinkMenu }) => initZoteroLinkMenu(state));
  // Initialize floating pane system (includes global click-outside-to-deactivate)
  phaseSync("floating panes", () => initPaneManager(state));
  // Book view — a project as a book; reopens the book this desk left open.
  import("./book/book-view.js").then(({ initBookView }) => initBookView(state));
  // The app is on screen now: the initial surface is mounted, the sidebar
  // is built and the pane system is live. Everything below this line is
  // wiring the user can't see, so the splash comes down here rather than
  // at the end of init().
  revealApp(state);
  // Document bodies the boot listing left on disk — the sidebar's tab,
  // heading and card rows read them out of `state.files`.
  import("./state/document-bodies.js").then(({ hydrateDocumentBodies }) => hydrateDocumentBodies(state));
  // Sticky notes — temporary reminders floating above every surface.
  import("./sticky/sticky-notes.js").then(({ initStickyNotes }) => initStickyNotes(state));
  // Wall clock — "Toggle clock"; mounts only while switched on.
  import("./clock/wall-clock.js").then(({ initWallClock }) => initWallClock(state));
  // Midnight mode — its 8am end, and sibling windows' toggles.
  import("./midnight/midnight-controller.js").then(({ installMidnightMode }) => installMidnightMode(state));
  // Night Vision — its layers, its 8am end, and sibling windows' toggles.
  import("./night-vision/night-vision-controller.js").then(({ installNightVision }) => installNightVision(state));
  // Home screen widgets — keeps their snapshot of recent desks and files current.
  import("./widgets/widget-publish.js").then(({ installWidgetPublisher }) => installWidgetPublisher(state));
  // YOU ARE HERE — one marker per desk; save-pipeline detection +
  // one-per-desk enforcement (see src/you-are-here.js).
  import("./you-are-here.js").then(({ initYouAreHere }) => initYouAreHere(state));
  // The to-do button in the editor's upper right, while the Doc in front
  // has an outstanding to-do (todo/todo-editor-button.js).
  import("./todo/todo-editor-button.js").then(({ installTodoEditorButton }) => installTodoEditorButton(state));
  // Session history journal — records workspace states (open surface,
  // pane layout, focus) for the History panel's 100-step timeline.
  import("./state/history-journal.js").then(({ initHistoryJournal }) => initHistoryJournal(state));

  // iOS-only on-screen Cmd button (gated by `showCmdButton` setting); plus pencil bridge on iOS Tauri.
  initCmdButton(state);
  initCmdHeldSliders(state);
  if (IS_TAURI) import("./notebook/pencil-bridge.js").then((m) => m.initPencilBridge?.(state)).catch(() => {});

  // Local Sync watcher — refresh the files panel when mounted folders
  // change on disk, and reload the open file if it was the one that
  // changed.
  if (IS_TAURI) {
    const { startLocalSyncWatcher } = await import("./sync/local-sync.js");
    startLocalSyncWatcher(state, async () => {
      try { (await import("./sidebar/files-panel-local-sync.js")).invalidateLocalSyncCache(); } catch (_) {}
      try { (await import("./sidebar/files-panel.js")).refreshFilesPanel(state); }
      catch (e) { console.warn("Failed to refresh files panel after local-sync change:", e); }
    }).catch((e) => console.warn("Failed to start local-sync watcher:", e));

    // Settings window fires this after add/remove. We update
    // state.settings.localSyncFolders directly from the payload (no
    // round-trip through get_settings) and then refresh the files panel
    // so the sidebar reflects the change immediately.
    try {
      const { listen } = await import("@tauri-apps/api/event");
      await listen("local-sync-folders-updated", async (event) => {
        const payload = event?.payload;
        if (payload && Array.isArray(payload.folders)) {
          state.settings.localSyncFolders = payload.folders;
        } else {
          // Fallback — older settings window builds don't include the
          // payload, so pull fresh settings as a safety net.
          try {
            const { invoke } = await import("@tauri-apps/api/core");
            const fresh = await invoke("get_settings");
            if (fresh) Object.assign(state.settings, fresh);
          } catch (_) {}
        }
        try {
          const { refreshFilesPanel } = await import("./sidebar/files-panel.js");
          refreshFilesPanel(state);
        } catch (e) {
          console.error("Failed to refresh files panel:", e);
        }
      });
    } catch (e) {
      console.error("Failed to listen for local-sync-folders-updated:", e);
    }
  }

  // Sync notebook left inset with the sidebar's edge as drawn — the grip strip stays visible even when the panel body is
  // collapsed. Read from the sidebar's live box, and on every frame of its width transition and of a resize drag (the
  // ResizeObserver below), so a toolbar on the left edge moves with the sidebar instead of jumping ahead of it.
  function syncNotebookInset() {
    if (!state.currentNotebookFileId) return;
    const po = document.getElementById("panel-overlay");
    const panelOpen = po && !po.classList.contains("hidden");
    const panelW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--panel-width"), 10) || 300;
    const gripW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--sidebar-grip-width"), 10) || 24;
    const drawn = po ? po.getBoundingClientRect().right : 0;
    setNotebookLeftInset(drawn > 0 ? Math.round(drawn) : (panelOpen ? panelW : gripW));
  }
  function syncStackInset() {
    if (!state.currentStackFileId) return;
    const po = document.getElementById("panel-overlay");
    const open = po && !po.classList.contains("hidden") && po.classList.contains("panel-inset");
    const cs = getComputedStyle(document.documentElement);
    const sb = open ? (parseInt(cs.getPropertyValue("--panel-width"), 10) || 300) : 0;
    const de = parseInt(cs.getPropertyValue("--pane-dock-left-edge"), 10) || 0;
    stackContainer.style.left = Math.max(sb, de) + "px";
  }
  const panelObs = new MutationObserver(() => { syncNotebookInset(); syncStackInset(); });
  panelObs.observe(document.getElementById("panel-overlay"), { attributes: true, attributeFilter: ["class"] });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => syncNotebookInset()).observe(document.getElementById("panel-overlay"));
  state.on("stack-open", syncStackInset);
  document.addEventListener("pane-dock-changed", syncStackInset);

  // Panel inset mode — wide viewports inset the sidebar alongside the editor; narrow ones overlay with pin + click-outside.
  const panelOverlay = document.getElementById("panel-overlay");
  const OVERLAY_BREAKPOINT = 700;
  function updatePanelMode() {
    const w = window.innerWidth;
    if (w > OVERLAY_BREAKPOINT) {
      panelOverlay.classList.add("panel-inset");
      panelOverlay.classList.remove("panel-overlay-mode");
      document.body.classList.add("wide-viewport");
    } else {
      panelOverlay.classList.remove("panel-inset");
      panelOverlay.classList.add("panel-overlay-mode");
      document.body.classList.remove("wide-viewport");
    }
  }
  updatePanelMode();
  window.addEventListener("resize", updatePanelMode);
  state.on("settings-changed", updatePanelMode);

  // Re-apply column layout (makeSpaceForPanes etc.) + keep CSS vars in sync.
  state.on("settings-changed", () => { if (state.runtime.columnResizeHandler) state.runtime.columnResizeHandler(); applyFocusModeOpacity(state); });

  // Mirror the "Show Tooltips" setting into the global tooltip helper so
  // every gated [data-tooltip] element gets / loses its native title attr.
  setTooltipsEnabled(!!state.settings.showTooltips);
  state.on("settings-changed", () => setTooltipsEnabled(!!state.settings.showTooltips));
  // The system's own spelling / grammar underlines in doc surfaces.
  wireSystemTextChecks(state);

  // The full-height .sidebar-grip on the panel's right edge is the sole
  // open/close affordance now — the left-edge hover trigger and the
  // floating circular toggle are both gone.
  import("./ui/right-panel-setup.js").then(m => m.setupRightPanel(state));
  // Comments panel rides the left edge of the outline, sharing its toggle.
  import("./ui/comments-panel.js").then(m => m.setupCommentsPanel(state));
  // Phone-only edge swipes: left→right opens the files sidebar, right→left
  // opens the outline / shelf for the active file type.
  import("./ui/mobile-swipe.js").then(m => m.initMobileSwipe(state));

  // Save scroll position periodically (debounced on scroll). Tracks
  // the current file under `docScrollPositions[fileId]` so switching
  // away and back lands the reader where they left off; also writes
  // `scrollPosition` for the legacy boot-time restore path.
  let scrollSaveTimer = null;
  if (state.editor) {
    state.editor.view.scrollDOM.addEventListener("scroll", () => {
      clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(() => {
        const scrollTop = state.editor.view.scrollDOM.scrollTop;
        const fileId = state.currentFileId;
        const patch = { scrollPosition: scrollTop };
        if (fileId) {
          const positions = { ...(state.settings.docScrollPositions || {}) };
          positions[fileId] = scrollTop;
          // FIFO-trim — `delete` + reinsert isn't worth the churn since
          // we re-touch the key on every save anyway, so just drop the
          // oldest entries once we drift past 100.
          const keys = Object.keys(positions);
          if (keys.length > 100) {
            for (const k of keys.slice(0, keys.length - 100)) delete positions[k];
          }
          patch.docScrollPositions = positions;
        }
        state.updateSettings(patch);
      }, 1000);
    });
  }
  // Force every unsaved surface to disk on the way out — iPadOS can
  // reclaim a backgrounded webview, and the reload restores from disk.
  installBackgroundFlush(state);
  // Also save session state when the window becomes hidden
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      state.saveSessionState();
    }
    // iPad: reset zoom level and refresh background when returning from another app
    if (document.visibilityState === "visible" && isIOS()) {
      const viewport = document.querySelector('meta[name="viewport"]');
      if (viewport) {
        // Force viewport reset by toggling the meta tag
        const content = viewport.getAttribute("content");
        viewport.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover");
        // Ensure visualViewport scale is reset
        if (window.visualViewport && window.visualViewport.scale !== 1) {
          viewport.setAttribute("content", content);
          requestAnimationFrame(() => {
            viewport.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover");
          });
        }
      }
      // Re-apply background color to prevent black safe-area bars and to
      // repaint the sidebar / shelf chrome, whose `var(--theme-bg)`
      // surfaces read stale after a background→foreground transition on
      // iOS. Run again on the next frame so the inline nudge lands after
      // WKWebView finishes restoring its layers (a synchronous write can
      // be clobbered by the restore).
      updatePrivateBoxColor(state);
      requestAnimationFrame(() => updatePrivateBoxColor(state));
      // iOS has no filesystem watcher, so re-read the open Local Sync
      // file on foreground — the iPad stand-in for the desktop notify
      // watcher. No-ops when the buffer is dirty or unchanged.
      if (state.currentLocalSync) {
        import("./sync/local-sync.js")
          .then(m => m.refreshOpenLocalSyncFile(state))
          .catch(() => {});
      }
    }
  });

  await phase("tauri integration", () => setupTauriIntegration(state));
  import("./traffic-lights.js").then(m => m.setupTrafficLightsHoverReveal()).catch(() => {});
  // Multi-window registry + sibling-mutation listeners (desktop + native
  // iPad multi-window). Cross-window live sync rides this.
  await phase("multi-window registry", () => setupMultiWindow(state));

  // Apply initial always-on-top setting
  if (IS_TAURI) {
    const { invoke } = await import("@tauri-apps/api/core");
    if (state.settings.alwaysOnTop) {
      await invoke("set_always_on_top", { onTop: true })
        .catch((e) => console.warn("set_always_on_top failed:", e));
    }
  }

  // Listen for settings updates from the settings window
  if (IS_TAURI) {
    const { listen } = await import("@tauri-apps/api/event");
    await listen("toggle-fullscreen", () => {
      state.toggleFullscreen();
    });
    // Settings → Debug → Run Sync Test. The test needs this window's
    // AppState (active desk, the real file-creation paths), and the
    // settings window is a separate webview — so it asks from there and
    // the work happens here. Only the primary window responds, or two
    // windows would each write their own probes into the same desk.
    await listen("hush-sync-test-start", async (event) => {
      if (state.isSecondaryWindow) return;
      const { runSyncTest } = await import("./sync/sync-test.js");
      await runSyncTest(state, { newDesk: !!event?.payload?.newDesk })
        .catch((e) => console.error("sync test failed:", e));
    });
    await listen("settings-updated", async (event) => {
      const newSettings = event.payload;
      // Preserve this window's per-window session keys — the settings
      // window's saved payload carries whichever lastFileId it picked
      // up at open time (typically main's), and merging it blindly
      // would restore stale session slots, even in the main window.
      const keepPerWindow = preserveWindowSettings(state.settings);
      Object.assign(state.settings, newSettings, keepPerWindow);

      // Unconditional — applyActiveStyle's Default-style branch already
      // re-applies appearance / font / size, and it repaints the editor
      // and the sidebar (--theme-bg) from the same resolver so the two
      // can't disagree. (The old `if (activeStyleId)` fork left the
      // Default style on a hand-rolled path that skipped the sidebar.)
      applyActiveStyle(state);

      // Apply visibility setting
      const { invoke } = await import("@tauri-apps/api/core");
      const vis = state.settings.visibility;
      const policy = (vis === "dock" || vis === "both") ? "regular" : "accessory";
      await invoke("set_activation_policy", { policy })
        .catch((e) => console.warn("set_activation_policy failed:", e));
      // Apply always-on-top setting
      await invoke("set_always_on_top", { onTop: !!state.settings.alwaysOnTop })
        .catch((e) => console.warn("set_always_on_top failed:", e));
      state.emit("settings-changed");
      state.emit("theme-changed");
    });

    // A desk recovered from a snapshot (Settings > Sync > Recovery).
    // The settings window already built it on disk; the main window owns
    // the live tree, so it pulls the new desk into the registry and
    // switches to it — the same finish the archive-restore modal does.
    await listen("desk-recovery-restored", async (event) => {
      if (state.isSecondaryWindow) return;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        state.fileTree = await invoke("get_file_tree");
        state.files = await invoke("list_files");
        const { syncDesksRegistryWithTree } = await import("./state/state-desks.js");
        await syncDesksRegistryWithTree(state);
        state.emit("desks-changed");
        state.emit("files-changed");
        const deskId = event.payload?.deskId;
        if (deskId) await state.setActiveDesk(deskId);
      } catch (e) {
        console.warn("recovered-desk refresh failed:", e);
      }
    });

    // Deep-link routing (file open-with + hushwriter:// companion
    // requests) lives in links/deep-link-router.js. Google OAuth uses a
    // loopback HTTP listener instead — see `oauth-callback` below.
    const { setupDeepLinks } = await import("./links/deep-link-router.js");
    await setupDeepLinks(state);

    // OAuth callback event (from the Rust loopback listener).
    await listen("oauth-callback", async (event) => {
      const { code, provider } = event.payload || {};
      if (code && provider === "google") {
        try { await handleOAuthCode(state, invoke, code); } catch (e) { console.warn("OAuth event completion failed:", e); }
      }
    });
  }

  // Opening a document applies its locked style, or reverts to the
  // desk's own (per-desk via desksMeta in `.hush/desks.json`).
  state.on("file-opened", () => {
    if (!state.currentFileId || !state.fileTree) return;
    syncWindowStyle(state);
  });

  // Switching desks repaints the editor with the new desk's saved
  // style and lands the user on whatever they last had open there —
  // without the file-open the editor would keep showing the previous
  // desk's file, which reads as a glitch ("did the switch even happen?").
  state.on("active-desk-changed", async (deskId) => {
    syncWindowStyle(state);
    const targetDeskId = deskId || state.settings.activeDeskId;
    await (await import("./state/state-desks-ops.js")).openLastFileForDesk(state, targetDeskId);
    // Desks own the Overview toggle state — restore it now that the desk's
    // last file is open (so the notebook guard sees the right surface).
    state.emit("desk-overview-restore", targetDeskId);
  });

  // Style changes (from sidebar or settings)
  state.on("style-changed", () => {
    applyActiveStyle(state);
  });

  // Style preview (hover or live edit) — temporarily apply a style
  let previewActive = false;
  state.on("style-preview", (styleObj) => {
    // Midnight mode holds every style to black and grey; a hover preview
    // would light the page up in the style's colours mid-session.
    if (isMidnightActive(state.settings)) return;
    previewActive = true;
    // Temporarily apply style overrides
    if (styleObj.fontFamily) applyFontFamily(styleObj.fontFamily);
    if (styleObj.fontSize) document.documentElement.style.setProperty("--font-size", styleObj.fontSize + "px");
    if (styleObj.lineHeight) document.documentElement.style.setProperty("--line-height", styleObj.lineHeight);
    // Apply theme first
    if (styleObj.themeId) {
      const theme = getThemeById(styleObj.themeId);
      if (theme && state.editor) state.editor.reconfigureTheme(theme.extension);
    }
    // Determine preview bg for private mode
    const overrides = styleObj.colorOverrides || {};
    const previewBg = overrides.bg || themeBackgrounds[styleObj.themeId] || null;
    const previewFg = overrides.fg || themeForegrounds[styleObj.themeId] || null;
    updatePrivateBoxColor(state, previewBg, previewFg);
    // Always update --bg to match the actual background (theme or override)
    if (previewBg) {
      document.documentElement.style.setProperty("--bg", previewBg);
      const cmEditor = document.querySelector('.cm-editor');
      if (cmEditor) cmEditor.style.backgroundColor = previewBg;
    }
    if (overrides.fg) {
      document.documentElement.style.setProperty("--style-fg", overrides.fg);
      const cmEd = document.querySelector('.cm-editor');
      if (cmEd) cmEd.style.color = overrides.fg;
      if (!overrides.cursor) document.documentElement.style.setProperty("--cursor", overrides.fg);
    }
    if (overrides.cursor) document.documentElement.style.setProperty("--cursor", overrides.cursor);
    if (overrides.selection) document.documentElement.style.setProperty("--selection", overrides.selection); else document.documentElement.style.removeProperty("--selection");
    if (overrides.links) document.documentElement.style.setProperty("--link", overrides.links); else document.documentElement.style.removeProperty("--link");
    // Notebook canvas derives its theme/font/bg from the active style.
    if (state.currentNotebookFileId) previewNotebookStyle(state, styleObj.id);
  });
  state.on("style-preview-end", () => {
    if (!previewActive) return;
    previewActive = false;
    // Clear editor overrides before restoring
    const cmEditor = document.querySelector('.cm-editor');
    if (cmEditor) {
      cmEditor.style.backgroundColor = '';
      cmEditor.style.color = '';
    }
    document.documentElement.style.removeProperty("--style-fg");
    applyActiveStyle(state);
    if (state.currentNotebookFileId) applyNotebookSettings(state);
  });

  // Notebook/appearance sync and the modal shortcuts (extracted to
  // main-listeners.js to keep init() under the line limit).
  installAppListeners(state);

  // Local desk roots: load the deskId → folder map for UI badges and
  // subscribe to the per-root filesystem watcher (disk-wins reconcile).
  import("./sync/desk-roots.js")
    .then((m) => m.installDeskRootsLifecycle(state))
    .catch((e) => console.warn("desk roots lifecycle failed:", e));
  // Boot is done: every listener above is installed. Work that arrived
  // during launch (a widget tap that opened the app) waits for this.
  state.runtime.appReady = true;
  state.emit("app-ready");
}

/** Take the boot splash down and close the startup trace. Deferred a frame
 *  so the reveal lands on a laid-out UI rather than a half-built one. */
function revealApp(state) {
  installStartupTraceBridge(state);
  requestAnimationFrame(() => {
    window.__hushHideSplash?.();
    void finishStartupTrace(state);
  });
}

init().catch((e) => {
  console.error(e);
  // A boot that died still has to hand the window over — the splash's own
  // timeout would otherwise leave the user in front of black for 15 s.
  window.__hushHideSplash?.();
});
