import { app, screen } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AppConfig,
  AppearanceConfig,
  AutoOrganizeConfig,
  BoxConfig,
  BoxType,
  CreateBoxInput,
  DropAction,
  OrganizeRule
} from '../shared/types';
import {
  assertNonSystemDrivePath,
  getDefaultNonSystemRoot,
  isSystemDrivePath
} from './pathPolicy';

const DEFAULT_APPEARANCE: AppearanceConfig = {
  preset: 'crystal',
  backdrop: 'none',
  opacity: 0.16,
  specular: 0.92,
  cornerRadius: 24,
  iconSize: 'md',
  iconPx: 42,
  snapToGrid: true,
  autoExpandOnHover: true,
  lockLayout: false,
  launchAtLogin: true,
  explorerThumbnails: true,
  updateFeedUrl: 'https://api.github.com/repos/xiguaguagua0520-sketch/LiquidDesk/releases/latest'
};

const ACCENT_PALETTE = ['#60A5FA', '#34D399', '#F59E0B', '#C084FC', '#F472B6', '#38BDF8'];

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'config.json');
}

function ensureDirSync(dirPath: string): void {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch {
    // 忽略目录创建异常，交由上层展示可读提示
  }
}

function createInitialConfig(): AppConfig {
  const workArea = screen.getPrimaryDisplay().workArea;
  const dataRoot = getDefaultNonSystemRoot();
  const defaultTempRoot = path.join(dataRoot, '临时文件');
  const shortcutDir = path.join(dataRoot, '常用快捷');
  const workDir = path.join(dataRoot, '工作文档');

  ensureDirSync(dataRoot);
  ensureDirSync(shortcutDir);
  ensureDirSync(workDir);
  ensureDirSync(defaultTempRoot);

  const boxWidth = 336;
  const boxGap = 18;
  const marginRight = 24;
  const marginTop = 24;
  const col2X = Math.max(workArea.x + 20, workArea.x + workArea.width - boxWidth - marginRight);
  const col1X = Math.max(workArea.x + 20, col2X - boxWidth - boxGap);

  const halfHeight = Math.max(250, Math.min(340, Math.floor((workArea.height - marginTop * 2 - boxGap) / 2)));

  const boxes: BoxConfig[] = [
    {
      id: 'box-shortcuts',
      title: '常用应用',
      type: 'shortcut',
      folderPath: shortcutDir,
      dropAction: 'shortcut',
      x: col1X,
      y: workArea.y + marginTop,
      width: boxWidth,
      height: halfHeight,
      collapsed: false,
      pinnedOnTop: false,
      visible: true,
      viewMode: 'grid',
      sortBy: 'name',
      sortOrder: 'asc',
      accentColor: '#60A5FA',
      retentionDays: 0,
      groupByCategory: true,
      order: 0
    },
    {
      id: 'box-work',
      title: '工作文档',
      type: 'portal',
      folderPath: workDir,
      dropAction: 'move',
      x: col2X,
      y: workArea.y + marginTop,
      width: boxWidth,
      height: halfHeight,
      collapsed: false,
      pinnedOnTop: false,
      visible: true,
      viewMode: 'grid',
      sortBy: 'mtime',
      sortOrder: 'desc',
      accentColor: '#34D399',
      retentionDays: 0,
      order: 1
    },
    {
      id: 'box-temp',
      title: '临时文件',
      type: 'temp',
      folderPath: defaultTempRoot,
      dropAction: 'move',
      x: col2X,
      y: workArea.y + marginTop + halfHeight + boxGap,
      width: boxWidth,
      height: Math.max(250, halfHeight),
      collapsed: false,
      pinnedOnTop: false,
      visible: true,
      viewMode: 'grid',
      sortBy: 'mtime',
      sortOrder: 'desc',
      accentColor: '#F59E0B',
      retentionDays: 7,
      archivePath: path.join(dataRoot, '已归档临时文件'),
      order: 2
    }
  ];

  return {
    version: 1,
    setupCompleted: false,
    dataRoot,
    defaultTempRoot,
    appearance: { ...DEFAULT_APPEARANCE },
    boxes,
    autoOrganize: createDefaultAutoOrganize(boxes)
  };
}

