import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, BoxConfig, OrganizeMode, OrganizeRule } from '../shared/types';
import { IGNORED_SYSTEM_FILES } from './fileOps';

export const TEMP_DOWNLOAD_EXTS = new Set([
  '.crdownload',
  '.part',
  '.tmp',
  '.downloading',
  '.opdownload',
  '.psdtmp',
  '.autosave',
  '.swp'
]);

export function isIgnoredForAutoOrganize(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (IGNORED_SYSTEM_FILES.has(lower)) return true;
  if (fileName.startsWith('~$') || fileName.startsWith('~') || lower.startsWith('.liquiddesk-')) return true;
  if (lower.includes('liquiddesk') || lower.includes('液态桌面')) return true;

  const ext = path.extname(lower);
  if (TEMP_DOWNLOAD_EXTS.has(ext)) return true;
  return false;
}

export function parseExtensionsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，;；\s]+/)
        .map((token) => token.trim().toLowerCase())
        .filter(Boolean)
        .map((token) => (token.startsWith('.') ? token : `.${token}`))
    )
  );
}

export function matchOrganizeRule(
  fileName: string,
  isDirectory: boolean,
  rules: OrganizeRule[],
  boxes: BoxConfig[]
): { rule: OrganizeRule; targetBox: BoxConfig } | null {
  if (boxes.length === 0) return null;
  if (isIgnoredForAutoOrganize(fileName)) return null;

  const ext = isDirectory ? '' : path.extname(fileName).toLowerCase();

  for (const rule of rules) {
    if (!rule.enabled) continue;

    let matched = false;
    if (rule.matchType === 'folders') {
      matched = isDirectory;
    } else if (rule.matchType === 'extensions') {
      matched = !isDirectory && rule.extensions.some((e) => e.toLowerCase() === ext);
    } else if (rule.matchType === 'fallback') {
      matched = true;
    }

    if (!matched) continue;

    const targetBox = boxes.find((b) => b.id === rule.targetBoxId) || boxes[0];
    if (!targetBox) return null;
    return { rule, targetBox };
  }

  return null;
}

const DIRECT_SHORTCUT_EXTS = new Set(['.lnk', '.url', '.appref-ms']);

export function computeExpectedBoxFileName(fileName: string, mode: OrganizeMode): string {
  const ext = path.extname(fileName).toLowerCase();
  if (mode === 'shortcut' && !DIRECT_SHORTCUT_EXTS.has(ext)) {
    const base = path.basename(fileName, ext) || fileName;
    return `${base}.lnk`;
  }
  return fileName;
}

export function isAlreadyInAnyBox(cfg: Pick<AppConfig, 'boxes'>, fileName: string, mode: OrganizeMode): boolean {
  const expected = computeExpectedBoxFileName(fileName, mode);
  return cfg.boxes.some((box) => fs.existsSync(path.join(box.folderPath, expected)));
}

export function isShortcutOnlyFolder(dirPath: string): boolean {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    let shortcutCount = 0;
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (IGNORED_SYSTEM_FILES.has(lower) || entry.name.startsWith('~$')) {
        continue;
      }
      if (entry.isDirectory()) return false;
      const ext = path.extname(entry.name).toLowerCase();
      if (!DIRECT_SHORTCUT_EXTS.has(ext)) return false;
      shortcutCount += 1;
    }
    return shortcutCount > 0;
  } catch {
    return false;
  }
}
