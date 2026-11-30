/**
 * Where Hush's Zotero links open: in Zotero, or in Zotero Helper
 * (github.com/laffan/zotero-helper) — Settings → Zotero → Open Zotero
 * links in (`zoteroLinkApp`: "zotero", the default, or "zoteroHelper").
 *
 * Hush keeps writing `zotero://` links into docs and notebooks: they are
 * the user's text and Zotero's own format, and they must still work if
 * the choice changes or the file is opened elsewhere. The choice is
 * applied as a link is opened, by every place that opens one — the link
 * menu, the citation card and ⌘-click, the highlight browser, the PDF
 * viewer's toolbar, page buttons, bookmarks and Notes tab, and the
 * reference picker's previews — and the labels on those places name the
 * app the link will open in (`zoteroAppName`).
 *
 * Zotero Helper reads Zotero's own link shapes under its own scheme —
 * zoterohelper://open-pdf/library/items/KEY?page=N&annotation=KEY and
 * zoterohelper://select/library/items/KEY — so the translation is a
 * swap of the scheme, plus `from=Hush` for its log and
 * `back=hushwriter://return`, which turns its back arrow into a way back
 * to Hush (links/zotero-helper-return.js). It finds the item in its copy
 * of the library (syncing first if the item is new to it), downloads the
 * PDF if it isn't on the device, and opens it at the page, or at the
 * annotation when the link names one — in the window already showing
 * that PDF, or a new window when the one that takes the link shows
 * another. The other end of this contract is Zotero Helper's
 * src/lib/linkTarget.ts.
 */

export const ZOTERO_HELPER_SCHEME = "zoterohelper";
/** Hush's own link, which brings it forward: Zotero Helper's way back. */
const BACK = "hushwriter://return";

/** Does Hush open its Zotero links in Zotero Helper? */
export function usesZoteroHelper() {
  const settings = typeof window !== "undefined" ? window.__hushState__?.settings : null;
  return settings?.zoteroLinkApp === "zoteroHelper";
}

/** The app a Zotero link opens in, for labels: "Open in Zotero Helper". */
export function zoteroAppName() {
  return usesZoteroHelper() ? "Zotero Helper" : "Zotero";
}

/** `url` as it is opened: a `zotero://` link turned into Zotero Helper's
 *  when that is the choice; anything else as it is. */
export function externalZoteroUrl(url) {
  if (typeof url !== "string" || !url.startsWith("zotero://") || !usesZoteroHelper()) return url;
  const swapped = `${ZOTERO_HELPER_SCHEME}://${url.slice("zotero://".length)}`;
  return `${swapped}${swapped.includes("?") ? "&" : "?"}from=Hush&back=${encodeURIComponent(BACK)}`;
}

/** Open a `zotero://` link in the app Settings → Zotero names. */
export async function openZoteroUrl(url) {
  const target = externalZoteroUrl(url);
  if (typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
    try {
      const opener = await import("@tauri-apps/plugin-opener");
      await opener.openUrl(target);
      return;
    } catch (e) {
      console.warn(`Opening ${target} failed:`, e);
      if (target !== url) {
        try {
          const { showImportToast } = await import("../editor/import-toast.js");
          showImportToast("Couldn't open Zotero Helper — is it installed on this device?", "error");
        } catch (_) { /* no toast */ }
      }
      return;
    }
  }
  window.open(target, "_blank");
}
