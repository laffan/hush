/**
 * Row-action handlers for the files panel — rename, duplicate, convert,
 * delete, empty-trash, and reveal-in-finder. Each function takes the
 * AppState plus the row's tree-node id (and whatever auxiliary data the
 * action needs) and updates the tree, leaning on
 * `state.<verb>TreeNode(...)` for the actual mutation.
 *
 * Extracted from `files-panel.js` so that file stays under the 700-line
 * cap. Callers pass `refreshAfter` so the panel can repaint without
 * this module having to import the panel back (which would otherwise
 * create a circular dependency).
 */
import { findNode, isCardsHome } from "../state/tree-helpers.js";
import { showChoiceModal, showConfirmModal, showDeleteConfirmModal, showPromptModal } from "./files-panel-shared.js";

/** Desk row-menu actions (all-desks view): set-active / rename / delete.
 *  Kept here so files-panel.js stays under the line cap. */
export function handleDeskAction(action, deskId, state) {
  if (action === "set-active-desk") { state.setActiveDesk(deskId); return; }
  const desk = (state.settings.desks || []).find(d => d.id === deskId);
  if (action === "rename-desk") {
    // A local desk IS its folder, so this renames the folder too —
    // `state.renameDesk` routes there and reads the name back off what
    // landed on disk. Say so in the prompt: it is the user's own folder,
    // and a rename they didn't expect is not a small surprise.
    const isLocal = !!state.deskRoots?.[deskId];
    showPromptModal({
      title: isLocal ? "Rename desk and its folder" : "Rename desk",
      label: "Name",
      note: isLocal ? "This desk lives in a folder on disk; the folder is renamed to match." : undefined,
      initialValue: desk?.name || "",
      confirmLabel: "Rename",
      onConfirm: async (name) => {
        try { await state.renameDesk(deskId, name); }
        catch (e) { window.alert(String(e?.message || e)); }
      },
    });
  } else if (action === "archive-desk") {
    import("./desk-archive.js").then((m) => m.confirmArchiveDesk(state, deskId));
  }
}

function escAttrValue(str) {
  return (str || "").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Inline rename: swap the row label for an input element, commit on
 *  Enter / blur, cancel on Escape. `triggerEl` is the button that
 *  fired the action (used to walk up to the row); falls back to a
 *  `data-id` query when invoked from outside the row (e.g. the row
 *  menu dropdown). */
export function handleRename(nodeId, triggerEl, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  // A container's cards notebook keeps its name (state-tree.js).
  if (!node || isCardsHome(node)) return;
  let li = triggerEl?.closest(".sl-item") || null;
  if (!li) {
    const safe = (window.CSS && typeof window.CSS.escape === "function") ? window.CSS.escape(nodeId) : nodeId;
    li = document.querySelector(`.sl-item[data-id="${safe}"]`);
  }
  if (!li) return;
  // An Inbox row stacks the filename over its last-edit line, both
  // inside `.tree-item-name` — rename the name span, not the stack, or
  // the input opens pre-filled with "Notes3 days ago".
  // A Doc's filename has a span of its own (`.tree-item-title`), apart
  // from its number and its subtitle (files-panel-subtitle.js).
  const nameEl = li.querySelector(":scope > .sl-item-content .tree-item-title") || li.querySelector(".tree-item-inbox-name") || li.querySelector(".tree-item-name");
  if (!nameEl) return;
  const rowEl = li.querySelector(".tree-item-row");
  if (rowEl) rowEl.classList.add("renaming");

  const currentName = nameEl.textContent;
  nameEl.innerHTML = `<input class="tree-rename-input" type="text" value="${escAttrValue(currentName)}" />`;
  const input = nameEl.querySelector("input");
  input.focus();
  input.select();

  function finishRename() {
    if (rowEl) rowEl.classList.remove("renaming");
    const newName = input.value.trim();
    if (newName && newName !== currentName) {
      // A desk row's rename can reach the filesystem (a local desk is
      // named by its folder, so renaming it renames the folder) and can
      // therefore fail in ways the user has to hear about — a name
      // already taken, a folder the provider hasn't delivered.
      state.renameTreeNode(nodeId, newName)
        .catch((e) => { window.alert(String(e?.message || e)); })
        .then(() => refreshAfter());
    } else {
      nameEl.textContent = currentName;
    }
  }

  input.addEventListener("blur", finishRename, { once: true });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    if (e.key === "Escape") { input.value = currentName; input.blur(); }
  });
}

export async function handleRevealInFinder(nodeId, state) {
  const node = findNode(state.fileTree, nodeId);
  if (!node?.syncFolderId) return;
  const folder = (state.settings.syncFolders || []).find((f) => f.id === node.syncFolderId);
  if (!folder?.path) return;
  try {
    const opener = await import("@tauri-apps/plugin-opener");
    await opener.revealItemInDir(folder.path);
  } catch (e) {
    console.error("Failed to reveal in Finder:", e);
  }
}

