/**
 * Files panel — nested tree view with folders, projects and documents.
 * SortableList drag-and-drop; special nodes: Inbox (top), Trash (bottom), Flagged (virtual).
 */

import { SortableList } from "./sortable-list/sortable-list.js";
import { findNode, findNodeByFileId, normalizeProjectChildren, enforceSpecialPositions, findParentOfNode, reapplyGutterMarkers, isCardsHome } from "../state/tree-helpers.js";
import { createPane } from "../pane/pane-manager.js";
import { paneIndicatorsFor, attachPaneIndicatorTooltip } from "./files-panel-pane-indicators.js";
import { inboxPreviewFor } from "./inbox-preview.js";
import { canExpandView, inExpandedView, expandViewButton, toggleExpandedView } from "./expanded-view.js";
import { escHtml, showPromptModal, googleLinkBadgeHtml, computeNumberLabels, DRAG_HANDLE_SVG, isUntitledName } from "./files-panel-shared.js";
import {
  isInboxId, isImagesId, isPdfsId, isTrashId, isAnySpecialId,
  isInboxItem, isArchiveItem, inboxNameHtml, sortInboxByEdited,
  visibleTopLevel, renderedDeskIdFor, commitRenderedChildren, isAllDesksMode, numberSkip, hasPairedGutter, getIcon,
  actionButtons, getPdfSync, buildPdfRowHtml,
  isItemActive,
} from "./files-panel-rows.js";
import { normalizePdfProjectAliases } from "../state/state-pdf-aliases.js";
import { refreshTooltips } from "../tooltips.js";
import { renderLocalSyncSection, getLocalSyncContainer, onLocalDropExternal, positionLocalSync as positionLocalSyncImpl } from "./files-panel-local-sync.js";
import { openRowMenu } from "./files-panel-row-menu.js";
import { collectVisibleDocs, handleDocMultiClick, installDragSelect } from "./files-panel-multi-select.js";
import {
  handleRename, handleRevealInFinder, handleConvertContainer,
  handleDuplicate, handleDelete, handleEmptyTrash, handleOpenAsStack,
  handleConvertProjectToDoc, handleConvertProject, handleExportNode,
  handleRestore, handlePermanentDelete, handleDeskAction, handleOpenInNewWindow,
} from "./files-panel-actions.js";
import { isTabMarkerItem, augmentTreeWithTabs, stripTabMarkersFromTree, renderTabMarkerRow, openDocAtTab } from "./files-panel-tabs.js";
import { isHeadingItem, augmentTreeWithHeadings, stripHeadingsFromTree, renderHeadingRow, openDocAtHeading } from "./files-panel-headings.js";
import { isPlaceholderItem, augmentTreeWithPlaceholders, stripPlaceholdersFromTree, renderPlaceholderRow } from "./files-panel-placeholders.js";
import {
  isCardItem, augmentTreeWithCards, foldCardParents, noteCardFolds, stripCardsFromTree, renderCardRow, renderCardsHomeRow, cardsHomeIsEmpty, openCard,
  dropCardOnRow, dropCardOutside, trackCardRowHover, onCardIndexChange,
} from "./files-panel-cards.js";
import { hidesOverviewDoc } from "./files-panel-overview-badge.js";
import { subtitledLabel, fillSubtitle } from "./files-panel-subtitle.js";
import { importFileIntoPdf } from "../pdf/pdf-manual-import.js"; // static: its picker must open inside the click
import { renderFlaggedSection } from "./files-panel-flagged.js";
import { renderDeskYouAreHere } from "./files-panel-you-are-here.js";
import { installRevealOnOpen, defaultCollapsedIds } from "./files-panel-reveal.js";

let sortableInstance = null;
let flaggedContainerEl = null;
let storedHidePanel = null;
let storedState = null;
// Refs used to relocate the Local Folders section (nested in the active
// desk in the all-desks view; at the panel root in single-desk view).
let panelRootEl = null;
let treeListEl = null;
let localSyncRootEl = null;

// Outline-number labels for rows inside a project with `showNumbers`.
let numberLabels = new Map();

// Ends the row outline a dragged card row draws (files-panel-cards.js).
let stopCardHover = null;

// Desk the sortable was seeded from — onChange commits into THIS desk
// (commitRenderedChildren), never the currently-active one.
let renderedDeskId = null;

