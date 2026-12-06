/**
 * Docs editing shortcuts inside a notebook text box.
 *
 * A notebook text shape is edited in a plain `<textarea>`
 * (notebook/ui/text-editor.ts), not CodeMirror, so none of the Docs
 * keymap reached it. Rather than re-implement each command for a
 * textarea, this runs the very same commands (formatting.js, the
 * sentence navigator, sentence-delete, join-lines) against a scratch
 * EditorState built from the textarea's value and selection, then writes
 * the result back. The commands only ever touch `view.state` and
 * `view.dispatch`, which a tiny stand-in view provides.
 *
 * The notebook bundle reaches this through `window.__hushInlineTextKey`
 * (installed by `installInlineTextCommands`); its keydown handler asks it
 * first and falls back to its own ⌘B / ⌘I / ⌘= when it is missing.
 *
 * Left out on purpose, because the canvas or the textarea already uses
 * the key or the command has no meaning in a single text box:
 *   - ⌘← → ↑ ↓ (jump sentence / paragraph): the flowchart's
 *     child / parent / sibling / last-node keys.
 *   - ⌘D / ⌘⇧D (select next / previous instance): multi-cursor.
 *   - ⌘↩ / ⌘⇧↩, footnotes, cards, text size: Doc-level actions.
 */
import { EditorState, EditorSelection, Transaction } from "@codemirror/state";
import { matchesDomEvent } from "../shortcuts.js";
import {
  toggleBold, toggleItalic, toggleHighlight, toggleComment, toggleStrikethrough, toggleBlockquote,
} from "./formatting.js";
import {
  reduceSentenceSelection, shiftSelectionToNextSentence, shiftSelectionToPreviousSentence,
  moveSentenceForward, moveSentenceBack, deleteToSentenceEnd, selectParagraph,
  selectToParagraphAbove, selectToParagraphBelow,
} from "./sentence-navigator.js";
import { joinLines, joinLinesUp } from "./join-lines.js";
import { deleteSentence, deleteToSentenceStart } from "./sentence-delete.js";
import { selectSentenceOrSpan } from "./sentence-parenthetical.js";

const COMMANDS = {
  shortcutBold: toggleBold,
  shortcutItalic: toggleItalic,
  shortcutHighlight: toggleHighlight,
  shortcutComment: toggleComment,
  shortcutStrikethrough: toggleStrikethrough,
  shortcutBlockquote: toggleBlockquote,
  shortcutSelectSentence: selectSentenceOrSpan,
  shortcutReduceSentence: reduceSentenceSelection,
  shortcutSelectParagraph: selectParagraph,
  shortcutSelectParagraphUp: selectToParagraphAbove,
  shortcutSelectParagraphDown: selectToParagraphBelow,
  shortcutNextSentence: shiftSelectionToNextSentence,
  shortcutPrevSentence: shiftSelectionToPreviousSentence,
  shortcutMoveSentenceForward: moveSentenceForward,
  shortcutMoveSentenceBack: moveSentenceBack,
  shortcutDeleteToSentenceEnd: deleteToSentenceEnd,
  shortcutDeleteToSentenceStart: deleteToSentenceStart,
  shortcutDeleteSentence: deleteSentence,
  shortcutJoinLines: joinLines,
  shortcutJoinLinesUp: joinLinesUp,
};

/** Run `command` on the textarea's text. Returns true when it handled
 *  the key (the textarea is then already updated). */
export function runOnTextarea(textarea, command) {
  const value = textarea.value;
  const len = value.length;
  const a = Math.min(textarea.selectionStart ?? len, len);
  const b = Math.min(textarea.selectionEnd ?? len, len);
  const backward = textarea.selectionDirection === "backward";
  let st = EditorState.create({
    doc: value,
    selection: EditorSelection.single(backward ? b : a, backward ? a : b),
  });
  const view = {
    get state() { return st; },
    hasFocus: true,
    dispatch(...specs) {
      const tr = specs[0] instanceof Transaction ? specs[0] : st.update(...specs);
      st = tr.state;
    },
  };
  const handled = command(view) !== false;
  if (!handled) return false;
  const next = st.doc.toString();
  const sel = st.selection.main;
  if (next !== value) {
    // execCommand keeps the change on the textarea's own undo stack (and
    // fires `input`, which is how the canvas hears about it); assigning
    // `value` is the fallback where it isn't supported.
    textarea.setSelectionRange(0, len);
    let ok = false;
    try { ok = document.execCommand("insertText", false, next); } catch { ok = false; }
    if (!ok || textarea.value !== next) {
      textarea.value = next;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  textarea.setSelectionRange(sel.from, sel.to, sel.head < sel.anchor ? "backward" : "forward");
  return true;
}

/** Install the bridge the notebook's text editor calls on each keydown. */
export function installInlineTextCommands(state) {
  window.__hushInlineTextKey = (e, textarea) => {
    for (const [key, command] of Object.entries(COMMANDS)) {
      const sc = state.settings?.[key];
      if (!sc || !matchesDomEvent(e, sc)) continue;
      return runOnTextarea(textarea, command);
    }
    return false;
  };
}