/** Convert a folder to a project or vice versa. Projects → folders
 *  prompts first because the conversion drops the project's ordering
 *  and joined preview view. */
export function handleConvertContainer(nodeId, targetType, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  if (targetType !== "folder" && targetType !== "project") return;
  if (node.type === targetType) return;
  const doConvert = () => state.convertContainerType(nodeId, targetType).then(() => refreshAfter());
  if (node.type === "project" && targetType === "folder") {
    showConfirmModal({
      title: `Convert "${node.name}" to a folder?`,
      message:
        "Switching from a project to a folder will lose project-only functionality: " +
        "the joined preview view that reads all child docs as one buffer, the custom " +
        "child ordering, outline numbering (Show numbers), and the ability to convert " +
        "to a single tabbed document. The child files themselves stay where they are.",
      confirmLabel: "Convert to folder",
      onConfirm: doConvert,
    });
  } else {
    doConvert();
  }
}

export function handleConvertProjectToDoc(nodeId, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  showConfirmModal({
    title: `Convert "${node.name}" to a document?`,
    message: "Each document in the project will become a tab in the new document. Non-document files will be moved to a separate folder.",
    confirmLabel: "Convert",
    onConfirm: () => state.convertProjectToDoc(nodeId).then(() => refreshAfter()),
  });
}

/** What a project can become, as the Convert Project chooser lists it. */
const PROJECT_CONVERSIONS = {
  folder: { label: "Folder", detail: "The files stay where they are, without the project's joined view, custom order or numbering." },
  desk: { label: "Desk", detail: "A desk of its own, with everything in the project in it." },
  doc: { label: "Tabbed Doc", detail: "One document, each of the project's documents a tab of it. Other files move to a folder beside it." },
};

/** The project row menu's single "Convert to…": a chooser over every
 *  conversion `targets` allows (the menu decides which apply). The pick
 *  goes to `onPick`, which runs that conversion's own flow — its own
 *  confirmation included — so the chooser adds a step, never skips one. */
export function handleConvertProject(nodeId, targets, state, onPick) {
  const node = findNode(state.fileTree, nodeId);
  if (!node || node.type !== "project") return;
  const options = (targets || []).filter((t) => PROJECT_CONVERSIONS[t])
    .map((t) => ({ id: t, ...PROJECT_CONVERSIONS[t] }));
  if (!options.length) return;
  showChoiceModal({ title: "Convert Project", message: `Turn "${node.name}" into:`, options, onPick });
}

export function handleDuplicate(nodeId, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  const typeName = node.type === "notebook" ? "notebook" : "document";
  showConfirmModal({
    title: `Duplicate ${typeName} "${node.name}"?`,
    message: `A copy named "${node.name}-Copy" will be created next to the original.`,
    confirmLabel: "Duplicate",
    onConfirm: () => state.duplicateTreeNode(nodeId).then(() => refreshAfter()),
  });
}

export function handleDelete(nodeId, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  const inTrash = state.isInTrash(nodeId);

  if (node.type === "folder" || node.type === "project" || inTrash) {
    const items = collectAllNames(node.children || []);
    const itemList = items.length > 0
      ? items.map((n) => `  • ${n}`).join("\n")
      : "  (empty)";
    const typeName = node.type === "folder" ? "folder" : node.type === "project" ? "project" : node.type === "notebook" ? "notebook" : "document";
    const title = inTrash
      ? `Permanently delete "${node.name}"?`
      : `Delete ${typeName} "${node.name}"?`;
    const message = inTrash
      ? `This will permanently delete this item and cannot be undone.${items.length > 0 ? `\n\nContents:\n${itemList}` : ""}`
      : `This will move the ${typeName} to Trash.\n\nContents:\n${itemList}`;
    showDeleteConfirmModal(title, message, () => {
      state.deleteTreeNode(nodeId).then(() => refreshAfter());
    });
  } else {
    state.deleteTreeNode(nodeId).then(() => refreshAfter());
  }
}

export function handleEmptyTrash(state, refreshAfter) {
  const trash = findNode(state.fileTree, state.getTrashId());
  if (!trash?.children?.length) return;
  const items = collectAllNames(trash.children);
  const itemList = items.map((n) => `  • ${n}`).join("\n");
  showDeleteConfirmModal(
    "Empty Trash?",
    `This will permanently delete all items and cannot be undone.\n\nContents:\n${itemList}`,
    () => { state.emptyTrash().then(() => refreshAfter()); },
  );
}

