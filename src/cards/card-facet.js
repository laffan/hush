/**
 * The CodeMirror primitives the card modules share.
 *
 * `insideCard` marks the editor inside a card. A card's text is edited in a real
 * CodeMirror editor built from the shared extension list (so a card
 * holds the same markdown a Doc does), and that list carries the card
 * plugin too — this facet is how the plugin knows it is running inside
 * a card and has nothing to find. Kept in its own module so the plugin
 * and the card element can both import it without importing each other.
 */
import { Annotation, Facet } from "@codemirror/state";

export const insideCard = Facet.define({ combine: (v) => v.some(Boolean) });

/** Marks an editor that keeps its cards but shows none of them: Zen
 *  Focus, whose overlay is one line of prose at a time (a pinned card
 *  sat over its top curtain). The markdown stays folded away as an
 *  anchor; only the float layer draws nothing. */
export const cardsHidden = Facet.define({ combine: (v) => v.some(Boolean) });

/** Marks a dispatch that is the card machinery's own: a body replay, a
 *  metadata write, a move, a delivery. The Doc plugin's boundary guard
 *  and its creation prompt both stand aside for it. */
export const cardEdit = Annotation.define();

/**
 * Hands an editor's cards to a layer outside it: `(view) => host`, where
 * a host is `{ layer, side, clip }` — the element the cards go in (its
 * own coordinates), the margin they hang in ("left" or "right"), and the
 * screen rect a card's anchor line must fall in for it to show — or
 * `{ layer: null }` to show none. Book View's pages (book-segment.js):
 * each page view is a slice of its document, and its cards hang in the
 * page's outer margin, past the page's edge, rather than carving a
 * gutter out of the text. Without it, cards float in the editor itself.
 */
export const cardFloatHost = Facet.define({ combine: (v) => v[0] || null });
