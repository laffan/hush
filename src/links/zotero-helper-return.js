/**
 * `hushwriter://return` — the way back from Zotero Helper. When Hush opens
 * a Zotero link there (Settings → Zotero → Open Zotero links in: Zotero
 * Helper — zotero/zotero-helper-links.js), the link carries
 * `back=hushwriter://return`, and Zotero Helper's back arrow opens it.
 * Opening it is most of the work: the system brings Hush forward. What is
 * left is a main window hidden in the menu bar, shown again on the Mac.
 * Nothing is called on the iPad — tao's setFocus there asks iPadOS for a
 * new scene (see zotero-helper-import.js), and the app is in front
 * already.
 */

import { isIOSTauri } from "../command-palette-helpers.js";

export function isReturnUrl(url) {
  return /^hushwriter:\/\/return(?:[/?#]|$)/i.test(url || "");
}

export async function handleReturnUrl() {
  if (isIOSTauri()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const w = getCurrentWindow();
    if (w.label !== "main" || (await w.isVisible())) return;
    await w.show();
    await w.setFocus();
  } catch (e) {
    console.warn("hushwriter://return: the window couldn't be shown:", e);
  }
}
