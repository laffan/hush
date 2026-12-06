/**
 * Text size from the keyboard: ⌘⇧= one step up, ⌘⇧- one step down
 * (`shortcutTextSizeUp` / `shortcutTextSizeDown`). The plain ⌘= / ⌘-
 * belong to Highlight and Strikethrough, so the size keys take Shift.
 *
 * The size is the one the style editor's slider sets: the active style's
 * own `fontSize` when it has one (so the change follows the style, as the
 * slider's would), else the global `settings.fontSize` every style without
 * one falls back to. Same 12–36 px range as the slider. A brief toast says
 * where it landed.
 */
import { showImportToast } from "./import-toast.js";

const MIN = 12;
const MAX = 36;

export function changeTextSize(state, delta) {
  const settings = state?.settings;
  if (!settings || typeof state.updateSettings !== "function") return false;
  const styles = Array.isArray(settings.styles) ? settings.styles : [];
  const style = settings.activeStyleId ? styles.find((s) => s.id === settings.activeStyleId) : null;
  const current = Number(style?.fontSize || settings.fontSize || 20);
  const next = Math.max(MIN, Math.min(MAX, Math.round(current) + delta));
  if (next !== current) {
    if (style?.fontSize) {
      void state.updateSettings({
        styles: styles.map((s) => (s.id === style.id ? { ...s, fontSize: next } : s)),
      });
    } else {
      void state.updateSettings({ fontSize: next });
    }
  }
  showImportToast(`Text size ${next}`);
  return true;
}
