// Focus mode (⌘S) in a notebook text box.
//
// A Doc dims every sentence but the caret's (editor/plugins/focus-mode.js).
// A text shape is edited in a plain `<textarea>`, which can't colour part
// of its own text, so under focus mode the textarea's ink goes
// transparent (the caret and the selection stay) and a mirror laid
// exactly under it draws the same text in three runs: before the
// sentence and after it at the focus-mode opacity, the sentence itself
// at full strength. Sentences are found with the Docs rules, within a
// line.
//
// While you type, the rest of the notebook steps back as a Doc's
// surroundings do: a veil in the canvas colour fades in over everything
// on the canvas below the text box (other shapes, ink, the toolbar, the
// shelf), and the first pointer movement takes it away again. The file
// sidebar fades through the app's own `typing-fade` (sidebar/sidebar.js).
//
// Focus mode is the app's, read through `window.__hushState__`, so the
// same ⌘S turns it on for a Doc and a notebook.

import type { DrawingState } from "../state";

const OPENERS = /["')\]}*_`=~]/;

function appFocusMode(): boolean {
  const s = (window as unknown as { __hushState__?: { focusMode?: boolean } }).__hushState__;
  return !!s?.focusMode;
}

function dimLevel(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--focus-mode-opacity");
  const v = parseFloat(raw);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.5;
}

/** The caret's sentence in `text`, as offsets — the same boundaries a
 *  Doc's focus mode lights (punctuation, then space, within one line). */
export function sentenceAt(text: string, caret: number): { from: number; to: number } {
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  let lineEnd = text.indexOf("\n", caret);
  if (lineEnd < 0) lineEnd = text.length;
  const line = text.slice(lineStart, lineEnd);
  const at = caret - lineStart;
  if (!line.trim()) return { from: caret, to: caret };

  let s = at;
  while (s > 0) {
    if (/\s/.test(line.charAt(s - 1))) {
      let lb = s - 1;
      while (lb > 0 && /\s/.test(line.charAt(lb - 1))) lb--;
      while (lb > 0 && OPENERS.test(line.charAt(lb - 1))) lb--;
      if (lb > 0 && /[.!?]/.test(line.charAt(lb - 1))) {
        while (s < line.length && /\s/.test(line.charAt(s))) s++;
        break;
      }
    }
    s--;
  }
  if (s < 0) s = 0;

  let e = at;
  let back = at;
  while (back > 0 && OPENERS.test(line.charAt(back - 1))) back--;
  if (back > 0 && /[.!?]/.test(line.charAt(back - 1))
      && (e >= line.length || /[\s"')\]}*_`=~]/.test(line.charAt(e)))) {
    while (e < line.length && OPENERS.test(line.charAt(e))) e++;
  } else {
    while (e < line.length) {
      if (/[.!?]/.test(line.charAt(e))) {
        e++;
        while (e < line.length && OPENERS.test(line.charAt(e))) e++;
        break;
      }
      e++;
    }
  }
  while (e < line.length && /[ \t]/.test(line.charAt(e))) e++;
  return { from: lineStart + s, to: lineStart + e };
}

export interface TextFocusMode {
  /** Re-lay the mirror. `ink` is the text colour the editor resolved. */
  sync(ink?: string): void;
}

export function attachTextFocusMode(
  state: DrawingState,
  container: HTMLElement,
  textarea: HTMLTextAreaElement,
): TextFocusMode {
  const mirror = document.createElement("div");
  mirror.className = "nb-focus-mirror";
  mirror.setAttribute("aria-hidden", "true");
  Object.assign(mirror.style, {
    position: "absolute", pointerEvents: "none", zIndex: "199", display: "none",
    margin: "0", padding: "0", border: "none", boxSizing: "content-box", overflow: "hidden",
  });
  container.insertBefore(mirror, textarea);

  let veil: HTMLDivElement | null = null;
  let ink = "";
  let typing = false;
  let shown = false;

  function ensureVeil(): HTMLDivElement | null {
    const host = container.parentElement;
    if (!host) return null;
    if (veil && veil.parentElement === host) return veil;
    veil = document.createElement("div");
    veil.className = "nb-focus-veil";
    Object.assign(veil.style, {
      position: "absolute", inset: "0", pointerEvents: "none", zIndex: "199",
      opacity: "0", transition: "opacity 1s ease",
    });
    host.appendChild(veil);
    return veil;
  }

  function setTyping(on: boolean) {
    if (on === typing) return;
    typing = on;
    const v = on ? ensureVeil() : veil;
    if (!v) return;
    v.style.background = state.theme.canvasBackground;
    v.style.opacity = on ? String(1 - dimLevel()) : "0";
  }

  function sync(nextInk?: string) {
    if (nextInk) ink = nextInk;
    const editing = !!state.editingText && textarea.style.display !== "none";
    const on = editing && appFocusMode() && textarea.value.length > 0;
    if (!on) {
      if (shown) {
        mirror.style.display = "none";
        textarea.style.color = ink || textarea.style.color;
        shown = false;
      }
      if (!editing || !appFocusMode()) setTyping(false);
      return;
    }
    shown = true;
    const ts = textarea.style;
    Object.assign(mirror.style, {
      display: "block", left: ts.left, top: ts.top, width: ts.width, height: ts.height,
      fontFamily: ts.fontFamily, fontWeight: ts.fontWeight, fontSize: ts.fontSize,
      lineHeight: ts.lineHeight, whiteSpace: ts.whiteSpace, wordBreak: ts.wordBreak,
      paddingLeft: ts.paddingLeft, color: ink,
    });
    ts.color = "transparent";

    const text = textarea.value;
    const caret = textarea.selectionEnd ?? text.length;
    const { from, to } = sentenceAt(text, caret);
    const level = String(dimLevel());
    mirror.textContent = "";
    const run = (s: string, dim: boolean) => {
      if (!s) return;
      const span = document.createElement("span");
      span.textContent = s;
      if (dim) span.style.opacity = level;
      mirror.appendChild(span);
    };
    run(text.slice(0, from), true);
    run(text.slice(from, to), false);
    run(text.slice(to), true);
  }

  const resync = () => sync();
  textarea.addEventListener("input", resync);
  textarea.addEventListener("keyup", resync);
  textarea.addEventListener("mouseup", resync);
  textarea.addEventListener("select", resync);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === textarea) sync();
  });
  textarea.addEventListener("keydown", (e) => {
    if (!appFocusMode() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Shift" || e.key === "Escape" || e.key.startsWith("Arrow")) return;
    setTyping(true);
  });
  const stopTyping = () => setTyping(false);
  document.addEventListener("pointermove", stopTyping);
  document.addEventListener("pointerdown", stopTyping);
  textarea.addEventListener("blur", stopTyping);

  return { sync };
}
