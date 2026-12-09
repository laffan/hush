import { EditorView, keymap, drawSelection, placeholder } from "@codemirror/view";
import { multiCursorExtension } from "./multi-cursor.js";
import { phoneTextInputAttributes } from "./phone-text-input.js";
import { systemTextChecks } from "./system-text-checks.js";
import { Prec, Compartment, Annotation, Transaction } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { Strikethrough, Table } from "@lezer/markdown";
import { history, historyKeymap } from "@codemirror/commands";
import { hushDefaultKeymap } from "./default-keymap.js";
import { createPlainCopy } from "./plain-copy.js";
import { wrapOnSelection } from "./wrap-on-selection.js";
import { getActiveTheme } from "../themes/index.js";
import { createFootnotePlugin } from "./plugins/footnotes.js";
import { createFocusModePlugin } from "./plugins/focus-mode.js";
import { createPrivacyExtensions } from "./plugins/private-mode.js";
import { createCalloutPlugin } from "./plugins/callouts.js";
import { createHorizontalRulePlugin } from "./plugins/horizontal-rule.js";
import { createLinkDecoratorPlugin } from "./plugins/link-decorator.js";
import { createWikilinkPlugin } from "./plugins/wikilink-decorator.js";
import { createCitationPlugin } from "./plugins/citation-decorator.js";
import { createTabMarkerPlugin } from "./plugins/tab-marker.js";
import { createCheckboxListPlugin } from "./plugins/checkbox-list.js";
import { createOutlinePlugin } from "./plugins/outline-view.js";
import { createImageDecoratorPlugin } from "./plugins/image-decorator.js";
import { createStickyHeadersPlugin } from "./plugins/sticky-headers.js";
import { buildCodeMirrorKeymap, parseShortcut, isPhysicalKey, modifiersMatch, PUNCTUATION_KEYS } from "../shortcuts.js";
import { buildEditorCommands, buildFixedKeymap } from "./commands.js";
import { toggleStrikethrough, formatCloseOnSpace } from "./formatting.js";
import { headingIndentPlugin } from "./heading-indent.js";
import { findHighlightField } from "./find-decorations.js";
import { instanceHighlightField } from "./select-instance-highlight.js";
import { createMultiLineCommentPlugin, createCommentAfterPlugin } from "./comment-plugins.js";
import { createCommentAnchorPlugin } from "./plugins/comment-anchors.js";
import { createImagePasteExtension } from "./image-paste.js";
import { caretFollowPlugin } from "./caret-follow.js";
import { createGoogleDocsPasteExtension } from "./google-docs/paste-extension.js";
import { getMarkdownHighlight, resolveHeaderColorOverride, headingSizeOf } from "./markdown-highlight.js";
import { CommentExtension, HighlightExtension, CardFenceExtension } from "./markdown-extensions.js";
import { createFlagHighlightPlugin } from "./flag-highlight.js";
import { createYouAreHerePlugin } from "./plugins/you-are-here.js";
import { createLineIndicatorPlugin } from "./line-indicator.js";
import { createSpellcheckPlugin, spellcheckClickHandler } from "./plugins/spellcheck.js";
import { buildFoldingExtension } from "./folding.js";
import { createFoldArrowPlugin } from "./fold-arrow.js";
import { createPropertiesPlugin } from "./plugins/properties.js";
import { createTableRendererPlugin } from "./plugins/table-renderer.js";
import { createRatchetExtensions } from "./ratchet.js";
import { createWordLimitExtensions } from "./word-limit.js";
import { createCardPlugin } from "../cards/card-doc-plugin.js";
import { createCampfirePlugin } from "./plugins/campfire.js";
import { caretRestPlugin } from "./caret-rest.js";

/**
 * Marks a transaction as app-driven rather than user-typed: file loads,
 * pane↔main mirrors, external sync applies, version restores. Dispatches
 * carrying this annotation are excluded from the CodeMirror undo history
 * (paired with `Transaction.addToHistory.of(false)`) and skip the
 * dirty / keystroke / rename side effects in the editors' update
 * listeners — loading a doc is not an edit. History entries recorded
 * before such a change are mapped through it by CodeMirror, so a user's
 * undo stack survives a sync pull or a pane mirror instead of treating
 * it as one giant undoable replacement.
 */
