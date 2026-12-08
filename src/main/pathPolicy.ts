import fs from 'node:fs';
import path from 'node:path';

export function isSystemDrivePath(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed) return false;
  if (/^c:/i.test(trimmed)) return true;

  try {
    const resolved = path.resolve(trimmed);
    const parsed = path.parse(resolved);
    return parsed.root.toUpperCase().startsWith('C:');
  } catch {
    return false;
  }
}

export function listNonSystemDrives(): string[] {
  const drives: string[] = [];
  // 优先推荐 D 盘，其余盘符依次列出（含 C 盘，自定义路径不限制盘符）
  const order = [68, ...Array.from({ length: 22 }, (_, i) => 69 + i), 67];
  for (const code of order) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(root)) {
        drives.push(root);
      }
    } catch {
      // 忽略不可访问盘符
    }
  }
  return drives;
}

export function isInsideAppInstallDir(targetPath: string, installDirOverride?: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed) return false;
  let installDir = installDirOverride;
  if (!installDir) {
    // 仅在打包版（可执行文件位于独立安装目录）中校验安装目录隔离
    const exeName = path.basename(process.execPath).toLowerCase();
    if (exeName !== 'electron.exe' && exeName !== 'node.exe') {
      installDir = path.dirname(process.execPath);
    }
  }
  if (!installDir) return false;

  const normTarget = path.resolve(trimmed).replace(/[\\/]+$/, '').toLowerCase();
  const normInstall = path.resolve(installDir).replace(/[\\/]+$/, '').toLowerCase();
  if (!normInstall || normInstall.length <= 3) return false; // 忽略盘符根目录
  return (
    normTarget === normInstall ||
    normTarget.startsWith(`${normInstall}${path.sep}`) ||
    normInstall.startsWith(`${normTarget}${path.sep}`)
  );
}

export function getDefaultNonSystemRoot(): string {
  // 默认优先使用 D:\LiquidDeskData（与程序安装目录 LiquidDesk 名称隔离，避免覆盖升级冲突）
  if (fs.existsSync('D:\\')) {
    return 'D:\\LiquidDeskData';
  }
  const drives = listNonSystemDrives();
  if (drives.length > 0) {
    return path.join(drives[0], 'LiquidDeskData');
  }
  return 'D:\\LiquidDeskData';
}

export function assertNonSystemDrivePath(targetPath: string, installDirOverride?: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    throw new Error('路径不能为空');
  }
  if (isInsideAppInstallDir(trimmed, installDirOverride)) {
    throw new Error('不能将收纳目录放在软件安装目录内（更新覆盖安装时会清空程序目录），请选择独立文件夹，例如 D:\\LiquidDeskData');
  }
  return path.resolve(trimmed);
}
