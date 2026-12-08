import fs from 'node:fs';
import path from 'node:path';

export const IGNORED_SYSTEM_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store', 'icon\r']);

export function isSubPathOrSame(src: string, targetDir: string): boolean {
  const normSrc = path.resolve(src).toLowerCase();
  const normTarget = path.resolve(targetDir).toLowerCase();
  return normTarget === normSrc || normTarget.startsWith(`${normSrc}${path.sep}`);
}

export function resolveUniquePath(dirPath: string, fileName: string, isDir = false): string {
  const candidate = path.join(dirPath, fileName);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }

  const ext = isDir ? '' : path.extname(fileName);
  const base = isDir ? fileName : fileName.slice(0, fileName.length - ext.length);

  let counter = 1;
  while (counter < 9999) {
    const nextName = `${base} (${counter})${ext}`;
    const nextPath = path.join(dirPath, nextName);
    if (!fs.existsSync(nextPath)) {
      return nextPath;
    }
    counter += 1;
  }
  return path.join(dirPath, `${base} (${Date.now()})${ext}`);
}

export interface MovePathOptions {
  /** 同名文件已存在时原地原子覆盖更新，避免 PS/AI/C4D 等反复 Ctrl+S 产生 (1)(2)(3) 副本 */
  overwriteSameFile?: boolean;
}

export async function safeMovePath(
  srcPath: string,
  destDir: string,
  options?: MovePathOptions
): Promise<string> {
  await fs.promises.mkdir(destDir, { recursive: true });
  const stat = await fs.promises.lstat(srcPath);
  if (stat.isDirectory() && isSubPathOrSame(srcPath, destDir)) {
    throw new Error('不能将文件夹移动到自身或其子目录中');
  }

  const fileName = path.basename(srcPath);
  const exactDest = path.join(destDir, fileName);

  // 同名普通文件原地原子覆盖更新（防止重复保存生成 (1)(2)(3) 副本）
  if (
    options?.overwriteSameFile &&
    !stat.isDirectory() &&
    fs.existsSync(exactDest) &&
    !fs.lstatSync(exactDest).isDirectory()
  ) {
    const stagePath = path.join(destDir, `.liquiddesk-swap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp`);
    await fs.promises.cp(srcPath, stagePath, { preserveTimestamps: true });
    try {
      await fs.promises.rm(srcPath, { force: true });
    } catch (rmErr) {
      await fs.promises.rm(stagePath, { force: true }).catch(() => undefined);
      throw rmErr;
    }
    try {
      await fs.promises.rename(stagePath, exactDest);
    } catch {
      await fs.promises.copyFile(stagePath, exactDest);
      await fs.promises.rm(stagePath, { force: true }).catch(() => undefined);
    }
    return exactDest;
  }

  const destPath = resolveUniquePath(destDir, fileName, stat.isDirectory());

  try {
    await fs.promises.rename(srcPath, destPath);
    return destPath;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      await fs.promises.cp(srcPath, destPath, { recursive: true, preserveTimestamps: true });
      try {
        await fs.promises.rm(srcPath, { recursive: true, force: true });
      } catch (rmErr) {
        await fs.promises.rm(destPath, { recursive: true, force: true }).catch(() => {
          // 忽略回滚清理异常
        });
        throw rmErr;
      }
      return destPath;
    }
    throw err;
  }
}

export async function safeCopyPath(srcPath: string, destDir: string): Promise<string> {
  await fs.promises.mkdir(destDir, { recursive: true });
  const stat = await fs.promises.lstat(srcPath);
  if (stat.isDirectory() && isSubPathOrSame(srcPath, destDir)) {
    throw new Error('不能将文件夹复制到自身或其子目录中');
  }

  const fileName = path.basename(srcPath);
  const destPath = resolveUniquePath(destDir, fileName, stat.isDirectory());
  await fs.promises.cp(srcPath, destPath, { recursive: true, preserveTimestamps: true });
  return destPath;
}

export function formatDateFolder(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function createUniqueFolder(dirPath: string, preferredName = '新建文件夹'): Promise<string> {
  await fs.promises.mkdir(dirPath, { recursive: true });
  const cleanName = preferredName.replace(/[\\/:*?"<>|]/g, '_').trim() || '新建文件夹';
  const target = resolveUniquePath(dirPath, cleanName, true);
  await fs.promises.mkdir(target, { recursive: true });
  return target;
}

export async function createUniqueTextFile(dirPath: string, preferredName = '临时便签.txt'): Promise<string> {
  await fs.promises.mkdir(dirPath, { recursive: true });
  const cleanName = preferredName.replace(/[\\/:*?"<>|]/g, '_').trim() || '临时便签.txt';
  const withExt = path.extname(cleanName) ? cleanName : `${cleanName}.txt`;
  const target = resolveUniquePath(dirPath, withExt, false);
  await fs.promises.writeFile(target, '', 'utf-8');
  return target;
}

export async function safeRenameItem(oldPath: string, newName: string): Promise<string> {
  const sanitized = newName.replace(/[\\/:*?"<>|]/g, '_').trim();
  if (!sanitized) {
    throw new Error('名称不能为空');
  }
  const dir = path.dirname(oldPath);
  const wasLnk = oldPath.toLowerCase().endsWith('.lnk');
  const finalName = wasLnk && !sanitized.toLowerCase().endsWith('.lnk') ? `${sanitized}.lnk` : sanitized;
  const targetPath = path.join(dir, finalName);

  if (path.resolve(targetPath).toLowerCase() === path.resolve(oldPath).toLowerCase()) {
    await fs.promises.rename(oldPath, targetPath);
    return targetPath;
  }
  if (fs.existsSync(targetPath)) {
    throw new Error(`已存在同名项目 "${finalName}"`);
  }
  await fs.promises.rename(oldPath, targetPath);
  return targetPath;
}
