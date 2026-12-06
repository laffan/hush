/**
 * Small helpers used by the command palette. Extracted from
 * command-palette.js so that file stays under the 700-line cap.
 */
import { findNode, findNodeByFileId, findParentOfNode, nearestAncestorProjectId, isOverviewDocFile, isRealProjectNode } from "./state/tree-helpers.js";
import { chooseAppearance, currentAppearanceChoice } from "./midnight/midnight-controller.js";
import { MIDNIGHT_ICON } from "./midnight/midnight-icon.js";
import { buildNightVisionCommands } from "./night-vision/night-vision-commands.js";
import appearanceDarkRaw from "./sidebar/sidebar_icons/appearance-dark.svg?raw";
import appearanceLightRaw from "./sidebar/sidebar_icons/appearance-light.svg?raw";
import appearanceAutoRaw from "./sidebar/sidebar_icons/appearance-auto.svg?raw";

const _appearanceInner = (raw) => raw.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "").trim();
const _appearanceIcons = {
  dark: `<svg viewBox="0 0 24 24">${_appearanceInner(appearanceDarkRaw)}</svg>`,
  light: `<svg viewBox="0 0 24 24">${_appearanceInner(appearanceLightRaw)}</svg>`,
  auto: `<svg viewBox="0 0 24 24">${_appearanceInner(appearanceAutoRaw)}</svg>`,
};

/** Appearance switcher rows — mirrors the toggle on Edit Styles. Four
 *  appearances: Midnight mode is the fourth (dark, plus black and grey
 *  over every style), so exactly one row carries the ✓, and choosing any
 *  of the other three ends it (`chooseAppearance`). Night Vision's rows
 *  follow: it lies over any of the four rather than being a fifth. */
export function buildAppearanceCommands(state) {
  const current = currentAppearanceChoice(state.settings);
  const modes = [
    ["dark", "Dark appearance"],
    ["light", "Light Appearance"],
    ["auto", "System Appearance"],
    ["midnight", "Midnight mode"],
  ];
  const appearances = modes.map(([id, label]) => ({
    id: id === "midnight" ? "midnight-mode" : `appearance-${id}`,
    section: "Styles", label: `${label}${current === id ? " ✓" : ""}`,
    keywords: id === "midnight" ? "appearance dark black night grey gray dim" : undefined,
    icon: id === "midnight" ? MIDNIGHT_ICON : _appearanceIcons[id], shortcutKey: null, ctx: "shared",
    action: (s) => { void chooseAppearance(s, id); },
  }));
  return [...appearances, ...buildNightVisionCommands(state)];
}

/** Walk the file tree and return real document/notebook leaves plus
 *  user-created project nodes, skipping the Images, Trash, and Inbox
 *  subtrees. Inbox is internally typed as a project but functions as a
 *  folder, so it's filtered out of the picker — only "real" projects
 *  (the ones the user can click in the sidebar to open the joined view)
 *  appear here. */
export function collectFileLeaves(fileTree) {
  const out = [];
  function walk(nodes) {
    for (const n of nodes) {
      if (n.id === "__trash__" || n.id === "__images__"
          || n.id?.startsWith("__trash__:") || n.id?.startsWith("__images__:")) continue;
      // Project PDF aliases mirror a desk PDF that's already listed.
      if (n.pdfAlias) continue;
      if ((n.type === "document" || n.type === "notebook" || n.type === "stack" || n.type === "pdf") && n.fileId) {
        // Carry the decorations that change a leaf's glyph — a picker
        // row should read the same as the sidebar row for the same
        // file, and `leafIcon` needs them to tell a proofread or gutter
        // notebook (and a flagged or style-locked doc) apart from a
        // plain one. Without them every notebook came back as the
        // stock dot grid.
        out.push({
          id: n.id, name: n.name || "Untitled", type: n.type, fileId: n.fileId,
          proofread: n.proofread, gutter: n.gutter,
          flagged: n.flagged, lockedStyleId: n.lockedStyleId,
        });
      }
      if (n.type === "project" && n.id !== "__inbox__" && !n.id?.startsWith("__inbox__:")) {
        out.push({
          id: n.id, name: n.name || "Untitled", type: "project", fileId: n.id,
          flagged: n.flagged,
        });
      }
      if (n.children?.length) walk(n.children);
    }
  }
  walk(fileTree || []);
  return out;
}

/** Active desk's children — Cmd+O / "Open as pane…" scope to this so
 *  the picker only surfaces files from the desk the user is in. */
export function activeDeskSubtree(s) {
  const t = s.fileTree || [], d = t.filter((n) => n.type === "desk");
  return d.length ? ((d.find((x) => x.id === s.settings?.activeDeskId) || d[0]).children || []) : t;
}

/** Format a stored shortcut string into keycap HTML for the palette
 *  row's trailing keycap pill. Returns "" when no shortcut is stored. */
