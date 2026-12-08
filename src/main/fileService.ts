import { app, shell } from 'electron';
import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BoxConfig,
  BoxFilesResult,
  CleanupResult,
  DesktopImportCandidate,
  DropAction,
  DropResult,
  FileItem,
  SearchHit
} from '../shared/types';
import { APP_CATEGORIES, classifyAppItem, type AppCategoryId } from './appClassifier';
import { getFileIconDataUrl } from './iconCache';
import {
  IGNORED_SYSTEM_FILES,
  createUniqueFolder,
  createUniqueTextFile,
  formatDateFolder,
  resolveUniquePath,
  safeCopyPath,
  safeMovePath,
  safeRenameItem
} from './fileOps';

const DAY_MS = 24 * 60 * 60 * 1000;
const SHORTCUT_EXTS = new Set(['.lnk', '.url', '.appref-ms']);

function formatDisplayName(fileName: string, isDir: boolean): string {
  if (isDir) return fileName;
  const ext = path.extname(fileName).toLowerCase();
  if (SHORTCUT_EXTS.has(ext)) {
    return fileName.slice(0, -ext.length);
  }
  return fileName;
}

export function getDesktopSources(): Array<{ dir: string; source: 'user' | 'public' }> {
  const candidates: Array<{ dir: string; source: 'user' | 'public' }> = [];
  const seen = new Set<string>();

  const pushIfValid = (dirPath: string | undefined, source: 'user' | 'public') => {
    if (!dirPath) return;
    const resolved = path.resolve(dirPath);
    const key = resolved.toLowerCase();
    if (seen.has(key) || !fs.existsSync(resolved)) return;
    seen.add(key);
    candidates.push({ dir: resolved, source });
  };

  try {
    pushIfValid(app.getPath('desktop'), 'user');
  } catch {
    // ignore
  }
  pushIfValid(path.join(os.homedir(), 'OneDrive', 'Desktop'), 'user');
  pushIfValid(
    process.env.PUBLIC ? path.join(process.env.PUBLIC, 'Desktop') : 'C:\\Users\\Public\\Desktop',
    'public'
  );

  return candidates;
}

export function isPublicDesktopPath(filePath: string): boolean {
  const parent = path.dirname(path.resolve(filePath)).toLowerCase();
  return getDesktopSources().some(
    (s) => s.source === 'public' && s.dir.toLowerCase() === parent
  );
}

function sortItems(items: FileItem[], box: BoxConfig): FileItem[] {
  if (box.sortBy === 'custom' && box.customOrder && box.customOrder.length > 0) {
    const rankMap = new Map<string, number>();
    box.customOrder.forEach((name, idx) => {
      rankMap.set(name.toLowerCase(), idx);
    });
    return [...items].sort((a, b) => {
      const ra = rankMap.get(a.name.toLowerCase());
      const rb = rankMap.get(b.name.toLowerCase());
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'zh-CN');
    });
  }

  const dir = box.sortOrder === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    let cmp = 0;
    switch (box.sortBy) {
      case 'mtime':
        cmp = a.mtimeMs - b.mtimeMs;
        break;
      case 'size':
        cmp = a.size - b.size;
        break;
      case 'type':
        cmp = a.extension.localeCompare(b.extension, 'zh-CN');
        if (cmp === 0) cmp = a.displayName.localeCompare(b.displayName, 'zh-CN');
        break;
      case 'name':
      default:
        cmp = a.displayName.localeCompare(b.displayName, 'zh-CN');
        break;
    }
    return cmp * dir;
  });
}

export class FileService {
  private watchers = new Map<string, { folderPath: string; watcher: FSWatcher; timer?: NodeJS.Timeout }>();

