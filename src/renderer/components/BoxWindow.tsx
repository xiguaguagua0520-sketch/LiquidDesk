import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FilePlus,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  Pin,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';
import type {
  AppConfig,
  BoxFilesResult,
  BoxType,
  CrossDragHoverPayload,
  DropAction,
  FileItem
} from '../../shared/types';
import { PREVIEWABLE_EXTENSIONS } from '../../shared/types';
import { getCachedPdfThumb, requestPdfThumbnail } from '../utils/pdfThumbnails';
import { extractDroppedPaths } from '../utils/dropPaths';
import ContextMenu, { type MenuEntry } from './ContextMenu';

interface BoxWindowProps {
  config: AppConfig;
  boxId: string;
}

const ACTION_TEXT: Record<DropAction, string> = {
  move: '移动文件到此处',
  copy: '复制文件到此处',
  shortcut: '在此创建快捷方式'
};

const TYPE_TEXT: Record<BoxType, string> = {
  portal: '目录直通',
  temp: '临时中转',
  shortcut: '快捷分类'
};

function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getShortPath(fullPath: string): string {
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `${parts[0]}\\…\\${parts[parts.length - 1]}`;
}

export default function BoxWindow({ config, boxId }: BoxWindowProps) {
  const box = useMemo(() => config.boxes.find((b) => b.id === boxId), [config.boxes, boxId]);
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const wheelSaveTimerRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);
  const iconPxRef = useRef(42);
  const localDragPathsRef = useRef<string[]>([]);
  const suppressClickRef = useRef(false);
  const dropFolderRef = useRef<string | null>(null);
  const dropInsertRef = useRef<{ path: string; after: boolean } | null>(null);
  const dropCategoryRef = useRef<{ id: string; label: string } | null>(null);
  const pointerSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    paths: string[];
    icon: string;
    label: string;
    active: boolean;
    crossActive: boolean;
  } | null>(null);
  const lastCrossPingRef = useRef(0);

  const [listing, setListing] = useState<BoxFilesResult | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [lastAnchorIdx, setLastAnchorIdx] = useState<number>(-1);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [filterVisible, setFilterVisible] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [isHoverExpanded, setIsHoverExpanded] = useState(false);
  const [dragHoverAction, setDragHoverAction] = useState<DropAction | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [quickConfigOpen, setQuickConfigOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entries: MenuEntry[];
  } | null>(null);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftType, setDraftType] = useState<BoxType>('portal');
  const [draftPath, setDraftPath] = useState('');
  const [draftDropAction, setDraftDropAction] = useState<DropAction>('move');
  const [draftRetention, setDraftRetention] = useState(7);
  const [draftArchivePath, setDraftArchivePath] = useState('');
  const [draftGroupByCategory, setDraftGroupByCategory] = useState(false);
  const [draftIconPx, setDraftIconPx] = useState<number | null>(null);
  const [liveIconPx, setLiveIconPx] = useState<number | null>(null);
  const [draggingPaths, setDraggingPaths] = useState<string[]>([]);
  const [dropFolderPath, setDropFolderPath] = useState<string | null>(null);
  const [dropInsertTarget, setDropInsertTarget] = useState<{ path: string; after: boolean } | null>(null);
  const [dropCategoryId, setDropCategoryId] = useState<string | null>(null);
  const [crossDragHover, setCrossDragHover] = useState<CrossDragHoverPayload | null>(null);
  const [aiPdfThumbs, setAiPdfThumbs] = useState<Record<string, string>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const refreshFiles = useCallback(async () => {
    const res = await window.deskApi.listBoxFiles(boxId);
    setListing(res);
  }, [boxId]);

  useEffect(() => {
    void refreshFiles();
    const unsubFiles = window.deskApi.onFilesUpdated((payload) => {
      if (payload.boxId === boxId) {
        void refreshFiles();
      }
    });
    const unsubState = window.deskApi.onBoxStateChanged((st) => {
      if (st.boxId === boxId) {
        setIsHoverExpanded(st.isHoverExpanded);
      }
    });
    const unsubCrossHover = window.deskApi.onCrossDragHover((payload) => {
      setCrossDragHover(payload.active ? payload : null);
    });
    return () => {
      unsubFiles();
      unsubState();
      unsubCrossHover();
    };
  }, [boxId, refreshFiles]);

  useEffect(() => {
    if (!box) return;
    setDraftTitle(box.title);
    setDraftType(box.type);
    setDraftPath(box.folderPath);
    setDraftDropAction(box.dropAction);
    setDraftRetention(box.retentionDays);
    setDraftArchivePath(box.archivePath || '');
    setDraftGroupByCategory(box.groupByCategory ?? box.type === 'shortcut');
    setDraftIconPx(typeof box.iconPx === 'number' ? box.iconPx : null);
    setLiveIconPx(null);
    if (!box.collapsed) setIsHoverExpanded(false);
  }, [box]);

  const useCategoryGrouping = Boolean(box?.groupByCategory ?? box?.type === 'shortcut');

  const visibleItems = useMemo(() => {
    const items = listing?.items || [];
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (item) => item.displayName.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)
        )
      : items;
    if (!useCategoryGrouping) return filtered;
    return [...filtered].sort((a, b) => (a.categoryOrder ?? 99) - (b.categoryOrder ?? 99));
  }, [listing?.items, filterText, useCategoryGrouping]);

  useEffect(() => {
    let cancelled = false;
    const pdfItems = visibleItems.filter(
      (i) => !i.isDirectory && (i.extension === '.ai' || i.extension === '.pdf')
    );
    if (pdfItems.length === 0) return;

    for (const item of pdfItems) {
      const cached = getCachedPdfThumb(item.path, item.mtimeMs);
      if (cached) {
        setAiPdfThumbs((prev) => (prev[item.path] === cached ? prev : { ...prev, [item.path]: cached }));
        continue;
      }
      void requestPdfThumbnail(item.path, item.mtimeMs).then((url) => {
        if (!cancelled && url) {
          setAiPdfThumbs((prev) => (prev[item.path] === url ? prev : { ...prev, [item.path]: url }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [visibleItems]);

  const groupedSections = useMemo(() => {
    if (!useCategoryGrouping) return [];
    const map = new Map<
      string,
      {
        id: string;
        label: string;
        order: number;
        color: string;
        items: Array<{ item: FileItem; flatIndex: number }>;
      }
    >();
    visibleItems.forEach((item, flatIndex) => {
      const id = item.category || 'other';
      const existing = map.get(id);
      if (existing) {
        existing.items.push({ item, flatIndex });
      } else {
        map.set(id, {
          id,
          label: item.categoryLabel || '其他应用',
          order: item.categoryOrder ?? 99,
          color: item.categoryColor || '#94A3B8',
          items: [{ item, flatIndex }]
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }, [visibleItems, useCategoryGrouping]);

  const startRename = useCallback((item: FileItem) => {
    setRenamingPath(item.path);
    setRenameDraft(item.displayName);
  }, []);

  const commitRename = useCallback(async () => {
    if (!renamingPath) return;
    const targetPath = renamingPath;
    const nextName = renameDraft.trim();
    setRenamingPath(null);
    if (!nextName) return;
    const res = await window.deskApi.renameItem(targetPath, nextName);
    if (!res.ok && res.error) {
      showToast(res.error);
    } else {
      void refreshFiles();
    }
  }, [renamingPath, renameDraft, refreshFiles, showToast]);

  const handleTrashSelected = useCallback(
    async (pathsToTrash: string[]) => {
      if (pathsToTrash.length === 0) return;
      const res = await window.deskApi.trashItems(pathsToTrash);
      setSelectedPaths([]);
      if (res.errors.length > 0) {
        showToast(res.errors[0]);
      } else if (res.trashed > 0) {
        showToast(`已将 ${res.trashed} 项移入回收站`);
      }
      void refreshFiles();
    },
    [refreshFiles, showToast]
  );

  const openPreviewFor = useCallback(
    (item: FileItem) => {
      const previewable = visibleItems.filter((i) => PREVIEWABLE_EXTENSIONS.includes(i.extension));
      const idx = previewable.findIndex((i) => i.path === item.path);
      if (idx < 0) {
        showToast('该类型暂不支持预览');
        return;
      }
      void window.deskApi.openPreview(
        previewable.map((i) => i.path),
        idx
      );
    },
    [visibleItems, showToast]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (renamingPath || titleEditing || quickConfigOpen) return;
      if (e.key === ' ' && selectedPaths.length > 0) {
        const selectedItems = visibleItems.filter((i) => selectedPaths.includes(i.path));
        const first = selectedItems.find((i) => PREVIEWABLE_EXTENSIONS.includes(i.extension));
        if (first) {
          e.preventDefault();
          openPreviewFor(first);
        }
      } else if (e.key === 'Delete' && selectedPaths.length > 0) {
        e.preventDefault();
        void handleTrashSelected(selectedPaths);
      } else if (e.key === 'F2' && selectedPaths.length === 1) {
        const found = visibleItems.find((i) => i.path === selectedPaths[0]);
        if (found) {
          e.preventDefault();
          startRename(found);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedPaths(visibleItems.map((i) => i.path));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFilterVisible((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    renamingPath,
    titleEditing,
    quickConfigOpen,
    selectedPaths,
    visibleItems,
    handleTrashSelected,
    startRename,
    openPreviewFor
  ]);

  if (!box) {
    return (
      <div className="lg-window-frame">
        <div className="lg-glass" style={{ alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>
          未找到盒子配置
        </div>
      </div>
    );
  }

  const isExpanded = !box.collapsed || isHoverExpanded;
  const globalIconPx =
    typeof config.appearance.iconPx === 'number'
      ? Math.max(24, Math.min(72, Math.round(config.appearance.iconPx)))
      : config.appearance.iconSize === 'sm'
      ? 32
      : config.appearance.iconSize === 'lg'
      ? 54
      : 42;
  const boxIconPx =
    typeof box.iconPx === 'number' ? Math.max(24, Math.min(72, Math.round(box.iconPx))) : null;
  const iconPx = liveIconPx ?? boxIconPx ?? globalIconPx;
  iconPxRef.current = iconPx;
  const gridColMin = Math.max(58, Math.min(116, Math.round(iconPx + 36)));
  const listIconPx = Math.max(18, Math.min(34, Math.round(iconPx * 0.56)));
  const tileLabelFontSize = iconPx <= 30 ? 10.5 : iconPx >= 56 ? 12 : 11.5;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isExpanded) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      const next = Math.max(24, Math.min(72, iconPxRef.current + (e.deltaY < 0 ? 4 : -4)));
      iconPxRef.current = next;
      setLiveIconPx(next);
      showToast(`图标大小 ${next}px`);
      if (wheelSaveTimerRef.current) window.clearTimeout(wheelSaveTimerRef.current);
      wheelSaveTimerRef.current = window.setTimeout(() => {
        void window.deskApi.updateBox(box.id, { iconPx: next });
      }, 180);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [box.id, isExpanded, showToast]);

  const clearLocalDrag = useCallback(() => {
    localDragPathsRef.current = [];
    pointerSessionRef.current = null;
    dropFolderRef.current = null;
    dropInsertRef.current = null;
    dropCategoryRef.current = null;
    setDraggingPaths([]);
    setDropFolderPath(null);
    setDropInsertTarget(null);
    setDropCategoryId(null);
    setDragHoverAction(null);
    dragDepthRef.current = 0;
    window.deskApi.hideDragGhost();
  }, []);

  const resolveModifierOverride = (e: React.DragEvent): DropAction | undefined => {
    if (e.altKey) return 'shortcut';
    if (e.ctrlKey) return 'copy';
    if (e.shiftKey) return 'move';
    return undefined;
  };

  const resolveModifierAction = (e: React.DragEvent): DropAction => {
    return resolveModifierOverride(e) ?? box.dropAction;
  };

  const commitReorder = useCallback(
    async (draggedPaths: string[], targetItem: FileItem, after: boolean) => {
      const draggedSet = new Set(draggedPaths.map((p) => p.toLowerCase()));
      const draggedItems = visibleItems.filter((i) => draggedSet.has(i.path.toLowerCase()));
      if (draggedItems.length === 0) return;

      const remaining = visibleItems.filter((i) => !draggedSet.has(i.path.toLowerCase()));
      const targetIdx = remaining.findIndex((i) => i.path.toLowerCase() === targetItem.path.toLowerCase());
      if (targetIdx === -1) return;

      const insertIdx = after ? targetIdx + 1 : targetIdx;
      remaining.splice(insertIdx, 0, ...draggedItems);
      const customOrder = remaining.map((i) => i.name);

      let nextCustomCategories = box.customCategories ? { ...box.customCategories } : undefined;
      if (useCategoryGrouping && targetItem.category) {
        nextCustomCategories = nextCustomCategories || {};
        for (const item of draggedItems) {
          nextCustomCategories[item.name.toLowerCase()] = targetItem.category;
        }
      }

      await window.deskApi.updateBox(box.id, {
        sortBy: 'custom',
        customOrder,
        ...(nextCustomCategories ? { customCategories: nextCustomCategories } : {})
      });
      void refreshFiles();
    },
    [box.customCategories, box.id, refreshFiles, useCategoryGrouping, visibleItems]
  );

  const commitMoveToCategory = useCallback(
    async (draggedPaths: string[], categoryId: string, categoryLabel: string) => {
      const draggedSet = new Set(draggedPaths.map((p) => p.toLowerCase()));
      const draggedItems = visibleItems.filter((i) => draggedSet.has(i.path.toLowerCase()));
      if (draggedItems.length === 0) return;

      const nextCustomCategories: Record<string, string> = { ...(box.customCategories || {}) };
      for (const item of draggedItems) {
        nextCustomCategories[item.name.toLowerCase()] = categoryId;
      }

      await window.deskApi.updateBox(box.id, {
        customCategories: nextCustomCategories
      });
      showToast(`已归入「${categoryLabel}」`);
      void refreshFiles();
    },
    [box.customCategories, box.id, refreshFiles, showToast, visibleItems]
  );

  const dragCallbacksRef = useRef({
    boxId: box.id,
    viewMode: box.viewMode,
    visibleItems,
    commitReorder,
    commitMoveToCategory,
    refreshFiles,
    showToast
  });
  dragCallbacksRef.current = {
    boxId: box.id,
    viewMode: box.viewMode,
    visibleItems,
    commitReorder,
    commitMoveToCategory,
    refreshFiles,
    showToast
  };

  const beginPointerTileDrag = (e: React.PointerEvent, item: FileItem, selected: boolean) => {
    if (e.button !== 0) return;
    if (renamingPath === item.path) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA')) return;

    const dragPaths = selected && selectedPaths.length > 0 ? [...selectedPaths] : [item.path];
    pointerSessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      paths: dragPaths,
      icon: aiPdfThumbs[item.path] || item.iconDataUrl,
      label: item.displayName,
      active: false,
      crossActive: false
    };
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = pointerSessionRef.current;
      if (!session) return;

      const dx = e.clientX - session.startX;
      const dy = e.clientY - session.startY;
      if (!session.active) {
        if (Math.hypot(dx, dy) < 6) return;
        session.active = true;
        localDragPathsRef.current = session.paths;
        setDraggingPaths(session.paths);
        window.deskApi.startDragGhost(session.icon, session.label, session.paths.length);
        try {
          shellRef.current?.setPointerCapture(session.pointerId);
        } catch {
          // 忽略不可捕获状态
        }
      }

      window.deskApi.moveDragGhost();

      const outsideSelf =
        e.clientX < 0 ||
        e.clientY < 0 ||
        e.clientX > window.innerWidth ||
        e.clientY > window.innerHeight;

      if (outsideSelf) {
        // 拖出盒子边界时立即释放指针捕获并切换为 Windows 原生 OLE 拖拽，
        // 支持直接拖进微信、PS、C4D、桌面、资源管理器以及其他 LiquidDesk 盒子
        const paths = [...session.paths];
        const currentBoxId = dragCallbacksRef.current.boxId;
        try {
          if (shellRef.current?.hasPointerCapture(session.pointerId)) {
            shellRef.current.releasePointerCapture(session.pointerId);
          }
        } catch {
          // 忽略
        }
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 200);
        clearLocalDrag();
        window.deskApi.startNativeDrag(currentBoxId, paths);
        return;
      }

      const draggedLower = new Set(session.paths.map((p) => p.toLowerCase()));
      const hitElements = document.elementsFromPoint(e.clientX, e.clientY);

      let nextFolder: string | null = null;
      let nextInsert: { path: string; after: boolean } | null = null;
      let nextCategory: { id: string; label: string } | null = null;

      for (const el of hitElements) {
        if (!(el instanceof HTMLElement)) continue;
        const tileEl = el.closest('[data-tile-path]') as HTMLElement | null;
        if (tileEl) {
          const tilePath = tileEl.getAttribute('data-tile-path') || '';
          const isDir = tileEl.getAttribute('data-tile-dir') === '1';
          if (tilePath && !draggedLower.has(tilePath.toLowerCase())) {
            if (isDir) {
              nextFolder = tilePath;
            } else {
              const rect = tileEl.getBoundingClientRect();
              const mode = dragCallbacksRef.current.viewMode;
              const after =
                mode === 'grid'
                  ? e.clientX > rect.left + rect.width / 2
                  : e.clientY > rect.top + rect.height / 2;
              nextInsert = { path: tilePath, after };
            }
          }
          break;
        }
        const catEl = el.closest('[data-category-id]') as HTMLElement | null;
        if (catEl) {
          const id = catEl.getAttribute('data-category-id') || '';
          const label = catEl.getAttribute('data-category-label') || id;
          if (id) {
            nextCategory = { id, label };
          }
          break;
        }
      }

      if (dropFolderRef.current !== nextFolder) {
        dropFolderRef.current = nextFolder;
        setDropFolderPath(nextFolder);
      }
      if (
        dropInsertRef.current?.path !== nextInsert?.path ||
        dropInsertRef.current?.after !== nextInsert?.after
      ) {
        dropInsertRef.current = nextInsert;
        setDropInsertTarget(nextInsert);
      }
      if (dropCategoryRef.current?.id !== nextCategory?.id) {
        dropCategoryRef.current = nextCategory;
        setDropCategoryId(nextCategory?.id ?? null);
      }
    };

    const finishPointerDrag = async (e: PointerEvent, cancelled: boolean) => {
      const session = pointerSessionRef.current;
      if (!session) return;

      try {
        if (shellRef.current?.hasPointerCapture(session.pointerId)) {
          shellRef.current.releasePointerCapture(session.pointerId);
        }
      } catch {
        // 忽略
      }

      const wasActive = session.active;
      const wasCross = session.crossActive;
      const paths = [...session.paths];
      const folderTarget = dropFolderRef.current;
      const insertTarget = dropInsertRef.current;
      const categoryTarget = dropCategoryRef.current;

      clearLocalDrag();

      if (!wasActive || cancelled) {
        if (wasCross) window.deskApi.cancelCrossBoxDrag();
        return;
      }

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 150);

      const {
        boxId: currentBoxId,
        visibleItems: items,
        commitReorder: doReorder,
        commitMoveToCategory: doCategory,
        refreshFiles: doRefresh,
        showToast: toast
      } = dragCallbacksRef.current;

      if (wasCross) {
        const modOverride: DropAction | undefined = e.altKey
          ? 'shortcut'
          : e.ctrlKey
          ? 'copy'
          : e.shiftKey
          ? 'move'
          : undefined;
        const res = await window.deskApi.finishCrossBoxDrag(currentBoxId, paths, modOverride);
        if (res.errors.length > 0) {
          toast(res.errors[0]);
        } else if (res.processed > 0 && res.targetBoxTitle) {
          const verb =
            modOverride === 'shortcut' ? '已创建快捷方式到' : modOverride === 'copy' ? '已复制到' : '已移入';
          toast(`${verb}「${res.targetBoxTitle}」(${res.processed} 项)`);
        }
        void doRefresh();
        return;
      }

      if (folderTarget) {
        const action: DropAction = e.ctrlKey ? 'copy' : e.altKey ? 'shortcut' : 'move';
        const res = await window.deskApi.dropIntoFolder(folderTarget, paths, action);
        const folderItem = items.find((i) => i.path.toLowerCase() === folderTarget.toLowerCase());
        if (res.errors.length > 0) {
          toast(res.errors[0]);
        } else if (res.processed > 0) {
          toast(`已移入「${folderItem?.displayName || '文件夹'}」(${res.processed} 项)`);
        }
        void doRefresh();
        return;
      }

      if (categoryTarget) {
        await doCategory(paths, categoryTarget.id, categoryTarget.label);
        return;
      }

      if (insertTarget) {
        const targetItem = items.find((i) => i.path.toLowerCase() === insertTarget.path.toLowerCase());
        if (targetItem) {
          await doReorder(paths, targetItem, insertTarget.after);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      void finishPointerDrag(e, false);
    };
    const onPointerCancel = (e: PointerEvent) => {
      void finishPointerDrag(e, true);
    };
    const onGlobalDragEnd = () => {
      if (localDragPathsRef.current.length > 0 || pointerSessionRef.current) {
        window.deskApi.cancelCrossBoxDrag();
        clearLocalDrag();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('dragend', onGlobalDragEnd);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('dragend', onGlobalDragEnd);
    };
  }, [clearLocalDrag]);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (localDragPathsRef.current.length === 0) {
      setDragHoverAction(resolveModifierAction(e));
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    const action = resolveModifierAction(e);
    e.dataTransfer.dropEffect =
      localDragPathsRef.current.length > 0
        ? 'move'
        : action === 'copy'
        ? 'copy'
        : action === 'shortcut'
        ? 'link'
        : 'move';
    if (localDragPathsRef.current.length === 0 && dragHoverAction !== action) {
      setDragHoverAction(action);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragHoverAction(null);
      setDropFolderPath(null);
      setDropInsertTarget(null);
      setDropCategoryId(null);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const wasLocal = localDragPathsRef.current.length > 0;
    const modOverride = resolveModifierOverride(e);
    const displayAction = modOverride ?? box.dropAction;
    clearLocalDrag();

    if (wasLocal) {
      return;
    }

    const droppedPaths = extractDroppedPaths(e.dataTransfer);
    const res = await window.deskApi.handleDrop(box.id, droppedPaths, modOverride);
    if (res.errors.length > 0) {
      showToast(res.errors[0]);
    } else if (res.processed > 0) {
      const verb =
        displayAction === 'shortcut' ? '已创建快捷方式' : displayAction === 'copy' ? '已复制' : '已移入';
      showToast(`${verb} ${res.processed} 项`);
    }
    void refreshFiles();
  };

  const handleTileClick = (e: React.MouseEvent, item: FileItem, idx: number) => {
    e.stopPropagation();
    if (suppressClickRef.current) return;
    if (e.ctrlKey || e.metaKey) {
      setSelectedPaths((prev) =>
        prev.includes(item.path) ? prev.filter((p) => p.toLowerCase() !== item.path.toLowerCase()) : [...prev, item.path]
      );
      setLastAnchorIdx(idx);
    } else if (e.shiftKey && lastAnchorIdx >= 0) {
      const start = Math.min(lastAnchorIdx, idx);
      const end = Math.max(lastAnchorIdx, idx);
      setSelectedPaths(visibleItems.slice(start, end + 1).map((i) => i.path));
    } else {
      setSelectedPaths([item.path]);
      setLastAnchorIdx(idx);
    }
  };

  const openItemContextMenu = (e: React.MouseEvent, item: FileItem) => {
    e.preventDefault();
    e.stopPropagation();
    const activeSelection = selectedPaths.includes(item.path) ? selectedPaths : [item.path];
    if (!selectedPaths.includes(item.path)) {
      setSelectedPaths([item.path]);
    }

    const otherBoxes = config.boxes.filter((b) => b.id !== box.id);
    const entries: MenuEntry[] = [
      {
        id: 'open',
        label: activeSelection.length > 1 ? `打开 (${activeSelection.length} 项)` : '打开',
        onClick: () => {
          for (const p of activeSelection) void window.deskApi.openItem(p);
        }
      },
      ...(PREVIEWABLE_EXTENSIONS.includes(item.extension)
        ? [
            {
              id: 'preview',
              label: '预览 (空格)',
              onClick: () => openPreviewFor(item)
            }
          ]
        : []),
      {
        id: 'reveal',
        label: '在资源管理器中显示',
        onClick: () => void window.deskApi.revealItem(item.path)
      },
      { id: 'sep1', label: '', separator: true },
      {
        id: 'rename',
        label: '重命名 (F2)',
        disabled: activeSelection.length !== 1,
        onClick: () => startRename(item)
      },
      {
        id: 'copy-path',
        label: '复制完整路径',
        onClick: () => {
          void window.deskApi.copyText(activeSelection.join('\n'));
          showToast('已复制路径到剪贴板');
        }
      },
      ...(otherBoxes.length > 0
        ? [
            {
              id: 'move-to',
              label: '移动到其他盒子',
              children: otherBoxes.map((target) => ({
                id: `mv-${target.id}`,
                label: target.title,
                onClick: async () => {
                  const res = await window.deskApi.moveItemsToBox(activeSelection, target.id);
                  if (res.errors.length > 0) showToast(res.errors[0]);
                  else showToast(`已移动到「${target.title}」`);
                  setSelectedPaths([]);
                  void refreshFiles();
                }
              }))
            } satisfies MenuEntry
          ]
        : []),
      { id: 'sep2', label: '', separator: true },
      {
        id: 'trash',
        label: `移入回收站 (${activeSelection.length})`,
        danger: true,
        onClick: () => void handleTrashSelected(activeSelection)
      }
    ];
    setContextMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const openBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const entries: MenuEntry[] = [
      {
        id: 'new-folder',
        label: '新建文件夹',
        onClick: async () => {
          const res = await window.deskApi.createFolder(box.id);
          if (res.ok) void refreshFiles();
        }
      },
      {
        id: 'new-txt',
        label: '新建文本文档',
        onClick: async () => {
          const res = await window.deskApi.createTextFile(box.id);
          if (res.ok) void refreshFiles();
        }
      },
      { id: 'sep-a', label: '', separator: true },
      {
        id: 'sort',
        label: '排序方式',
        children: [
          {
            id: 'sort-custom',
            label: `${box.sortBy === 'custom' ? '✓ ' : ''}手动自由排序`,
            onClick: () => void window.deskApi.updateBox(box.id, { sortBy: 'custom' })
          },
          {
            id: 'sort-name',
            label: `${box.sortBy === 'name' ? '✓ ' : ''}按名称`,
            onClick: () =>
              void window.deskApi.updateBox(box.id, {
                sortBy: 'name',
                sortOrder: box.sortBy === 'name' && box.sortOrder === 'asc' ? 'desc' : 'asc'
              })
          },
          {
            id: 'sort-mtime',
            label: `${box.sortBy === 'mtime' ? '✓ ' : ''}按修改时间`,
            onClick: () =>
              void window.deskApi.updateBox(box.id, {
                sortBy: 'mtime',
                sortOrder: box.sortBy === 'mtime' && box.sortOrder === 'desc' ? 'asc' : 'desc'
              })
          },
          {
            id: 'sort-type',
            label: `${box.sortBy === 'type' ? '✓ ' : ''}按类型`,
            onClick: () => void window.deskApi.updateBox(box.id, { sortBy: 'type', sortOrder: 'asc' })
          },
          {
            id: 'sort-size',
            label: `${box.sortBy === 'size' ? '✓ ' : ''}按大小`,
            onClick: () => void window.deskApi.updateBox(box.id, { sortBy: 'size', sortOrder: 'desc' })
          }
        ]
      },
      {
        id: 'icon-size',
        label: '图标大小',
        children: [
          {
            id: 'icon-28',
            label: `${box.iconPx === 28 ? '✓ ' : ''}超小 (28px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 28 })
          },
          {
            id: 'icon-34',
            label: `${box.iconPx === 34 ? '✓ ' : ''}紧凑 (34px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 34 })
          },
          {
            id: 'icon-42',
            label: `${box.iconPx === 42 ? '✓ ' : ''}标准 (42px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 42 })
          },
          {
            id: 'icon-52',
            label: `${box.iconPx === 52 ? '✓ ' : ''}较大 (52px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 52 })
          },
          {
            id: 'icon-64',
            label: `${box.iconPx === 64 ? '✓ ' : ''}超大 (64px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 64 })
          },
          { id: 'icon-sep', label: '', separator: true },
          {
            id: 'icon-follow',
            label: `${typeof box.iconPx !== 'number' ? '✓ ' : ''}跟随全局 (${globalIconPx}px)`,
            onClick: () => void window.deskApi.updateBox(box.id, { iconPx: 0 })
          }
        ]
      },
      {
        id: 'open-folder',
        label: '打开绑定文件夹',
        onClick: () => void window.deskApi.openItem(box.folderPath)
      },
      {
        id: 'box-config',
        label: '修改路径与盒子属性...',
        onClick: () => setQuickConfigOpen(true)
      },
      { id: 'sep-b', label: '', separator: true },
      {
        id: 'refresh',
        label: '刷新列表',
        onClick: () => void refreshFiles()
      },
      {
        id: 'settings',
        label: '打开全局设置...',
        onClick: () => void window.deskApi.openSettings('boxes')
      }
    ];
    setContextMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const handleSaveQuickConfig = async () => {
    const nextPath = (draftPath.trim() || box.folderPath).trim();
    const nextArchive = draftArchivePath.trim();
    if (/^c:/i.test(nextPath) || (nextArchive && /^c:/i.test(nextArchive))) {
      showToast('自定义路径与归档路径不能设置在 C 盘');
      return;
    }
    try {
      await window.deskApi.updateBox(box.id, {
        title: draftTitle.trim() || box.title,
        type: draftType,
        folderPath: nextPath,
        dropAction: draftDropAction,
        retentionDays: Number(draftRetention) || 0,
        archivePath: nextArchive || undefined,
        groupByCategory: draftGroupByCategory,
        iconPx: draftIconPx === null ? 0 : draftIconPx
      });
      setLiveIconPx(null);
      setQuickConfigOpen(false);
      showToast('盒子设置已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，路径不能放在 C 盘');
    }
  };

  const handleTileDragOver = (e: React.DragEvent, item: FileItem) => {
    if (!item.isDirectory) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = resolveModifierOverride(e) === 'copy' ? 'copy' : 'move';
    if (dropFolderPath !== item.path) setDropFolderPath(item.path);
  };

  const handleTileDrop = async (e: React.DragEvent, item: FileItem) => {
    if (!item.isDirectory) return;
    e.preventDefault();
    e.stopPropagation();
    const droppedPaths = extractDroppedPaths(e.dataTransfer);
    const isSelf = droppedPaths.some((p) => p.toLowerCase() === item.path.toLowerCase());
    if (isSelf) return;

    const action = resolveModifierOverride(e) ?? 'move';
    clearLocalDrag();
    const res = await window.deskApi.dropIntoFolder(item.path, droppedPaths, action);
    if (res.errors.length > 0) {
      showToast(res.errors[0]);
    } else if (res.processed > 0) {
      showToast(`已移入「${item.displayName}」(${res.processed} 项)`);
    }
    void refreshFiles();
  };

  const renderGridTile = (item: FileItem, idx: number) => {
    const selected = selectedPaths.includes(item.path);
    const isRenaming = renamingPath === item.path;
    const isDragging = draggingPaths.includes(item.path);
    const isFolderDropTarget = dropFolderPath === item.path;
    const insertSide = dropInsertTarget?.path === item.path ? (dropInsertTarget.after ? 'right' : 'left') : null;
    return (
      <div
        key={item.path}
        data-tile-path={item.path}
        data-tile-dir={item.isDirectory ? '1' : '0'}
        className={`lg-tile ${selected ? 'selected' : ''}`}
        onPointerDown={(e) => beginPointerTileDrag(e, item, selected)}
        onDragOver={(e) => handleTileDragOver(e, item)}
        onDragLeave={() => {
          if (dropFolderPath === item.path) setDropFolderPath(null);
        }}
        onDrop={(e) => void handleTileDrop(e, item)}
        onClick={(e) => handleTileClick(e, item, idx)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          void window.deskApi.openItem(item.path);
        }}
        onContextMenu={(e) => openItemContextMenu(e, item)}
        title={`${item.displayName}\n${item.path}`}
        style={{
          padding: iconPx <= 32 ? '6px 4px 5px' : '8px 5px 6px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: iconPx <= 32 ? 4 : 5,
          opacity: isDragging ? 0.42 : 1,
          boxShadow: isFolderDropTarget
            ? '0 0 0 2px var(--lg-accent), inset 0 0 12px var(--lg-accent-soft)'
            : insertSide === 'left'
            ? 'inset 3px 0 0 0 var(--lg-accent)'
            : insertSide === 'right'
            ? 'inset -3px 0 0 0 var(--lg-accent)'
            : undefined
        }}
      >
        {(() => {
          const thumbSrc = aiPdfThumbs[item.path] || item.iconDataUrl;
          const isVisualThumb =
            !item.isDirectory &&
            [
              '.png',
              '.jpg',
              '.jpeg',
              '.jfif',
              '.webp',
              '.gif',
              '.bmp',
              '.svg',
              '.tif',
              '.tiff',
              '.psd',
              '.psb',
              '.ai',
              '.pdf'
            ].includes(item.extension);
          const isArtboardDoc = item.extension === '.ai' || item.extension === '.pdf';
          const formatBadge =
            item.extension === '.ai'
              ? 'AI'
              : item.extension === '.psd' || item.extension === '.psb'
              ? 'PSD'
              : item.extension === '.pdf'
              ? 'PDF'
              : item.extension === '.tif' || item.extension === '.tiff'
              ? 'TIF'
              : null;
          return (
            <div style={{ position: 'relative', width: iconPx, height: iconPx }}>
              <img
                src={thumbSrc}
                alt=""
                draggable={false}
                style={{
                  width: iconPx,
                  height: iconPx,
                  objectFit: isVisualThumb
                    ? isArtboardDoc || item.extension === '.svg'
                      ? 'contain'
                      : 'cover'
                    : 'contain',
                  borderRadius: isVisualThumb ? 8 : 0,
                  background: isArtboardDoc && aiPdfThumbs[item.path] ? 'rgba(255,255,255,0.92)' : undefined,
                  filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.22))'
                }}
              />
              {formatBadge && (
                <span
                  style={{
                    position: 'absolute',
                    right: -2,
                    bottom: -2,
                    fontSize: 8.5,
                    fontWeight: 700,
                    lineHeight: 1.1,
                    padding: '1px 4px',
                    borderRadius: 4,
                    background: 'rgba(15, 23, 42, 0.72)',
                    color: '#ffffff',
                    letterSpacing: 0.3,
                    pointerEvents: 'none'
                  }}
                >
                  {formatBadge}
                </span>
              )}
              {box.type === 'temp' && item.ageDays > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    right: -4,
                    top: -3,
                    fontSize: 9.5,
                    fontWeight: 600,
                    padding: '1px 5px',
                    borderRadius: 999,
                    background: item.isExpired ? 'var(--lg-warn)' : 'rgba(0, 0, 0, 0.45)',
                    color: item.isExpired ? '#1d1d1f' : '#ffffff'
                  }}
                >
                  {item.ageDays}d
                </span>
              )}
            </div>
          );
        })()}

        {isRenaming ? (
          <input
            className="lg-input"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitRename();
              if (e.key === 'Escape') setRenamingPath(null);
            }}
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', padding: '2px 4px', fontSize: 11, textAlign: 'center' }}
          />
        ) : (
          <span className="tile-label" style={{ fontSize: tileLabelFontSize }}>
            {item.displayName}
          </span>
        )}
      </div>
    );
  };

  const renderListRow = (item: FileItem, idx: number) => {
    const selected = selectedPaths.includes(item.path);
    const isRenaming = renamingPath === item.path;
    const isDragging = draggingPaths.includes(item.path);
    const isFolderDropTarget = dropFolderPath === item.path;
    const insertSide = dropInsertTarget?.path === item.path ? (dropInsertTarget.after ? 'bottom' : 'top') : null;
    return (
      <div
        key={item.path}
        data-tile-path={item.path}
        data-tile-dir={item.isDirectory ? '1' : '0'}
        className={`lg-tile ${selected ? 'selected' : ''}`}
        onPointerDown={(e) => beginPointerTileDrag(e, item, selected)}
        onDragOver={(e) => handleTileDragOver(e, item)}
        onDragLeave={() => {
          if (dropFolderPath === item.path) setDropFolderPath(null);
        }}
        onDrop={(e) => void handleTileDrop(e, item)}
        onClick={(e) => handleTileClick(e, item, idx)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          void window.deskApi.openItem(item.path);
        }}
        onContextMenu={(e) => openItemContextMenu(e, item)}
        style={{
          padding: '5px 8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          opacity: isDragging ? 0.42 : 1,
          boxShadow: isFolderDropTarget
            ? '0 0 0 2px var(--lg-accent), inset 0 0 12px var(--lg-accent-soft)'
            : insertSide === 'top'
            ? 'inset 0 2px 0 0 var(--lg-accent)'
            : insertSide === 'bottom'
            ? 'inset 0 -2px 0 0 var(--lg-accent)'
            : undefined
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
          <img
            src={aiPdfThumbs[item.path] || item.iconDataUrl}
            alt=""
            draggable={false}
            style={{
              width: listIconPx,
              height: listIconPx,
              objectFit: 'contain',
              borderRadius: !item.isDirectory && PREVIEWABLE_EXTENSIONS.includes(item.extension) ? 4 : 0,
              flexShrink: 0
            }}
          />
          {isRenaming ? (
            <input
              className="lg-input"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => void commitRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRename();
                if (e.key === 'Escape') setRenamingPath(null);
              }}
              onClick={(e) => e.stopPropagation()}
              style={{ flex: 1, padding: '2px 6px', fontSize: 12 }}
            />
          ) : (
            <span
              style={{
                fontSize: 12.5,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                textShadow: 'var(--lg-text-shadow)'
              }}
            >
              {item.displayName}
            </span>
          )}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 10.5,
            color: 'var(--lg-text-secondary)',
            flexShrink: 0
          }}
        >
          {box.type === 'temp' && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                color: item.isExpired ? 'var(--lg-warn)' : 'inherit'
              }}
            >
              <Clock size={10} /> {item.ageDays}天
            </span>
          )}
          <span>{item.isDirectory ? '文件夹' : formatFileSize(item.size)}</span>
        </div>
      </div>
    );
  };

  return (
    <div
      className="lg-window-frame"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleDrop(e)}
    >
      <div
        ref={shellRef}
        className={`lg-glass ${dragHoverAction || crossDragHover ? 'drag-over' : ''}`}
        onPointerMove={(e) => {
          const el = shellRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
          el.style.setProperty('--my', `${e.clientY - rect.top}px`);
          el.style.setProperty('--hover-active', '1');
        }}
        onPointerLeave={() => {
          shellRef.current?.style.setProperty('--hover-active', '0');
          if (box.collapsed && config.appearance.autoExpandOnHover) {
            if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = window.setTimeout(() => {
              void window.deskApi.setBoxHoverExpand(box.id, false);
            }, 180);
          }
        }}
        onPointerEnter={() => {
          if (hoverTimerRef.current) {
            window.clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = null;
          }
          if (box.collapsed && config.appearance.autoExpandOnHover) {
            void window.deskApi.setBoxHoverExpand(box.id, true);
          }
        }}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => {
          e.stopPropagation();
          void handleDrop(e);
        }}
        onClick={() => setSelectedPaths([])}
        onContextMenu={openBlankContextMenu}
      >
        {/* Apple Tahoe 极简融合顶栏（无硬横线，右侧单一整合液态玻璃胶囊） */}
        <header
          className="drag-region"
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest('button, input, .lg-toolbar-capsule')) return;
            void window.deskApi.toggleBoxCollapse(box.id);
          }}
          style={{
            height: isExpanded ? undefined : '100%',
            padding: isExpanded ? '12px 14px 6px' : '0 8px 0 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexShrink: 0
          }}
        >
          <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: box.accentColor,
                  boxShadow: `0 0 8px ${box.accentColor}`,
                  flexShrink: 0
                }}
              />
              {titleEditing ? (
                <input
                  className="lg-input no-drag"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    setTitleEditing(false);
                    if (titleDraft.trim() && titleDraft.trim() !== box.title) {
                      void window.deskApi.updateBox(box.id, { title: titleDraft.trim() });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                    if (e.key === 'Escape') setTitleEditing(false);
                  }}
                  style={{ height: 24, padding: '2px 8px', width: 140 }}
                />
              ) : (
                <span
                  className="no-drag"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setTitleDraft(box.title);
                    setTitleEditing(true);
                  }}
                  title="双击修改名称"
                  style={{
                    fontWeight: 600,
                    fontSize: 13.5,
                    letterSpacing: -0.1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    textShadow: 'var(--lg-text-halo)'
                  }}
                >
                  {box.title}
                </span>
              )}
              <span className="lg-badge">{listing?.items.length ?? 0}</span>
            </div>

            {isExpanded && (
              <button
                type="button"
                className="no-drag"
                onClick={(e) => {
                  e.stopPropagation();
                  void window.deskApi.openItem(box.folderPath);
                }}
                title={`${TYPE_TEXT[box.type]} · 点击打开：\n${box.folderPath}`}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  color: 'var(--lg-text-secondary)',
                  textShadow: 'var(--lg-text-halo)',
                  fontSize: 10.5,
                  cursor: 'pointer',
                  textAlign: 'left',
                  maxWidth: '100%',
                  overflow: 'hidden'
                }}
              >
                <FolderOpen size={10.5} style={{ flexShrink: 0 }} />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {getShortPath(box.folderPath)}
                </span>
              </button>
            )}
          </div>

          {/* 单一整合式液态玻璃工具胶囊 */}
          <div
            className="lg-toolbar-capsule no-drag"
            style={{ flexShrink: 0 }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`lg-tool-btn ${filterVisible ? 'active' : ''}`}
              title="盒内筛选 (Ctrl+F)"
              onClick={(e) => {
                e.stopPropagation();
                setFilterVisible((v) => !v);
              }}
            >
              <Search size={12.5} />
            </button>
            <button
              type="button"
              className={`lg-tool-btn ${box.pinnedOnTop ? 'active' : ''}`}
              title={box.pinnedOnTop ? '取消置顶' : '置于最前'}
              onClick={(e) => {
                e.stopPropagation();
                void window.deskApi.toggleBoxPin(box.id);
              }}
            >
              <Pin size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title={box.viewMode === 'grid' ? '切换列表视图' : '切换网格视图'}
              onClick={(e) => {
                e.stopPropagation();
                void window.deskApi.updateBox(box.id, {
                  viewMode: box.viewMode === 'grid' ? 'list' : 'grid'
                });
              }}
            >
              {box.viewMode === 'grid' ? <List size={12.5} /> : <LayoutGrid size={12.5} />}
            </button>
            <button
              type="button"
              className={`lg-tool-btn ${quickConfigOpen ? 'active' : ''}`}
              title="路径与盒子属性"
              onClick={(e) => {
                e.stopPropagation();
                setQuickConfigOpen((v) => !v);
              }}
            >
              <SlidersHorizontal size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title="打开全局设置与自动整理"
              onClick={(e) => {
                e.stopPropagation();
                void window.deskApi.openSettings('boxes');
              }}
            >
              <Settings size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title={box.collapsed ? '展开' : '折叠'}
              onClick={(e) => {
                e.stopPropagation();
                void window.deskApi.toggleBoxCollapse(box.id);
              }}
            >
              {box.collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>
          </div>
        </header>

        {isExpanded && (
          <>
            {filterVisible && (
              <div style={{ padding: '4px 14px 4px' }} onClick={(e) => e.stopPropagation()}>
                <input
                  className="lg-input"
                  autoFocus
                  placeholder="筛选当前盒子内的项目..."
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  style={{ width: '100%', height: 28, fontSize: 12, borderRadius: 999, padding: '0 12px' }}
                />
              </div>
            )}

            {/* 主图标区 */}
            <div
              ref={scrollRef}
              className="lg-scroll"
              style={{
                flex: 1,
                padding: '8px 12px 14px',
                position: 'relative'
              }}
            >
              {listing && !listing.exists ? (
                <div
                  style={{
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    textAlign: 'center',
                    padding: 16,
                    fontSize: 12.5,
                    color: 'var(--lg-text-secondary)'
                  }}
                >
                  <div>绑定路径不存在：{box.folderPath}</div>
                  <button
                    type="button"
                    className="lg-btn"
                    onClick={() => setQuickConfigOpen(true)}
                  >
                    选择自定义路径
                  </button>
                </div>
              ) : visibleItems.length === 0 ? (
                <div
                  style={{
                    height: '100%',
                    minHeight: 120,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    color: 'var(--lg-text-secondary)',
                    fontSize: 12,
                    textAlign: 'center',
                    padding: 16
                  }}
                >
                  <div style={{ fontWeight: 500, color: 'var(--lg-text)', textShadow: 'var(--lg-text-shadow)' }}>
                    {filterText ? '没有匹配当前筛选条件的文件' : '将桌面图标或文件拖入此分区'}
                  </div>
                  {!filterText && (
                    <div style={{ fontSize: 11, color: 'var(--lg-text-secondary)' }}>
                      支持直接拖出 · 右键可自定义路径
                    </div>
                  )}
                </div>
              ) : useCategoryGrouping ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {groupedSections.map((group) => {
                    const isCollapsed = Boolean(collapsedGroups[group.id]);
                    return (
                      <div key={group.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <button
                          type="button"
                          data-category-id={group.id}
                          data-category-label={group.label}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedGroups((prev) => ({
                              ...prev,
                              [group.id]: !prev[group.id]
                            }));
                          }}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 9px',
                            border: '1px solid var(--lg-badge-border)',
                            borderRadius: 10,
                            background:
                              dropCategoryId === group.id ? 'var(--lg-accent-soft)' : 'var(--lg-group-surface)',
                            color: 'var(--lg-text)',
                            cursor: 'pointer',
                            textAlign: 'left',
                            transition: 'background 0.16s ease'
                          }}
                        >
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: 999,
                              background: group.color,
                              flexShrink: 0
                            }}
                          />
                          <span style={{ fontSize: 11.5, fontWeight: 600, textShadow: 'var(--lg-text-halo)' }}>
                            {group.label}
                          </span>
                          <span className="lg-badge">{group.items.length}</span>
                          <span style={{ flex: 1 }} />
                          {isCollapsed ? (
                            <ChevronRight size={12} color="var(--lg-text-secondary)" />
                          ) : (
                            <ChevronDown size={12} color="var(--lg-text-secondary)" />
                          )}
                        </button>

                        {!isCollapsed &&
                          (box.viewMode === 'grid' ? (
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(auto-fill, minmax(${gridColMin}px, 1fr))`,
                                gap: 6,
                                alignItems: 'start'
                              }}
                            >
                              {group.items.map(({ item, flatIndex }) => renderGridTile(item, flatIndex))}
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              {group.items.map(({ item, flatIndex }) => renderListRow(item, flatIndex))}
                            </div>
                          ))}
                      </div>
                    );
                  })}
                </div>
              ) : box.viewMode === 'grid' ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(auto-fill, minmax(${gridColMin}px, 1fr))`,
                    gap: 6,
                    alignItems: 'start'
                  }}
                >
                  {visibleItems.map((item, idx) => renderGridTile(item, idx))}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {visibleItems.map((item, idx) => renderListRow(item, idx))}
                </div>
              )}
            </div>

            {/* 临时文件夹底部悬浮液态透镜胶囊（独立底部停靠区，不遮挡图标） */}
            {box.type === 'temp' && !quickConfigOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  flexShrink: 0,
                  padding: '4px 10px 10px',
                  display: 'flex',
                  justifyContent: 'center',
                  zIndex: 25
                }}
              >
                <div
                  className="lg-float-pill"
                  style={{
                    pointerEvents: 'auto',
                    padding: '4px 6px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    flexWrap: 'nowrap',
                    gap: 2,
                    maxWidth: '100%'
                  }}
                >
                  <button
                    type="button"
                    className="lg-tool-btn"
                    style={{
                      width: 'auto',
                      height: 26,
                      padding: '0 7px',
                      gap: 3,
                      fontSize: 11,
                      whiteSpace: 'nowrap',
                      flexShrink: 0
                    }}
                    title="新建临时文件夹"
                    onClick={async () => {
                      await window.deskApi.createFolder(box.id);
                      void refreshFiles();
                    }}
                  >
                    <FolderPlus size={12} /> 文件夹
                  </button>
                  <button
                    type="button"
                    className="lg-tool-btn"
                    style={{
                      width: 'auto',
                      height: 26,
                      padding: '0 7px',
                      gap: 3,
                      fontSize: 11,
                      whiteSpace: 'nowrap',
                      flexShrink: 0
                    }}
                    title="新建临时便签"
                    onClick={async () => {
                      await window.deskApi.createTextFile(box.id);
                      void refreshFiles();
                    }}
                  >
                    <FilePlus size={12} /> 便签
                  </button>
                  {listing && listing.expiredCount > 0 && (
                    <>
                      <button
                        type="button"
                        className="lg-tool-btn"
                        style={{
                          width: 'auto',
                          height: 26,
                          padding: '0 7px',
                          gap: 3,
                          fontSize: 11,
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                          color: 'var(--lg-warn)'
                        }}
                        title={`清理 ${listing.expiredCount} 个过期文件到回收站`}
                        onClick={async () => {
                          const res = await window.deskApi.cleanupExpiredItems(box.id);
                          showToast(`已清理 ${res.count} 个过期文件到回收站`);
                          void refreshFiles();
                        }}
                      >
                        <Trash2 size={12} /> 清理({listing.expiredCount})
                      </button>
                      <button
                        type="button"
                        className="lg-tool-btn"
                        style={{
                          width: 'auto',
                          height: 26,
                          padding: '0 7px',
                          gap: 3,
                          fontSize: 11,
                          whiteSpace: 'nowrap',
                          flexShrink: 0
                        }}
                        title="归档过期文件"
                        onClick={async () => {
                          const res = await window.deskApi.archiveExpiredItems(box.id);
                          showToast(`已归档 ${res.count} 个过期文件`);
                          void refreshFiles();
                        }}
                      >
                        <Archive size={12} /> 归档
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* 盒内快速属性面板 */}
        {quickConfigOpen && (
          <div
            className="lg-popover"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              inset: '54px 12px 12px 12px',
              zIndex: 60,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>盒子属性与路径</span>
              <button
                type="button"
                className="lg-tool-btn"
                onClick={() => {
                  setLiveIconPx(null);
                  setQuickConfigOpen(false);
                }}
              >
                <X size={14} />
              </button>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
              <span style={{ color: 'var(--lg-text-secondary)' }}>名称</span>
              <input
                className="lg-input"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
              <span style={{ color: 'var(--lg-text-secondary)' }}>目录</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="lg-input"
                  style={{ flex: 1 }}
                  value={draftPath}
                  onChange={(e) => setDraftPath(e.target.value)}
                />
                <button
                  type="button"
                  className="lg-btn"
                  style={{ padding: '5px 11px', fontSize: 11.5 }}
                  onClick={async () => {
                    const picked = await window.deskApi.pickFolder(draftPath);
                    if (picked) setDraftPath(picked);
                  }}
                >
                  选择
                </button>
              </div>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
                <span style={{ color: 'var(--lg-text-secondary)' }}>类型</span>
                <select
                  className="lg-input"
                  value={draftType}
                  onChange={(e) => setDraftType(e.target.value as BoxType)}
                >
                  <option value="portal">文件夹</option>
                  <option value="temp">临时区</option>
                  <option value="shortcut">快捷区</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
                <span style={{ color: 'var(--lg-text-secondary)' }}>拖入</span>
                <select
                  className="lg-input"
                  value={draftDropAction}
                  onChange={(e) => setDraftDropAction(e.target.value as DropAction)}
                >
                  <option value="move">移动</option>
                  <option value="shortcut">快捷方式</option>
                  <option value="copy">复制</option>
                </select>
              </label>
            </div>

            {draftType === 'temp' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 11.5
                  }}
                >
                  <span style={{ color: 'var(--lg-text-secondary)' }}>保留期限</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer',
                        color: 'var(--lg-text)'
                      }}
                    >
                      <input
                        type="checkbox"
                        className="lg-switch"
                        checked={draftRetention <= 0}
                        onChange={(e) => setDraftRetention(e.target.checked ? 0 : 7)}
                      />
                      <span>无限期</span>
                    </label>
                    {draftRetention > 0 && (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <input
                          type="number"
                          min={0}
                          max={3650}
                          className="lg-input"
                          style={{ width: 64, padding: '4px 8px' }}
                          value={draftRetention}
                          onChange={(e) => setDraftRetention(Math.max(0, Number(e.target.value) || 0))}
                        />
                        <span style={{ color: 'var(--lg-text-secondary)' }}>天</span>
                      </div>
                    )}
                  </div>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
                  <span style={{ color: 'var(--lg-text-secondary)' }}>归档路径</span>
                  <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
                    <input
                      className="lg-input"
                      style={{ flex: 1, minWidth: 0 }}
                      value={draftArchivePath}
                      onChange={(e) => setDraftArchivePath(e.target.value)}
                    />
                    <button
                      type="button"
                      className="lg-btn"
                      style={{ padding: '4px 9px', fontSize: 11, flexShrink: 0 }}
                      onClick={async () => {
                        const picked = await window.deskApi.pickFolder(draftArchivePath);
                        if (picked) setDraftArchivePath(picked);
                      }}
                    >
                      选择
                    </button>
                  </div>
                </label>
              </div>
            )}

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 11.5,
                cursor: 'pointer',
                padding: '2px 0'
              }}
            >
              <span style={{ color: 'var(--lg-text-secondary)' }}>按软件类型自动分组</span>
              <input
                type="checkbox"
                className="lg-switch"
                checked={draftGroupByCategory}
                onChange={(e) => setDraftGroupByCategory(e.target.checked)}
              />
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--lg-text-secondary)' }}>
                  图标大小 ({draftIconPx ?? globalIconPx}px)
                </span>
                {draftIconPx !== null ? (
                  <button
                    type="button"
                    className="lg-btn"
                    style={{ padding: '2px 8px', fontSize: 10.5 }}
                    onClick={() => {
                      setDraftIconPx(null);
                      setLiveIconPx(globalIconPx);
                    }}
                  >
                    跟随全局
                  </button>
                ) : (
                  <span style={{ fontSize: 10.5, color: 'var(--lg-text-tertiary)' }}>跟随全局</span>
                )}
              </div>
              <input
                type="range"
                className="lg-slider"
                min={24}
                max={72}
                step={2}
                value={draftIconPx ?? globalIconPx}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftIconPx(val);
                  setLiveIconPx(val);
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto' }}>
              <button
                type="button"
                className="lg-btn"
                style={{ padding: '5px 12px', fontSize: 12 }}
                onClick={() => {
                  setLiveIconPx(null);
                  setQuickConfigOpen(false);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="lg-btn lg-btn-accent"
                style={{ padding: '5px 14px', fontSize: 12 }}
                onClick={() => void handleSaveQuickConfig()}
              >
                保存
              </button>
            </div>
          </div>
        )}

        {toastMsg && (
          <div
            className="lg-float-pill"
            style={{
              position: 'absolute',
              bottom: 14,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '5px 13px',
              fontSize: 11.5,
              zIndex: 80,
              pointerEvents: 'none',
              whiteSpace: 'nowrap'
            }}
          >
            {toastMsg}
          </div>
        )}

        {contextMenu && (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            entries={contextMenu.entries}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    </div>
  );
}
