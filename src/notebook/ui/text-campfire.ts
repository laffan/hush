// Campfire Cursor in a notebook text box.
//
// In a Doc the campfire masks the text so that only the words round the
// caret show (editor/plugins/campfire.js, styles/campfire.css). A text
// shape is edited in a plain `<textarea>`, so here the same mask goes on
// the textarea (and on the focus-mode mirror under it, when there is
// one): the box carries the `nb-cf-surface` class and the caret's place
// in it as the properties the Docs mask reads (--cf-x / --cf-y / --cf-lh,
// and the caret line's band with Current line only). The caret's place
// is measured with a hidden copy of the box's text up to the caret.
//
// The rest of the canvas has no caret to be lit by, so while a box is
// being typed in a veil in the canvas colour stands over it at the
// campfire's own darkness (1 − the base opacity, following --cf-in as
// the campfire is lit and put out — styles/campfire.css). Nothing changes
// on the canvas when no box is open.
//
// Whether the campfire is lit is the app's: `body.campfire-on`, set by
// campfire/campfire.js, which the notebook watches rather than imports.

import type { DrawingState } from "../state";

export interface TextCampfire {
  sync(): void;
}

const PROPS = ["--cf-x", "--cf-y", "--cf-lh", "--cf-band-top", "--cf-band-bottom"];

function campfireLit(): boolean {
  return document.body.classList.contains("campfire-on");
}

function campfireCurrentLine(): boolean {
  const s = (window as unknown as { __hushState__?: { settings?: { campfire?: { currentLine?: unknown } } } }).__hushState__;
  const v = s?.settings?.campfire?.currentLine;
  return typeof v === "boolean" ? v : true;
}

export function attachTextCampfire(
  state: DrawingState,
  container: HTMLElement,
  textarea: HTMLTextAreaElement,
): TextCampfire {
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  Object.assign(probe.style, {
    position: "absolute", visibility: "hidden", pointerEvents: "none",
    margin: "0", padding: "0", border: "none", boxSizing: "content-box", left: "0", top: "0",
  });
  container.appendChild(probe);

  let veil: HTMLDivElement | null = null;
  let on = false;

  function surfaces(): HTMLElement[] {
    const mirror = container.querySelector<HTMLElement>(".nb-focus-mirror");
    return mirror && mirror.style.display !== "none" ? [textarea, mirror] : [textarea];
  }

  function setVeil(show: boolean) {
    const host = container.parentElement;
    if (show && host && (!veil || veil.parentElement !== host)) {
      veil = document.createElement("div");
      veil.className = "nb-cf-veil";
      host.appendChild(veil);
    }
    if (!veil) return;
    veil.style.background = state.theme.canvasBackground;
    veil.classList.toggle("on", show);
  }

  function clear() {
    for (const el of [textarea, container.querySelector<HTMLElement>(".nb-focus-mirror")]) {
      if (!el) continue;
      el.classList.remove("nb-cf-surface");
      for (const p of PROPS) el.style.removeProperty(p);
    }
  }

  /** The caret's place in the box, in the box's own pixels. */
  function caretAt(): { x: number; top: number; bottom: number; lh: number } {
    const cs = getComputedStyle(textarea);
    const ts = textarea.style;
    Object.assign(probe.style, {
      width: ts.width, fontFamily: cs.fontFamily, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
      fontSize: cs.fontSize, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing,
      whiteSpace: cs.whiteSpace, wordBreak: cs.wordBreak, overflowWrap: cs.overflowWrap,
      paddingLeft: cs.paddingLeft, paddingTop: cs.paddingTop, tabSize: cs.tabSize,
    });
    const caret = textarea.selectionEnd ?? textarea.value.length;
    probe.textContent = textarea.value.slice(0, caret);
    const mark = document.createElement("span");
    mark.textContent = "​";
    probe.appendChild(mark);
    let lh = parseFloat(cs.lineHeight);
    if (!Number.isFinite(lh)) lh = parseFloat(cs.fontSize) * 1.2 || 20;
    const top = mark.offsetTop;
    return { x: mark.offsetLeft, top, bottom: top + lh, lh };
  }

  function sync() {
    const editing = !!state.editingText && textarea.style.display !== "none";
    const next = editing && campfireLit();
    if (!next) {
      if (on) { clear(); on = false; }
      setVeil(false);
      return;
    }
    on = true;
    setVeil(true);
    const c = caretAt();
    const band = campfireCurrentLine();
    for (const el of surfaces()) {
      el.classList.add("nb-cf-surface");
      const s = el.style;
      s.setProperty("--cf-x", `${c.x}px`);
      s.setProperty("--cf-y", `${(c.top + c.bottom) / 2}px`);
      s.setProperty("--cf-lh", `${c.lh}px`);
      if (band) {
        s.setProperty("--cf-band-top", `${c.top}px`);
        s.setProperty("--cf-band-bottom", `${c.bottom}px`);
      } else {
        s.removeProperty("--cf-band-top");
        s.removeProperty("--cf-band-bottom");
      }
    }
  }

  const resync = () => sync();
  for (const ev of ["input", "keyup", "mouseup", "select", "focus", "blur"]) textarea.addEventListener(ev, resync);
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === textarea) sync();
  });
  // Lit or put out while a box is open.
  new MutationObserver(resync).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  return { sync };
}
