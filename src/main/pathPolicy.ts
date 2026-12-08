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

export function getDefaultNonSystemRoot(): string {
  // 默认优先使用 D:\LiquidDesk；若无 D 盘则回退到其他可用非系统盘或 C:\LiquidDesk
  if (fs.existsSync('D:\\')) {
    return 'D:\\LiquidDesk';
  }
  const drives = listNonSystemDrives();
  if (drives.length > 0) {
    return path.join(drives[0], 'LiquidDesk');
  }
  return 'D:\\LiquidDesk';
}

export function assertNonSystemDrivePath(targetPath: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    throw new Error('路径不能为空');
  }
  return path.resolve(trimmed);
}
