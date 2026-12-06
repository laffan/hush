/**
 * A Doc's subtitle in the files sidebar.
 *
 * A Doc whose first line (its title) is followed by a comment (`%% … %%`)
 * or a blockquote (`> …`) shows that text in the sidebar as a subtitle:
 * a second, lighter line under the filename. Blank lines between the
 * title and the comment or quote don't matter; anything else there does
 * — a paragraph before it means there is no subtitle.
 *
 * The icon stays on the filename's line. With Show numbers on, the
 * number stays on that line too and the subtitle starts under the name,
 * not under the number (files-panel.css, `.has-subtitle`).
 *
 * The row is drawn with an empty, hidden subtitle span for every Doc and
 * filled from the text — at once when the listing holds the body, or
 * once it has been read from disk (inbox-preview.js#loadDocContent, the
 * same cache the expanded-view cards use) when it doesn't.
 */
import { escHtml } from "./files-panel-shared.js";
import { loadDocContent } from "./inbox-preview.js";

const MAX_CHARS = 200;

/** The subtitle in `content`, or "" — the comment or blockquote that
 *  follows the document's first line, flattened to one line with its
 *  markers left out. */
export function docSubtitle(content) {
  let text = String(content || "");
  const fm = /^---\n[\s\S]*?\n---\n?/.exec(text);
  if (fm) text = text.slice(fm[0].length);
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++; // the title line
  i++;
  while (i < lines.length && !lines[i].trim()) i++;
  if (i >= lines.length) return "";
  const line = lines[i].trim();
  let out = "";
  if (line.startsWith("%%")) {
    // A comment: to its closing %%, on this line or a later one.
    const rest = lines.slice(i).join("\n").trim().slice(2);
    const end = rest.indexOf("%%");
    if (end < 0) return "";
    out = rest.slice(0, end);
  } else if (line.startsWith(">")) {
    const quote = [];
    for (let j = i; j < lines.length && lines[j].trim().startsWith(">"); j++) {
      quote.push(lines[j].trim().replace(/^(>\s?)+/, ""));
    }
    out = quote.join(" ");
  } else return "";
  out = out.replace(/(\*\*|__|==|~~|`)/g, "").replace(/\s+/g, " ").trim();
  return out.length > MAX_CHARS ? out.slice(0, MAX_CHARS) : out;
}

/** A row's label: for a Doc the filename in a `.tree-item-title`, with
 *  the subtitle's (empty, hidden) line under it; anything else as it was.
 *  `numPrefix` (Show numbers) stays outside, so the subtitle lines up
 *  under the name. */
export function subtitledLabel(item, numPrefix, nameHtml) {
  if (item.type !== "document" || !item.fileId) return `${numPrefix}${nameHtml}`;
  return `${numPrefix}<span class="tree-item-titles"><span class="tree-item-title">${nameHtml}</span>`
    + `<span class="tree-item-subtitle" hidden></span></span>`;
}

/** Fill in `row`'s subtitle, now or once the text is read. */
export function fillSubtitle(state, row, item) {
  const el = row.querySelector(".tree-item-subtitle");
  if (!el) return;
  const apply = (content) => {
    const sub = docSubtitle(content);
    el.hidden = !sub;
    el.innerHTML = sub ? escHtml(sub) : "";
    row.classList.toggle("has-subtitle", !!sub);
  };
  const f = (state.files || []).find((x) => x.id === item.fileId);
  if (typeof f?.content === "string") { apply(f.content); return; }
  void loadDocContent(item.fileId, f?.modified || 0).then((c) => { if (typeof c === "string") apply(c); });
}