  async listBoxFiles(box: BoxConfig, onThumbReady?: () => void): Promise<BoxFilesResult> {
    const folderPath = path.resolve(box.folderPath);
    if (!fs.existsSync(folderPath)) {
      return {
        boxId: box.id,
        folderPath,
        exists: false,
        error: '绑定文件夹不存在，请在设置中重新指定路径',
        items: [],
        expiredCount: 0
      };
    }

    try {
      const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
      const now = Date.now();
      const rawItems = await Promise.all(
        entries.map(async (entry): Promise<FileItem | null> => {
          const lower = entry.name.toLowerCase();
          if (IGNORED_SYSTEM_FILES.has(lower) || entry.name.startsWith('~$')) {
            return null;
          }

          const fullPath = path.join(folderPath, entry.name);
          try {
            const stat = await fs.promises.stat(fullPath);
            const isDir = stat.isDirectory();
            const ext = isDir ? '' : path.extname(entry.name).toLowerCase();
            const isShortcut = SHORTCUT_EXTS.has(ext);
            const displayName = formatDisplayName(entry.name, isDir);
            const ageDays = Math.max(0, Math.floor((now - stat.mtimeMs) / DAY_MS));
            const isExpired =
              box.type === 'temp' && box.retentionDays > 0 && ageDays >= box.retentionDays;
            const iconDataUrl = await getFileIconDataUrl(fullPath, stat.mtimeMs, onThumbReady);
            const useCategory = box.groupByCategory ?? box.type === 'shortcut';
            let categoryMeta;
            if (useCategory) {
              const overrideId = box.customCategories?.[entry.name.toLowerCase()] as
                | AppCategoryId
                | undefined;
              if (overrideId && APP_CATEGORIES[overrideId]) {
                categoryMeta = APP_CATEGORIES[overrideId];
              } else {
                let targetPath: string | undefined;
                if (ext === '.lnk') {
                  try {
                    targetPath = shell.readShortcutLink(fullPath).target;
                  } catch {
                    // 忽略解析异常的快捷方式
                  }
                }
                categoryMeta = classifyAppItem(displayName, targetPath, isDir);
              }
            }

            return {
              name: entry.name,
              displayName,
              path: fullPath,
              isDirectory: isDir,
              extension: ext,
              size: isDir ? 0 : stat.size,
              mtimeMs: stat.mtimeMs,
              birthtimeMs: stat.birthtimeMs,
              ageDays,
              isExpired,
              isShortcut,
              iconDataUrl,
              ...(categoryMeta
                ? {
                    category: categoryMeta.id,
                    categoryLabel: categoryMeta.label,
                    categoryOrder: categoryMeta.order,
                    categoryColor: categoryMeta.color
                  }
                : {})
            };
          } catch {
            return null;
          }
        })
      );

      const items = sortItems(
        rawItems.filter((item): item is FileItem => item !== null),
        box
      );
      const expiredCount = items.filter((item) => item.isExpired).length;

      return {
        boxId: box.id,
        folderPath,
        exists: true,
        items,
        expiredCount
      };
    } catch (err) {
      return {
        boxId: box.id,
        folderPath,
        exists: true,
        error: err instanceof Error ? err.message : String(err),
        items: [],
        expiredCount: 0
      };
    }
  }

  async handleDrop(
    targetBox: BoxConfig,
    sourcePaths: string[],
    action: DropAction,
    options?: { overwriteSameFile?: boolean }
  ): Promise<DropResult> {
    return this.handleDropIntoFolder(targetBox.folderPath, sourcePaths, action, options);
  }

