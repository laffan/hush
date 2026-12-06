/**
 * The search in Book view's tray: the book's own text and its supporting
 * material, in the Desk Dashboard's query language (desk-dashboard-query.js
 * — words are separate terms, "quoted text" an exact phrase, case
 * ignored). A text matches when it holds every term; its hits are the
 * rarest term's, so the word that picked it out leads.
 *
 * Supporting material is searched by name and text: a note from the
 * library's copy, a notebook from its text shapes (loaded once each and
 * kept while the book is open), a stack or PDF by name alone.
 */
import { parseQuery, termRegex, matchesOf } from "../sidebar/desk-dashboard-query.js";
import { lineAndSnippet } from "../sidebar/find-panel-search.js";
import { loadContent } from "../sidebar/find-panel-sources.js";
import { decodeNotebookContent } from "../notebook/notebook-content.ts";

export { parseQuery };

/** `{ hits: [{ from, to, snippet }], total }` — at most `limit` hits. */
export function textHits(text, terms, limit = 5) {
  if (!terms.length || !text) return { hits: [], total: 0 };
  const per = terms.map((t) => matchesOf(text, termRegex(t)));
  if (per.some((h) => !h.length)) return { hits: [], total: 0 };
  const rare = per.reduce((a, b) => (b.length < a.length ? b : a));
  return {
    hits: rare.slice(0, limit).map((m) => ({ ...m, snippet: lineAndSnippet(text, m.from, m.to) })),
    total: rare.length,
  };
}

/** A snippet as HTML, the match marked. `esc` escapes text. */
export function snippetHtml(s, esc) {
  return `${esc(s.leading)}${esc(s.prefix)}<mark>${esc(s.matchText)}</mark>${esc(s.suffix)}${esc(s.trailing)}`;
}

/** Searches supporting material; one per tray, so notebooks load once. */
export function createMaterialSearch(appState) {
  const notebooks = new Map(); // fileId → text

  async function textOf(node) {
    if (node.type === "document") {
      const c = (appState.files || []).find((f) => f.id === node.fileId)?.content;
      return typeof c === "string" ? c : "";
    }
    if (node.type !== "notebook" || !node.fileId) return "";
    if (!notebooks.has(node.fileId)) {
      let text = "";
      try {
        const shapes = decodeNotebookContent(await loadContent(appState, node.fileId))?.shapes;
        if (Array.isArray(shapes)) {
          text = shapes.filter((s) => s?.type === "text" && typeof s.text === "string" && !s.headerLabel)
            .map((s) => s.text).join("\n");
        }
      } catch { /* unreadable: by name only */ }
      notebooks.set(node.fileId, text);
    }
    return notebooks.get(node.fileId);
  }

  /** `[{ node, hit }]` for `nodes` matching `terms` — `hit` the first
   *  hit in the item's text, or null when only its name matches (with
   *  its text, every term must be found in one or the other). */
  async function search(nodes, terms) {
    const out = [];
    for (const node of nodes) {
      const name = node.name || "Untitled";
      const body = await textOf(node);
      const { hits } = textHits(`${name}\n${body}`, terms, 1);
      if (!hits.length) continue;
      out.push({ node, hit: hits[0].from > name.length ? hits[0] : null });
    }
    return out;
  }

  return { search };
}
