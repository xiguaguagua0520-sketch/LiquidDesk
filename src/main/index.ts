import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  screen
} from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppearanceConfig,
  AutoOrganizeConfig,
  BoxConfig,
  CreateBoxInput,
  DropAction,
  OrganizeExecItem,
  OrganizeMode,
  WorkspaceSetupInput
} from '../shared/types';
import { PREVIEWABLE_EXTENSIONS } from '../shared/types';
import { AutoOrganizeService } from './autoOrganizeService';
import { ConfigStore } from './configStore';
import { findExplorerFolderAtScreenPoint, getActiveExplorerSelection } from './explorerBridge';
import { FileService } from './fileService';
import { ensureTrayIconFile, getCachedDragNativeImage, saveDiskThumbDataUrl } from './iconCache';
import { isSystemDrivePath, listNonSystemDrives } from './pathPolicy';
import { readPreviewBytes, renderPreview } from './previewService';
import { setExplorerThumbnailsEnabled, syncExplorerThumbnailsOnStartup } from './shellThumbService';
import { checkRemoteUpdate, downloadAndLaunchUpdate } from './updaterService';
import { WindowManager } from './windowManager';

const isSmokeTest = process.argv.includes('--smoke-test');

if (!isSmokeTest) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let configStore: ConfigStore;
let fileService: FileService;
let autoOrganizeService: AutoOrganizeService;
let windowManager: WindowManager;
let tray: Tray | null = null;
let isQuitting = false;

function syncLaunchAtLogin(enabled: boolean): void {
  if (isSmokeTest || process.platform !== 'win32') return;
  const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  // 先清理 Electron 默认可能生成的重复启动项，避免开机拉起双实例弹出窗口
  for (const stale of ['electron.app.Electron', 'electron.app.LiquidDesk']) {
    execFile('reg.exe', ['delete', runKey, '/v', stale, '/f'], { windowsHide: true }, () => undefined);
  }
  if (!enabled) {
    execFile('reg.exe', ['delete', runKey, '/v', 'LiquidDesk', '/f'], { windowsHide: true }, () => undefined);
    return;
  }
  const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const cmd = app.isPackaged
    ? `"${exePath}" --autostart`
    : `"${exePath}" "${app.getAppPath()}" --autostart`;
  execFile(
    'reg.exe',
    ['add', runKey, '/v', 'LiquidDesk', '/t', 'REG_SZ', '/d', cmd, '/f'],
    { windowsHide: true },
    () => undefined
  );
}