export function createFilesPanel(container, state, hidePanel) {
  storedHidePanel = hidePanel;
  storedState = state;
  initFilesPanelTabSync(state);
  getPdfSync();
  container.innerHTML = "";

  // (Create buttons moved to the footer's Add popup — see add-popup.js)

  // Flagged section — its own container, separate from SortableList
  flaggedContainerEl = document.createElement("ul");
  flaggedContainerEl.className = "tree-list-root flagged-section-root";
  container.appendChild(flaggedContainerEl);

  // Sortable list container
  const listContainer = document.createElement("ul");
  listContainer.className = "tree-list-root";
  container.appendChild(listContainer);

  // Local Sync section — top-level disclosures that expand to on-disk
  // contents async. `positionLocalSync` nests it inside the active desk
  // in the all-desks view after the tree renders.
  const localSyncContainer = document.createElement("ul");
  localSyncContainer.className = "tree-list-root local-sync-root";
  container.appendChild(localSyncContainer);
  panelRootEl = container;
  treeListEl = listContainer;
  localSyncRootEl = localSyncContainer;
  renderLocalSyncSection(localSyncContainer, state, hidePanel, refreshFilesPanel);

  // Destroy previous instance
  if (sortableInstance) {
    sortableInstance.destroy();
    sortableInstance = null;
  }

  reapplyGutterMarkers(state.fileTree);
  renderedDeskId = renderedDeskIdFor(state);
  const sortedTree = augmentTreeWithCards(state, augmentTreeWithHeadings(state, augmentTreeWithTabs(state, augmentTreeWithPlaceholders(state, sortInboxByEdited(state, normalizeProjectChildren(visibleTopLevel(state)))))));
  numberLabels = computeNumberLabels(sortedTree, numberSkip, isInboxId);

  sortableInstance = new SortableList(listContainer, {
    data: sortedTree,
    getId: (item) => item.id,
    getChildren: (item) => item.children || [],
    setChildren: (item, children) => { item.children = children; },
    canNest: (item) => (item.type === "folder" || item.type === "project" || item.type === "desk") && !isImagesId(item.id) && !isPdfsId(item.id),
    canDrop: (draggedItem, targetItem) => {
      // Tab markers and heading rows are synthetic — they can never be a
      // drop target and the dragged item can never be one (canDrag blocks them).
      if (isTabMarkerItem(targetItem) || isHeadingItem(targetItem) || isPlaceholderItem(targetItem)) return false;
      // Card rows move between files, not around the tree: their drops
      // are onDropExternal's and onDragOutside's (files-panel-cards.js).
      if (isCardItem(draggedItem) || isCardItem(targetItem)) return false;
      // A cards notebook stays pinned to the top of its container: it
      // leaves the panel only as a pane (⌘-drag, canDrag below).
      if (isCardsHome(draggedItem)) return false;
      // Images stay inside the Images folder; desks can't nest
      // (root-level drops only).
      if (draggedItem.type === "image") return !!targetItem && isImagesId(targetItem.id);
      // PDFs accept exactly one reparenting gesture: dropping on a real
      // project (or a project's own PDFs folder) — the drop becomes an
      // alias there and the original returns to the desk's PDFs folder
      // (normalizePdfProjectAliases converts the move in onChange).
      if (draggedItem.type === "pdf") {
        if (!targetItem) return false;
        if (targetItem.pdfFolder) return true;
        return targetItem.type === "project" && !isInboxId(targetItem.id);
      }
      if (draggedItem.type === "desk") return targetItem === null;
      // Desk root (null): allowed single-desk, rejected all-desks (desk list).
      if (targetItem === null) return !isAllDesksMode(state);
      if (isImagesId(targetItem.id)) return draggedItem.type === "image";
      if (isPdfsId(targetItem.id)) return false;
      if (targetItem.pdfFolder) return false; // only PDFs (handled above)
      if (targetItem.type === "folder") return true;
      if (targetItem.type === "desk") return ["document", "notebook", "stack", "folder", "project"].includes(draggedItem.type);
      if (targetItem.type === "project") return ["document", "notebook", "stack", "project"].includes(draggedItem.type);
      return false;
    },
    canDrag: (item, ev) => {
      if (isTabMarkerItem(item) || isHeadingItem(item) || isPlaceholderItem(item)) return false;
      // A container's cards notebook is pinned to its top (tree-helpers.js):
      // it moves only when ⌘ is held, which carries it out as a pane, the
      // way any notebook goes; canDrop gives it nowhere in the list.
      if (isCardsHome(item)) return !!ev && (ev.metaKey || ev.ctrlKey || !!window.__hushCmdHeld);
      // In the all-desks view, desk rows are reorderable; everywhere else
      // the desk container itself stays put.
      if (item.type === "desk") return isAllDesksMode(state);
      // The Archive's month / year folders stay where its tidying puts them.
      if (item.archiveGroup) return false;
      return !isAnySpecialId(item.id);
    },
    // Multi-drag: if the dragged row belongs to a multi-selection, return
    // the node ids of the *other* selected files so they move together.
    getDraggedSiblings: (moved) => {
      const sel = state.selectedDocIds || [];
      if (sel.length < 2 || !moved?.fileId || !sel.includes(moved.fileId)) return [];
      return sel.filter((fid) => fid !== moved.fileId)
        .map((fid) => findNodeByFileId(state.fileTree, fid)).filter(Boolean).map((n) => n.id);
    },
    enableKeyboard: false,
    dragStartDelay: 180,

    renderItem: (item, context) => {
      if (isTabMarkerItem(item)) {
        return renderTabMarkerRow(item, (entry) => {
          if (state.selectedDocIds.length) state.clearSelectedDocs();
          void openDocAtTab(state, entry.fileId, entry.tabOffset);
          if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
        });
      }
      if (isCardItem(item)) return renderCardRow(item);
      if (isPlaceholderItem(item)) return renderPlaceholderRow(state, item, () => { if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel(); });
      if (isHeadingItem(item)) {
        return renderHeadingRow(item, (entry) => {
          if (state.selectedDocIds.length) state.clearSelectedDocs();
          void openDocAtHeading(state, entry.fileId, entry.headingOffset);
          if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
        });
      }
      const icon = getIcon(item, state);
      const isActive = isItemActive(item, state);
      const inTrash = state.isInTrash(item.id);
      const _p = item.type === "document" ? findParentOfNode(state.fileTree, item.id) : null;
      const inProject = !!_p && _p.type === "project" && _p.id !== "__inbox__" && !_p.id?.startsWith("__inbox__:");
      const isMultiSelected = (item.type === "document" || item.type === "notebook" || item.type === "pdf") && item.fileId
        && Array.isArray(state.selectedDocIds) && state.selectedDocIds.includes(item.fileId);
      // `.multi-selected` lives on the outer `.sl-item` so it survives
      // re-renders; `data-file-id` lets the listener toggle it without a
      // full rebuild (which would strand cached row refs mid-drag-select).
      if (context?.li) {
        context.li.classList.toggle("multi-selected", !!isMultiSelected);
        if (item.fileId) context.li.dataset.fileId = item.fileId;
        // A fold arrow that only reveals cards shows under the pointer (cards.css).
        context.li.classList.toggle("card-fold", !!item.children?.length && item.children.every(isCardItem));
        // An Overview Doc with nothing in it yet stays out of sight.
        context.li.classList.toggle("overview-empty", hidesOverviewDoc(state, item, _p));
      }
      if (isCardsHome(item)) {
        context?.li?.classList.add("cards-home");
        context?.li?.classList.toggle("cards-home-empty", cardsHomeIsEmpty(item));
        return renderCardsHomeRow(item, isActive, actionButtons(item.id, item.type, inTrash, item, inProject), (home) => {
          if (state.selectedDocIds.length) state.clearSelectedDocs();
          state.openNotebook(home.fileId);
          if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
        });
      }
      const isDesk = item.type === "desk";
      const isActiveDesk = isDesk && item.id === state.settings?.activeDeskId;
      const row = document.createElement("span");
      row.className = "tree-item-row" + (isActive ? " active" : "")
        + (isDesk ? " desk-row" : "") + (isActiveDesk ? " active-desk" : "")
        + (item.type === "document" && isUntitledName(item.name) ? " untitled" : ""); // half strength (files-panel.css)

      if (item.type === "pdf" && item.fileId && !isPdfsId(item.id)) {
        const pdfHtml = buildPdfRowHtml(item, icon, inTrash, inProject);
        row.innerHTML = pdfHtml;
      } else {
        const numLabel = numberLabels.get(item.id);
        const numPrefix = numLabel ? `<span class="tree-item-number">${escHtml(numLabel)}</span> ` : "";
        // Gutter notebooks are stored as `<docName>-gutter` but read as "Gutter".
        const displayName = (item.type === "notebook" && item.gutter) ? "Gutter" : item.name;
        // Reorder handle pinned right (left of the menu button). Active
        // desk: an inverted pill wrapping icon + name (icon strokes follow
        // currentColor, so they recolor to the pill text).
        const deskHandle = isDesk ? `<span class="desk-drag-handle" data-tooltip="Drag to reorder">${DRAG_HANDLE_SVG}</span>` : "";
        const trailing = `${deskHandle}${actionButtons(item.id, item.type, inTrash, item, inProject)}`;
        if (isActiveDesk) {
          row.innerHTML = `<span class="desk-active-pill">${icon}<span class="desk-active-name">${escHtml(displayName)}</span></span>${trailing}`;
        } else {
          // Inbox rows carry their last-edit time under the filename —
          // the Inbox is a staging area, and how long something has been
          // sitting in it is the fact that decides what to do with it.
          // Archive rows carry it too, without the Inbox's week-old red.
          // A card in any other expanded view doesn't: the date is the
          // Inbox's (and the Archive's) business, not the card's.
          const label = subtitledLabel(item, numPrefix, escHtml(displayName));
          const nameHtml = (isInboxItem(state.fileTree, item) && inboxNameHtml(state, item, label))
            || (isArchiveItem(state.fileTree, item) && inboxNameHtml(state, item, label, false))
            || `<span class="tree-item-name">${label}</span>`;
          row.innerHTML = `${icon}${googleLinkBadgeHtml(item, state)}${nameHtml}${trailing}`;
          fillSubtitle(state, row, item); // a Doc's subtitle (files-panel-subtitle.js)
          // A folder, project or Inbox: the expanded-view button, left of
          // its menu (expanded-view.js), shown on hover like the menu.
          if (canExpandView(item, inTrash)) {
            row.querySelector(":scope > .tree-actions")?.insertAdjacentHTML("afterbegin", expandViewButton(state, item));
          }
        }
      }
      if (item.type === "image" && item.fileId) attachImageTooltipToRow(row, item.fileId, item.name);
      // In an expanded view a file's row is a card: its line as the
      // header, and under it where the work on it left off.
      const preview = inExpandedView(state, item) ? inboxPreviewFor(state, item) : null;
      context?.li?.classList.toggle("inbox-preview-item", !!preview);
      const indicators = paneIndicatorsFor(item, state);
      if (!indicators && !preview) return row;
      // Under a preview the last-edited line closes the item: it goes on
      // the row's <li>, which the stylesheet lays out as title, preview,
      // docked panes, cards, then this (inbox-preview.css).
      const below = () => {
        const edited = row.querySelector(".tree-item-inbox-edited");
        if (edited && context?.li) {
          context.li.querySelector(":scope > .inbox-preview-edited")?.remove();
          edited.classList.add("inbox-preview-edited");
          context.li.appendChild(edited);
        }
        return [preview];
      };
      if (!indicators) {
        const wrap = document.createElement("span");
        wrap.className = "tree-item-cell";
        wrap.append(row, ...below());
        return wrap;
      }
      // The gutter row carries the doc's pane icons INLINE, appended inside the
      // name span so they sit directly after the "Gutter" text (not pushed to
      // the row's right edge by the name's flex:1).
      if (item.type === "notebook" && item.gutter) {
        row.querySelector(".tree-item-name")?.append(indicators);
        return row;
      }
      // A doc with a gutter shows its pane icons on the gutter row, not below
      // itself — drop the doc's own strip.
      if (item.type === "document" && hasPairedGutter(state, item)) return row;
      const wrap = document.createElement("span");
      wrap.className = "tree-item-cell";
      wrap.append(row, ...(preview ? below() : []), indicators);
      // The row is padded by however tall its indicators are — a line of
      // cells, and a line per docked pane (files-panel.css).
      if (indicators.dataset.height) context?.li?.style.setProperty("--pane-ind-h", indicators.dataset.height + "px");
      return wrap;
    },

    onClick: (item, event) => {
      // A cards notebook's row opens through its own listener.
      if (isCardsHome(item) || isPlaceholderItem(item)) return;
      if (isCardItem(item)) {
        if (state.selectedDocIds.length) state.clearSelectedDocs();
        void openCard(state, item);
        if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
        return;
      }
      // Docs / notebooks / pdfs / stacks participate in multi-select;
      // everything else falls through and clears any active selection.
      const isMultiSelectable = (item.type === "document" || item.type === "notebook" || item.type === "pdf" || item.type === "stack") && item.fileId;
      if (isMultiSelectable) {
        if (event && (event.shiftKey || event.metaKey || event.ctrlKey)) {
          const visible = collectVisibleDocs(state, visibleTopLevel, sortableInstance?.state?.collapsedIds);
          handleDocMultiClick(item, event, state, visible);
          refreshList(state);
          return;
        }
        if (state.selectedDocIds.length) state.clearSelectedDocs();
        if (item.type === "notebook") state.openNotebook(item.fileId);
        else if (item.type === "pdf") state.openPdf(item.fileId);
        else if (item.type === "stack") state.openStack(item.fileId);
        else {
          // From its Inbox card: back to the spot the card showed, glowing.
          const fromCard = !!event?.target?.closest?.(".inbox-preview-item");
          void Promise.resolve(state.openFile(item.fileId)).then(() => {
            if (fromCard && state.currentFileId === item.fileId) {
              requestAnimationFrame(() => import("./inbox-flash.js").then((m) => m.flashInboxExcerpt(state.editor?.view, item.fileId)));
            }
          });
        }
        if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
        return;
      }
      // Folder / project / image click: drop any selection, then route
      // folder-likes to a collapse toggle and the rest to their opener.
      if (state.selectedDocIds.length) state.clearSelectedDocs();
      const isFolderLike = item.type === "folder" || isInboxId(item.id) || isPdfsId(item.id) || item.type === "desk";
      if (isFolderLike) {
        if (sortableInstance) sortableInstance.toggle(item.id);
        return;
      }
      if (item.type === "notebook" && item.fileId) {
        state.openNotebook(item.fileId);
        if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
      } else if (item.type === "project") {
        state.openProject(item.id);
        if (!container.closest("#panel-overlay")?.classList.contains("panel-inset")) hidePanel();
      } else if (item.type === "image" && item.fileId) {
        openImagePreview(item.fileId, item.name);
      }
    },

    onDropExternal: (item, ev) => (isCardItem(item) ? dropCardOnRow(state, item, ev) : !isCardsHome(item) && onLocalDropExternal(state, item, ev)), // a card onto a file row; anything else onto a Local Sync folder → move to disk
    onDragStart: (item) => { if (isCardItem(item)) stopCardHover = trackCardRowHover(); },
    onCollapseChange: (ids) => {
      state.updateSettings({ collapsedFolderIds: noteCardFolds(ids) }); // persist folder open/closed state (rows holding cards: files-panel-cards.js)
      // The toggle re-rendered the tree — re-nest Local Folders after.
      queueMicrotask(() => positionNestedSections(state));
    },
    // Drag-end snap-backs and external/outside drops re-render the list
    // without an onChange, which would strand the sections that live
    // inside it (Local Folders, the desk YOU ARE HERE row) — re-place
    // them after.
    onDragEnd: () => { stopCardHover?.(); stopCardHover = null; queueMicrotask(() => positionNestedSections(state)); },
    // Images can always escape the panel (no Cmd required) so the drop
    // lands in whatever editor/notebook is under the pointer.
    forceDragOutside: (item) => item && (item.type === "image" || isCardItem(item)),

    onDragOutside: (item, clientX, clientY, pointerEvent) => {
      if (isCardItem(item)) { dropCardOutside(state, item, clientX, clientY, pointerEvent); return; }
      if (item.type === "image" && item.fileId) {
        import("../pane/text-drag.js").then(({ dropSidebarImageAt }) => {
          dropSidebarImageAt(item.fileId, clientX, clientY);
        });
        return;
      }
      const dragId = item.type === "project" ? item.id : item.fileId;
      const eligible = (item.type === "document" || item.type === "notebook" || item.type === "pdf" || item.type === "stack" || item.type === "project") && dragId;
      if (!eligible) return;
      // Alt/Option-drag onto an open stack → add as stack item
      const altHeld = pointerEvent?.altKey;
      if (altHeld && state.currentStackFileId) {
        import("../stack/stack-bridge.js").then(({ getStackInstance }) => {
          const inst = getStackInstance();
          if (inst) inst.handleFileDrop(dragId, item.type, item.name);
        });
        return;
      }
      // Cmd-drag (default) → create floating pane
      createPane(dragId, item.name, item.type, clientX, clientY);
    },

    onChange: (newData) => {
      // Tab markers and heading rows are synthetic — strip them before any
      // tree write so the persisted tree never inherits one (re-added on render).
      const cleaned = stripPlaceholdersFromTree(stripCardsFromTree(stripHeadingsFromTree(stripTabMarkersFromTree(newData))));
      if (isAllDesksMode(state)) {
        // The top level *is* the desk list. Re-pin specials inside each
        // desk (a cross-desk move can land an item beside Inbox/Trash).
        for (const desk of cleaned) {
          if (desk?.type !== "desk" || !Array.isArray(desk.children)) continue;
          enforceSpecialPositions(desk.children);
          normalizeProjectChildren(desk.children);
        }
        state.fileTree = cleaned;
        normalizePdfProjectAliases(state.fileTree);
        // Mirror any desk-row reorder into the settings.desks registry.
        const orderedIds = cleaned.filter(n => n.type === "desk").map(n => n.id);
        const reg = state.settings?.desks || [];
        const regById = new Map(reg.map(d => [d.id, d]));
        const newReg = orderedIds.map(id => regById.get(id)).filter(Boolean);
        for (const d of reg) if (!newReg.includes(d)) newReg.push(d);
        if (newReg.some((d, i) => d !== reg[i])) state.updateSettings({ desks: newReg });
        state.saveFileTree();
        state.reconcileSync();
        state.syncProjectOrdering(state.currentProjectId || null);
        if (state.currentProjectId) state.openProject(state.currentProjectId);
        queueMicrotask(() => positionNestedSections(state)); // re-nest Local Folders + YOU ARE HERE after the re-render
        return;
      }
      normalizeProjectChildren(cleaned);
      // Commit into the desk this list was rendered from; bail + re-render
      // if it's gone (see commitRenderedChildren).
      if (!commitRenderedChildren(state, renderedDeskId, cleaned)) {
        refreshList(state);
        return;
      }
      normalizePdfProjectAliases(state.fileTree);
      state.saveFileTree();
      state.reconcileSync();
      state.syncProjectOrdering(state.currentProjectId || null);
      if (state.currentProjectId) state.openProject(state.currentProjectId);
    },
  });

  // Restore persisted folder collapse state. On first run (no persisted
  // set) apply the defaults: Inbox open, Trash / Images / PDFs / Archive
  // collapsed (existing installs collapse Archive once, see state-desks).
  const persistedCollapsed = state.settings?.collapsedFolderIds;
  const initialCollapsed = Array.isArray(persistedCollapsed) ? persistedCollapsed : defaultCollapsedIds(state);
  for (const id of initialCollapsed) sortableInstance.state.collapsedIds.add(id);
  foldCardParents(sortedTree, sortableInstance.state.collapsedIds);
  sortableInstance.render();
  positionNestedSections(state);

  // Render the virtual Flagged folder (files-panel-flagged.js — the refs
  // let its fold / reveal interactions re-render and expand the tree).
  renderFlaggedSection(state, {
    container: flaggedContainerEl,
    hidePanel: storedHidePanel,
    getSortable: () => sortableInstance,
  });

  // Delegated action handlers
  listContainer.addEventListener("click", onActionClick);
  flaggedContainerEl.addEventListener("click", onActionClick);
  attachPaneIndicatorTooltip(listContainer);
  attachPaneIndicatorTooltip(flaggedContainerEl);
  import("./card-preview.js").then((m) => m.attachCardPreview(container, state));
  // Option-click on a row opens the Send-to-desk modal (when desks on).
  import("./send-to-desk-modal.js").then((m) => m.attachDeskShortcuts(listContainer, state));
  // Drag-select gutter on the panel's left edge — a pointerdown in the
  // 16 px strip arms a bounding-box selection over doc rows.
  installDragSelect(container, state);
}