export const programmaticChange = Annotation.define();

/** Annotation list for a programmatic dispatch. */
export function programmaticAnnotations() {
  return [programmaticChange.of(true), Transaction.addToHistory.of(false)];
}

/** True when every transaction in `update` is a programmatic change. */
export function isProgrammaticUpdate(update) {
  return update.transactions.length > 0
    && update.transactions.every((tr) => tr.annotation(programmaticChange));
}

/**
 * Default image-context resolver used by the main editor: when the user
 * is editing a Local Sync `.md`, image refs resolve relative to the
 * file's parent directory inside the mounted folder. Pane editors pass
 * their own resolver so the same plugin can render two different
 * contexts simultaneously.
 */
export function defaultLocalSyncContext(state) {
  const cur = state.currentLocalSync;
  if (!cur || !cur.folderId || !cur.relPath) return null;
  const slash = cur.relPath.lastIndexOf("/");
  const baseDir = slash >= 0 ? cur.relPath.slice(0, slash) : "";
  return { kind: "localSync", folderId: cur.folderId, baseDir };
}

/**
 * Build the shortcut extension for the current settings.  This is wrapped
 * in `Prec.highest` so it wins against CodeMirror's defaults and any
 * plugin keymaps.  Called on startup and again whenever settings change.
 */
export function buildShortcutExtension(state) {
  const commands = buildEditorCommands();
  const userBindings = buildCodeMirrorKeymap(state, commands);
  const fixed = buildFixedKeymap(state);
  return Prec.highest(keymap.of([...userBindings, ...fixed]));
}

/**
 * Catch the strikethrough shortcut at the DOM-event layer, so it fires
 * whatever the layout and platform report for its key.
 *
 * CodeMirror's keymap matches on `event.key`, which is the one signal a
 * punctuation key can fail to deliver: where grave is a combining accent
 * it arrives as `"Dead"`, and WebKit has been known to leave `code`
 * empty for hardware keyboards. The first two attempts at this each
 * trusted a single signal — `key`, then `code` — and each stayed broken
 * wherever that one was the missing one. `isPhysicalKey` walks
 * `code` → `keyCode` → the character and takes whichever the platform
 * actually filled in.
 *
 * Only the modifiers come from the stored binding: once the physical key
 * is identified, re-checking `event.key` against it is the very
 * comparison that fails.
 *
 * Scoped to punctuation. A letter binding always matches through the
 * keymap, and a physical-key route for one would be wrong anyway — ⌘B is
 * B's *character*, wherever the layout puts it. A binding recorded
 * before `shortcutKeyFromEvent` existed can read `"...+Dead"`, which is
 * the grave key under the name its layout gave it; honoured rather than
 * left dead.
 *
 * **Every doc surface needs this, not just the ones built from
 * `createBaseExtensions`.** `editor.js` assembles its own extension list
 * and was missing it, so the shortcut did nothing in the main editor
 * while working fine in a pane — which reads as it being unbound.
 * Exported so the two lists can't drift again.
 *
 * @param {object} state AppState (or a per-editor mode context proxy)
 */
export function createStrikethroughFallback(state) {
  return EditorView.domEventHandlers({
    keydown(e, view) {
      const binding = parseShortcut(state.settings?.shortcutStrikethrough);
      if (!binding) return false;
      // "Dead" is a grave key that named itself after the accent it
      // composes; everything else stands for the character it types.
      const char = binding.key === "Dead" ? "`" : binding.key;
      if (!PUNCTUATION_KEYS.has(char)) return false;
      if (!isPhysicalKey(e, char)) return false;
      if (!modifiersMatch(e, binding)) return false;
      toggleStrikethrough(view);
      e.preventDefault();
      return true;
    },
  });
}