function createDefaultAutoOrganize(boxes: BoxConfig[]): AutoOrganizeConfig {
  const shortcutBox = boxes.find((b) => b.type === 'shortcut')?.id || boxes[0]?.id || 'box-shortcuts';
  const portalBox = boxes.find((b) => b.type === 'portal')?.id || boxes[0]?.id || 'box-work';
  const tempBox = boxes.find((b) => b.type === 'temp')?.id || boxes[boxes.length - 1]?.id || 'box-temp';

  const rules: OrganizeRule[] = [
    {
      id: 'rule-shortcuts',
      name: '软件与快捷方式',
      enabled: true,
      matchType: 'extensions',
      extensions: ['.lnk', '.url', '.exe', '.appref-ms'],
      targetBoxId: shortcutBox,
      mode: 'move'
    },
    {
      id: 'rule-docs',
      name: '办公与文本资料',
      enabled: true,
      matchType: 'extensions',
      extensions: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv'],
      targetBoxId: portalBox,
      mode: 'move'
    },
    {
      id: 'rule-media',
      name: '图片与音视频',
      enabled: true,
      matchType: 'extensions',
      extensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.mov', '.mp3'],
      targetBoxId: portalBox,
      mode: 'move'
    },
    {
      id: 'rule-archives',
      name: '压缩包与安装包',
      enabled: true,
      matchType: 'extensions',
      extensions: ['.zip', '.rar', '.7z', '.tar', '.gz', '.msi'],
      targetBoxId: tempBox,
      mode: 'move'
    },
    {
      id: 'rule-fallback',
      name: '文件夹与零散临时文件',
      enabled: true,
      matchType: 'fallback',
      extensions: [],
      targetBoxId: tempBox,
      mode: 'move'
    }
  ];

  return {
    watchDesktop: true,
    defaultMode: 'move',
    rules
  };
}

function normalizeBox(raw: Partial<BoxConfig>, index: number, dataRoot: string, defaultTempRoot: string): BoxConfig {
  const type: BoxType = raw.type === 'temp' || raw.type === 'shortcut' || raw.type === 'portal' ? raw.type : 'portal';
  const defaultAction: DropAction = type === 'shortcut' ? 'shortcut' : 'move';
  const fallbackFolder =
    type === 'temp'
      ? path.join(defaultTempRoot, raw.title || `临时盒-${index + 1}`)
      : path.join(dataRoot, raw.title || `分类盒-${index + 1}`);

  return {
    id: raw.id || `box-${crypto.randomUUID().slice(0, 8)}`,
    title: (raw.title || '未命名分类盒').trim(),
    type,
    folderPath: raw.folderPath || fallbackFolder,
    dropAction: raw.dropAction || defaultAction,
    x: typeof raw.x === 'number' ? raw.x : 80 + index * 36,
    y: typeof raw.y === 'number' ? raw.y : 80 + index * 36,
    width: typeof raw.width === 'number' ? Math.max(240, raw.width) : 336,
    height: typeof raw.height === 'number' ? Math.max(180, raw.height) : 320,
    collapsed: Boolean(raw.collapsed),
    pinnedOnTop: Boolean(raw.pinnedOnTop),
    visible: raw.visible !== false,
    viewMode: raw.viewMode === 'list' ? 'list' : 'grid',
    sortBy: raw.sortBy || 'name',
    sortOrder: raw.sortOrder === 'desc' ? 'desc' : 'asc',
    accentColor: raw.accentColor || ACCENT_PALETTE[index % ACCENT_PALETTE.length],
    retentionDays: typeof raw.retentionDays === 'number' ? raw.retentionDays : type === 'temp' ? 7 : 0,
    archivePath: raw.archivePath,
    groupByCategory: typeof raw.groupByCategory === 'boolean' ? raw.groupByCategory : type === 'shortcut',
    iconPx:
      typeof raw.iconPx === 'number' && raw.iconPx >= 24 && raw.iconPx <= 72
        ? Math.round(raw.iconPx)
        : undefined,
    customOrder: Array.isArray(raw.customOrder)
      ? raw.customOrder.filter((s): s is string => typeof s === 'string')
      : undefined,
    customCategories:
      raw.customCategories && typeof raw.customCategories === 'object'
        ? { ...raw.customCategories }
        : undefined,
    order: typeof raw.order === 'number' ? raw.order : index
  };
}

export class ConfigStore {
  private config: AppConfig;

  constructor() {
    this.config = this.loadFromDisk();
  }