function dispatchRowAction(action, nodeId, opts) {
  if (!storedState) return;
  const refresh = () => refreshList(storedState);
  if (action === "rename") {
    handleRename(nodeId, opts?.anchor || null, storedState, refresh);
  } else if (action === "duplicate") {
    handleDuplicate(nodeId, storedState, refresh);
  } else if (action === "convert-container") {
    handleConvertContainer(nodeId, opts?.targetType, storedState, refresh);
  } else if (action === "delete") {
    handleDelete(nodeId, storedState, refresh);
  } else if (action === "flag") {
    storedState.toggleFlagged(nodeId).then(refresh);
  } else if (action === "use-as-note") {
    storedState.toggleUseAsNote(nodeId).then(refresh);
  } else if (action === "reveal-in-finder") {
    handleRevealInFinder(nodeId, storedState);
  } else if (action === "empty-trash") {
    handleEmptyTrash(storedState, refresh);
  } else if (action === "view-shelf") {
    // The two takeover views are mutually exclusive — opening the shelf
    // dismisses an open Project Overview and vice versa.
    import("../project-overview/project-overview.js").then((m) => m.closeProjectOverview()).catch(() => {});
    import("../pdf/pdf-shelf.js").then((m) => m.openPdfShelf(storedState, nodeId));
  } else if (action === "view-project-overview" || action === "open-book-view") {
    if (action === "open-book-view") import("../book/book-view.js").then((m) => m.openBookView(storedState, nodeId));
    else import("../project-overview/project-overview.js").then((m) => m.openProjectOverview(storedState, nodeId));
  } else if (action === "open-as-stack") {
    handleOpenAsStack(nodeId, storedState, refresh);
  } else if (action === "open-in-new-window") {
    handleOpenInNewWindow(nodeId, storedState);
  } else if (action === "convert-to-desk") {
    import("../state/state-desks-ops.js")
      .then((m) => m.convertFolderToDesk(storedState, nodeId))
      .then(refresh)
      .catch((e) => {
        console.error("convert to desk failed:", e);
        window.alert(`Couldn't convert to a desk:\n${e?.message || e}`);
      });
  } else if (action === "move-to-desk") {
    import("./send-to-desk-modal.js").then((m) => m.openSendToDeskModal(storedState, nodeId, "send"));
  } else if (action === "convert-project-to-doc") {
    handleConvertProjectToDoc(nodeId, storedState, refresh);
  } else if (action === "convert-project") {
    const PICKED = { folder: ["convert-container", { targetType: "folder" }], desk: ["convert-to-desk"], doc: ["convert-project-to-doc"] };
    handleConvertProject(nodeId, opts?.convertTargets, storedState, (target) => {
      if (PICKED[target]) dispatchRowAction(PICKED[target][0], nodeId, PICKED[target][1]);
    });
  } else if (action === "toggle-numbering") {
    const node = findNode(storedState.fileTree, nodeId);
    if (node) {
      node.showNumbers = !node.showNumbers;
      storedState.saveFileTree();
      storedState.emit("files-changed");
    }
  } else if (action === "change-icon") {
    import("./change-icon.js").then((m) => m.changeNodeIcon(storedState, nodeId));
  } else if (action === "set-color") {
    const node = findNode(storedState.fileTree, nodeId);
    if (node) {
      if (opts?.colorKey) node.bgColor = opts.colorKey;
      else delete node.bgColor;
      storedState.saveFileTree();
      refresh();
    }
    return;
  } else if (action === "import-pdf-file" || action === "import-pdf-clipboard") {
    const fileId = findNode(storedState.fileTree, nodeId)?.fileId;
    const source = action === "import-pdf-clipboard" ? "clipboard" : "file";
    if (fileId) void importFileIntoPdf(storedState, fileId, { source });
  } else if (action === "proofread-pdf") {
    const node = findNode(storedState.fileTree, nodeId);
    if (node?.fileId) {
      import("../pdf/pdf-proofread.js").then((m) => m.createProofNotebook(storedState, node.fileId));
    }
  } else if (action === "export-archive" || action === "export") {
    if (action === "export") void handleExportNode(nodeId, storedState);
    else import("./archive-export.js").then((m) => m.exportArchive(storedState, nodeId));
  } else if (action === "organize-archive") {
    const node = findNode(storedState.fileTree, nodeId);
    if (node) import("../sync/desk-adopt-settle.js").then((m) => m.organizeArchive(storedState, node));
  } else if (action === "archive") {
    import("../state/state-tree.js").then((m) => m.archiveTreeNode(storedState, nodeId)).then(refresh);
  } else if (action === "new-stack-here") {
    showPromptModal({
      title: "New stack", label: "Name", placeholder: "New Stack", initialValue: "New Stack", confirmLabel: "Create",
      onConfirm: async (name) => { await storedState.createStack(name, nodeId); refresh(); },
    });
  } else if (action === "new-doc-here") {
    storedState.newFile(nodeId).then(refresh);
  } else if (action === "new-notebook-here") {
    showPromptModal({
      title: "New notebook",
      label: "Name",
      placeholder: "New Notebook",
      initialValue: "New Notebook",
      confirmLabel: "Create",
      onConfirm: async (name) => {
        await storedState.createNotebook(name, nodeId);
        refresh();
      },
    });
  } else if (action === "restore") {
    handleRestore(nodeId, storedState, refresh);
  } else if (action === "permanent-delete") {
    handlePermanentDelete(nodeId, storedState, refresh);
  } else if (action === "set-active-desk" || action === "rename-desk" || action === "archive-desk") {
    handleDeskAction(action, nodeId, storedState);
  } else if (action === "make-desk-local") {
    import("../sync/desk-roots.js").then((m) => m.makeDeskLocal(storedState, nodeId).then(refresh));
  } else if (action === "make-desk-internal") {
    import("../sync/desk-internalize.js").then((m) => m.convertLocalDeskToInternal(storedState, nodeId));
  } else if (action === "reveal-desk-folder") {
    import("../sync/desk-roots.js").then((m) => m.revealDeskRoot(storedState, nodeId));
  } else if (action === "move-desk-folder") {
    import("../sync/desk-relocate.js").then((m) => m.moveLocalDeskFolder(storedState, nodeId).then(refresh));
  }
}