export async function handleOpenAsStack(nodeId, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  const children = (node.children || []).filter((c) =>
    (c.type === "document" || c.type === "notebook" || c.type === "pdf") && c.fileId);
  const proceed = async () => {
    const result = await state.createStack(node.name, null, { openImmediately: true });
    if (!result) return;
    // `createStack({ openImmediately: true })` returns once the file is
    // created, but the stack mounts asynchronously through the
    // "stack-open" event handler in main.js. Poll until the bridge
    // reports the *new* stack as mounted (matching fileId so we never
    // populate a stale instance left over from a previously-open stack)
    // before adding the container's children as columns.
    const { getStackInstance, getStackFileId } = await import("../stack/stack-bridge.js");
    let inst = null;
    for (let i = 0; i < 60; i++) {
      if (getStackFileId() === result.fileId) {
        inst = getStackInstance();
        if (inst) break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!inst) return;
    for (const c of children) inst.addItem(c.fileId, c.type, c.name);
    refreshAfter();
  };
  if (children.length > 15) {
    showConfirmModal({
      title: "Large container",
      message: `This ${node.type} has ${children.length} items. Opening as a stack may be slow. Continue?`,
      confirmLabel: "Open as Stack",
      onConfirm: proceed,
    });
  } else {
    await proceed();
  }
}

/** Tree-node type → the `fileType` token `openInNewWindow` seeds the
 *  new window's URL hash with. A project is addressed by its *node* id
 *  (it has no fileId of its own — `openProject` concatenates its
 *  children); every other type is addressed by fileId. */
const NEW_WINDOW_TYPES = new Set(["document", "notebook", "pdf", "stack"]);

/** Open a sidebar row in a window of its own. The new window boots
 *  straight onto this file (see `getInitialFileFromHash`) and inherits
 *  the current desk, since a file id means nothing without the desk it
 *  belongs to. */
export async function handleOpenInNewWindow(nodeId, state) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  const isProject = node.type === "project";
  if (!isProject && !NEW_WINDOW_TYPES.has(node.type)) return;
  const fileId = isProject ? node.id : node.fileId;
  if (!fileId) return;
  const { openInNewWindow } = await import("../multi-window.js");
  await openInNewWindow(fileId, isProject ? "project" : node.type,
    state.getActiveDesk?.()?.id || null);
}

/** Is `node` the surface in front right now, mounted and ready for the
 *  export the palette's Export runs (`export-current-file`, sidebar.js)?
 *  A canvas and a stack mount after their open resolves (their bundles
 *  load on the open event), so those two ask their bridges. */
async function exportSurfaceReady(state, node) {
  if (node.type === "project") return state.currentProjectId === node.id;
  if (node.type === "document") return state.currentFileId === node.fileId && !state.currentProjectId;
  if (node.type === "notebook") {
    const m = await import("../notebook/notebook-bridge.js");
    return m.getCurrentNotebookFileId() === node.fileId && !!m.getCanvasInstance();
  }
  const m = await import("../stack/stack-bridge.js");
  return m.getStackFileId() === node.fileId && !!m.getStackInstance();
}

/** Export from a row's menu: bring the row's file to the front (unless it
 *  already is) and run the same export as the palette's Export — the doc
 *  and project modal, the notebook modal, or the stack's. An open that
 *  doesn't land (ratchet mode refuses it, a file not yet downloaded)
 *  exports nothing rather than whatever was in front. */
export async function handleExportNode(nodeId, state) {
  const node = findNode(state.fileTree, nodeId);
  if (!node || !EXPORTABLE_TYPES.has(node.type)) return;
  if (node.type !== "project" && !node.fileId) return;
  if (!(await exportSurfaceReady(state, node))) {
    if (node.type === "project") await state.openProject(node.id);
    else if (node.type === "notebook") await state.openNotebook(node.fileId);
    else if (node.type === "stack") await state.openStack(node.fileId);
    else await state.openFile(node.fileId);
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      ready = await exportSurfaceReady(state, node);
      if (!ready) await new Promise((r) => setTimeout(r, 50));
    }
    if (!ready) return;
  }
  state.emit("export-current-file");
}

/** The row types the palette's Export knows what to do with. */
export const EXPORTABLE_TYPES = new Set(["document", "project", "notebook", "stack"]);

function collectAllNames(nodes) {
  const names = [];
  for (const n of nodes) {
    names.push(n.name);
    if (n.children) names.push(...collectAllNames(n.children));
  }
  return names;
}

export async function handleRestore(nodeId, state, refreshAfter) {
  const { restoreFromTrash } = await import("../state/state-tree.js");
  await restoreFromTrash(state, nodeId);
  refreshAfter();
}

export async function handlePermanentDelete(nodeId, state, refreshAfter) {
  const node = findNode(state.fileTree, nodeId);
  if (!node) return;
  showDeleteConfirmModal(
    `Permanently delete "${node.name || "Untitled"}"?`,
    "This cannot be undone.",
    async () => {
      const { permanentDelete } = await import("../state/state-tree.js");
      await permanentDelete(state, nodeId);
      refreshAfter();
    },
  );
}
