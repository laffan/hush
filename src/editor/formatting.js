/**
 * Markdown formatting toggle commands for CodeMirror 6.
 * Supports bold, italic, highlight (==), strikethrough (~~) and
 * Obsidian-style comments (%%). Each wraps the selection less any
 * whitespace at its ends (`trimmedSelection`). Blockquote (`> `) works
 * by line instead: every line the selection touches.
 *
 * With nothing selected a toggle opens an empty pair (`****`, caret in
 * the middle) for the word about to be typed, and the pair is *open*
 * (`openPairs`) until the first space: that space lands after the closing
 * marker, so `⌘B word space` writes `**word** ` and the next word is
 * plain. A space before anything is written takes the empty pair away
 * again, and the same toggle pressed at the pair's end steps out of it
 * (or, still empty, takes it away). The caret leaving the pair, or either
 * marker being edited, closes it without a trace. `formatCloseOnSpace`
 * carries the field and the space's input handler, in both extension
 * lists (editor.js and base-extensions.js).
 */
import { EditorSelection, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { bypassRatchet } from "./ratchet.js";

/** The open pairs, outermost first, each `{ marker, from, to }` —
 *  `from`..`to` is what lies between its markers. A toggle inside an
 *  open pair (⌘B, then ⌘I) opens one inside it. */
const setOpenPairs = StateEffect.define();

const openPairs = StateField.define({
  create: () => null,
  update(pairs, tr) {
    for (const e of tr.effects) if (e.is(setOpenPairs)) return e.value;
    if (!pairs) return null;
    const { doc, selection } = tr.state;
    const sel = selection.main;
    if (selection.ranges.length > 1 || !sel.empty) return null;
    const kept = pairs.map((p) => (tr.docChanged
      ? { marker: p.marker, from: tr.changes.mapPos(p.from, -1), to: tr.changes.mapPos(p.to, 1) }
      : p)).filter((p) => {
      const m = p.marker.length;
      return sel.head >= p.from && sel.head <= p.to && p.from >= m && p.to + m <= doc.length
        && doc.sliceString(p.from - m, p.from) === p.marker && doc.sliceString(p.to, p.to + m) === p.marker;
    });
    return kept.length ? kept : null;
  },
});

/** A space typed at the innermost open pair's end goes after its closing
 *  marker — and after those of the pairs around it that close right
 *  there too. Also a replacement that ends in one there: an autocorrected
 *  word, on iPad, arrives as the word and its space in one change. A
 *  space with nothing written yet takes the empty pairs away instead. */
const closeOnSpace = EditorView.inputHandler.of((view, from, to, text) => {
  const pairs = view.state.field(openPairs, false);
  const inner = pairs?.[pairs.length - 1];
  if (!inner || !text.endsWith(" ") || to !== inner.to || from < inner.from) return false;
  const body = text.slice(0, -1);
  if (inner.from === inner.to && !body) {
    let a = inner.from - inner.marker.length;
    let b = inner.to + inner.marker.length;
    for (let i = pairs.length - 2; i >= 0 && pairs[i].from === a && pairs[i].to === b; i--) {
      a -= pairs[i].marker.length;
      b += pairs[i].marker.length;
    }
    view.dispatch({
      changes: { from: a, to: b, insert: " " },
      selection: EditorSelection.cursor(a + 1),
      effects: setOpenPairs.of(null),
      userEvent: "input.type",
    });
    return true;
  }
  let end = inner.to + inner.marker.length;
  for (let i = pairs.length - 2; i >= 0 && pairs[i].to === end; i--) end += pairs[i].marker.length;
  view.dispatch({
    changes: [{ from, to, insert: body }, { from: end, insert: " " }],
    selection: EditorSelection.cursor(end + body.length - (to - from) + 1),
    effects: setOpenPairs.of(null),
    userEvent: "input.type",
  });
  return true;
});

/** A blockquote holds at most one empty line. Enter on a quote line with
 *  nothing after its `>` marks doesn't continue the quote (markdown's own
 *  Enter would give it a second empty line, and only a third Enter got
 *  out): the marks go, the line is left blank — one empty line between
 *  the quote and what follows, which a markdown parser needs, or the next
 *  words are read as more of the quote — and the caret starts normal text
 *  on the line under it. Rides in `formatCloseOnSpace`, so it reaches
 *  both extension lists with it. */
const blockquoteExit = Prec.high(keymap.of([{
  key: "Enter",
  run(view) {
    const { state } = view;
    if (state.selection.ranges.length > 1) return false;
    const sel = state.selection.main;
    if (!sel.empty) return false;
    const line = state.doc.lineAt(sel.head);
    if (!/^\s*>[\s>]*$/.test(line.text)) return false;
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: "\n" },
      selection: EditorSelection.cursor(line.from + 1),
      scrollIntoView: true,
      userEvent: "input",
    });
    return true;
  },
}]));