  async handleDropIntoFolder(
    targetFolderPath: string,
    sourcePaths: string[],
    action: DropAction,
    options?: { overwriteSameFile?: boolean }
  ): Promise<DropResult> {
    const destDir = path.resolve(targetFolderPath);
    await fs.promises.mkdir(destDir, { recursive: true });

    const uniquePaths = Array.from(new Set(sourcePaths.map((p) => path.resolve(p)))).filter((p) =>
      fs.existsSync(p)
    );

    const result: DropResult = {
      processed: 0,
      skipped: 0,
      errors: [],
      createdPaths: []
    };

    for (const srcPath of uniquePaths) {
      const parentDir = path.dirname(srcPath);
      if (parentDir.toLowerCase() === destDir.toLowerCase()) {
        result.skipped += 1;
        continue;
      }

      try {
        if (action === 'shortcut') {
          const srcExt = path.extname(srcPath).toLowerCase();
          if (SHORTCUT_EXTS.has(srcExt)) {
            const created = await safeCopyPath(srcPath, destDir);
            result.processed += 1;
            result.createdPaths.push(created);
          } else {
            const baseName = path.basename(srcPath, path.extname(srcPath)) || path.basename(srcPath);
            const lnkPath = resolveUniquePath(destDir, `${baseName}.lnk`, false);
            const ok = shell.writeShortcutLink(lnkPath, 'create', {
              target: srcPath,
              cwd: fs.statSync(srcPath).isDirectory() ? srcPath : parentDir
            });
            if (!ok) {
              throw new Error(`创建快捷方式失败: ${baseName}`);
            }
            result.processed += 1;
            result.createdPaths.push(lnkPath);
          }
        } else if (action === 'copy') {
          const created = await safeCopyPath(srcPath, destDir);
          result.processed += 1;
          result.createdPaths.push(created);
        } else {
          const created = await safeMovePath(srcPath, destDir, options);
          result.processed += 1;
          result.createdPaths.push(created);
        }
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    return result;
  }

  async openItem(filePath: string): Promise<string> {
    return shell.openPath(filePath);
  }

  revealItem(filePath: string): void {
    shell.showItemInFolder(path.resolve(filePath));
  }

  async trashItems(paths: string[]): Promise<{ trashed: number; errors: string[] }> {
    let trashed = 0;
    const errors: string[] = [];
    for (const itemPath of paths) {
      try {
        await shell.trashItem(path.resolve(itemPath));
        trashed += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    return { trashed, errors };
  }

  async renameItem(
    oldPath: string,
    newName: string
  ): Promise<{ ok: boolean; newPath?: string; error?: string }> {
    try {
      const newPath = await safeRenameItem(oldPath, newName);
      return { ok: true, newPath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async createFolder(
    box: BoxConfig,
    name?: string
  ): Promise<{ ok: boolean; path?: string; error?: string }> {
    try {
      const created = await createUniqueFolder(box.folderPath, name || '新建文件夹');
      return { ok: true, path: created };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async createTextFile(
    box: BoxConfig,
    name?: string
  ): Promise<{ ok: boolean; path?: string; error?: string }> {
    try {
      const created = await createUniqueTextFile(box.folderPath, name || '临时便签.txt');
      return { ok: true, path: created };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async cleanupExpiredItems(box: BoxConfig): Promise<CleanupResult> {
    const listing = await this.listBoxFiles(box);
    const expired = listing.items.filter((item) => item.isExpired);
    if (expired.length === 0) {
      return { count: 0, errors: [] };
    }
    const res = await this.trashItems(expired.map((item) => item.path));
    return { count: res.trashed, errors: res.errors };
  }

  async archiveExpiredItems(box: BoxConfig, archiveBaseDir: string): Promise<CleanupResult> {
    const listing = await this.listBoxFiles(box);
    const expired = listing.items.filter((item) => item.isExpired);
    const datedDir = path.join(path.resolve(archiveBaseDir), formatDateFolder());
    if (expired.length === 0) {
      return { count: 0, errors: [], archiveDir: datedDir };
    }

    let count = 0;
    const errors: string[] = [];
    for (const item of expired) {
      try {
        await safeMovePath(item.path, datedDir);
        count += 1;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    return { count, errors, archiveDir: datedDir };
  }

  async scanDesktopItems(): Promise<DesktopImportCandidate[]> {
    const sources = getDesktopSources();

    const candidates: DesktopImportCandidate[] = [];
    for (const { dir, source } of sources) {
      try {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const lower = entry.name.toLowerCase();
          if (IGNORED_SYSTEM_FILES.has(lower) || entry.name.startsWith('~$')) continue;
          if (lower.includes('liquiddesk') || lower.includes('液态桌面')) continue;

          const fullPath = path.join(dir, entry.name);
          try {
            let stat: fs.Stats;
            try {
              stat = await fs.promises.stat(fullPath);
            } catch {
              stat = await fs.promises.lstat(fullPath);
            }
            const isDir = stat.isDirectory();
            const iconDataUrl = await getFileIconDataUrl(fullPath, stat.mtimeMs);
            candidates.push({
              name: entry.name,
              displayName: formatDisplayName(entry.name, isDir),
              path: fullPath,
              isDirectory: isDir,
              source,
              iconDataUrl
            });
          } catch {
            // 忽略无权限读取的系统项
          }
        }
      } catch {
        // 忽略目录不可读
      }
    }
    return candidates;
  }

  async searchAllBoxes(boxes: BoxConfig[], query: string): Promise<SearchHit[]> {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];

    const hits: SearchHit[] = [];
    for (const box of boxes) {
      const listing = await this.listBoxFiles(box);
      for (const item of listing.items) {
        if (
          item.displayName.toLowerCase().includes(trimmed) ||
          item.name.toLowerCase().includes(trimmed)
        ) {
          hits.push({
            boxId: box.id,
            boxTitle: box.title,
            boxType: box.type,
            accentColor: box.accentColor,
            item
          });
        }
      }
    }
    return hits.slice(0, 60);
  }

  watchBox(box: BoxConfig, onChanged: (boxId: string) => void): void {
    const resolved = path.resolve(box.folderPath);
    const existing = this.watchers.get(box.id);
    if (existing && existing.folderPath === resolved) {
      return;
    }
    if (existing) {
      this.unwatchBox(box.id);
    }
    if (!fs.existsSync(resolved)) {
      return;
    }

    const watcher = chokidar.watch(resolved, {
      depth: 0,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 120,
        pollInterval: 50
      }
    });

    const trigger = () => {
      const entry = this.watchers.get(box.id);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        onChanged(box.id);
      }, 160);
    };

    watcher.on('add', trigger).on('addDir', trigger).on('unlink', trigger).on('unlinkDir', trigger).on('change', trigger);
    this.watchers.set(box.id, { folderPath: resolved, watcher });
  }

  unwatchBox(boxId: string): void {
    const entry = this.watchers.get(boxId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    void entry.watcher.close();
    this.watchers.delete(boxId);
  }

  closeAllWatchers(): void {
    for (const boxId of Array.from(this.watchers.keys())) {
      this.unwatchBox(boxId);
    }
  }

  async migrateBoxContents(
    oldDir: string,
    newDir: string
  ): Promise<{ moved: number; errors: string[] }> {
    const src = path.resolve(oldDir);
    const dst = path.resolve(newDir);
    if (src.toLowerCase() === dst.toLowerCase() || !fs.existsSync(src)) {
      return { moved: 0, errors: [] };
    }

    await fs.promises.mkdir(dst, { recursive: true });
    let moved = 0;
    const errors: string[] = [];

    try {
      const entries = await fs.promises.readdir(src, { withFileTypes: true });
      for (const entry of entries) {
        if (IGNORED_SYSTEM_FILES.has(entry.name.toLowerCase())) continue;
        const itemPath = path.join(src, entry.name);
        try {
          await safeMovePath(itemPath, dst);
          moved += 1;
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    return { moved, errors };
  }
}
