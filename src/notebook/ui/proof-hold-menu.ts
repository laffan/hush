/**
 * The "Split, Grab or Find?" menu a held finger opens on a proofread notebook
 * (see proof-hold.ts). A small pill just above the finger, so the hand
 * doesn't cover it; it reads `state.proofHoldMenu` and nothing else.
 *
 * Choosing commits on `pointerdown`, as every menu floating over a
 * surface does here (README-TECHNICAL, "Editor"): it is the one event
 * guaranteed to arrive while the button is still in the document. A
 * press anywhere else, Escape, or the canvas moving dismisses it.
 */

import type { DrawingState } from "../state";
import { h } from "./dom-helpers";
import { chooseProofHoldAction, dismissProofHoldMenu } from "../proof-hold";

/** Gap (px) between the finger and the menu's bottom edge. */
const LIFT = 56;

export function createProofHoldMenu(state: DrawingState): { el: HTMLElement; destroy(): void } {
  const mkBtn = (text: string, kind: "split" | "grab" | "find") => {
    const btn = h("button", {
      text,
      style: {
        border: "none", borderRadius: "7px", padding: "8px 16px",
        fontSize: "14px", fontWeight: "600", cursor: "pointer",
        fontFamily: "var(--ui-font-family)", background: "transparent",
        color: "inherit", touchAction: "manipulation",
      },
    });
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      chooseProofHoldAction(state, kind);
    });
    return btn;
  };

  const splitBtn = mkBtn("Split", "split");
  const grabBtn = mkBtn("Grab", "grab");
  const findBtn = mkBtn("Find", "find");
  const mkDivider = () => h("span", { style: { width: "1px", alignSelf: "stretch", margin: "6px 0" } });
  const dividers = [mkDivider(), mkDivider()];

  const root = h("div", {
    style: {
      position: "absolute", display: "none", alignItems: "center", gap: "2px",
      padding: "3px", borderRadius: "10px", zIndex: "160",
      boxShadow: "0 4px 20px rgba(0,0,0,0.18)", userSelect: "none",
      webkitUserSelect: "none", backdropFilter: "blur(8px)",
      fontFamily: "var(--ui-font-family)", transform: "translate(-50%, -100%)",
    },
    children: [splitBtn, dividers[0], grabBtn, dividers[1], findBtn],
  });
  root.classList.add("notebook-proof-hold-menu");
  root.setAttribute("role", "menu");

  let shownCamera: DrawingState["camera"] | null = null;

  const onOutsideDown = (e: PointerEvent) => {
    if (!state.proofHoldMenu) return;
    if (e.target instanceof Node && root.contains(e.target)) return;
    // The finger that opened the menu is still down when it appears; only
    // a fresh press dismisses.
    dismissProofHoldMenu(state);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && state.proofHoldMenu) { e.stopPropagation(); dismissProofHoldMenu(state); }
  };

  function update() {
    const m = state.proofHoldMenu;
    if (!m) {
      root.style.display = "none";
      shownCamera = null;
      return;
    }
    // The canvas moving under the menu (a pan, a pinch, the scroll wheel)
    // leaves it pointing at nothing — let it go.
    if (shownCamera && shownCamera !== state.camera) { dismissProofHoldMenu(state); return; }
    const host = root.parentElement;
    if (!host) return;
    const box = host.getBoundingClientRect();
    const theme = state.theme;
    root.style.background = theme.uiBackground;
    root.style.color = theme.foreground;
    root.style.border = `1px solid ${theme.uiBorder}`;
    for (const d of dividers) d.style.background = theme.uiBorder;
    // Anchored by its bottom centre (the transform), kept on screen.
    const x = Math.max(100, Math.min(box.width - 100, m.client.x - box.left));
    const y = Math.max(56, m.client.y - box.top - LIFT);
    root.style.left = `${x}px`;
    root.style.top = `${y}px`;
    root.style.display = "flex";
    shownCamera = state.camera;
  }

  state.addEventListener("change", update);
  window.addEventListener("pointerdown", onOutsideDown, true);
  window.addEventListener("keydown", onKey, true);
  update();
  return {
    el: root,
    destroy() {
      window.removeEventListener("pointerdown", onOutsideDown, true);
      window.removeEventListener("keydown", onKey, true);
      state.removeEventListener("change", update);
      root.remove();
    },
  };
}