function onActionClick(e) {
  const actionBtn = e.target.closest("[data-tree-action]");
  if (!actionBtn) return;
  e.stopPropagation();

  const action = actionBtn.dataset.treeAction;
  const actionsEl = actionBtn.closest(".tree-actions");
  const nodeId = actionsEl?.dataset.nodeId || actionBtn.dataset.nodeId;
  if (!nodeId || !storedState) return;

  if (action === "toggle-expanded-view") {
    // The sidebar redraws on the settings change (main-listeners.js).
    void toggleExpandedView(storedState, nodeId);
    return;
  }
  if (action === "open-menu") {
    const flagOnly = actionBtn.dataset.menuFlagOnly === "1";
    openRowMenu(actionBtn, nodeId, storedState, flagOnly, dispatchRowAction);
    return;
  }
  dispatchRowAction(action, nodeId, { anchor: actionBtn, targetType: actionBtn.dataset.targetType });
}

/** Re-place the Local Folders section above Trash. Thin wrapper over the
 *  impl in files-panel-local-sync.js (which owns the localSync container). */
/** Re-place the sections that live *inside* the tree list and are wiped
 *  by every SortableList render: the Local Folders mount point, and — in
 *  the all-desks view — the active desk's YOU ARE HERE row. */
function positionNestedSections(state) {
  positionLocalSyncImpl(state, treeListEl, panelRootEl);
  renderDeskYouAreHere(state, treeListEl, storedHidePanel);
}

