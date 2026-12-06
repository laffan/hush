/**
 * The Overview Doc's row, and the Project Overview button on a project's
 * row.
 *
 * A project's Overview Doc with nothing in it (nothing but white space)
 * is left out of the file browser: its row is drawn and hidden
 * (`hidesOverviewDoc`, files-panel.css), as an empty CARDS notebook's is.
 * Hidden rather than left out of the list, since the panel writes the
 * list it drew back to the tree after a drag. It appears with its first
 * words.
 *
 * The button: every project row offers its Overview among the hover
 * actions, and only on hover, like the menu beside it — whatever the
 * Overview holds.
 */

import { overviewDocHasText } from "../project-overview/board/board-model.js";
import { overviewDocFileIdOf } from "../state/tree-helpers.js";

/** Whether `item` (with its parent, `parent`) is an Overview Doc with
 *  nothing in it yet, whose row the file browser hides. */
export function hidesOverviewDoc(state, item, parent) {
  return item?.type === "document" && !!item.fileId && !!parent
    && overviewDocFileIdOf(parent) === item.fileId && !overviewDocHasText(state, item.fileId);
}