export const formatCloseOnSpace = [openPairs, closeOnSpace, blockquoteExit];

/** The selection with any leading / trailing whitespace and line breaks
 *  left out, so markers sit flush against the first and last non-blank
 *  characters: `** word**` is not bold to a markdown parser, and a
 *  selection made by dragging or double-clicking often overshoots into
 *  the space beside a word. A selection that is all whitespace is left
 *  as it is. */
function trimmedSelection(view) {
  const sel = view.state.selection.main;
  if (sel.empty) return sel;
  const text = view.state.doc.sliceString(sel.from, sel.to);
  const leading = text.match(/^\s*/)[0].length;
  const trailing = text.match(/\s*$/)[0].length;
  if (leading + trailing >= text.length) return sel;
  return EditorSelection.range(sel.from + leading, sel.to - trailing);
}

/** `annotations` rides on every dispatch this makes — strikethrough
 *  passes the ratchet bypass so it stays the one edit a ratcheted
 *  selection is allowed to make. */
function toggleWrap(view, marker, annotations) {
  const sel = trimmedSelection(view);
  const doc = view.state.doc;
  const mLen = marker.length;

  if (sel.empty) {
    // The same toggle at the end of its open pair steps out of it — or,
    // with nothing written inside yet, takes the pair away.
    const pairs = view.state.field(openPairs, false) || [];
    const inner = pairs[pairs.length - 1];
    if (inner && inner.marker === marker && sel.head === inner.to) {
      const outer = pairs.slice(0, -1);
      if (inner.from === inner.to) {
        view.dispatch({
          changes: { from: inner.from - mLen, to: inner.to + mLen },
          selection: EditorSelection.cursor(inner.from - mLen),
          effects: setOpenPairs.of(outer.length ? outer.map((p) => ({ ...p, to: p.to - 2 * mLen })) : null),
          annotations,
        });
      } else {
        view.dispatch({
          selection: EditorSelection.cursor(inner.to + mLen),
          effects: setOpenPairs.of(outer.length ? outer : null),
          annotations,
        });
      }
      return true;
    }
    const at = sel.head + mLen;
    view.dispatch({
      changes: { from: sel.head, insert: marker + marker },
      selection: EditorSelection.cursor(at),
      // Pairs this one opens inside reach past it now.
      effects: setOpenPairs.of([...pairs.map((p) => ({ ...p, to: p.to + 2 * mLen })), { marker, from: at, to: at }]),
      annotations,
    });
    return true;
  }

  const text = doc.sliceString(sel.from, sel.to);

  // Case 1: selection itself includes the markers
  if (text.startsWith(marker) && text.endsWith(marker) && text.length >= mLen * 2) {
    const inner = text.slice(mLen, -mLen);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: EditorSelection.single(sel.from, sel.from + inner.length),
      annotations,
    });
    return true;
  }

  // Case 2: markers sit immediately outside the selection
  const before = doc.sliceString(Math.max(0, sel.from - mLen), sel.from);
  const after = doc.sliceString(sel.to, Math.min(doc.length, sel.to + mLen));

  if (before === marker && after === marker) {
    view.dispatch({
      changes: [
        { from: sel.from - mLen, to: sel.from },
        { from: sel.to, to: sel.to + mLen },
      ],
      selection: EditorSelection.single(sel.from - mLen, sel.to - mLen),
      annotations,
    });
    return true;
  }

  // Case 3: wrap the selection
  view.dispatch({
    changes: [
      { from: sel.from, insert: marker },
      { from: sel.to, insert: marker },
    ],
    selection: EditorSelection.single(sel.from + mLen, sel.to + mLen),
    annotations,
  });
  return true;
}

