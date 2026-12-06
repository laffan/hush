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
 * filled from text already in memory: the library listing's body, or the
 * expanded-view cards' cache (inbox-preview.js#cachedDocContent). It never
 * reads from disk. It used to, for every Doc row whose body the listing
 * didn't hold yet, on every sidebar render — and right after launch that
 * is every Doc, since the boot listing leaves bodies out until
 * `hydrateDocumentBodies` fills them in. Each read is a `load_file`, which
 * takes the file manager's lock and looks the id up in every desk index,
 * so a big library queued hundreds of them, again per render, ahead of
 * the document being opened: up to 20 s before it drew. The bodies arrive
 * a moment after launch anyway, with a `files-changed` that redraws the
 * sidebar, and the subtitles appear then.
 *
 * The subtitle is remembered per file for the body it came from, so a
 * render with nothing changed doesn't scan the text again.
 */
import { escHtml } from "./files-panel-shared.js";
import { cachedDocContent } from "./inbox-preview.js";

const MAX_CHARS = 200;
/** How far into a document the subtitle is looked for. A comment or quote
 *  that starts later than this, or runs on past it, isn't one. */
const SCAN_CHARS = 4000;

/** The subtitle in `content`, or "" — the comment or blockquote that
 *  follows the document's first line, flattened to one line with its
 *  markers left out. */
export function docSubtitle(content) {
  let text = String(content || "").slice(0, SCAN_CHARS + 1000);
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

/** fileId → { content, sub }: the last subtitle worked out, and the body
 *  it came from. */
const memo = new Map();

function subtitleOf(fileId, content) {
  const m = memo.get(fileId);
  if (m && m.content === content) return m.sub;
  const sub = docSubtitle(content);
  memo.set(fileId, { content, sub });
  return sub;
}

/** id → file for `state.files`, rebuilt when the array or its length
 *  changes — one lookup per row, not a search of the library per row. */
let byIdFor = null;
let byIdLen = -1;
let byId = new Map();
function fileById(state, id) {
  const files = state.files || [];
  if (files !== byIdFor || files.length !== byIdLen) {
    byId = new Map();
    for (const f of files) if (f?.id) byId.set(f.id, f);
    byIdFor = files;
    byIdLen = files.length;
  }
  return byId.get(id);
}

/** Fill in `row`'s subtitle from the text in memory, if there is any. */
export function fillSubtitle(state, row, item) {
  const el = row.querySelector(".tree-item-subtitle");
  if (!el) return;
  const f = fileById(state, item.fileId);
  const content = typeof f?.content === "string" ? f.content : cachedDocContent(item.fileId, f?.modified || 0);
  if (typeof content !== "string") return;
  const sub = subtitleOf(item.fileId, content);
  el.hidden = !sub;
  el.innerHTML = sub ? escHtml(sub) : "";
  row.classList.toggle("has-subtitle", !!sub);
}