function registerIpcHandlers(): void {
  ipcMain.handle('config:get', () => configStore.getConfig());

  ipcMain.handle('config:update-appearance', (_e, patch: Partial<AppearanceConfig>) => {
    const updated = configStore.updateAppearance(patch);
    if (typeof patch.launchAtLogin === 'boolean') {
      syncLaunchAtLogin(patch.launchAtLogin);
    }
    if (typeof patch.explorerThumbnails === 'boolean') {
      void setExplorerThumbnailsEnabled(patch.explorerThumbnails);
    }
    windowManager.syncAllBoxes();
    rebuildTrayMenu();
    return updated;
  });

  ipcMain.handle('config:set-roots', (_e, roots: { dataRoot?: string; defaultTempRoot?: string }) => {
    const updated = configStore.setRoots(roots);
    windowManager.broadcastConfig();
    return updated;
  });

  ipcMain.handle('box:create', (_e, input: CreateBoxInput) => {
    const created = configStore.createBox(input);
    windowManager.syncAllBoxes();
    return created;
  });

  ipcMain.handle('box:update', (_e, boxId: string, patch: Partial<BoxConfig>) => {
    const updated = configStore.updateBox(boxId, patch);
    windowManager.syncAllBoxes();
    if (updated) {
      windowManager.notifyBoxFilesUpdated(boxId);
    }
    return updated;
  });

  ipcMain.handle('box:delete', (_e, boxId: string) => {
    const ok = configStore.deleteBox(boxId);
    if (ok) {
      windowManager.syncAllBoxes();
    }
    return ok;
  });

  ipcMain.handle('box:toggle-collapse', (_e, boxId: string) => {
    return windowManager.toggleCollapse(boxId);
  });

  ipcMain.handle('box:hover-expand', (_e, boxId: string, expanded: boolean) => {
    windowManager.setHoverExpand(boxId, expanded);
  });

  ipcMain.handle('box:toggle-pin', (_e, boxId: string) => {
    return windowManager.togglePin(boxId);
  });

  ipcMain.handle('box:show-all', () => {
    configStore.setAllVisible(true);
    windowManager.syncAllBoxes();
  });

  ipcMain.handle('box:hide-all', () => {
    configStore.setAllVisible(false);
    windowManager.syncAllBoxes();
  });

  ipcMain.handle('box:bring-all-front', () => {
    windowManager.bringAllToFront();
  });

  ipcMain.handle('box:send-all-bottom', () => {
    windowManager.sendAllToBottom();
  });

  ipcMain.handle('file:list', async (_e, boxId: string) => {
    const box = configStore.getBox(boxId);
    if (!box) {
      return {
        boxId,
        folderPath: '',
        exists: false,
        error: '盒子不存在',
        items: [],
        expiredCount: 0
      };
    }
    return fileService.listBoxFiles(box, () => {
      windowManager.notifyBoxFilesUpdated(boxId);
    });
  });

  ipcMain.handle('file:drop', async (_e, boxId: string, sourcePaths: string[], actionOverride?: DropAction) => {
    const box = configStore.getBox(boxId);
    if (!box) {
      return { processed: 0, skipped: 0, errors: ['目标盒子不存在'], createdPaths: [] };
    }

    const activeDrag = windowManager.getActiveDrag();
    const resolvedSources =
      sourcePaths.length > 0
        ? sourcePaths
        : activeDrag && activeDrag.sourceBoxId !== boxId
        ? activeDrag.rawPaths
        : [];
    if (resolvedSources.length === 0) {
      return { processed: 0, skipped: 0, errors: [], createdPaths: [] };
    }

    const internal = windowManager.getActiveDragForTarget(boxId, resolvedSources);
    if (internal && internal.sourceBoxId === boxId) {
      windowManager.clearActiveDrag();
      return { processed: 0, skipped: resolvedSources.length, errors: [], createdPaths: [] };
    }

    const effectiveAction: DropAction = actionOverride || (internal ? 'move' : box.dropAction);
    const res = await fileService.handleDrop(box, resolvedSources, effectiveAction);
    windowManager.clearActiveDrag();
    windowManager.notifyBoxFilesUpdated(boxId);
    if (internal && internal.sourceBoxId !== boxId) {
      windowManager.notifyBoxFilesUpdated(internal.sourceBoxId);
    }
    return res;
  });

  ipcMain.handle(
    'file:drop-into-folder',
    async (_e, targetFolderPath: string, sourcePaths: string[], actionOverride?: DropAction) => {
      const activeDrag = windowManager.getActiveDrag();
      const resolvedSources =
        sourcePaths.length > 0 ? sourcePaths : activeDrag ? activeDrag.rawPaths : [];
      if (resolvedSources.length === 0) {
        return { processed: 0, skipped: 0, errors: [], createdPaths: [] };
      }
      const effectiveAction: DropAction = actionOverride || 'move';
      const res = await fileService.handleDropIntoFolder(targetFolderPath, resolvedSources, effectiveAction);
      windowManager.clearActiveDrag();
      for (const b of configStore.getConfig().boxes) {
        windowManager.notifyBoxFilesUpdated(b.id);
      }
      return res;
    }
  );

  ipcMain.handle('file:open', async (_e, filePath: string) => {
    return fileService.openItem(filePath);
  });

  ipcMain.handle('file:reveal', (_e, filePath: string) => {
    fileService.revealItem(filePath);
  });

  ipcMain.handle('file:trash', async (_e, paths: string[]) => {
    return fileService.trashItems(paths);
  });

  ipcMain.handle('file:rename', async (_e, oldPath: string, newName: string) => {
    return fileService.renameItem(oldPath, newName);
  });

  ipcMain.handle('file:create-folder', async (_e, boxId: string, name?: string) => {
    const box = configStore.getBox(boxId);
    if (!box) return { ok: false, error: '盒子不存在' };
    const res = await fileService.createFolder(box, name);
    if (res.ok) windowManager.notifyBoxFilesUpdated(boxId);
    return res;
  });

  ipcMain.handle('file:create-text', async (_e, boxId: string, name?: string) => {
    const box = configStore.getBox(boxId);
    if (!box) return { ok: false, error: '盒子不存在' };
    const res = await fileService.createTextFile(box, name);
    if (res.ok) windowManager.notifyBoxFilesUpdated(boxId);
    return res;
  });

  ipcMain.handle('file:move-to-box', async (_e, paths: string[], targetBoxId: string) => {
    const targetBox = configStore.getBox(targetBoxId);
    if (!targetBox) {
      return { processed: 0, skipped: 0, errors: ['目标盒子不存在'], createdPaths: [] };
    }
    const res = await fileService.handleDrop(targetBox, paths, 'move');
    windowManager.notifyBoxFilesUpdated(targetBoxId);
    return res;
  });

  ipcMain.handle('file:cleanup-expired', async (_e, boxId: string) => {
    const box = configStore.getBox(boxId);
    if (!box) return { count: 0, errors: ['盒子不存在'] };
    const res = await fileService.cleanupExpiredItems(box);
    windowManager.notifyBoxFilesUpdated(boxId);
    return res;
  });

  ipcMain.handle('file:archive-expired', async (_e, boxId: string, customArchiveDir?: string) => {
    const box = configStore.getBox(boxId);
    if (!box) return { count: 0, errors: ['盒子不存在'] };
    const cfg = configStore.getConfig();
    const archiveBase = customArchiveDir || box.archivePath || path.join(cfg.dataRoot, '已归档临时文件');
    const res = await fileService.archiveExpiredItems(box, archiveBase);
    windowManager.notifyBoxFilesUpdated(boxId);
    return res;
  });

  ipcMain.on('drag:start', (event, payload: { boxId: string; paths: string[] }) => {
    const validPaths = (payload?.paths || []).filter((p) => fs.existsSync(p));
    if (validPaths.length === 0) return;

    windowManager.setActiveDrag(payload.boxId, validPaths);
    const icon = getCachedDragNativeImage(validPaths[0]);
    if (event.sender.isDestroyed()) return;

    event.sender.startDrag({
      file: validPaths[0],
      files: validPaths,
      icon
    });
  });

  ipcMain.on(
    'drag:cross-move',
    (
      _event,
      payload: { sourceBoxId: string; count: number; label: string; actionOverride?: DropAction }
    ) => {
      windowManager.updateCrossDragHover(
        payload.sourceBoxId,
        payload.count,
        payload.label,
        payload.actionOverride
      );
    }
  );

  ipcMain.on('drag:cross-cancel', () => {
    windowManager.clearCrossDragHover();
  });

  ipcMain.handle(
    'drag:cross-drop',
    async (
      _event,
      payload: { sourceBoxId: string; paths: string[]; actionOverride?: DropAction }
    ) => {
      const targetBoxId = windowManager.findBoxAtCursor(payload.sourceBoxId);
      windowManager.clearCrossDragHover();
      windowManager.hideDragGhost();
      if (!targetBoxId) {
        // 检测是否拖入了已打开的 Windows 资源管理器文件夹窗口
        const physPt = screen.dipToScreenPoint(screen.getCursorScreenPoint());
        const explorerDir = await findExplorerFolderAtScreenPoint(physPt.x, physPt.y);
        if (!explorerDir) {
          return { processed: 0, skipped: 0, errors: [], createdPaths: [] };
        }
        const res = await fileService.handleDropIntoFolder(
          explorerDir,
          payload.paths,
          payload.actionOverride ?? 'move'
        );
        windowManager.notifyBoxFilesUpdated(payload.sourceBoxId);
        return {
          ...res,
          targetBoxTitle: path.basename(explorerDir) || explorerDir
        };
      }
      const targetBox = configStore.getBox(targetBoxId);
      if (!targetBox) {
        return { processed: 0, skipped: 0, errors: ['目标盒子不存在'], createdPaths: [] };
      }
      const res = await fileService.handleDrop(
        targetBox,
        payload.paths,
        payload.actionOverride ?? targetBox.dropAction
      );
      windowManager.notifyBoxFilesUpdated(targetBoxId);
      windowManager.notifyBoxFilesUpdated(payload.sourceBoxId);
      return {
        ...res,
        targetBoxId,
        targetBoxTitle: targetBox.title
      };
    }
  );

  ipcMain.on(
    'drag:ghost-show',
    (_e, payload: { icon: string; label: string; count: number }) => {
      windowManager.showDragGhost(payload.icon, payload.label, payload.count);
    }
  );

  ipcMain.on('drag:ghost-move', () => {
    windowManager.moveDragGhost();
  });

  ipcMain.on('drag:ghost-hide', () => {
    windowManager.hideDragGhost();
  });

  ipcMain.handle('dialog:pick-folder', async (event, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined;
    const nonCDrives = listNonSystemDrives();
    const safeDefault =
      defaultPath && !isSystemDrivePath(defaultPath) && fs.existsSync(defaultPath)
        ? defaultPath
        : nonCDrives[0];

    const result = await dialog.showOpenDialog(win ?? new BrowserWindow({ show: false }), {
      title: '选择自定义文件夹路径（请选择非 C 盘目录）',
      defaultPath: safeDefault,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipcMain.handle('system:list-drives', () => listNonSystemDrives());

  ipcMain.handle('clipboard:copy', (_e, text: string) => {
    clipboard.writeText(text);
  });

  ipcMain.handle('desktop:scan', async () => {
    return fileService.scanDesktopItems();
  });

  ipcMain.handle(
    'desktop:import',
    async (_e, paths: string[], targetBoxId: string, mode: 'shortcut' | 'move') => {
      const box = configStore.getBox(targetBoxId);
      if (!box) return { processed: 0, skipped: 0, errors: ['目标盒子不存在'], createdPaths: [] };
      const res = await fileService.handleDrop(box, paths, mode);
      windowManager.notifyBoxFilesUpdated(targetBoxId);
      return res;
    }
  );

  ipcMain.handle('search:query', async (_e, query: string) => {
    const cfg = configStore.getConfig();
    return fileService.searchAllBoxes(cfg.boxes, query);
  });

  ipcMain.handle('window:open-settings', (_e, tab?: string) => {
    windowManager.openSettingsWindow(tab || 'boxes');
  });

  ipcMain.handle('window:open-search', () => {
    windowManager.toggleSearchWindow();
  });

  ipcMain.handle('window:close-current', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });

  ipcMain.handle('window:minimize-current', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });

  ipcMain.handle('organize:update-config', (_e, patch: Partial<AutoOrganizeConfig>) => {
    const updated = configStore.updateAutoOrganize(patch);
    const onAffected = (boxIds: string[]) => {
      for (const id of boxIds) windowManager.notifyBoxFilesUpdated(id);
    };
    autoOrganizeService.syncDesktopWatcher(() => configStore.getConfig(), onAffected);
    if (patch.watchDesktop === true) {
      void autoOrganizeService.syncDesktopNow(() => configStore.getConfig(), onAffected);
    }
    windowManager.broadcastConfig();
    rebuildTrayMenu();
    return updated;
  });

  ipcMain.handle('organize:preview', (_e, modeOverride?: OrganizeMode) => {
    return autoOrganizeService.previewDesktopOrganize(configStore.getConfig(), modeOverride);
  });

  ipcMain.handle('organize:run', async (_e, items: OrganizeExecItem[]) => {
    const res = await autoOrganizeService.runDesktopOrganize(configStore.getConfig(), items, false);
    const affected = new Set(items.map((i) => i.targetBoxId));
    for (const id of affected) {
      windowManager.notifyBoxFilesUpdated(id);
    }
    return res;
  });

  ipcMain.handle('organize:undo', async () => {
    const res = await autoOrganizeService.undoLastOrganize();
    for (const box of configStore.getConfig().boxes) {
      windowManager.notifyBoxFilesUpdated(box.id);
    }
    return res;
  });

  ipcMain.handle('organize:has-undo', () => {
    return autoOrganizeService.hasUndoManifest();
  });

  ipcMain.handle('box:auto-arrange', (_e, edge: 'right' | 'left' = 'right') => {
    const updated = configStore.autoArrangeBoxes(edge);
    windowManager.applyAllBoxBounds();
    return updated;
  });

  ipcMain.handle('workspace:complete-setup', async (_e, input: WorkspaceSetupInput) => {
    for (const box of configStore.getConfig().boxes) {
      fileService.unwatchBox(box.id);
    }
    const { oldBindings, config } = configStore.applyWorkspaceRoot(
      input.rootFolder,
      input.unifyMoveMode
    );

    let migratedFiles = 0;
    const errors: string[] = [];
    if (input.migrateExisting) {
      for (const binding of oldBindings) {
        const res = await fileService.migrateBoxContents(binding.oldPath, binding.newPath);
        migratedFiles += res.moved;
        errors.push(...res.errors);
      }
    }

    windowManager.syncAllBoxes();
    for (const box of config.boxes) {
      windowManager.notifyBoxFilesUpdated(box.id);
    }
    const onAffected = (boxIds: string[]) => {
      for (const id of boxIds) windowManager.notifyBoxFilesUpdated(id);
    };
    autoOrganizeService.syncDesktopWatcher(() => configStore.getConfig(), onAffected);
    if (config.autoOrganize.watchDesktop) {
      void autoOrganizeService.syncDesktopNow(() => configStore.getConfig(), onAffected);
    }
    windowManager.closeWelcomeWindow();
    rebuildTrayMenu();

    return {
      config: configStore.getConfig(),
      migratedFiles,
      errors
    };
  });

  ipcMain.handle('window:open-welcome', () => {
    windowManager.openWelcomeWindow();
  });

  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('update:check', async (_e, customUrl?: string) => {
    const feedUrl = customUrl ?? configStore.getConfig().appearance.updateFeedUrl ?? '';
    return checkRemoteUpdate(feedUrl);
  });

  ipcMain.handle('update:download', async (_e, downloadUrl: string, version: string) => {
    return downloadAndLaunchUpdate(downloadUrl, version, (progress) => {
      windowManager.sendUpdateProgress(progress);
    });
  });

  ipcMain.handle('preview:open', (_e, paths: string[], index: number) => {
    windowManager.openPreviewWindow(paths, index);
  });

  ipcMain.handle('preview:context', () => windowManager.getPreviewContext());

  ipcMain.handle('preview:render', (_e, filePath: string) => renderPreview(filePath));

  ipcMain.handle('preview:bytes', (_e, filePath: string) => readPreviewBytes(filePath));

  ipcMain.handle('preview:save-thumb', (_e, filePath: string, mtimeMs: number, dataUrl: string) => {
    saveDiskThumbDataUrl(filePath, mtimeMs, dataUrl);
  });
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const cfg = configStore.getConfig();
  const anyVisible = cfg.boxes.some((b) => b.visible);

  const menu = Menu.buildFromTemplate([
    {
      label: '置于顶层',
      click: () => windowManager.bringAllToFront()
    },
    {
      label: '贴合桌面',
      click: () => windowManager.sendAllToBottom()
    },
    {
      label: anyVisible ? '隐藏全部' : '显示全部',
      click: () => {
        configStore.setAllVisible(!anyVisible);
        windowManager.syncAllBoxes();
        rebuildTrayMenu();
      }
    },
    { type: 'separator' },
    {
      label: '智能整理...',
      click: () => windowManager.openSettingsWindow('organize')
    },
    {
      label: '自动整理新增文件',
      type: 'checkbox',
      checked: cfg.autoOrganize.watchDesktop,
      click: () => {
        configStore.updateAutoOrganize({ watchDesktop: !cfg.autoOrganize.watchDesktop });
        autoOrganizeService.syncDesktopWatcher(
          () => configStore.getConfig(),
          (boxIds) => {
            for (const id of boxIds) windowManager.notifyBoxFilesUpdated(id);
          }
        );
        windowManager.broadcastConfig();
        rebuildTrayMenu();
      }
    },
    {
      label: '整齐排列',
      click: () => {
        configStore.autoArrangeBoxes('right');
        windowManager.applyAllBoxBounds();
      }
    },
    {
      label: '快速搜索',
      click: () => windowManager.toggleSearchWindow()
    },
    { type: 'separator' },
    {
      label: '存储目录...',
      click: () => windowManager.openWelcomeWindow()
    },
    {
      label: '偏好设置...',
      click: () => windowManager.openSettingsWindow('boxes')
    },
    {
      label: '锁定布局',
      type: 'checkbox',
      checked: cfg.appearance.lockLayout,
      click: () => {
        configStore.updateAppearance({ lockLayout: !cfg.appearance.lockLayout });
        windowManager.syncAllBoxes();
        rebuildTrayMenu();
      }
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: cfg.appearance.launchAtLogin,
      click: () => {
        const next = !cfg.appearance.launchAtLogin;
        configStore.updateAppearance({ launchAtLogin: next });
        syncLaunchAtLogin(next);
        windowManager.broadcastConfig();
        rebuildTrayMenu();
      }
    },
    {
      label: '系统文件夹 PSD/AI 缩略图',
      type: 'checkbox',
      checked: cfg.appearance.explorerThumbnails,
      click: () => {
        const next = !cfg.appearance.explorerThumbnails;
        configStore.updateAppearance({ explorerThumbnails: next });
        void setExplorerThumbnailsEnabled(next);
        windowManager.broadcastConfig();
        rebuildTrayMenu();
      }
    },
    { type: 'separator' },
    {
      label: '退出 LiquidDesk',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
}

function setupTray(): void {
  tray = new Tray(ensureTrayIconFile());
  tray.setToolTip('LiquidDesk · 液态玻璃桌面分类管理器');
  tray.on('click', () => {
    windowManager.toggleBringAllFrontOrBottom();
  });
  tray.on('right-click', () => {
    rebuildTrayMenu();
  });
  rebuildTrayMenu();
}

async function tryPreviewActiveExplorerSelection(): Promise<boolean> {
  const previewWin = windowManager.getPreviewWindow();
  if (previewWin && previewWin.isFocused()) {
    previewWin.close();
    return true;
  }

  const sel = await getActiveExplorerSelection();
  if (!sel) return false;
  const ext = path.extname(sel.selectedPath).toLowerCase();
  if (!PREVIEWABLE_EXTENSIONS.includes(ext)) return false;

  let list: string[] = [sel.selectedPath];
  if (sel.folderPath && fs.existsSync(sel.folderPath)) {
    try {
      const entries = await fs.promises.readdir(sel.folderPath, { withFileTypes: true });
      const siblings = entries
        .filter((e) => e.isFile() && PREVIEWABLE_EXTENSIONS.includes(path.extname(e.name).toLowerCase()))
        .map((e) => path.join(sel.folderPath, e.name));
      if (siblings.length > 0) {
        list = siblings;
      }
    } catch {
      // ignore
    }
  }
  const idx = list.findIndex((p) => p.toLowerCase() === sel.selectedPath.toLowerCase());
  windowManager.openPreviewWindow(list, idx >= 0 ? idx : 0);
  return true;
}

function registerShortcuts(): void {
  globalShortcut.register('Alt+Shift+D', () => {
    windowManager.toggleBringAllFrontOrBottom();
  });

  // 在任意资源管理器文件夹中选中文件后按 Alt+Space（或 Alt+Q）全局打开液态玻璃快速预览；非资源管理器时打开快搜
  const searchOk = globalShortcut.register('Alt+Space', () => {
    void tryPreviewActiveExplorerSelection().then((handled) => {
      if (!handled) {
        windowManager.toggleSearchWindow();
      }
    });
  });
  if (!searchOk) {
    globalShortcut.register('Alt+Shift+F', () => {
      windowManager.toggleSearchWindow();
    });
  }

  globalShortcut.register('Alt+Q', () => {
    void tryPreviewActiveExplorerSelection();
  });
}

async function runSmokeTest(): Promise<void> {
  const consoleErrors: string[] = [];
  const firstWin = windowManager.getFirstBoxWindow();
  if (!firstWin) {
    console.log(JSON.stringify({ ok: false, reason: 'no_box_window' }));
    app.exit(1);
    return;
  }

  firstWin.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });

  await new Promise<void>((resolve) => {
    if (!firstWin.webContents.isLoading()) {
      resolve();
      return;
    }
    firstWin.webContents.once('did-finish-load', () => resolve());
  });

  // 给 React 渲染与图标拉取留足时间
  await new Promise((r) => setTimeout(r, 1200));

  const cfg = configStore.getConfig();
  const sampleBox = cfg.boxes[0];
  let iconExtracted = false;
  const createdTempSamples: string[] = [];
  if (sampleBox) {
    const f1 = await fileService.createTextFile(sampleBox, '项目设计方案.txt');
    const f2 = await fileService.createTextFile(sampleBox, '会议纪要.txt');
    const d1 = await fileService.createFolder(sampleBox, '设计素材');
    for (const p of [f1.path, f2.path, d1.path]) {
      if (p) createdTempSamples.push(p);
    }
    if (f1.ok) {
      const listing = await fileService.listBoxFiles(sampleBox);
      iconExtracted = listing.items.some((i) => i.iconDataUrl.startsWith('data:image/png'));
      windowManager.notifyBoxFilesUpdated(sampleBox.id);
      await new Promise((r) => setTimeout(r, 450));
    }
  }

  const capturePath = process.env.SMOKE_CAPTURE_PATH;
  let captureSaved = false;
  if (capturePath) {
    try {
      fs.mkdirSync(path.dirname(capturePath), { recursive: true });
      const image = await firstWin.webContents.capturePage();
      fs.writeFileSync(capturePath, image.toPNG());
      captureSaved = fs.existsSync(capturePath);
    } catch {
      captureSaved = false;
    }
  }

  const previewFile = process.env.SMOKE_PREVIEW_FILE;
  const previewOut = process.env.SMOKE_PREVIEW_OUT;
  let previewSaved = false;
  if (previewFile && previewOut) {
    windowManager.openPreviewWindow([previewFile], 0);
    const pWin = windowManager.getPreviewWindow();
    if (pWin) {
      await new Promise<void>((resolve) => {
        if (!pWin.webContents.isLoading()) {
          resolve();
          return;
        }
        pWin.webContents.once('did-finish-load', () => resolve());
      });
      await new Promise((r) => setTimeout(r, 6000));
      try {
        fs.mkdirSync(path.dirname(previewOut), { recursive: true });
        const img = await pWin.webContents.capturePage();
        fs.writeFileSync(previewOut, img.toPNG());
        previewSaved = fs.existsSync(previewOut);
      } catch {
        previewSaved = false;
      }
      pWin.destroy();
    }
  }

  const tempPath = process.env.SMOKE_TEMP_PATH;
  let tempSaved = false;
  if (tempPath) {
    const tWin = windowManager.getBoxWindow('box-temp');
    if (tWin) {
      await new Promise<void>((resolve) => {
        if (!tWin.webContents.isLoading()) {
          resolve();
          return;
        }
        tWin.webContents.once('did-finish-load', () => resolve());
      });
      await new Promise((r) => setTimeout(r, 700));
      try {
        fs.mkdirSync(path.dirname(tempPath), { recursive: true });
        const img = await tWin.webContents.capturePage();
        fs.writeFileSync(tempPath, img.toPNG());
        tempSaved = fs.existsSync(tempPath);
      } catch {
        tempSaved = false;
      }
    }
  }

  for (const p of createdTempSamples) {
    if (fs.existsSync(p)) {
      fs.rmSync(p, { recursive: true, force: true });
    }
  }

  const welcomePath = process.env.SMOKE_WELCOME_PATH;
  let welcomeSaved = false;
  if (welcomePath) {
    windowManager.openWelcomeWindow();
    const wWin = windowManager.getWelcomeWindow();
    if (wWin) {
      await new Promise<void>((resolve) => {
        if (!wWin.webContents.isLoading()) {
          resolve();
          return;
        }
        wWin.webContents.once('did-finish-load', () => resolve());
      });
      await new Promise((r) => setTimeout(r, 700));
      try {
        fs.mkdirSync(path.dirname(welcomePath), { recursive: true });
        const img = await wWin.webContents.capturePage();
        fs.writeFileSync(welcomePath, img.toPNG());
        welcomeSaved = fs.existsSync(welcomePath);
      } catch {
        welcomeSaved = false;
      }
    }
  }

  const report = {
    ok: true,
    rendererLoaded: true,
    boxCount: windowManager.getBoxCount(),
    iconExtracted,
    captureSaved,
    tempSaved,
    previewSaved,
    welcomeSaved,
    consoleErrors
  };
  console.log(JSON.stringify(report));
  fileService.closeAllWatchers();
  windowManager.closeAll();
  app.exit(consoleErrors.length === 0 ? 0 : 1);
}

app.on('second-instance', (_event, argv) => {
  // 开机自启动参数触发的重复拉起静默忽略；手动重复点击图标仅将盒子置于前层，不强弹偏好设置
  if (argv.includes('--autostart')) return;
  windowManager?.bringAllToFront();
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  autoOrganizeService?.stopWatcher();
  fileService?.closeAllWatchers();
});

void app.whenReady().then(() => {
  configStore = new ConfigStore();
  fileService = new FileService();
  autoOrganizeService = new AutoOrganizeService(fileService);
  windowManager = new WindowManager(configStore, fileService);

  registerIpcHandlers();

  if (isSmokeTest) {
    windowManager.syncAllBoxes();
    void runSmokeTest();
    return;
  }

  const initialCfg = configStore.getConfig();
  if (!initialCfg.setupCompleted) {
    windowManager.openWelcomeWindow();
  } else {
    windowManager.syncAllBoxes();
  }

  autoOrganizeService.syncDesktopWatcher(
    () => configStore.getConfig(),
    (boxIds) => {
      for (const id of boxIds) windowManager.notifyBoxFilesUpdated(id);
    }
  );
  setupTray();
  registerShortcuts();
  syncLaunchAtLogin(initialCfg.appearance.launchAtLogin);
  void syncExplorerThumbnailsOnStartup(initialCfg.appearance.explorerThumbnails);
});
