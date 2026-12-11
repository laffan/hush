/**
 * The pieces a desk drag shows while it travels — the desk switcher's
 * dropdown and the Desk Dashboard both use them, and both borrow the
 * file sidebar's look (`styles/sortable-list.css`) so a drag reads the
 * same everywhere:
 *
 *   - a ghost that rides the cursor: a small label of what is moving,
 *     anchored at the pointer and trailing down-right so it never hides
 *     where the drop will land (`.sl-drag-ghost`);
 *   - a drop line where the drop will land (`.desk-drag-drop-line`), on
 *     `document.body` at fixed coordinates, so showing it never shifts
 *     the rows the pointer is being measured against.
 */

/** A label that follows the pointer. */
export function createDragGhost(label, width, e) {
  const ghost = document.createElement("div");
  ghost.className = "sl-drag-ghost desk-drag-ghost";
  ghost.textContent = label;
  ghost.style.width = `${Math.max(120, Math.round(width))}px`;
  const move = (ev) => { ghost.style.transform = `translate3d(${ev.clientX}px, ${ev.clientY}px, 0)`; };
  move(e);
  document.body.appendChild(ghost);
  document.body.classList.add("sl-drag-pending");
  return {
    move,
    remove() {
      ghost.remove();
      document.body.classList.remove("sl-drag-pending");
    },
  };
}

/** A line marking the drop spot. `show(x, y, length, vertical)` puts it
 *  at client coordinates — across from (x, y) for `length` px, or down
 *  from it when `vertical`; `hide()` takes it away. */
export function createDropLine() {
  const line = document.createElement("div");
  line.className = "desk-drag-drop-line";
  line.hidden = true;
  document.body.appendChild(line);
  return {
    show(x, y, length, vertical = false) {
      line.hidden = false;
      line.classList.toggle("vertical", vertical);
      line.style.left = `${Math.round(vertical ? x - 1 : x)}px`;
      line.style.top = `${Math.round(vertical ? y : y - 1)}px`;
      line.style.width = vertical ? "" : `${Math.round(length)}px`;
      line.style.height = vertical ? `${Math.round(length)}px` : "";
    },
    hide() { line.hidden = true; },
    remove() { line.remove(); },
  };
}