/** Toggle **bold** on the selection. */
export function toggleBold(view) {
  return toggleWrap(view, "**");
}

/** Toggle *italic* on the selection. */
export function toggleItalic(view) {
  return toggleWrap(view, "*");
}

/** Toggle ==highlight== on the selection. */
export function toggleHighlight(view) {
  return toggleWrap(view, "==");
}

/** Toggle %%comment%% on the selection (Obsidian-flavored markdown).
 *
 *  With nothing selected a comment isn't the next word, it is a note:
 *  it opens as `%%  %%` with the caret between the two spaces, and it
 *  doesn't close at the first space the way the other toggles' pairs do.
 *  The same key pressed again in a comment that is still empty
 *  (`%% | %%`) takes it away. */
export function toggleComment(view) {
  const sel = view.state.selection.main;
  if (sel.empty && view.state.selection.ranges.length === 1) {
    const doc = view.state.doc;
    const at = sel.head;
    if (doc.sliceString(Math.max(0, at - 3), at) === "%% " && doc.sliceString(at, at + 3) === " %%") {
      view.dispatch({
        changes: { from: at - 3, to: at + 3 },
        selection: EditorSelection.cursor(at - 3),
        userEvent: "input.format",
      });
      return true;
    }
    view.dispatch({
      changes: { from: at, insert: "%%  %%" },
      selection: EditorSelection.cursor(at + 3),
      userEvent: "input.format",
    });
    return true;
  }
  return toggleWrap(view, "%%");
}

/** Toggle ~~strikethrough~~ on the selection.
 *
 *  Every dispatch carries `bypassRatchet`: under a Desk Ratchet the
 *  user can select committed text, and striking it through is the one
 *  revision the mode allows (see editor/ratchet.js). */
export function toggleStrikethrough(view) {
  return toggleWrap(view, "~~", [bypassRatchet.of(true)]);
}

/** Toggle `> ` blockquote on every line the selection touches (the
 *  caret's line when nothing is selected). Off when every non-blank line
 *  is already quoted, on otherwise — blank lines inside a quoted run take
 *  a bare `>` so the quote stays one block. The selection maps through. */
export function toggleBlockquote(view) {
  const { state } = view;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from).number;
  // A selection ending at the very start of a line doesn't take that line.
  let last = state.doc.lineAt(sel.to).number;
  if (last > first && sel.to === state.doc.line(last).from) last--;
  const lines = [];
  for (let n = first; n <= last; n++) lines.push(state.doc.line(n));
  const filled = lines.filter((l) => l.text.trim());
  const quoted = filled.length > 0 && filled.every((l) => /^\s*>/.test(l.text));
  const changes = [];
  for (const line of lines) {
    if (quoted) {
      const m = /^(\s*)> ?/.exec(line.text);
      if (m) changes.push({ from: line.from + m[1].length, to: line.from + m[0].length, insert: "" });
    } else if (!/^\s*>/.test(line.text)) {
      changes.push({ from: line.from, insert: line.text.trim() || lines.length === 1 ? "> " : ">" });
    }
  }
  if (!changes.length) return true;
  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  return true;
}