function refreshList(state) {
  if (sortableInstance) {
    reapplyGutterMarkers(state.fileTree);
    // Track the desk these rows come from on EVERY refresh, not just the
    // initial build. A desk switch reaches the panel through here, and a
    // stale renderedDeskId made the next drag commit the new desk's rows
    // into the *old* desk's children — transplanting a desk's entire
    // contents (project, PDFs, Inbox) into whichever desk the panel was
    // first built on. That is how content "moved desks" overnight.
    renderedDeskId = renderedDeskIdFor(state);
    const sorted = augmentTreeWithCards(state, augmentTreeWithHeadings(state, augmentTreeWithTabs(state, augmentTreeWithPlaceholders(state, sortInboxByEdited(state, normalizeProjectChildren(visibleTopLevel(state)))))));
    numberLabels = computeNumberLabels(sorted, numberSkip, isInboxId);
    foldCardParents(sorted, sortableInstance.state.collapsedIds);
    sortableInstance.setData(sorted);
  }
  positionNestedSections(state);
  renderFlaggedSection(state, {
    container: flaggedContainerEl,
    hidePanel: storedHidePanel,
    getSortable: () => sortableInstance,
  });
  // Any rows we might have had a tooltip open over may have been re-
  // rendered or removed — drop the tooltip so it can't linger.
  import("../editor/image-preview.js").then(({ hideImageTooltip }) => hideImageTooltip());
  // Newly-rendered rows carry `data-tooltip` markers; the global gate's
  // walk only runs on settings change, so re-apply here so freshly added
  // hover-action buttons pick up the user's Show Tooltips setting.
  refreshTooltips();
}

