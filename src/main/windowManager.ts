import { BrowserWindow, app, screen } from 'electron';
import path from 'node:path';
import type {
  AppearanceConfig,
  BackdropMaterial,
  BoxConfig,
  CrossDragHoverPayload,
  DropAction,
  PreviewContext
} from '../shared/types';
import { ConfigStore } from './configStore';
import { applyLiquidWindowFrame, sendWindowToBottom } from './desktopPin';
import { FileService } from './fileService';
import { getAppIconPath } from './iconCache';

const COLLAPSED_HEIGHT = 42;
const GRID_STEP = 16;

interface InternalDragSession {
  sourceBoxId: string;
  paths: string[];
  rawPaths: string[];
  startedAt: number;
}

export class WindowManager {
  private boxWindows = new Map<string, BrowserWindow>();
  private settingsWindow: BrowserWindow | null = null;
  private searchWindow: BrowserWindow | null = null;
  private welcomeWindow: BrowserWindow | null = null;
  private previewWindow: BrowserWindow | null = null;
  private dragGhostWindow: BrowserWindow | null = null;
  private previewContext: PreviewContext = { paths: [], index: 0 };
  private hoverExpandedBoxes = new Set<string>();
  private boundsSaveTimers = new Map<string, NodeJS.Timeout>();
  private suppressBoundsEvent = new Set<string>();
  private lastBackdrop: BackdropMaterial;
  private activeDrag: InternalDragSession | null = null;
  private crossHoverBoxId: string | null = null;
  private allTemporarilyInFront = false;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly fileService: FileService
  ) {
    this.lastBackdrop = configStore.getConfig().appearance.backdrop;
  }

  private getPreloadPath(): string {
    return path.join(__dirname, '..', 'preload', 'index.js');
  }

  private loadRoute(win: BrowserWindow, hashRoute: string): void {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      void win.loadURL(`${devUrl}/#${hashRoute}`);
    } else {
      const indexPath = path.join(app.getAppPath(), 'dist', 'index.html');
      void win.loadFile(indexPath, { hash: hashRoute });
    }
  }

  private buildGlassOptions(backdrop: BackdropMaterial): Electron.BrowserWindowConstructorOptions {
    const base: Electron.BrowserWindowConstructorOptions = {
      frame: false,
      icon: getAppIconPath(),
      backgroundColor: '#00000000',
      hasShadow: false,
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    };

    if (backdrop === 'none') {
      return {
        ...base,
        transparent: true
      };
    }

    return {
      ...base,
      transparent: false,
      backgroundMaterial: backdrop
    };
  }

  syncAllBoxes(): void {
    const cfg = this.configStore.getConfig();
    const backdropChanged = cfg.appearance.backdrop !== this.lastBackdrop;
    this.lastBackdrop = cfg.appearance.backdrop;

    if (backdropChanged) {
      for (const boxId of Array.from(this.boxWindows.keys())) {
        this.closeBoxWindow(boxId);
      }
    }

    const activeIds = new Set<string>();
    for (const box of cfg.boxes) {
      if (box.visible) {
        activeIds.add(box.id);
        this.ensureBoxWindow(box, cfg.appearance);
        this.fileService.watchBox(box, (changedBoxId) => {
          this.notifyBoxFilesUpdated(changedBoxId);
        });
      } else {
        this.closeBoxWindow(box.id);
        this.fileService.unwatchBox(box.id);
      }
    }

    for (const existingId of Array.from(this.boxWindows.keys())) {
      if (!activeIds.has(existingId)) {
        this.closeBoxWindow(existingId);
        this.fileService.unwatchBox(existingId);
      }
    }

    this.broadcastConfig();
  }

  private ensureBoxWindow(box: BoxConfig, appearance: AppearanceConfig): BrowserWindow {
    const existing = this.boxWindows.get(box.id);
    if (existing && !existing.isDestroyed()) {
      existing.setResizable(!appearance.lockLayout && !box.collapsed);
      existing.setMovable(!appearance.lockLayout);
      this.applyBoxZOrder(box, existing);
      return existing;
    }

    const effectiveHeight = box.collapsed ? COLLAPSED_HEIGHT : box.height;
    const win = new BrowserWindow({
      ...this.buildGlassOptions(appearance.backdrop),
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(effectiveHeight),
      minWidth: 240,
      minHeight: box.collapsed ? COLLAPSED_HEIGHT : 180,
      skipTaskbar: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      movable: !appearance.lockLayout,
      resizable: !appearance.lockLayout && !box.collapsed,
      show: false,
      title: `LiquidDesk - ${box.title}`
    });

    this.boxWindows.set(box.id, win);

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      applyLiquidWindowFrame(win, appearance.backdrop === 'none');
      win.show();
      const latest = this.configStore.getBox(box.id) || box;
      if (latest.pinnedOnTop) {
        win.setAlwaysOnTop(true, 'floating');
      } else {
        win.moveTop();
      }
    });

    const persistBounds = () => {
      if (win.isDestroyed() || this.suppressBoundsEvent.has(box.id)) return;
      const latest = this.configStore.getBox(box.id);
      if (!latest) return;

      const timer = this.boundsSaveTimers.get(box.id);
      if (timer) clearTimeout(timer);

      this.boundsSaveTimers.set(
        box.id,
        setTimeout(() => {
          if (win.isDestroyed()) return;
          const currentCfg = this.configStore.getConfig();
          const currentBox = currentCfg.boxes.find((b) => b.id === box.id);
          if (!currentBox) return;

          const bounds = win.getBounds();
          let nextX = bounds.x;
          let nextY = bounds.y;
          if (currentCfg.appearance.snapToGrid) {
            nextX = Math.round(nextX / GRID_STEP) * GRID_STEP;
            nextY = Math.round(nextY / GRID_STEP) * GRID_STEP;
            if (nextX !== bounds.x || nextY !== bounds.y) {
              this.suppressBoundsEvent.add(box.id);
              win.setPosition(nextX, nextY);
              setTimeout(() => this.suppressBoundsEvent.delete(box.id), 80);
            }
          }

          const isHoverExpanded = this.hoverExpandedBoxes.has(box.id);
          const patch: Partial<BoxConfig> = {
            x: nextX,
            y: nextY,
            width: bounds.width
          };
          if (!currentBox.collapsed && !isHoverExpanded) {
            patch.height = Math.max(180, bounds.height);
          }
          this.configStore.updateBox(box.id, patch);
        }, 220)
      );
    };

    win.on('moved', persistBounds);
    win.on('resized', persistBounds);

    win.on('closed', () => {
      this.boxWindows.delete(box.id);
      const timer = this.boundsSaveTimers.get(box.id);
      if (timer) clearTimeout(timer);
      this.boundsSaveTimers.delete(box.id);
    });

    this.loadRoute(win, `/box/${box.id}`);
    return win;
  }

  private applyBoxZOrder(box: BoxConfig, win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    if (box.pinnedOnTop) {
      win.setAlwaysOnTop(true, 'floating');
    } else if (this.allTemporarilyInFront) {
      win.setAlwaysOnTop(false);
      win.moveTop();
    } else {
      win.setAlwaysOnTop(false);
      sendWindowToBottom(win);
    }
  }

  closeBoxWindow(boxId: string): void {
    const win = this.boxWindows.get(boxId);
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    this.boxWindows.delete(boxId);
  }

  applyAllBoxBounds(): void {
    const cfg = this.configStore.getConfig();
    for (const box of cfg.boxes) {
      const win = this.boxWindows.get(box.id);
      if (!win || win.isDestroyed()) continue;
      this.suppressBoundsEvent.add(box.id);
      const targetHeight = box.collapsed ? COLLAPSED_HEIGHT : box.height;
      win.setBounds({
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(targetHeight)
      });
      setTimeout(() => this.suppressBoundsEvent.delete(box.id), 120);
    }
    this.broadcastConfig();
  }

  toggleCollapse(boxId: string): boolean {
    const box = this.configStore.getBox(boxId);
    if (!box) return false;
    const nextCollapsed = !box.collapsed;
    this.hoverExpandedBoxes.delete(boxId);

    const updated = this.configStore.updateBox(boxId, { collapsed: nextCollapsed });
    const win = this.boxWindows.get(boxId);
    if (win && !win.isDestroyed() && updated) {
      const lock = this.configStore.getConfig().appearance.lockLayout;
      if (nextCollapsed) {
        win.setResizable(false);
      }
      this.applyBoxHeight(win, updated, nextCollapsed ? COLLAPSED_HEIGHT : updated.height);
      if (!nextCollapsed) {
        win.setResizable(!lock);
      }
    }
    this.broadcastConfig();
    return nextCollapsed;
  }

  setHoverExpand(boxId: string, expanded: boolean): void {
    const cfg = this.configStore.getConfig();
    if (!cfg.appearance.autoExpandOnHover) return;
    const box = cfg.boxes.find((b) => b.id === boxId);
    if (!box || !box.collapsed) return;

    const win = this.boxWindows.get(boxId);
    if (!win || win.isDestroyed()) return;

    if (expanded) {
      this.hoverExpandedBoxes.add(boxId);
      this.applyBoxHeight(win, box, box.height);
      win.moveTop();
    } else {
      this.hoverExpandedBoxes.delete(boxId);
      this.applyBoxHeight(win, box, COLLAPSED_HEIGHT);
      this.applyBoxZOrder(box, win);
    }

    if (!win.isDestroyed()) {
      win.webContents.send('box:state-changed', {
        boxId,
        isHoverExpanded: expanded,
        isPinnedOnTop: box.pinnedOnTop
      });
    }
  }

  private applyBoxHeight(win: BrowserWindow, box: BoxConfig, targetHeight: number): void {
    this.suppressBoundsEvent.add(box.id);
    win.setMinimumSize(240, targetHeight < 100 ? COLLAPSED_HEIGHT : 180);
    const bounds = win.getBounds();
    win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: Math.round(targetHeight)
    });
    setTimeout(() => this.suppressBoundsEvent.delete(box.id), 120);
  }

  togglePin(boxId: string): boolean {
    const box = this.configStore.getBox(boxId);
    if (!box) return false;
    const nextPin = !box.pinnedOnTop;
    const updated = this.configStore.updateBox(boxId, { pinnedOnTop: nextPin });
    const win = this.boxWindows.get(boxId);
    if (win && !win.isDestroyed() && updated) {
      this.applyBoxZOrder(updated, win);
    }
    this.broadcastConfig();
    return nextPin;
  }

  bringAllToFront(): void {
    this.allTemporarilyInFront = true;
    for (const [boxId, win] of this.boxWindows.entries()) {
      if (!win.isDestroyed()) {
        const box = this.configStore.getBox(boxId);
        if (box && !box.visible) continue;
        win.showInactive();
        win.moveTop();
      }
    }
  }

  sendAllToBottom(): void {
    this.allTemporarilyInFront = false;
    for (const [boxId, win] of this.boxWindows.entries()) {
      if (!win.isDestroyed()) {
        const box = this.configStore.getBox(boxId);
        if (box) {
          this.applyBoxZOrder(box, win);
        }
      }
    }
  }

  toggleBringAllFrontOrBottom(): void {
    if (this.allTemporarilyInFront) {
      this.sendAllToBottom();
    } else {
      this.bringAllToFront();
    }
  }

  openSettingsWindow(tab = 'boxes'): void {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.show();
      this.settingsWindow.focus();
      this.settingsWindow.webContents.send('settings:tab', tab);
      return;
    }

    const win = new BrowserWindow({
      frame: false,
      transparent: false,
      backgroundColor: '#f5f7fa',
      hasShadow: true,
      icon: getAppIconPath(),
      width: 920,
      height: 640,
      minWidth: 760,
      minHeight: 520,
      center: true,
      show: false,
      title: 'LiquidDesk 设置与路径管理',
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    this.settingsWindow = win;
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      applyLiquidWindowFrame(win);
      win.show();
      win.webContents.send('settings:tab', tab);
    });
    win.on('closed', () => {
      this.settingsWindow = null;
    });

    this.loadRoute(win, '/settings');
  }

  sendUpdateProgress(progress: { percent: number; receivedBytes: number; totalBytes: number }): void {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.webContents.send('update:progress', progress);
    }
  }

  toggleSearchWindow(): void {
    if (this.searchWindow && !this.searchWindow.isDestroyed()) {
      if (this.searchWindow.isVisible()) {
        this.searchWindow.hide();
      } else {
        this.searchWindow.center();
        this.searchWindow.show();
        this.searchWindow.focus();
      }
      return;
    }

    const backdrop = this.configStore.getConfig().appearance.backdrop;
    const win = new BrowserWindow({
      ...this.buildGlassOptions(backdrop),
      width: 640,
      height: 440,
      center: true,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      title: 'LiquidDesk 全局快搜'
    });

    this.searchWindow = win;
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      applyLiquidWindowFrame(win, backdrop === 'none');
      win.show();
      win.focus();
    });
    win.on('blur', () => {
      if (!win.isDestroyed()) {
        win.hide();
      }
    });
    win.on('closed', () => {
      this.searchWindow = null;
    });

    this.loadRoute(win, '/search');
  }

  openWelcomeWindow(): void {
    if (this.welcomeWindow && !this.welcomeWindow.isDestroyed()) {
      this.welcomeWindow.show();
      this.welcomeWindow.focus();
      return;
    }

    const backdrop = this.configStore.getConfig().appearance.backdrop;
    const win = new BrowserWindow({
      ...this.buildGlassOptions(backdrop),
      width: 520,
      height: 452,
      minWidth: 480,
      minHeight: 430,
      center: true,
      resizable: false,
      show: false,
      title: 'LiquidDesk'
    });

    this.welcomeWindow = win;
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      applyLiquidWindowFrame(win);
      win.show();
      win.focus();
    });
    win.on('closed', () => {
      this.welcomeWindow = null;
      if (this.boxWindows.size === 0) {
        this.syncAllBoxes();
      }
    });

    this.loadRoute(win, '/welcome');
  }

  getPreviewContext(): PreviewContext {
    return this.previewContext;
  }

  openPreviewWindow(paths: string[], index: number): void {
    if (paths.length === 0) return;
    this.previewContext = {
      paths,
      index: Math.max(0, Math.min(index, paths.length - 1))
    };

    if (this.previewWindow && !this.previewWindow.isDestroyed()) {
      this.previewWindow.webContents.send('preview:context-updated', this.previewContext);
      this.previewWindow.show();
      this.previewWindow.focus();
      return;
    }

    const backdrop = this.configStore.getConfig().appearance.backdrop;
    const win = new BrowserWindow({
      ...this.buildGlassOptions(backdrop),
      width: 1040,
      height: 760,
      minWidth: 560,
      minHeight: 420,
      center: true,
      resizable: true,
      show: false,
      title: 'LiquidDesk \u9884\u89c8'
    });

    this.previewWindow = win;
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      applyLiquidWindowFrame(win);
      win.show();
      win.focus();
    });
    win.on('closed', () => {
      this.previewWindow = null;
    });

    this.loadRoute(win, '/preview');
  }

  closeWelcomeWindow(): void {
    if (this.welcomeWindow && !this.welcomeWindow.isDestroyed()) {
      this.welcomeWindow.close();
    }
  }

  notifyBoxFilesUpdated(boxId: string): void {
    const win = this.boxWindows.get(boxId);
    if (win && !win.isDestroyed()) {
      win.webContents.send('box:files-updated', { boxId });
    }
  }

  broadcastConfig(): void {
    const cfg = this.configStore.getConfig();
    for (const win of this.boxWindows.values()) {
      if (!win.isDestroyed()) {
        win.webContents.send('config:updated', cfg);
      }
    }
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.webContents.send('config:updated', cfg);
    }
    if (this.searchWindow && !this.searchWindow.isDestroyed()) {
      this.searchWindow.webContents.send('config:updated', cfg);
    }
    if (this.welcomeWindow && !this.welcomeWindow.isDestroyed()) {
      this.welcomeWindow.webContents.send('config:updated', cfg);
    }
  }

  setActiveDrag(sourceBoxId: string, paths: string[]): void {
    this.activeDrag = {
      sourceBoxId,
      paths: paths.map((p) => path.resolve(p).toLowerCase()),
      rawPaths: paths.map((p) => path.resolve(p)),
      startedAt: Date.now()
    };
  }

  getActiveDrag(): InternalDragSession | null {
    if (!this.activeDrag) return null;
    if (Date.now() - this.activeDrag.startedAt > 30000) {
      this.activeDrag = null;
      return null;
    }
    return this.activeDrag;
  }

  getActiveDragForTarget(targetBoxId: string, droppedPaths: string[]): InternalDragSession | null {
    if (!this.activeDrag) return null;
    if (Date.now() - this.activeDrag.startedAt > 30000) {
      this.activeDrag = null;
      return null;
    }
    const normalized = droppedPaths.map((p) => path.resolve(p).toLowerCase());
    const matches = normalized.some((p) => this.activeDrag?.paths.includes(p));
    if (!matches) return null;

    if (this.activeDrag.sourceBoxId === targetBoxId) {
      return this.activeDrag;
    }
    return this.activeDrag;
  }

  clearActiveDrag(): void {
    this.activeDrag = null;
  }

  findBoxAtCursor(excludeBoxId?: string): string | null {
    const pt = screen.getCursorScreenPoint();
    for (const [boxId, win] of this.boxWindows.entries()) {
      if (boxId === excludeBoxId || win.isDestroyed() || !win.isVisible()) continue;
      const b = win.getBounds();
      if (pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) {
        return boxId;
      }
    }
    return null;
  }

  updateCrossDragHover(
    sourceBoxId: string,
    count: number,
    label: string,
    actionOverride?: DropAction
  ): string | null {
    const targetBoxId = this.findBoxAtCursor(sourceBoxId);
    if (this.crossHoverBoxId && this.crossHoverBoxId !== targetBoxId) {
      const prevWin = this.boxWindows.get(this.crossHoverBoxId);
      if (prevWin && !prevWin.isDestroyed()) {
        const off: CrossDragHoverPayload = {
          active: false,
          sourceBoxId,
          count: 0,
          label: '',
          action: 'move'
        };
        prevWin.webContents.send('drag:cross-hover', off);
      }
    }
    this.crossHoverBoxId = targetBoxId;
    if (targetBoxId) {
      const targetWin = this.boxWindows.get(targetBoxId);
      const targetBox = this.configStore.getBox(targetBoxId);
      if (targetWin && !targetWin.isDestroyed() && targetBox) {
        const payload: CrossDragHoverPayload = {
          active: true,
          sourceBoxId,
          count,
          label,
          action: actionOverride ?? targetBox.dropAction
        };
        targetWin.webContents.send('drag:cross-hover', payload);
      }
    }
    return targetBoxId;
  }

  clearCrossDragHover(): void {
    if (!this.crossHoverBoxId) return;
    const prevWin = this.boxWindows.get(this.crossHoverBoxId);
    if (prevWin && !prevWin.isDestroyed()) {
      const off: CrossDragHoverPayload = {
        active: false,
        sourceBoxId: '',
        count: 0,
        label: '',
        action: 'move'
      };
      prevWin.webContents.send('drag:cross-hover', off);
    }
    this.crossHoverBoxId = null;
  }

  getFirstBoxWindow(): BrowserWindow | null {
    for (const win of this.boxWindows.values()) {
      if (!win.isDestroyed()) return win;
    }
    return null;
  }

  getBoxWindow(boxId: string): BrowserWindow | null {
    const win = this.boxWindows.get(boxId);
    return win && !win.isDestroyed() ? win : null;
  }

  getPreviewWindow(): BrowserWindow | null {
    return this.previewWindow && !this.previewWindow.isDestroyed() ? this.previewWindow : null;
  }

  getWelcomeWindow(): BrowserWindow | null {
    return this.welcomeWindow && !this.welcomeWindow.isDestroyed() ? this.welcomeWindow : null;
  }

  getBoxCount(): number {
    return this.boxWindows.size;
  }

  private ensureDragGhostWindow(): BrowserWindow {
    if (this.dragGhostWindow && !this.dragGhostWindow.isDestroyed()) {
      return this.dragGhostWindow;
    }
    const win = new BrowserWindow({
      width: 244,
      height: 64,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    this.loadRoute(win, '/drag-ghost');
    win.on('closed', () => {
      this.dragGhostWindow = null;
    });
    this.dragGhostWindow = win;
    return win;
  }

  showDragGhost(icon: string, label: string, count: number): void {
    const win = this.ensureDragGhostWindow();
    const pt = screen.getCursorScreenPoint();
    win.setBounds({ x: pt.x + 14, y: pt.y + 14, width: 244, height: 64 }, false);
    const sendData = () => {
      if (win.isDestroyed()) return;
      win.webContents.send('drag:ghost-data', { icon, label, count });
      if (!win.isVisible()) win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    };
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', sendData);
    } else {
      sendData();
    }
  }

  moveDragGhost(): void {
    const win = this.dragGhostWindow;
    if (!win || win.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    win.setPosition(pt.x + 14, pt.y + 14, false);
    if (!win.isVisible()) {
      win.showInactive();
    }
  }

  hideDragGhost(): void {
    const win = this.dragGhostWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isVisible()) win.hide();
    win.webContents.send('drag:ghost-data', null);
  }

  closeAll(): void {
    for (const win of this.boxWindows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.boxWindows.clear();
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.destroy();
    }
    if (this.searchWindow && !this.searchWindow.isDestroyed()) {
      this.searchWindow.destroy();
    }
    if (this.welcomeWindow && !this.welcomeWindow.isDestroyed()) {
      this.welcomeWindow.destroy();
    }
    if (this.dragGhostWindow && !this.dragGhostWindow.isDestroyed()) {
      this.dragGhostWindow.destroy();
    }
  }
}
