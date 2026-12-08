import { app } from 'electron';
import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppConfig,
  OrganizeExecItem,
  OrganizeExecResult,
  OrganizeMode,
  OrganizePlanItem,
  UndoOrganizeResult
} from '../shared/types';
import { IGNORED_SYSTEM_FILES, safeMovePath } from './fileOps';
import { FileService, getDesktopSources, isPublicDesktopPath } from './fileService';
import { getFileIconDataUrl } from './iconCache';
import {
  computeExpectedBoxFileName,
  isAlreadyInAnyBox,
  isIgnoredForAutoOrganize,
  isShortcutOnlyFolder,
  matchOrganizeRule
} from './organizeMatcher';

export { computeExpectedBoxFileName, isAlreadyInAnyBox };

const FAILED_COOLDOWN_MS = 30 * 60 * 1000;
const DIFF_POLL_INTERVAL_MS = 10 * 1000;

interface UndoRecord {
  originalPath: string;
  targetPath: string;
  mode: OrganizeMode;
  targetBoxId: string;
}

interface UndoManifest {
  createdAt: number;
  items: UndoRecord[];
}

export class AutoOrganizeService {
  private desktopWatcher: FSWatcher | null = null;
  private pendingPaths = new Set<string>();
  private debounceTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private startupSyncTimer: NodeJS.Timeout | null = null;
  private knownPublicFiles = new Set<string>();
  private failedPathCooldown = new Map<string, number>();
  private failedPathMtime = new Map<string, number>();
  private isProcessingWatch = false;

  constructor(private readonly fileService: FileService) {}

  private isCoolingDown(itemPath: string, now = Date.now()): boolean {
    const key = path.resolve(itemPath).toLowerCase();
    const ts = this.failedPathCooldown.get(key);
    if (!ts) return false;
    if (now - ts >= FAILED_COOLDOWN_MS) {
      this.failedPathCooldown.delete(key);
      this.failedPathMtime.delete(key);
      return false;
    }
    const recordedMtime = this.failedPathMtime.get(key);
    if (typeof recordedMtime === 'number') {
      try {
        const currentMtime = fs.statSync(itemPath).mtimeMs;
        if (currentMtime !== recordedMtime) {
          this.failedPathCooldown.delete(key);
          this.failedPathMtime.delete(key);
          return false;
        }
      } catch {
        // 文件可能已被锁定或移除，保持冷却
      }
    }
    return true;
  }

  private markFailed(itemPath: string): void {
    const key = path.resolve(itemPath).toLowerCase();
    this.failedPathCooldown.set(key, Date.now());
    try {
      this.failedPathMtime.set(key, fs.statSync(itemPath).mtimeMs);
    } catch {
      this.failedPathMtime.delete(key);
    }
  }

  private refreshKnownPublicFiles(): void {
    const next = new Set<string>();
    for (const { dir, source } of getDesktopSources()) {
      if (source !== 'public') continue;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!isIgnoredForAutoOrganize(entry.name)) {
            next.add(entry.name.toLowerCase());
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }
    this.knownPublicFiles = next;
  }

  private getManifestPath(): string {
    return path.join(app.getPath('userData'), 'last-organize.json');
  }