/**
 * Build the shared CodeMirror extension set used by both the main editor
 * and floating pane editors.  This is the single source of truth for the
 * Hush writing experience (theme, syntax, shortcuts, plugins).
 *
 * @param {object}   state     AppState
 * @param {function} [onChange] Optional callback fired on every docChanged
 * @param {object}   [opts]
 * @param {function} [opts.getImageContext] Optional resolver returning a
 *   `{ kind: "localSync", folderId, baseDir }` shape so the image
 *   decorator + preview can target sibling files in a Local Sync folder
 *   instead of the global Images store. Defaults to reading
 *   `state.currentLocalSync` (fits the main editor; pane editors pass
 *   their own resolver since they may render a different doc than the
 *   main view).
 * @param {boolean} [opts.fragment] This surface holds a slice of a
 *   document rather than the whole thing (the Selection Focus overlay).
 *   Ratchet reads a buffer's edges as the document's — line 1 as the
 *   filename, the end as the writing edge — and neither is true of a
 *   fragment, so it locks the slice whole instead.
 * @param {boolean} [opts.flushLineIndicator] This surface has no gutter
 *   outside its text column for the line indicator's arrows / border
 *   stripes to hang in (a pane, a stack column), so they attach to the
 *   surface's own edges and the highlight runs edge to edge.
 * @param {boolean} [opts.lineIndicator] `false` leaves the current-line
 *   indicator off this surface. The indicator belongs to the text being
 *   written; the pinned outline's panel opts out.
 * @param {function} [opts.getFileId] Which document this surface is
 *   showing, as a fileId. The word-count limit is per-document, and a
 *   surface can't work out which document it holds on its own — the
 *   main editor's `currentFileId` is the main editor's file, not this
 *   pane's. A caller with nothing to name (the Selection Focus
 *   fragment, a Local Folder file that has no tree node) passes none
 *   and the surface is uncapped.
 * @param {string} [opts.placeholder] What an empty document shows in
 *   grey — "Start writing..." unless the surface names itself (the
 *   Project Overview's Doc: "Overview / Abstract ..."). CodeMirror's own
 *   placeholder, so the caret sits at the start of the line, at the
 *   text's height.
 * @returns {{ extensions: Extension[], themeComp, highlightComp, shortcutComp }}
 */
