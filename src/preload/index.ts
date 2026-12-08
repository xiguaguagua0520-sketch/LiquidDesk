import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppConfig,
  AppearanceConfig,
  AutoOrganizeConfig,
  BoxConfig,
  BoxRuntimeState,
  CreateBoxInput,
  DeskApi,
  DropAction,
  OrganizeExecItem,
  OrganizeMode,
  WorkspaceSetupInput
} from '../shared/types';

const api: DeskApi = {
  getConfig: () => ipcRenderer.invoke('config:get'),
  updateAppearance: (patch: Partial<AppearanceConfig>) =>
    ipcRenderer.invoke('config:update-appearance', patch),
  setRoots: (roots) => ipcRenderer.invoke('config:set-roots', roots),
  createBox: (input: CreateBoxInput) => ipcRenderer.invoke('box:create', input),
  updateBox: (boxId: string, patch: Partial<BoxConfig>) =>
    ipcRenderer.invoke('box:update', boxId, patch),
  deleteBox: (boxId: string) => ipcRenderer.invoke('box:delete', boxId),
  toggleBoxCollapse: (boxId: string) => ipcRenderer.invoke('box:toggle-collapse', boxId),
  setBoxHoverExpand: (boxId: string, expanded: boolean) =>
    ipcRenderer.invoke('box:hover-expand', boxId, expanded),
  toggleBoxPin: (boxId: string) => ipcRenderer.invoke('box:toggle-pin', boxId),
  showAllBoxes: () => ipcRenderer.invoke('box:show-all'),
  hideAllBoxes: () => ipcRenderer.invoke('box:hide-all'),
  bringAllToFront: () => ipcRenderer.invoke('box:bring-all-front'),
  sendAllToBottom: () => ipcRenderer.invoke('box:send-all-bottom'),

  listBoxFiles: (boxId: string) => ipcRenderer.invoke('file:list', boxId),
  handleDrop: (boxId: string, sourcePaths: string[], actionOverride?: DropAction) =>
    ipcRenderer.invoke('file:drop', boxId, sourcePaths, actionOverride),
  dropIntoFolder: (targetFolderPath: string, sourcePaths: string[], actionOverride?: DropAction) =>
    ipcRenderer.invoke('file:drop-into-folder', targetFolderPath, sourcePaths, actionOverride),
  openItem: (filePath: string) => ipcRenderer.invoke('file:open', filePath),
  revealItem: (filePath: string) => ipcRenderer.invoke('file:reveal', filePath),
  trashItems: (paths: string[]) => ipcRenderer.invoke('file:trash', paths),
  renameItem: (oldPath: string, newName: string) =>
    ipcRenderer.invoke('file:rename', oldPath, newName),
  createFolder: (boxId: string, name?: string) =>
    ipcRenderer.invoke('file:create-folder', boxId, name),
  createTextFile: (boxId: string, name?: string) =>
    ipcRenderer.invoke('file:create-text', boxId, name),
  moveItemsToBox: (paths: string[], targetBoxId: string) =>
    ipcRenderer.invoke('file:move-to-box', paths, targetBoxId),
  cleanupExpiredItems: (boxId: string) => ipcRenderer.invoke('file:cleanup-expired', boxId),
  archiveExpiredItems: (boxId: string, customArchiveDir?: string) =>
    ipcRenderer.invoke('file:archive-expired', boxId, customArchiveDir),

  openPreview: (paths: string[], index: number) => ipcRenderer.invoke('preview:open', paths, index),
  getPreviewContext: () => ipcRenderer.invoke('preview:context'),
  renderPreview: (filePath: string) => ipcRenderer.invoke('preview:render', filePath),
  readPreviewBytes: (filePath: string) => ipcRenderer.invoke('preview:bytes', filePath),
  savePreviewThumb: (filePath: string, mtimeMs: number, dataUrl: string) =>
    ipcRenderer.invoke('preview:save-thumb', filePath, mtimeMs, dataUrl),
  onPreviewContext: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, ctx: { paths: string[]; index: number }) => cb(ctx);
    ipcRenderer.on('preview:context-updated', handler);
    return () => ipcRenderer.removeListener('preview:context-updated', handler);
  },

  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  getPathsForFiles: (files: FileList | File[]) => {
    const out: string[] = [];
    const len = files ? files.length : 0;
    for (let i = 0; i < len; i += 1) {
      const file = files[i];
      if (!file) continue;
      try {
        const resolved = webUtils.getPathForFile(file);
        if (resolved) out.push(resolved);
      } catch {
        // 忽略非本地文件对象
      }
    }
    return out;
  },
  startNativeDrag: (boxId: string, paths: string[]) => {
    ipcRenderer.send('drag:start', { boxId, paths });
  },
  updateCrossBoxDrag: (
    sourceBoxId: string,
    count: number,
    label: string,
    actionOverride?: DropAction
  ) => {
    ipcRenderer.send('drag:cross-move', { sourceBoxId, count, label, actionOverride });
  },
  cancelCrossBoxDrag: () => {
    ipcRenderer.send('drag:cross-cancel');
  },
  finishCrossBoxDrag: (sourceBoxId: string, paths: string[], actionOverride?: DropAction) =>
    ipcRenderer.invoke('drag:cross-drop', { sourceBoxId, paths, actionOverride }),
  startDragGhost: (icon: string, label: string, count: number) => {
    ipcRenderer.send('drag:ghost-show', { icon, label, count });
  },
  moveDragGhost: () => {
    ipcRenderer.send('drag:ghost-move');
  },
  hideDragGhost: () => {
    ipcRenderer.send('drag:ghost-hide');
  },
  pickFolder: (defaultPath?: string) => ipcRenderer.invoke('dialog:pick-folder', defaultPath),
  copyText: (text: string) => ipcRenderer.invoke('clipboard:copy', text),

  scanDesktopItems: () => ipcRenderer.invoke('desktop:scan'),
  importDesktopItems: (paths: string[], targetBoxId: string, mode: 'shortcut' | 'move') =>
    ipcRenderer.invoke('desktop:import', paths, targetBoxId, mode),
  searchAllBoxes: (query: string) => ipcRenderer.invoke('search:query', query),
  openSettings: (tab?: string) => ipcRenderer.invoke('window:open-settings', tab),
  closeCurrentWindow: () => ipcRenderer.invoke('window:close-current'),
  minimizeCurrentWindow: () => ipcRenderer.invoke('window:minimize-current'),
  openSearchWindow: () => ipcRenderer.invoke('window:open-search'),

  updateAutoOrganize: (patch: Partial<AutoOrganizeConfig>) =>
    ipcRenderer.invoke('organize:update-config', patch),
  previewDesktopOrganize: (modeOverride?: OrganizeMode) =>
    ipcRenderer.invoke('organize:preview', modeOverride),
  runDesktopOrganize: (items: OrganizeExecItem[]) => ipcRenderer.invoke('organize:run', items),
  undoLastOrganize: () => ipcRenderer.invoke('organize:undo'),
  hasUndoOrganize: () => ipcRenderer.invoke('organize:has-undo'),
  autoArrangeBoxes: (edge?: 'right' | 'left') => ipcRenderer.invoke('box:auto-arrange', edge),

  listNonSystemDrives: () => ipcRenderer.invoke('system:list-drives'),
  completeWorkspaceSetup: (input: WorkspaceSetupInput) =>
    ipcRenderer.invoke('workspace:complete-setup', input),
  openWelcomeSetup: () => ipcRenderer.invoke('window:open-welcome'),

  getAppVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: (customUrl?: string) => ipcRenderer.invoke('update:check', customUrl),
  downloadAndInstallUpdate: (downloadUrl: string, version: string) =>
    ipcRenderer.invoke('update:download', downloadUrl, version),
  onUpdateProgress: (cb: (progress: import('../shared/types').UpdateDownloadProgress) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      progress: import('../shared/types').UpdateDownloadProgress
    ) => cb(progress);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },

  onConfigUpdated: (cb: (config: AppConfig) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, cfg: AppConfig) => cb(cfg);
    ipcRenderer.on('config:updated', handler);
    return () => ipcRenderer.removeListener('config:updated', handler);
  },
  onFilesUpdated: (cb: (payload: { boxId: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: { boxId: string }) => cb(payload);
    ipcRenderer.on('box:files-updated', handler);
    return () => ipcRenderer.removeListener('box:files-updated', handler);
  },
  onBoxStateChanged: (cb: (state: BoxRuntimeState) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: BoxRuntimeState) => cb(state);
    ipcRenderer.on('box:state-changed', handler);
    return () => ipcRenderer.removeListener('box:state-changed', handler);
  },
  onSettingsTab: (cb: (tab: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, tab: string) => cb(tab);
    ipcRenderer.on('settings:tab', handler);
    return () => ipcRenderer.removeListener('settings:tab', handler);
  },
  onCrossDragHover: (cb: (payload: import('../shared/types').CrossDragHoverPayload) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      payload: import('../shared/types').CrossDragHoverPayload
    ) => cb(payload);
    ipcRenderer.on('drag:cross-hover', handler);
    return () => ipcRenderer.removeListener('drag:cross-hover', handler);
  },
  onDragGhostUpdate: (cb: (payload: import('../shared/types').DragGhostPayload | null) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      payload: import('../shared/types').DragGhostPayload | null
    ) => cb(payload);
    ipcRenderer.on('drag:ghost-data', handler);
    return () => ipcRenderer.removeListener('drag:ghost-data', handler);
  }
};

contextBridge.exposeInMainWorld('deskApi', api);