export function formatShortcutKeys(raw) {
  if (!raw) return "";
  const isMac = navigator.platform?.includes("Mac") || navigator.userAgent?.includes("Mac");
  const parts = raw.split("+");
  return parts.map((p) => {
    let label = p;
    if (isMac) {
      if (/^(CmdOrCtrl|Mod|Cmd|Meta)$/i.test(p)) label = "⌘";
      else if (/^Ctrl$/i.test(p)) label = "⌃";
      else if (/^Shift$/i.test(p)) label = "⇧";
      else if (/^Alt$/i.test(p)) label = "⌥";
      else if (/^ArrowUp$/i.test(p)) label = "↑";
      else if (/^ArrowDown$/i.test(p)) label = "↓";
      else if (/^ArrowLeft$/i.test(p)) label = "←";
      else if (/^ArrowRight$/i.test(p)) label = "→";
      else if (p === "\\\\") label = "\\";
      else label = p.length === 1 ? p.toUpperCase() : p;
    } else {
      if (/^(CmdOrCtrl|Mod|Ctrl)$/i.test(p)) label = "Ctrl";
      else if (/^(Cmd|Meta)$/i.test(p)) label = "Win";
      else if (/^ArrowUp$/i.test(p)) label = "↑";
      else if (/^ArrowDown$/i.test(p)) label = "↓";
      else if (/^ArrowLeft$/i.test(p)) label = "←";
      else if (/^ArrowRight$/i.test(p)) label = "→";
      else label = p.length === 1 ? p.toUpperCase() : p;
    }
    const el = document.createElement("span");
    el.textContent = label;
    return `<kbd>${el.innerHTML}</kbd>`;
  }).join("");
}

/** Desktop Tauri detection (iOS / iPadOS Tauri exposes a single window
 *  surface, so spawn-window commands gate on this). */
export function isDesktopTauri() {
  if (typeof window === "undefined") return false;
  if (!window.__TAURI_INTERNALS__) return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return false;
  const platform = navigator.platform || "";
  const tp = typeof navigator.maxTouchPoints === "number" ? navigator.maxTouchPoints : 0;
  if (/Mac/i.test(platform) && tp > 0) return false;
  return true;
}

/** iOS / iPadOS Tauri detection — the inverse surface of
 *  `isDesktopTauri()`. Gates the iPad single-file "Open in New Window"
 *  command, which spawns a native UIScene rather than a WebviewWindow. */
export function isIOSTauri() {
  if (typeof window === "undefined") return false;
  if (!window.__TAURI_INTERNALS__) return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  const platform = navigator.platform || "";
  const tp = typeof navigator.maxTouchPoints === "number" ? navigator.maxTouchPoints : 0;
  return /Mac/i.test(platform) && tp > 0;
}

/** Gate the "Use as note" / "Stop using as note" palette entries —
 *  `wantNote` true asks "is this doc already a note?", false asks "is
 *  it a regular doc inside a real project?". */
export function canUseAsNote(state, wantNote) {
  if (!state.currentFileId || state.currentNotebookFileId) return false;
  const n = findNodeByFileId(state.fileTree, state.currentFileId);
  if (!n || n.type !== "document") return false;
  // A project's Overview Doc stays a note (project-overview/).
  if (isOverviewDocFile(state.fileTree, state.currentFileId)) return false;
  if (wantNote) return !!n.useAsNote;
  if (n.useAsNote) return false;
  const p = findParentOfNode(state.fileTree, n.id);
  return !!p && p.type === "project" && p.id !== "__inbox__" && !p.id?.startsWith("__inbox__:");
}

/** "View in Project Overview" target: the nearest ancestor project of
 *  the open file, plus the row to focus (the fileId). Null when nothing
 *  file-shaped inside a project is open. */
export function currentFileOverviewTarget(s) {
  const fileId = s.currentNotebookFileId || s.currentPdfFileId
    || s.currentStackFileId || s.currentFileId;
  if (!fileId) return null;
  const node = findNodeByFileId(s.fileTree || [], fileId);
  if (!node) return null;
  const projectId = nearestAncestorProjectId(s.fileTree || [], node.id);
  return projectId ? { projectId, focusKey: fileId } : null;
}

/** "Open Book View" target: the outermost project around what is open —
 *  the open project, the open Project Overview's, or a file's inside a
 *  project — so a chapter opens its whole book. Null when none. */
export function currentBookTarget(s) {
  const tree = s.fileTree || [];
  const fileId = s.currentNotebookFileId || s.currentPdfFileId || s.currentStackFileId || s.currentFileId;
  const overview = typeof window !== "undefined" ? window.__hushProjectOverviewId : null;
  let id = s.currentProjectId || overview || null;
  if (!id && fileId) id = nearestAncestorProjectId(tree, findNodeByFileId(tree, fileId)?.id);
  for (let up = id && nearestAncestorProjectId(tree, id); up; up = nearestAncestorProjectId(tree, up)) id = up;
  return id && isRealProjectNode(findNode(tree, id)) ? id : null;
}
