/**
 * The toolbar's bookmark button: the shared bookmark list (the one the
 * PDF viewer's toolbar opens — `ui/bookmark-ui.js`) over this canvas's
 * bookmarks, ending in Add Bookmark, which drops one mid-view. See
 * bookmarks.ts.
 */

import type { DrawingState } from "../state";
import { h } from "./dom-helpers";
import {
  BOOKMARK_ICON, bookmarkStampKey, endBookmarkStamp, openBookmarkEditor, openBookmarkListPopup,
  refreshBookmarkList,
} from "../../ui/bookmark-ui.js";
import { publishNotebookBookmarks } from "../../links/bookmark-colors.js";
import {
  addBookmarkHere, bookmarkLinkText, bookmarkStampKeyFor, deleteBookmark, focusBookmark, updateBookmark,
} from "../bookmarks";

/** The list's key: one per canvas, so an open list rebuilds only for
 *  the canvas it belongs to. */
const keys = new WeakMap<DrawingState, string>();
let nextKey = 1;
export function bookmarkListKey(state: DrawingState): string {
  let k = keys.get(state);
  if (!k) { k = `nb-list:${nextKey++}`; keys.set(state, k); }
  return k;
}

export function openNotebookBookmarkList(state: DrawingState, anchor: Element): void {
  openBookmarkListPopup({
    anchor,
    key: bookmarkListKey(state),
    getItems: () => state.bookmarks,
    onPick: (bm) => focusBookmark(state, bm.id),
    onEdit: (bm, rect) => openBookmarkEditor({
      anchor: { getBoundingClientRect: () => rect },
      title: "Edit bookmark",
      name: bm.name,
      color: bm.color,
      saveLabel: "Save",
      onSave: (name, color) => updateBookmark(state, bm.id, { name: name.trim() || bm.name, color }),
      onDelete: () => deleteBookmark(state, bm.id),
    }),
    onDelete: (bm) => deleteBookmark(state, bm.id),
    linkText: (bm) => bookmarkLinkText(state, bm),
    onAdd: () => addBookmarkHere(state),
  });
}

export function createBookmarksButton(state: DrawingState): HTMLElement {
  const btn = h("button", {
    title: "Bookmarks",
    style: {
      width: "36px", height: "36px", border: "none", borderRadius: "8px", background: "transparent",
      cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", position: "relative",
    },
    onClick: () => openNotebookBookmarkList(state, btn),
  });
  btn.classList.add("bookmarks-panel-trigger");
  const glyph = h("span", { style: { display: "inline-flex", width: "18px", height: "18px" } });
  glyph.innerHTML = BOOKMARK_ICON;
  btn.appendChild(glyph);

  let lastList: unknown = null;
  let publishedList: unknown = null;
  let publishedFile: string | null = null;
  const update = () => {
    const t = state.theme;
    btn.style.color = t.foreground;
    btn.style.opacity = state.tool === "bookmark" ? "1" : "0.6";
    // Another tool picked while the stamp was armed disarms it.
    if (state.tool !== "bookmark" && bookmarkStampKey() === bookmarkStampKeyFor(state)) endBookmarkStamp();
    // A Desktop has no file for a bookmark to live in or link to.
    btn.style.display = state.desktopMode ? "none" : "flex";
    // Every bookmark edit replaces the array, so identity is the diff.
    if (state.bookmarks !== lastList) {
      lastList = state.bookmarks;
      refreshBookmarkList(bookmarkListKey(state));
    }
    // Tell the Doc's link icons what colour each bookmark is. Only once
    // the mount has said which file this is — until then the list is
    // the canvas's empty starting one, not the notebook's.
    if (state.hostFileId && !state.desktopMode
      && (state.bookmarks !== publishedList || state.hostFileId !== publishedFile)) {
      publishedList = state.bookmarks;
      publishedFile = state.hostFileId;
      publishNotebookBookmarks(state.hostFileId, state.bookmarks);
    }
  };
  state.addEventListener("change", update);
  update();
  return btn;
}
