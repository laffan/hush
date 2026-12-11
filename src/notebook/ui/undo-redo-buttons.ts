/* src/notebook/ui/undo-redo-buttons.ts
 *
 * Undo and Redo at the far end of the notebook toolbar: the bar's last
 * two buttons, after a divider — to the right of a horizontal bar, at
 * the bottom of a vertical one. They run the same `state.undo()` /
 * `state.redo()` as ⌘Z / ⇧⌘Z and the two- and three-finger taps, and
 * dim when there is nothing to undo or redo.
 *
 * Appended by notes-canvas.ts *after* createDrawingToolPanel has added
 * its tools to the same bar, so the pair stays last. Being children of
 * the bar, they hide with it when it is minimized.
 */

import type { DrawingState } from "../state";
import { h } from "./dom-helpers";
import { icon } from "./icons";

const BTN_STYLE = {
  width: "36px", height: "36px", display: "flex",
  alignItems: "center", justifyContent: "center",
  border: "none", borderRadius: "8px", cursor: "pointer",
  background: "transparent", transition: "all 0.15s",
};

export function createUndoRedoButtons(state: DrawingState): HTMLElement {
  const separator = h("div", {
    style: { width: "1px", height: "24px", background: "currentColor", opacity: "0.15", margin: "0 4px", flexShrink: "0" },
  });
  const undoBtn = h("button", {
    title: "Undo (⌘Z)",
    style: BTN_STYLE,
    children: [icon("undo", 20)],
    onClick: (e: MouseEvent) => { e.stopPropagation(); if (state.canUndo) state.undo(); update(); },
  }) as HTMLButtonElement;
  const redoBtn = h("button", {
    title: "Redo (⇧⌘Z)",
    style: BTN_STYLE,
    children: [icon("redo", 20)],
    onClick: (e: MouseEvent) => { e.stopPropagation(); if (state.canRedo) state.redo(); update(); },
  }) as HTMLButtonElement;
  undoBtn.setAttribute("aria-label", "Undo");
  redoBtn.setAttribute("aria-label", "Redo");

  const root = h("div", {
    style: { display: "flex", alignItems: "center", gap: "4px", flexShrink: "0" },
    children: [separator, undoBtn, redoBtn],
  });
  root.classList.add("notebook-undo-redo");

  function update() {
    const vertical = state.drawingToolbarVertical;
    root.style.flexDirection = vertical ? "column" : "row";
    separator.style.width = vertical ? "24px" : "1px";
    separator.style.height = vertical ? "1px" : "24px";
    separator.style.margin = vertical ? "4px 0" : "0 4px";
    const fg = state.theme.foreground;
    for (const [btn, enabled] of [[undoBtn, state.canUndo], [redoBtn, state.canRedo]] as const) {
      btn.style.color = fg;
      btn.style.opacity = enabled ? "0.6" : "0.25";
      btn.style.cursor = enabled ? "pointer" : "default";
      btn.disabled = !enabled;
    }
  }

  // History moves with every committed action, and every committed
  // action notifies; one check per change is a pair of getters.
  state.addEventListener("change", update);
  update();
  return root;
}
