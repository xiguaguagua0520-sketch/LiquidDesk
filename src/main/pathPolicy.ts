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
  for (let code = 68; code <= 90; code += 1) {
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

export function getDefaultNonSystemRoot(): string {
  const drives = listNonSystemDrives();
  if (drives.length === 0) {
    return 'D:\\LiquidDesk';
  }

  let bestDrive = drives[0];
  let bestFreeBytes = -1;

  for (const drive of drives) {
    try {
      const stat = fs.statfsSync(drive);
      const freeBytes = Number(stat.bavail) * Number(stat.bsize);
      if (freeBytes > bestFreeBytes) {
        bestFreeBytes = freeBytes;
        bestDrive = drive;
      }
    } catch {
      // 忽略 statfs 失败
    }
  }

  return path.join(bestDrive, 'LiquidDesk');
}

export function assertNonSystemDrivePath(targetPath: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    throw new Error('路径不能为空');
  }
  if (isSystemDrivePath(trimmed)) {
    throw new Error('自定义路径不能设置在 C 盘，请选择 D 盘、E 盘等其他磁盘目录');
  }
  return path.resolve(trimmed);
}