/** Debounced refresh triggered by `doc-content-changed`. Editing a doc
 *  shouldn't repaint the panel on every keystroke, but tab markers
 *  added or renamed mid-session should land in the sidebar without
 *  forcing the user to switch files. 600 ms keeps the cadence calm
 *  while still feeling live. */
let _tabRefreshTimer = null;
function scheduleTabRefresh(state) {
  if (_tabRefreshTimer) clearTimeout(_tabRefreshTimer);
  _tabRefreshTimer = setTimeout(() => {
    _tabRefreshTimer = null;
    refreshList(state);
  }, 600);
}

export function refreshFilesPanel(state) {
  refreshList(state);
  // refreshList already repositioned the local-sync container (nesting it
  // inside the active desk in all-desks mode); render its contents into it.
  const cached = getLocalSyncContainer() || localSyncRootEl;
  const root = cached?.isConnected ? cached : document.querySelector(".local-sync-root");
  if (root && storedState && storedHidePanel) {
    renderLocalSyncSection(root, storedState, storedHidePanel, refreshFilesPanel);
  }
}

/** Expand an opened file's ancestors in the tree, however it was opened
 *  (files-panel-reveal.js). Called once from the sidebar at boot, so it
 *  holds before this panel is ever mounted. */
export function initFilesPanelReveal(state) {
  installRevealOnOpen(state, () => sortableInstance, () => positionNestedSections(state));
}

/** Wire one-shot state listeners that keep the synthetic tab-marker
 *  rows in sync with the active editor. Idempotent — calling more
 *  than once is a no-op so the boot path can call it safely. */
let _tabSyncWired = false;
export function initFilesPanelTabSync(state) {
  if (_tabSyncWired) return;
  _tabSyncWired = true;
  state.on("doc-content-changed", () => scheduleTabRefresh(state));
  // A notebook's card rows come from what its canvas publishes.
  onCardIndexChange(() => scheduleTabRefresh(state));
}

async function openImagePreview(filename, name) {
  const { openImagePreviewModal } = await import("../editor/image-preview.js");
  openImagePreviewModal(filename, name);
}

function attachImageTooltipToRow(rowEl, filename, name) {
  import("../editor/image-preview.js").then(({ attachImageHoverTooltip }) => attachImageHoverTooltip(rowEl, filename, name));
}