  hasUndoManifest(): boolean {
    const p = this.getManifestPath();
    if (!fs.existsSync(p)) return false;
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf-8')) as UndoManifest;
      return Array.isArray(data.items) && data.items.length > 0;
    } catch {
      return false;
    }
  }

  private saveManifest(records: UndoRecord[], append = false): void {
    if (records.length === 0) return;
    const manifestPath = this.getManifestPath();
    let finalItems = records;

    if (append && fs.existsSync(manifestPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as UndoManifest;
        if (Array.isArray(existing.items)) {
          finalItems = [...existing.items, ...records].slice(-200);
        }
      } catch {
        // 忽略损坏的旧清单
      }
    }

    const payload: UndoManifest = {
      createdAt: Date.now(),
      items: finalItems
    };
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, JSON.stringify(payload, null, 2), 'utf-8');
  }

  async previewDesktopOrganize(
    cfg: AppConfig,
    modeOverride?: OrganizeMode
  ): Promise<OrganizePlanItem[]> {
    const candidates = await this.fileService.scanDesktopItems();
    const plan: OrganizePlanItem[] = [];
    const baseMode = modeOverride || cfg.autoOrganize.defaultMode;

    for (const item of candidates) {
      if (item.isDirectory && isShortcutOnlyFolder(item.path)) {
        const shortcutBox = cfg.boxes.find((b) => b.type === 'shortcut');
        if (shortcutBox) {
          try {
            const children = await fs.promises.readdir(item.path, { withFileTypes: true });
            for (const child of children) {
              if (isIgnoredForAutoOrganize(child.name) || child.isDirectory()) continue;
              const childPath = path.join(item.path, child.name);
              const effectiveMode: OrganizeMode =
                item.source === 'public' ? 'shortcut' : modeOverride ? baseMode : 'move';
              if (
                (item.source === 'public' || effectiveMode === 'shortcut') &&
                isAlreadyInAnyBox(cfg, child.name, effectiveMode)
              ) {
                continue;
              }
              const stat = await fs.promises.stat(childPath);
              const iconDataUrl = await getFileIconDataUrl(childPath, stat.mtimeMs);
              const lower = child.name.toLowerCase();
              const displayName =
                lower.endsWith('.lnk') || lower.endsWith('.url')
                  ? child.name.slice(0, -4)
                  : lower.endsWith('.appref-ms')
                  ? child.name.slice(0, -10)
                  : child.name;
              plan.push({
                sourcePath: childPath,
                name: child.name,
                displayName,
                isDirectory: false,
                source: item.source,
                iconDataUrl,
                ruleId: 'shortcut-folder-unpack',
                ruleName: '快捷方式目录自动解包',
                targetBoxId: shortcutBox.id,
                targetBoxTitle: shortcutBox.title,
                mode: effectiveMode
              });
            }
          } catch {
            // 忽略读取异常
          }
          continue;
        }
      }

      const matched = matchOrganizeRule(
        item.name,
        item.isDirectory,
        cfg.autoOrganize.rules,
        cfg.boxes
      );
      if (!matched) continue;

      // 公共桌面移动通常需要管理员权限，自动降级为创建快捷方式避免权限失败
      const effectiveMode: OrganizeMode =
        item.source === 'public'
          ? 'shortcut'
          : modeOverride
          ? baseMode
          : matched.rule.mode || baseMode;

      if (
        (item.source === 'public' || effectiveMode === 'shortcut') &&
        isAlreadyInAnyBox(cfg, item.name, effectiveMode)
      ) {
        continue;
      }

      plan.push({
        sourcePath: item.path,
        name: item.name,
        displayName: item.displayName,
        isDirectory: item.isDirectory,
        source: item.source,
        iconDataUrl: item.iconDataUrl,
        ruleId: matched.rule.id,
        ruleName: matched.rule.name,
        targetBoxId: matched.targetBox.id,
        targetBoxTitle: matched.targetBox.title,
        mode: effectiveMode
      });
    }

    return plan;
  }

  async runDesktopOrganize(
    cfg: AppConfig,
    items: OrganizeExecItem[],
    appendUndo = false
  ): Promise<OrganizeExecResult> {
    const result: OrganizeExecResult = {
      processed: 0,
      skipped: 0,
      errors: [],
      canUndo: this.hasUndoManifest()
    };
    const undoRecords: UndoRecord[] = [];

    const movedParentsToCheck = new Set<string>();

    for (const entry of items) {
      const box = cfg.boxes.find((b) => b.id === entry.targetBoxId);
      if (!box) {
        result.skipped += 1;
        continue;
      }
      if (!fs.existsSync(entry.sourcePath)) {
        result.skipped += 1;
        continue;
      }
      if (
        (isPublicDesktopPath(entry.sourcePath) || entry.mode === 'shortcut') &&
        isAlreadyInAnyBox(cfg, path.basename(entry.sourcePath), entry.mode)
      ) {
        result.skipped += 1;
        continue;
      }

      const dropRes = await this.fileService.handleDrop(box, [entry.sourcePath], entry.mode, {
        overwriteSameFile: true
      });
      result.processed += dropRes.processed;
      result.skipped += dropRes.skipped;
      result.errors.push(...dropRes.errors);

      if (dropRes.errors.length > 0) {
        this.markFailed(entry.sourcePath);
      }

      if (dropRes.processed > 0 && dropRes.createdPaths.length > 0) {
        if (entry.mode === 'move') {
          movedParentsToCheck.add(path.dirname(path.resolve(entry.sourcePath)));
        }
        undoRecords.push({
          originalPath: entry.sourcePath,
          targetPath: dropRes.createdPaths[0],
          mode: entry.mode,
          targetBoxId: box.id
        });
      }
    }

    const userDesktopSet = new Set(
      getDesktopSources()
        .filter((s) => s.source === 'user')
        .map((s) => s.dir.toLowerCase())
    );
    for (const parentDir of movedParentsToCheck) {
      const grandParent = path.dirname(parentDir).toLowerCase();
      if (!userDesktopSet.has(grandParent) || userDesktopSet.has(parentDir.toLowerCase())) {
        continue;
      }
      try {
        const remaining = await fs.promises.readdir(parentDir, { withFileTypes: true });
        const onlySystem = remaining.every(
          (e) => IGNORED_SYSTEM_FILES.has(e.name.toLowerCase()) || e.name.startsWith('~$')
        );
        if (onlySystem) {
          await fs.promises.rm(parentDir, { recursive: true, force: true });
        }
      } catch {
        // 忽略空目录清理失败
      }
    }

    if (undoRecords.length > 0) {
      this.saveManifest(undoRecords, appendUndo);
      result.canUndo = true;
    }

    return result;
  }

  private collectShortcutOnlyFolderItems(
    dirPath: string,
    isPublic: boolean,
    cfg: AppConfig
  ): { handled: boolean; items: OrganizeExecItem[] } {
    if (!isShortcutOnlyFolder(dirPath)) {
      return { handled: false, items: [] };
    }
    const shortcutBox = cfg.boxes.find((b) => b.type === 'shortcut');
    if (!shortcutBox) {
      return { handled: false, items: [] };
    }
    const items: OrganizeExecItem[] = [];
    try {
      const children = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const child of children) {
        if (isIgnoredForAutoOrganize(child.name) || child.isDirectory()) continue;
        const childPath = path.join(dirPath, child.name);
        if (this.isCoolingDown(childPath)) continue;
        const effectiveMode: OrganizeMode = isPublic ? 'shortcut' : 'move';
        if (
          (isPublic || effectiveMode === 'shortcut') &&
          isAlreadyInAnyBox(cfg, child.name, effectiveMode)
        ) {
          continue;
        }
        items.push({
          sourcePath: childPath,
          targetBoxId: shortcutBox.id,
          mode: effectiveMode
        });
      }
    } catch {
      return { handled: false, items: [] };
    }
    return { handled: true, items };
  }

  async syncDesktopNow(
    getConfig: () => AppConfig,
    onAffectedBoxes: (boxIds: string[]) => void
  ): Promise<OrganizeExecResult> {
    const cfg = getConfig();
    const candidates = await this.fileService.scanDesktopItems();
    const execItems: OrganizeExecItem[] = [];

    for (const item of candidates) {
      if (this.isCoolingDown(item.path)) continue;
      if (item.isDirectory) {
        const unpacked = this.collectShortcutOnlyFolderItems(item.path, item.source === 'public', cfg);
        if (unpacked.handled) {
          execItems.push(...unpacked.items);
          continue;
        }
      }
      const matched = matchOrganizeRule(
        item.name,
        item.isDirectory,
        cfg.autoOrganize.rules,
        cfg.boxes
      );
      if (!matched) continue;

      const effectiveMode: OrganizeMode =
        item.source === 'public' ? 'shortcut' : matched.rule.mode || cfg.autoOrganize.defaultMode;

      if (
        (item.source === 'public' || effectiveMode === 'shortcut') &&
        isAlreadyInAnyBox(cfg, item.name, effectiveMode)
      ) {
        continue;
      }

      execItems.push({
        sourcePath: item.path,
        targetBoxId: matched.targetBox.id,
        mode: effectiveMode
      });
    }

    this.refreshKnownPublicFiles();

    if (execItems.length === 0) {
      return { processed: 0, skipped: 0, errors: [], canUndo: this.hasUndoManifest() };
    }

    const res = await this.runDesktopOrganize(cfg, execItems, true);
    if (res.processed > 0) {
      const affected = Array.from(new Set(execItems.map((i) => i.targetBoxId)));
      onAffectedBoxes(affected);
    }
    return res;
  }

  async undoLastOrganize(): Promise<UndoOrganizeResult> {
    const manifestPath = this.getManifestPath();
    if (!fs.existsSync(manifestPath)) {
      return { restored: 0, errors: [] };
    }

    let manifest: UndoManifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as UndoManifest;
    } catch {
      fs.rmSync(manifestPath, { force: true });
      return { restored: 0, errors: ['撤销记录格式异常'] };
    }

    let restored = 0;
    const errors: string[] = [];

    for (const record of manifest.items || []) {
      try {
        if (!fs.existsSync(record.targetPath)) continue;
        if (record.mode === 'shortcut') {
          await fs.promises.rm(record.targetPath, { force: true });
          restored += 1;
        } else {
          const originalDir = path.dirname(record.originalPath);
          await safeMovePath(record.targetPath, originalDir);
          restored += 1;
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    fs.rmSync(manifestPath, { force: true });
    return { restored, errors };
  }

  syncDesktopWatcher(
    getConfig: () => AppConfig,
    onAffectedBoxes: (boxIds: string[]) => void
  ): void {
    const cfg = getConfig();
    if (!cfg.autoOrganize.watchDesktop) {
      this.stopWatcher();
      return;
    }

    if (this.desktopWatcher) return;

    const sources = getDesktopSources();
    const watchDirs = sources.map((s) => s.dir);
    if (watchDirs.length === 0) return;

    this.refreshKnownPublicFiles();

    const watcher = chokidar.watch(watchDirs, {
      depth: 0,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 1000,
        pollInterval: 200
      }
    });

    const enqueue = (itemPath: string) => {
      const name = path.basename(itemPath);
      if (isIgnoredForAutoOrganize(name)) return;
      if (this.isCoolingDown(itemPath)) return;
      this.pendingPaths.add(itemPath);
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        void this.flushWatchQueue(getConfig, onAffectedBoxes);
      }, 500);
    };

    watcher
      .on('add', enqueue)
      .on('addDir', enqueue)
      .on('error', () => {
        // 避免桌面监控异常引发主进程崩溃
      });

    this.desktopWatcher = watcher;

    if (cfg.setupCompleted) {
      if (this.startupSyncTimer) clearTimeout(this.startupSyncTimer);
      this.startupSyncTimer = setTimeout(() => {
        this.startupSyncTimer = null;
        if (getConfig().autoOrganize.watchDesktop) {
          void this.syncDesktopNow(getConfig, onAffectedBoxes);
        }
      }, 1200);
    }

    this.pollTimer = setInterval(() => {
      const latestCfg = getConfig();
      if (!latestCfg.autoOrganize.watchDesktop || this.isProcessingWatch) return;

      const currentPublic = new Set<string>();
      for (const { dir, source } of getDesktopSources()) {
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          if (source === 'public') {
            for (const entry of entries) {
              if (isIgnoredForAutoOrganize(entry.name)) continue;
              const lower = entry.name.toLowerCase();
              currentPublic.add(lower);
              if (!this.knownPublicFiles.has(lower)) {
                this.knownPublicFiles.add(lower);
                enqueue(path.join(dir, entry.name));
              }
            }
          } else {
            for (const entry of entries) {
              if (isIgnoredForAutoOrganize(entry.name)) continue;
              const fullPath = path.join(dir, entry.name);
              if (!this.isCoolingDown(fullPath)) {
                enqueue(fullPath);
              }
            }
          }
        } catch {
          // 忽略不可读目录
        }
      }
      this.knownPublicFiles = currentPublic;
    }, DIFF_POLL_INTERVAL_MS);
  }

  private async flushWatchQueue(
    getConfig: () => AppConfig,
    onAffectedBoxes: (boxIds: string[]) => void
  ): Promise<void> {
    if (this.isProcessingWatch) return;
    this.isProcessingWatch = true;

    try {
      const batch = Array.from(this.pendingPaths);
      this.pendingPaths.clear();
      if (batch.length === 0) return;

      const cfg = getConfig();
      if (!cfg.autoOrganize.watchDesktop) return;

      const execItems: OrganizeExecItem[] = [];
      for (const itemPath of batch) {
        if (!fs.existsSync(itemPath) || this.isCoolingDown(itemPath)) continue;
        try {
          let stat: fs.Stats;
          try {
            stat = await fs.promises.stat(itemPath);
          } catch {
            stat = await fs.promises.lstat(itemPath);
          }
          const name = path.basename(itemPath);
          const isPublic = isPublicDesktopPath(itemPath);
          if (stat.isDirectory()) {
            const unpacked = this.collectShortcutOnlyFolderItems(itemPath, isPublic, cfg);
            if (unpacked.handled) {
              execItems.push(...unpacked.items);
              continue;
            }
          }
          const matched = matchOrganizeRule(
            name,
            stat.isDirectory(),
            cfg.autoOrganize.rules,
            cfg.boxes
          );
          if (!matched) continue;

          const effectiveMode: OrganizeMode = isPublic
            ? 'shortcut'
            : matched.rule.mode || cfg.autoOrganize.defaultMode;

          if (
            (isPublic || effectiveMode === 'shortcut') &&
            isAlreadyInAnyBox(cfg, name, effectiveMode)
          ) {
            continue;
          }

          execItems.push({
            sourcePath: itemPath,
            targetBoxId: matched.targetBox.id,
            mode: effectiveMode
          });
        } catch {
          // 忽略已被移动或锁定的文件
        }
      }

      if (execItems.length > 0) {
        const res = await this.runDesktopOrganize(cfg, execItems, true);
        if (res.processed > 0) {
          const affected = Array.from(new Set(execItems.map((i) => i.targetBoxId)));
          onAffectedBoxes(affected);
        }
      }
    } finally {
      this.isProcessingWatch = false;
      if (this.pendingPaths.size > 0) {
        this.debounceTimer = setTimeout(() => {
          void this.flushWatchQueue(getConfig, onAffectedBoxes);
        }, 400);
      }
    }
  }

  stopWatcher(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.startupSyncTimer) {
      clearTimeout(this.startupSyncTimer);
      this.startupSyncTimer = null;
    }
    this.pendingPaths.clear();
    this.knownPublicFiles.clear();
    if (this.desktopWatcher) {
      void this.desktopWatcher.close();
      this.desktopWatcher = null;
    }
  }
}