export function createBaseExtensions(state, onChange, opts) {
  const getImageContext = opts?.getImageContext || (() => defaultLocalSyncContext(state));
  const _themeComp = new Compartment();
  const _highlightComp = new Compartment();
  const _shortcutComp = new Compartment();
  const _editableComp = new Compartment();

  const activeTheme = getActiveTheme(state.settings);
  const _s = state.settings.activeStyleId
    ? (state.settings.styles || []).find(s => s.id === state.settings.activeStyleId) : null;
  const nh = _s?.suppressHeaderSize ?? state.settings.normalizeHeaders;
  const nhc = _s?.suppressHeaderColor ?? state.settings.normalizeHeaderColor;
  const hScale = headingSizeOf(_s, state.settings);
  const headerOverride = resolveHeaderColorOverride(state, _s);
  const underlineHeaders = _s?.underlineHeaders ?? state.settings.underlineHeaders ?? false;

  const updateListener = EditorView.updateListener.of((update) => {
    // Programmatic changes (content load, pane mirror, external sync
    // apply) are not user edits — skip the dirty/sync onChange so a
    // mirror can't mark the pane dirty or echo back to its source.
    if (update.docChanged && onChange && !isProgrammaticUpdate(update)) onChange(update);
  });

  const strikethroughFallback = createStrikethroughFallback(state);

  const hushTheme = EditorView.theme({
    "&": { height: "100%" },
    ".cm-scroller": {
      fontFamily: "var(--font-family)",
      fontSize: "var(--font-size)",
      lineHeight: "var(--line-height)",
    },
    ".cm-content": {
      caretColor: "var(--cursor)",
      fontFamily: "var(--font-family)",
      padding: "0",
    },
    ".cm-cursor": { borderLeftColor: "var(--cursor)", borderLeftWidth: "2px" },
    ".cm-gutters": { display: "none" },
  });

  const extensions = [
    hushTheme,
    _themeComp.of(activeTheme ? activeTheme.extension : []),
    _highlightComp.of(syntaxHighlighting(
      getMarkdownHighlight(nh, nhc ? undefined : (headerOverride || activeTheme?.headingColor), hScale, { underline: underlineHeaders })
    )),
    markdown({ extensions: [Strikethrough, Table, CommentExtension, HighlightExtension, CardFenceExtension] }),
    history(),
    drawSelection(),
    // An unfocused caret stays put, greyed and faded (caret-rest.js) —
    // in editor.js's list too.
    caretRestPlugin,
    // ⌥-click adds a cursor (multi-cursor.js) — in editor.js's list too.
    multiCursorExtension(),
    // A format toggled with nothing selected closes at the first space
    // (formatting.js) — in editor.js's list too.
    wrapOnSelection, formatCloseOnSpace,
    updateListener,
    strikethroughFallback,
    // Copies that only start like a URL leave as text (plain-copy.js).
    createPlainCopy(),
    // Forward-only writing reaches every doc surface, not just the main
    // editor — a pane or stack column would otherwise be a way around a
    // ratcheted desk. The pointer handling stays off here so a
    // programmatic jump (shelf search hit, scrollToPosition) can still
    // move a reference surface's cursor.
    createRatchetExtensions(state, { fragment: !!opts?.fragment }),
    // A per-document word cap reaches every doc surface for the same
    // reason forward-only writing does: a pane or a stack column over a
    // capped doc would otherwise be the way around the cap. A fragment
    // holds a slice of a document, and a whole-doc count can't be taken
    // from a slice, so it stays uncapped.
    createWordLimitExtensions(state, { getFileId: opts?.fragment ? null : opts?.getFileId }),
    _shortcutComp.of(buildShortcutExtension(state)),
    createCalloutPlugin(),
    createHorizontalRulePlugin(),
    createFootnotePlugin(state),
    createFlagHighlightPlugin(state),
    createYouAreHerePlugin(),
    // Campfire Cursor: idle until lit (campfire/campfire.js).
    createCampfirePlugin(),
    // A pinned outline's panel is not a place to write in, and has no
    // current line to point at — see opts.lineIndicator.
    opts?.lineIndicator === false ? [] : createLineIndicatorPlugin(state, { flush: !!opts?.flushLineIndicator }),
    createLinkDecoratorPlugin(state),
    createWikilinkPlugin(state),
    createCitationPlugin(state),
    createTabMarkerPlugin(),
    createCheckboxListPlugin(),
    // Outlines ride the shared list AND editor.js's own: a doc whose
    // frontmatter says `outline: true` has to read as an outline
    // wherever it is open, or the pane beside the editor shows a
    // different document than the editor does.
    createOutlinePlugin(state),
    // Cards — also in editor.js's own list, for the outline's reason.
    createCardPlugin(state),
    createTableRendererPlugin(),
    createImageDecoratorPlugin(state, getImageContext),
    // Outranks the rich-HTML paste handler explicitly rather than by
    // list order — see the matching note in editor.js.
    Prec.high(createImagePasteExtension(state, { getImageContext })),
    createGoogleDocsPasteExtension(),
    caretFollowPlugin,
    headingIndentPlugin,
    findHighlightField,
    instanceHighlightField,
    createStickyHeadersPlugin(state),
    createMultiLineCommentPlugin(),
    createCommentAfterPlugin(),
    createCommentAnchorPlugin(state),
    createSpellcheckPlugin(state),
    spellcheckClickHandler,
    buildFoldingExtension(),
    createFoldArrowPlugin(),
    // Properties belong to a whole document. A fragment — a card, an
    // outline panel, a Selection Focus slice — has no frontmatter of its
    // own, and with properties shown the plugin offered every one of them
    // an empty "Add property" row (Courier's card most visibly).
    opts?.fragment ? [] : createPropertiesPlugin(state),
    createFocusModePlugin(state),
    // Privacy has to reach every doc surface on screen, not just the one
    // in `#editor-container`: a floating pane or a Zen overlay left
    // readable defeats the whole mode.
    createPrivacyExtensions(state),
    keymap.of([...hushDefaultKeymap, ...historyKeymap]),
    Prec.highest(keymap.of(buildFixedKeymap(state))),
    placeholder(opts?.placeholder || "Start writing..."),
    EditorView.lineWrapping,
    phoneTextInputAttributes(), // also in editor.js
    systemTextChecks(), // also in editor.js
    _editableComp.of(EditorView.editable.of(true)),
  ];

  return {
    extensions,
    themeComp: _themeComp,
    highlightComp: _highlightComp,
    editableComp: _editableComp,
    shortcutComp: _shortcutComp,
  };
}
