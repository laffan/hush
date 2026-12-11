/**
 * Default `AppState.settings` shape. Mirrors the Rust `AppSettings` struct
 * (camelCase via serde). Used as the initial value for new sessions and as
 * the merge base when loading from Tauri / localStorage.
 */
export function createDefaultSettings() {
  return {
    visibility: "both",
    appearance: "auto",
    touchMode: false,
    // Set once an iPhone has had Touch mode switched on for it
    // (state-migrations.js#migratePhoneDefaults), so the user can turn
    // it off again and have that stick.
    phoneTouchModeDefaulted: false,
    hideSystemChrome: true,
    lightTheme: "smoothy",
    darkTheme: "dracula",
    fontSize: 16,
    lineHeight: 1.5,
    fontFamily: "iA Writer Quattro",
    normalizeHeaders: false,
    normalizeHeaderColor: false,
    underlineHeaders: false,
    headerScale: 1.0,
    // Heading size over the body text: 0 = body size, 1 = the default
    // progression. Null until set; `resolveHeadingSize` then reads it out
    // of the older `headerScale` multiplier.
    headingSize: null,
    defaultLightColors: {},
    defaultDarkColors: {},
    makeSpaceForPanes: true,
    makeSpaceDirection: "right",
    // Horizontal offset applied while the "Make space" layout is engaged,
    // driven by a draggable grip above the column. Persisted so the
    // chosen column position survives restarts.
    makeSpaceColumnOffset: 0,
    stickyHeaders: false,
    blockCursor: true,
    blockCursorColor: null,
    // Cursor mode picker (system / block / underline). Falls back to
    // the legacy `blockCursor` boolean when null so existing installs
    // keep their setting.
    cursorMode: null,
    // Halo behind a custom caret (Default style). Its colour is the
    // `cursorGlow` key in defaultLight/DarkColors, or the caret's own.
    cursorGlow: false,
    // Per-appearance glow switches (null = follow `cursorGlow`), the
    // glow's size, and the idle animation — "blink" / "pulse" / "none",
    // null = follow the retired `cursorBlink` switch (see
    // editor/cursor-options.js).
    cursorGlowLight: null,
    cursorGlowDark: null,
    cursorGlowIntensity: null,
    cursorBlink: null,
    cursorIdleAnimation: null,
    // Active-line indicator for the Default style. Per-style overrides
    // live on `Style.lineIndicator`. One of "none", "left-arrow",
    // "double-arrow", "left-border", "border", "underline", "highlight". The
    // indicator colour rides per-appearance on defaultLightColors /
    // defaultDarkColors under the `lineIndicator` key.
    lineIndicator: "none",
    // Underline / highlight shape: the rule's px, the band's % of the
    // line, and whether either spans the editor rather than the column.
    // null = the defaults (2 px, 100 %, column).
    lineIndicatorUnderlineThickness: null,
    lineIndicatorHighlightThickness: null,
    lineIndicatorFullWidth: null,
    typewriterLineOpacity: 0.08,
    // The typewriter line's rule: 1–6 px, "solid" or "dashed".
    typewriterLineThickness: 2,
    typewriterLineStyle: "solid",
    // %% comment %% opacity. Markers dim to 2/3 of this value so the
    // delimiters fade further than the body content.
    commentOpacity: 0.5,
    padding: 50,
    syncFolders: [],
    alwaysOnTop: false,
    columnWidth: 800,
    // Zen mode keeps its own column width so resizing inside the
    // overlay doesn't reflow the everyday editor. Null = fall back to
    // columnWidth on first use, then persist independently.
    zenColumnWidth: null,
    sidebarPanelWidth: 300,
    // The document's right-hand bars, both drag-resizable from their
    // inboard edge (see ui/side-panel-resizer.js).
    overviewPanelWidth: 200,
    commentsPanelWidth: 240,
    outlinePinnedHeight: null,
    // Doc outline type size, in px off its default (the footer's − / +).
    outlineFontStep: 0,
    notebookShelfWidth: 280,
    notebookProofRailWidth: 92,
    // The PDF viewer's annotation shelf (dragged by its left edge).
    pdfAnnotShelfWidth: 280,
    // Page rail on a proofread notebook — the live minimap down the
    // right edge. On by default; the toggle sits in the canvas's
    // bottom-right chrome row (notebook/ui/bg-settings-fixed-button.ts).
    notebookProofRailVisible: true,
    // Where the proofread scroll wheel was dragged to, as an offset from
    // its host box's top-left. null = never moved (default corner).
    notebookProofWheelX: null,
    notebookProofWheelY: null,
    // The page rail dragged off its edge to float: { x, y, w, h } in px
    // from its host box's top-left. null = docked down the right edge.
    notebookProofRailFloat: null,
    // App-wide saved text-style presets for notebook text shapes.
    // Each entry: { id, color, backgroundColor, fontSize }.
    notebookTextStyles: [],
    // Per-context "panes are hidden" flags. Keyed by `pane.ownerContext`
    // (`doc:<id>`, `nb:<id>`, `pj:<id>`); each present key means panes
    // owned by or pinned into that context are hidden until **Show
    // panes** is run again, and the sidebar's per-file indicator
    // collapses to a thin strip.
    panesHiddenByContext: {},
    // Sticky notes — floating temporary reminders (see sticky/sticky-notes.js).
    // Each entry: { id, kind: "file"|"project"|"desk"|"global", target,
    // x, y, width, height, collapsed, fontSize, text, createdAt }.
    // Closing a note deletes it permanently.
    stickyNotes: [],
    // Courier's per-device memory: `{ mode, scope, locations: { [slot]: key } }`
    // (see src/courier/courier-store.js).
    courier: null,
    // Focus timer: `{ active: { task, startedAt, durationMs, breakEveryMs, breakMs, leadInMs } | null,
    // last: { hours, minutes, breakEvery, breakNever, breakLength, leadIn } }` (see src/timer/timer-store.js).
    // One timer at a time, shared by every desk.
    timer: null,
    // Wall clock: `{ visible, x, y, alarmAt }` (see src/clock/clock-store.js).
    // App-wide, so the toggle and position hold across desks.
    clock: null,
    // Midnight mode: epoch ms at which it switches itself off (the first
    // 8am after it was turned on), or null when off. Cleared by Rust at
    // launch, so it never outlives the app (see src/midnight/).
    midnightUntil: null,
    // Night Vision: epoch ms at which it switches itself off (the next
    // 8am, as for Midnight mode); cleared by Rust at launch (see
    // src/night-vision/).
    nightVisionUntil: null,
    // Edge Lights' last options (see src/edge-lights/); whether
    // they are on is per-window and never stored.
    edgeLights: null,
    // Named Edge Lights settings: `[{ id, name, options }]`.
    edgeLightsPresets: [],
    // The Edge Lights options last begun on each desk: `{ [deskId]: options }`.
    edgeLightsByDesk: {},
    // Campfire Cursor's options (src/campfire/campfire-store.js); whether
    // it is lit is per window and never stored.
    campfire: null,
    // The Campfire options last begun on each desk: `{ [deskId]: options }`.
    campfireByDesk: {},
    // Book view (src/book/book-model.js): each book's style by project,
    // and per desk which book, where in it, and whether it was open.
    bookStyles: {},
    bookByDesk: {},
    // Triple-tap gestures, action → gesture (ui/triple-tap-gestures.js);
    // null takes the defaults.
    tripleTaps: null,
    // Inbox item previews, per desk, as they were set before the expanded
    // view replaced the setting: a desk's `false` still starts its Inbox
    // collapsed (sidebar/expanded-view.js). Read only.
    inboxPreviewByDesk: {},
    // Expanded views: container id → true / false (sidebar/expanded-view.js).
    expandedViews: {},
    // The desk Write Now switches to; null stays on the desk in front
    // (see src/write-now/write-now.js).
    writeNowDeskId: null,
    // At launch, delete empty Inbox items — empty notebooks, documents
    // with only a first line (src/state/empty-untitled.js).
    autoClearEmptyInbox: true,
    // When each desk and file was last opened on this device:
    // `{ desks: { [deskId]: ms }, files: { [fileId]: ms } }`. Orders the
    // home screen widgets' recents (see src/widgets/). Per-device.
    recentActivity: null,
    // YOU ARE HERE marker registry — one `{ fileId, fileType, shapeId?,
    // offset? }` entry per desk id (see src/you-are-here.js).
    youAreHere: {},
    // Notebook-only floating minimap widget. Off by default; toggled
    // via the command palette ("Show minimap" / "Hide minimap"). The
    // widget unmounts itself whenever a non-notebook is open.
    minimapVisible: false,
    // Metadata frontmatter ("Properties"). Hidden by default; Cmd+; /
    // the command palette toggles the integrated editing UI at the top
    // of every doc that carries a frontmatter block.
    propertiesVisible: false,
    // Settings > Debug — notebook performance HUD overlay. Off by
    // default; when on, opening a notebook mounts the on-canvas
    // frame/stall diagnostics overlay (notebook/perf-hud.ts).
    debugPerfHud: false,
    // Settings > Debug > Startup Time — "Track Startup processes". Off by
    // default; when on, the editor window writes each launch's phase
    // breakdown to `startupTimings` for the settings webview to render
    // (src/startup-trace.js).
    trackStartupTiming: false,
    // Settings → Debug → Activity Log → "Record activity" (off: nothing
    // is written to activity.log).
    activityLogEnabled: false,
    // The most recent recorded launch. Opaque to Rust; shape owned by
    // src/startup-trace.js#getStartupTrace.
    startupTimings: null,
    // "Desks" — top-level container above all other tree nodes. The
    // top level is always one or more desk nodes, each with its own
    // namespaced Inbox/Images/Trash. Sessions started before desks
    // became always-on are wrapped under a single "Personal" desk on
    // first boot. The legacy `useDesks` flag stays in storage as a
    // deprecated boolean so older settings.json files still parse.
    useDesks: true,
    // Desk list (synced via `.hush/desks.json`). One entry per desk:
    // `{ id, name, createdAt }`. Always at least one entry.
    desks: [],
    // Per-desk synced metadata, keyed by desk id. Carries the slot of
    // settings that diverge per desk: active style, Ratchet mode
    // (`ratchet: true` puts every Doc in the desk in forward-only
    // writing), desktop slot, persisted panes (panes are owned by their
    // host desk per spec).
    // Local-only fields like lastFileId / scrollPosition stay on the
    // top-level `settings` so they per-device-per-window restore.
    desksMeta: {},
    // Named dividers between desks (state/desk-sections.js).
    deskSections: [],
    // The To-do list (todo/todo-store.js).
    todos: [],
    // The Desk Dashboard's sidebar width and its Recent list's height, in
    // px (sidebar/desk-dashboard-resize.js). Null is the default size.
    deskDashSideWidth: null,
    deskDashRecentsHeight: null,
    // The Project Overview's Doc column put away (board-view.js).
    overviewDocHidden: false,
    // The Overview's outline column, dragged at the Doc's border
    // (board-doc-resize.js); null: the default.
    overviewOutlineWidth: null,
    // Per-desk sidebar toggle state (local, per-device), keyed by desk id:
    // `{ left, leftPinned, right }`. Switching desks restores that desk's
    // saved left files-panel and right outline-panel open/closed state.
    deskSidebars: {},
    // Active desk id for this device. Persisted as a regular setting so
    // the choice rides across restarts; intentionally NOT considered a
    // synced field — each device picks its own active desk.
    activeDeskId: null,
    // How desks surface in the files panel: "single" (the default — the
    // active desk's contents only, with the dropdown switcher) or "all"
    // (every desk shown as a top-level folder, one of them active).
    deskDisplayMode: "single",
    // Last-opened Local Folder file for this window (local, per-device).
    // Local-sync files live on disk rather than in the file tree, so they
    // can't ride the normal lastFileId slot — `{ folderId, relPath, name }`
    // or null. Kept mutually exclusive with lastFileId/lastNotebookId/etc.
    lastLocalSync: null,
    lastPdfId: null,
    // Per-desk last-opened Local Folder file (local, per-device), keyed by
    // desk id: `{ [deskId]: { folderId, relPath, name } }`. Mutually
    // exclusive with the synced desksMeta tree last-file so the most
    // recent open always wins on a desk switch.
    deskLastLocalSync: {},
    // Shortcuts — General
    shortcutOpenEditor: "CmdOrCtrl+Shift+H",
    shortcutOpenFullscreen: "CmdOrCtrl+Alt+F",
    shortcutTogglePrivate: "CmdOrCtrl+Shift+P",
    shortcutToggleSidebar: "CmdOrCtrl+\\",
    shortcutToggleOverview: "CmdOrCtrl+Shift+\\",
    shortcutTypewriter: "Mod+Shift+T",
    // The four create shortcuts pair strict modifiers: Cmd makes Docs,
    // Ctrl makes Notebooks; Shift turns either into an "as pane" create.
    shortcutNewFile: "Cmd+N",
    shortcutNewFilePane: "Cmd+Shift+N",
    shortcutNewNotebook: "Ctrl+N",
    shortcutNewNotebookPane: "Ctrl+Shift+N",
    shortcutShuffleSentences: "Mod+Shift+E",
    shortcutToggleDry: "Mod+Shift+R",
    shortcutToggleFocus: "Mod+S",
    shortcutToggleWordCount: "Mod+Shift+W",
    shortcutToggleProperties: "Mod+;",
    shortcutZenFocus: "Mod+Shift+S",
    shortcutToggleSpellcheck: "Mod+Shift+C",
    // Literal Ctrl on Mac (not Cmd) so it doesn't clash with Mod+Shift+D
    // (Select previous instance). Translates to Ctrl+Shift+D on every
    // platform.
    shortcutSwitchDesks: "Ctrl+Shift+D",
    zenFocusFontSize: 30,
    wordCountVisible: false,
    shortcutFind: "Mod+Shift+F",
    shortcutQuickFind: "Mod+F",

    // Shortcuts — Editing (sentence navigation)
    shortcutSelectSentence: "Mod+L",
    // Reduce-sentence pairs with Cmd+L (grow). Select-paragraph takes the
    // freed Alt+Shift+L (see below).
    shortcutReduceSentence: "Mod+Shift+L",
    shortcutSelectNext: "Mod+D",
    shortcutJumpNextSentence: "Mod+ArrowRight",
    shortcutJumpPrevSentence: "Mod+ArrowLeft",
    shortcutNextSentence: "Mod+Shift+ArrowRight",
    shortcutPrevSentence: "Mod+Shift+ArrowLeft",
    shortcutMoveSentenceForward: "Alt+Mod+ArrowRight",
    shortcutMoveSentenceBack: "Alt+Mod+ArrowLeft",
    shortcutSelectPrevious: "Mod+Shift+D",
    shortcutDeleteToSentenceEnd: "Alt+Shift+Backspace",
    // ⌘⇧⌫ deletes back to the sentence start — the delete half of ⌘⇧←.
    shortcutDeleteToSentenceStart: "Mod+Shift+Backspace",
    // ⌘⌫ deletes the sentence the caret is in — the delete half of ⌘L.
    // It takes the keystroke over from CodeMirror's delete-to-line-start.
    shortcutDeleteSentence: "Mod+Backspace",

    // Shortcuts — Formatting
    shortcutBold: "Mod+B",
    shortcutItalic: "Mod+I",
    shortcutHighlight: "Mod+=",
    shortcutComment: "Mod+/",
    shortcutTextSizeUp: "Mod+Shift+=",
    shortcutTextSizeDown: "Mod+Shift+-",
    shortcutStrikethrough: "Mod+-",
    shortcutBlockquote: "Mod+.",
    shortcutInsertFootnote: "Mod+Shift+M",

    // Shortcuts — Additional editing actions
    shortcutSelectParagraph: "Alt+Shift+L",
    shortcutSelectParagraphUp: "Mod+Shift+ArrowUp",
    shortcutSelectParagraphDown: "Mod+Shift+ArrowDown",
    // Save is autosave-driven; the explicit shortcut is intentionally
    // unbound by default so it doesn't compete with Focus mode (Mod+S).
    shortcutSave: "",
    shortcutFindNext: "Mod+G",
    shortcutFindPrev: "Mod+Shift+G",
    shortcutJoinLines: "Mod+J",
    shortcutJoinLinesUp: "Mod+Shift+J",
    // A matched pair: ⌘↩ opens a line below the caret's line, ⌘⇧↩ opens
    // one above it. The "after" half was CodeMirror's built-in
    // `insertBlankLine` — bound here so it's rebindable and so its
    // mirror image has somewhere to live.
    shortcutInsertBreakAfter: "Mod+Enter",
    shortcutInsertBreakBefore: "Mod+Shift+Enter",
    // The selection becomes a card (cards/card-commands.js).
    shortcutMakeCard: "Mod+Shift+,",
    // …or a copy of it, the text left as it was.
    shortcutCopyCard: "Mod+Shift+.",
    shortcutJumpNextParagraph: "Mod+ArrowDown",
    shortcutJumpPrevParagraph: "Mod+ArrowUp",
    shortcutZotero: "Mod+Shift+I",

    // D.R.Y. highlighting
    dryRange: "paragraph",
    dryStopwords: [],
    dryIgnoreProperNouns: false,
    dryIncludeBaseWords: false,

    // Footnotes
    footnoteFontSize: 100,
    footnoteFontFamily: "sans-serif",
    footnoteUseColors: true,
    footnoteBothMargins: true,
    footnoteMarginSide: "closest",

    // Styles
    styles: [],
    activeStyleId: null,
    globalStyleId: null,
    // Filenames of bundled style presets that have already been seeded
    // into `styles`. Lets new presets land on next launch without
    // re-adding ones the user has already deleted.
    seededPresetFiles: [],
    // Retired single-overlay post processing. Kept so an install
    // written by an older build still derives its post layers on read
    // (see derivePostLayersFromShader); nothing writes it any more.
    shaderLayer: null,
    // Post-processing layers attached to the Default style (user styles
    // carry their own postLayers field on each Style object).
    postLayers: null,
    // Section-level on/off for the Default style's post stack.
    postProcessingEnabled: true,
    // Background layers attached to the Default style (user styles carry
    // their own backgroundLayers field on each Style object).
    backgroundLayers: null,
    // Section-level on/off for the Default style's layer stack.
    backgroundLayersEnabled: true,

    // Sidebar / global tooltips (controls native browser tooltips on
    // sidebar buttons, pane headers, and notebook toolbar buttons).
    showTooltips: false,

    // Overview — the right-hand heading sidebar. Stored under the
    // `longview*` names until the rename; Rust carries those as serde
    // aliases so existing tuning survives (see settings.rs).
    overviewShowParagraphs: true,
    overviewShowNumbers: true,
    overviewShowComments: false,
    overviewShowFlags: true,
    overviewShowFlagTypes: false,
    overviewWrapFlagText: true,
    overviewBodyFontSize: 3,
    overviewHeadingFontSize: 12,
    overviewFlagFontSize: 12,
    overviewLineGap: 2,
    overviewCurrentPositionColor: "#ff0000",

    // Flags (custom flag types and colors)
    flagColors: {
      TODO: "#ffd700",
      MISSING: "#ff4444",
      COMMENT: "#888888",
      REWRITE: "#ff66aa",
      RESEARCH: "#66aaff",
    },
    customFlags: [
      { name: "REWRITE", color: "#ff66aa" },
      { name: "RESEARCH", color: "#66aaff" },
    ],

    // Ratchet
    ratchetEncourageTyping: false,

    // Zotero
    zoteroApiKey: null,
    zoteroUserId: null,
    zoteroLastUpdate: null,
    zoteroReferenceCount: 0,
    zoteroHighlightCount: 0,
    zoteroHighlightsLastUpdate: null,
    zoteroHighlightsFileSize: null,
    zoteroFileSize: null,
    zoteroSnapshotRenderHeight: 1500,
    zoteroSnapshotDisplayHeight: 300,
    zoteroSnapshotQuality: 90,
    // Where zotero:// links open: "zotero" or "zoteroHelper"
    // (zotero/zotero-helper-links.js).
    zoteroLinkApp: "zotero",

    // Privacy — dummy text mode
    privacyMode: "blackout", // "blackout" or "dummy"
    dummyText: "",

    // Notebook settings
    notebookAppearanceMode: "light",
    notebookThemeId: "default",
    notebookBackgroundPattern: "dot-grid",
    notebookGridSpacing: 25,
    notebookGridOpacity: 0.20,
    notebookFontFamily: "Inter",
    notebookFontSize: 16,
    // Zen Focus typewriter window — odd-only (1, 3, 5). 1 = pure
    // typewriter (cursor pinned to centre line); 3/5 widen the band so
    // the cursor can range one or two lines either side of centre before
    // the document scrolls. Symmetric so the centre line stays the
    // anchor.
    zenFocusWindow: 1,
    // Zen's frosted curtains (zen-focus.js#applyZenFrost) — a multiple
    // of the stock blur: 0 turns it off, 5 is the most it goes.
    zenFocusBlur: 1,
    lastNotebookId: null,

    // Notebook shortcuts
    shortcutNbSelect: "1",
    shortcutNbText: "T",
    shortcutNbDragArea: "A",
    shortcutNbBrainstorm: "B",
    shortcutNbDelete: "Backspace",
    shortcutNbUndo: "Mod+Z",
    shortcutNbRedo: "Mod+Shift+Z",
    shortcutNbGroup: "Mod+G",
    shortcutNbUngroup: "Mod+Shift+G",
    shortcutNbResetZoom: "Mod+0",
    shortcutNbSplit: "S",
    shortcutNbGrab: "G",
    // PDF viewer — bare keys while a PDF has the keyboard (pdf/pdf-viewer-keys.js).
    shortcutPdfThumbnails: "G",
    shortcutPdfOutline: "O",
    shortcutPdfFolded: "F",
    shortcutPdfFoldFilters: "Shift+F",
    shortcutPdfExpandFold: "E",
    shortcutPdfHorizontal: "Z",
    shortcutPdfVertical: "V",
    shortcutPdfFit1: "1",
    shortcutPdfFit2: "2",
    shortcutPdfFit3: "3",
    shortcutPdfPaged: "P",
    shortcutPdfContinuous: "C",
    shortcutPdfNextPage: "ArrowRight",
    shortcutPdfPrevPage: "ArrowLeft",

    // Proofread mode (harper-core). The mode toggle itself isn't
    // persisted (each session starts off — see state-modes.js), but
    // the per-rule disable list is.
    proofreadDisabledRules: ["LongSentences"],

    // Spellcheck (spellbook crate, en_US Hunspell). Persisted because
    // load is ~10 ms — no cold-start penalty worth deferring.
    spellcheckMode: false,
    // Words Spellcheck never flags, lower-cased (the popover's Ignore;
    // Settings > Proofread > Ignored Words).
    spellcheckIgnoredWords: [],
    // The system's own spelling / grammar underlines in doc surfaces
    // (editor/system-text-checks.js). Stood down while Spellcheck or
    // Proofread mode is on, so two sets of underlines never overlap.
    systemTextChecks: true,

    // Session state
    lastFileId: null,
    lastProjectId: null,
    lastStackId: null,
    // Legacy flat MRU of recently-opened fileIds. Superseded by the
    // per-desk map below, which seeds itself from this list the first
    // time a desk is read. Never written any more.
    recentFileIds: [],
    // Per-desk MRU of recently-opened doc/notebook fileIds, most-recent
    // first, keyed by desk id. Used to order the Cmd+O picker and fill
    // the Recent Files panel, both of which are desk-scoped. Each desk's
    // list is capped at 50; per-device, not synced.
    recentFileIdsByDesk: {},
    // Command-palette MRU behind its "Recent" section (newest first).
    recentCommandIds: [],
    // Sidebar Recent Files panel — when on, the panel mounts above the
    // bottom footer and lists the active desk's recent files. Height is
    // user-resizable via the panel's top border.
    showRecentFiles: false,
    recentFilesPanelHeight: 150,
    // The desk toggles: Recent Files and the ⌘O picker list every
    // desk's files rather than the active desk's (state/cross-desk.js).
    recentFilesAllDesks: false,
    openPickerAllDesks: false,
    // Sidebar file browser — when on, every doc row lists its markdown
    // headings as small indented child rows (command palette:
    // Show / Hide Project Headings). Clicking one jumps to the section.
    showProjectHeadings: false,
    typewriterMode: false,
    dryMode: false,
    scrollPosition: null,
    // Per-doc main-editor scroll positions, keyed by fileId. Persists
    // across file switches and app restarts. FIFO-trimmed to 100 keys
    // so it can't grow without bound.
    docScrollPositions: {},
  };
}
