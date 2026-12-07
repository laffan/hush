/**
 * Book view's table of contents — the top of the tray (book-supporting.js),
 * above the supporting material. Each chapter by its title, and under it
 * the documents of its sections, each under the nested projects' names
 * it opens (set small, as the book sets them). A click turns the book to
 * the start of that document; the caret isn't moved and nothing is
 * focused, so reading goes on with the keys.
 */
import { escHtml } from "../sidebar/files-panel-shared.js";
import { bookChapters } from "./book-model.js";

/** The contents of `project` as HTML-built rows in `el`; `onGo(fileId)`
 *  turns to a document. */
export function renderContents(el, project, onGo) {
  el.innerHTML = "";
  const chapters = project ? bookChapters(project) : [];
  if (!chapters.length) {
    el.innerHTML = `<div class="bk-support-note">No chapters yet</div>`;
    return;
  }
  const row = (cls, label, fileId) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `bk-toc-row ${cls}`;
    b.innerHTML = `<span>${escHtml(label)}</span>`;
    b.addEventListener("click", () => onGo(fileId));
    return b;
  };
  for (const c of chapters) {
    const first = c.segments[0];
    if (!first) continue;
    el.appendChild(row("bk-toc-chapter", c.title, first.fileId));
    for (const s of c.segments) {
      if (s.kind !== "section") continue;
      for (const g of s.groups || []) el.appendChild(row("bk-toc-group", g, s.fileId));
      el.appendChild(row("bk-toc-section", s.name, s.fileId));
    }
  }
}
