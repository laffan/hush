/**
 * The system's own spelling (and, on the Mac, grammar) underlines in doc
 * surfaces.
 *
 * CodeMirror writes `spellcheck="false"` onto every content element by
 * default, which tells WebKit not to run the platform checker at all.
 * Setting it back to "true" is the whole mechanism — the same one Nudge
 * uses: WebKit then underlines what the system checker (NSSpellChecker
 * on the Mac, UITextChecker on iOS) flags, with its own context menu of
 * suggestions, and on the Mac grammar too when "Check Grammar With
 * Spelling" is on in the right-click menu's Spelling and Grammar
 * submenu (a per-app system setting). Nothing here talks to the OS.
 *
 * Only `spellcheck` is touched. `autocorrect` on the Mac turns on the
 * system's automatic spelling correction, which rewrites words as you
 * type — a different thing from showing them — and the phone's keyboard
 * attributes are phone-text-input.js's.
 *
 * Off when Settings → Editor → System spelling & grammar is unticked
 * (`settings.systemTextChecks`), and stood down while Hush's own
 * Spellcheck or Proofread mode is on, so two sets of underlines never
 * sit on one word.
 *
 * The attribute source is a function, which CodeMirror re-reads on
 * every view update; a change of setting dispatches an empty
 * transaction to each live view (tracked by the plugin below) so they
 * pick it up at once. In both extension lists (editor.js and
 * base-extensions.js), per README-TECHNICAL ("Every doc surface has to
 * carry what the shared extension list carries").
 */
import { EditorView, ViewPlugin } from "@codemirror/view";

let enabled = true;
const views = new Set();

export function systemTextChecks() {
  return [
    EditorView.contentAttributes.of(() => (enabled ? { spellcheck: "true" } : null)),
    ViewPlugin.define((view) => {
      views.add(view);
      return { destroy() { views.delete(view); } };
    }),
  ];
}

/** Whether the system's checks should show, for this app state. */
export function systemTextChecksWanted(state) {
  return state.settings?.systemTextChecks !== false && !state.spellcheckMode && !state.proofreadMode;
}

/** Follow the setting and the two modes. Call once at startup. */
export function wireSystemTextChecks(state) {
  const apply = () => {
    const next = systemTextChecksWanted(state);
    if (next === enabled) return;
    enabled = next;
    for (const view of views) {
      try { view.dispatch({}); } catch { /* a view mid-teardown */ }
    }
  };
  state.on("settings-changed", apply);
  state.on("mode-changed", apply);
  apply();
}

/** The palette's Show / Hide pair (`shared`: the setting is app-wide). */
export function buildSystemTextCheckCommands() {
  return [
    { id: "system-text-checks-hide", section: "View", label: "Hide System Spelling & Grammar", icon: null, shortcutKey: null, ctx: "shared",
      keywords: "spellcheck spelling grammar underline system macos suppress",
      hiddenIf: (s) => s.settings?.systemTextChecks === false,
      action: (s) => s.updateSettings({ systemTextChecks: false }) },
    { id: "system-text-checks-show", section: "View", label: "Show System Spelling & Grammar", icon: null, shortcutKey: null, ctx: "shared",
      keywords: "spellcheck spelling grammar underline system macos",
      hiddenIf: (s) => s.settings?.systemTextChecks !== false,
      action: (s) => s.updateSettings({ systemTextChecks: true }) },
  ];
}