  private loadFromDisk(): AppConfig {
    const filePath = getConfigPath();
    if (!fs.existsSync(filePath)) {
      const initial = createInitialConfig();
      this.writeToDisk(initial);
      return initial;
    }

    try {
      const rawText = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(rawText) as Partial<AppConfig>;
      const fallbackRoot = getDefaultNonSystemRoot();
      let migratedFromC = false;

      let dataRoot = parsed.dataRoot || fallbackRoot;
      if (isSystemDrivePath(dataRoot)) {
        dataRoot = fallbackRoot;
        migratedFromC = true;
      }

      let defaultTempRoot = parsed.defaultTempRoot || path.join(dataRoot, '临时文件');
      if (isSystemDrivePath(defaultTempRoot)) {
        defaultTempRoot = path.join(dataRoot, '临时文件');
        migratedFromC = true;
      }

      const appearance: AppearanceConfig = {
        ...DEFAULT_APPEARANCE,
        ...(parsed.appearance || {})
      };
      const boxes = Array.isArray(parsed.boxes)
        ? parsed.boxes.map((b, idx) => {
            const box = normalizeBox(b, idx, dataRoot, defaultTempRoot);
            if (isSystemDrivePath(box.folderPath)) {
              const sub =
                box.id === 'box-shortcuts'
                  ? '常用快捷'
                  : box.id === 'box-work'
                  ? '工作文档'
                  : box.id === 'box-temp'
                  ? '临时文件'
                  : box.title.replace(/[\\/:*?"<>|]/g, '_').trim() || box.id;
              box.folderPath = path.join(dataRoot, sub);
              migratedFromC = true;
            }
            if (box.archivePath && isSystemDrivePath(box.archivePath)) {
              box.archivePath = path.join(dataRoot, '已归档临时文件');
              migratedFromC = true;
            }
            return box;
          })
        : createInitialConfig().boxes;
      const defaultOrg = createDefaultAutoOrganize(boxes);
      const autoOrganize: AutoOrganizeConfig = {
        watchDesktop:
          typeof parsed.autoOrganize?.watchDesktop === 'boolean'
            ? parsed.autoOrganize.watchDesktop
            : defaultOrg.watchDesktop,
        defaultMode: parsed.autoOrganize?.defaultMode === 'shortcut' ? 'shortcut' : 'move',
        rules:
          Array.isArray(parsed.autoOrganize?.rules) && parsed.autoOrganize.rules.length > 0
            ? parsed.autoOrganize.rules.map((r) =>
                r.id === 'rule-shortcuts' && Array.isArray(r.extensions) && !r.extensions.includes('.appref-ms')
                  ? { ...r, extensions: [...r.extensions, '.appref-ms'] }
                  : r
              )
            : defaultOrg.rules
      };

      const loaded: AppConfig = {
        version: 1,
        setupCompleted: Boolean(parsed.setupCompleted),
        dataRoot,
        defaultTempRoot,
        appearance,
        boxes,
        autoOrganize
      };
      if (migratedFromC) {
        this.writeToDisk(loaded);
      }
      return loaded;
    } catch {
      const fallback = createInitialConfig();
      this.writeToDisk(fallback);
      return fallback;
    }
  }

  private writeToDisk(cfg: AppConfig): void {
    const filePath = getConfigPath();
    ensureDirSync(path.dirname(filePath));
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  getConfig(): AppConfig {
    return structuredClone(this.config);
  }

  getBox(boxId: string): BoxConfig | undefined {
    const found = this.config.boxes.find((b) => b.id === boxId);
    return found ? structuredClone(found) : undefined;
  }

  updateAppearance(patch: Partial<AppearanceConfig>): AppConfig {
    const nextPatch: Partial<AppearanceConfig> = { ...patch };
    if (typeof nextPatch.iconPx === 'number') {
      const clamped = Math.max(24, Math.min(72, Math.round(nextPatch.iconPx)));
      nextPatch.iconPx = clamped;
      nextPatch.iconSize = clamped <= 35 ? 'sm' : clamped >= 50 ? 'lg' : 'md';
    } else if (nextPatch.iconSize) {
      nextPatch.iconPx = nextPatch.iconSize === 'sm' ? 32 : nextPatch.iconSize === 'lg' ? 54 : 42;
    }

    this.config = {
      ...this.config,
      appearance: {
        ...this.config.appearance,
        ...nextPatch
      }
    };
    this.writeToDisk(this.config);
    return this.getConfig();
  }

  setRoots(roots: { dataRoot?: string; defaultTempRoot?: string }): AppConfig {
    if (roots.dataRoot && roots.dataRoot.trim()) {
      this.config.dataRoot = assertNonSystemDrivePath(roots.dataRoot);
      ensureDirSync(this.config.dataRoot);
    }
    if (roots.defaultTempRoot && roots.defaultTempRoot.trim()) {
      this.config.defaultTempRoot = assertNonSystemDrivePath(roots.defaultTempRoot);
      ensureDirSync(this.config.defaultTempRoot);
    }
    this.writeToDisk(this.config);
    return this.getConfig();
  }

  createBox(input: CreateBoxInput): BoxConfig {
    const workArea = screen.getPrimaryDisplay().workArea;
    const idx = this.config.boxes.length;
    const safeName = (input.title || '新分类盒').replace(/[\\/:*?"<>|]/g, '_').trim() || `分类盒-${idx + 1}`;
    const defaultFolder =
      input.type === 'temp'
        ? path.join(this.config.defaultTempRoot, safeName)
        : path.join(this.config.dataRoot, safeName);

    const folderPath = assertNonSystemDrivePath(
      (input.folderPath && input.folderPath.trim()) || defaultFolder
    );
    const archivePath = input.archivePath?.trim()
      ? assertNonSystemDrivePath(input.archivePath)
      : input.type === 'temp'
      ? path.join(this.config.dataRoot, '已归档临时文件')
      : undefined;
    ensureDirSync(folderPath);

    const width = 336;
    const height = 320;
    const offset = (idx % 6) * 32;
    const x = Math.min(workArea.x + workArea.width - width - 24, workArea.x + 48 + offset);
    const y = Math.min(workArea.y + workArea.height - height - 24, workArea.y + 48 + offset);

    const newBox: BoxConfig = {
      id: `box-${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim() || safeName,
      type: input.type,
      folderPath,
      dropAction: input.dropAction || (input.type === 'shortcut' ? 'shortcut' : 'move'),
      x,
      y,
      width,
      height,
      collapsed: false,
      pinnedOnTop: false,
      visible: true,
      viewMode: 'grid',
      sortBy: input.type === 'temp' ? 'mtime' : 'name',
      sortOrder: input.type === 'temp' ? 'desc' : 'asc',
      accentColor: input.accentColor || ACCENT_PALETTE[idx % ACCENT_PALETTE.length],
      retentionDays: typeof input.retentionDays === 'number' ? input.retentionDays : input.type === 'temp' ? 7 : 0,
      archivePath,
      order: idx
    };

    this.config.boxes.push(newBox);
    this.writeToDisk(this.config);
    return structuredClone(newBox);
  }

  updateBox(boxId: string, patch: Partial<BoxConfig>): BoxConfig | null {
    const idx = this.config.boxes.findIndex((b) => b.id === boxId);
    if (idx === -1) return null;

    const current = this.config.boxes[idx];
    const nextFolder = patch.folderPath
      ? assertNonSystemDrivePath(patch.folderPath)
      : current.folderPath;
    if (patch.folderPath) {
      ensureDirSync(nextFolder);
    }
    const nextArchive = patch.archivePath?.trim()
      ? assertNonSystemDrivePath(patch.archivePath)
      : patch.archivePath === ''
      ? undefined
      : current.archivePath;

    const nextIconPx =
      typeof patch.iconPx === 'number'
        ? patch.iconPx <= 0
          ? undefined
          : Math.max(24, Math.min(72, Math.round(patch.iconPx)))
        : current.iconPx;

    const updated: BoxConfig = {
      ...current,
      ...patch,
      id: current.id,
      folderPath: nextFolder,
      archivePath: nextArchive,
      iconPx: nextIconPx,
      width: typeof patch.width === 'number' ? Math.max(240, patch.width) : current.width,
      height: typeof patch.height === 'number' ? Math.max(180, patch.height) : current.height
    };
    this.config.boxes[idx] = updated;
    this.writeToDisk(this.config);
    return structuredClone(updated);
  }

  deleteBox(boxId: string): boolean {
    const before = this.config.boxes.length;
    this.config.boxes = this.config.boxes.filter((b) => b.id !== boxId);
    if (this.config.boxes.length === before) return false;
    this.writeToDisk(this.config);
    return true;
  }

  setAllVisible(visible: boolean): AppConfig {
    this.config.boxes = this.config.boxes.map((b) => ({ ...b, visible }));
    this.writeToDisk(this.config);
    return this.getConfig();
  }

  updateAutoOrganize(patch: Partial<AutoOrganizeConfig>): AppConfig {
    this.config = {
      ...this.config,
      autoOrganize: {
        ...this.config.autoOrganize,
        ...patch
      }
    };
    this.writeToDisk(this.config);
    return this.getConfig();
  }

  autoArrangeBoxes(edge: 'right' | 'left' = 'right'): AppConfig {
    const workArea = screen.getPrimaryDisplay().workArea;
    const margin = 24;
    const gap = 18;
    const colWidth = 336;

    const visibleBoxes = this.config.boxes.filter((b) => b.visible);
    let colIdx = 0;
    let cursorY = workArea.y + margin;

    for (const box of visibleBoxes) {
      const boxHeight = box.collapsed ? 48 : Math.min(box.height, workArea.height - margin * 2);
      if (cursorY + boxHeight > workArea.y + workArea.height - margin && cursorY > workArea.y + margin) {
        colIdx += 1;
        cursorY = workArea.y + margin;
      }

      const rawX =
        edge === 'right'
          ? workArea.x + workArea.width - margin - colWidth - colIdx * (colWidth + gap)
          : workArea.x + margin + colIdx * (colWidth + gap);

      const clampedX = Math.max(
        workArea.x + 12,
        Math.min(workArea.x + workArea.width - colWidth - 12, rawX)
      );

      box.x = clampedX;
      box.y = cursorY;
      box.width = colWidth;
      if (!box.collapsed) {
        box.height = Math.max(180, boxHeight);
      }
      cursorY += boxHeight + gap;
    }

    this.writeToDisk(this.config);
    return this.getConfig();
  }

  applyWorkspaceRoot(
    rawRoot: string,
    unifyMoveMode: boolean
  ): {
    oldBindings: Array<{ boxId: string; oldPath: string; newPath: string }>;
    config: AppConfig;
  } {
    const newRoot = assertNonSystemDrivePath(rawRoot);
    const newTempRoot = path.join(newRoot, '临时文件');
    const newArchiveRoot = path.join(newRoot, '已归档临时文件');

    ensureDirSync(newRoot);
    ensureDirSync(newTempRoot);
    ensureDirSync(newArchiveRoot);

    const prevDataRootLower = path.resolve(this.config.dataRoot).toLowerCase();
    const prevTempRootLower = path.resolve(this.config.defaultTempRoot).toLowerCase();
    const oldBindings: Array<{ boxId: string; oldPath: string; newPath: string }> = [];

    for (const box of this.config.boxes) {
      const oldPath = path.resolve(box.folderPath);
      const oldLower = oldPath.toLowerCase();
      const isDefaultManaged =
        oldLower.startsWith(prevDataRootLower) ||
        oldLower.startsWith(prevTempRootLower) ||
        box.id === 'box-shortcuts' ||
        box.id === 'box-work' ||
        box.id === 'box-temp';

      if (isDefaultManaged) {
        const subName =
          box.id === 'box-shortcuts'
            ? '常用快捷'
            : box.id === 'box-work'
            ? '工作文档'
            : box.id === 'box-temp'
            ? '临时文件'
            : box.title.replace(/[\\/:*?"<>|]/g, '_').trim() || box.id;

        const newPath = box.type === 'temp' && box.id === 'box-temp' ? newTempRoot : path.join(newRoot, subName);
        ensureDirSync(newPath);

        if (oldPath.toLowerCase() !== newPath.toLowerCase()) {
          oldBindings.push({ boxId: box.id, oldPath, newPath });
        }
        box.folderPath = newPath;
      }

      if (box.type === 'temp') {
        box.archivePath = newArchiveRoot;
      }

      if (unifyMoveMode) {
        box.dropAction = 'move';
      } else if (box.type === 'shortcut') {
        box.dropAction = 'shortcut';
      } else {
        box.dropAction = 'move';
      }
    }

    this.config.dataRoot = newRoot;
    this.config.defaultTempRoot = newTempRoot;
    this.config.setupCompleted = true;
    this.config.autoOrganize = {
      ...this.config.autoOrganize,
      defaultMode: 'move',
      rules: this.config.autoOrganize.rules.map((r) => ({
        ...r,
        mode: unifyMoveMode ? 'move' : r.id === 'rule-shortcuts' ? 'shortcut' : 'move'
      }))
    };

    this.writeToDisk(this.config);
    return {
      oldBindings,
      config: this.getConfig()
    };
  }
}
