import { app, nativeImage, shell, type NativeImage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { renderBoxThumbnail } from './previewService';

const MAX_CACHE = 600;
const iconCache = new Map<string, string>();
const dragImageCache = new Map<string, NativeImage>();

// 纯代码生成 PNG 图像，避免依赖外部静态图标资源
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Buffer): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

let fallbackDragImage: NativeImage | null = null;
let cachedTrayIcon: NativeImage | null = null;

function buildLiquidTilePng(size: number): Buffer {
  const rgba = Buffer.alloc(size * size * 4);
  const r = size * 0.24;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(0, Math.abs(x - (size - 1) / 2) - ((size - 1) / 2 - r));
      const dy = Math.max(0, Math.abs(y - (size - 1) / 2) - ((size - 1) / 2 - r));
      const dist = Math.hypot(dx, dy);

      if (dist > r + 0.6) {
        rgba[idx + 3] = 0;
        continue;
      }

      const edgeAlpha = dist > r - 0.6 ? Math.max(0, Math.min(1, r + 0.6 - dist)) : 1;
      const t = (x + y) / (2 * size);

      // 液态玻璃渐变：蓝青 -> 紫罗兰 + 顶部镜面高光
      let red = Math.round(70 + t * 115);
      let green = Math.round(165 - t * 45);
      let blue = Math.round(250 - t * 15);
      let alpha = Math.round(230 * edgeAlpha);

      const borderDist = Math.abs(dist - (r - 0.8));
      if (borderDist < 1.3 || (y < 3 && dx < (size - 1) / 2 - r + 2)) {
        red = Math.min(255, red + 75);
        green = Math.min(255, green + 75);
        blue = Math.min(255, blue + 75);
        alpha = Math.min(255, Math.round(250 * edgeAlpha));
      }

      rgba[idx] = red;
      rgba[idx + 1] = green;
      rgba[idx + 2] = blue;
      rgba[idx + 3] = alpha;
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

export function getFallbackDragImage(): NativeImage {
  if (!fallbackDragImage) {
    fallbackDragImage = nativeImage.createFromBuffer(buildLiquidTilePng(32));
  }
  return fallbackDragImage;
}

export function createTrayIcon(): NativeImage {
  if (!cachedTrayIcon) {
    cachedTrayIcon = nativeImage.createFromBuffer(buildLiquidTilePng(32));
  }
  return cachedTrayIcon;
}

export function getAppIconPath(): string {
  const assetIco = path.join(app.getAppPath(), 'assets', 'app-icon.ico');
  if (fs.existsSync(assetIco)) {
    return assetIco;
  }
  return ensureTrayIconFile();
}

export function ensureTrayIconFile(): string {
  const assetIco = path.join(app.getAppPath(), 'assets', 'app-icon.ico');
  if (fs.existsSync(assetIco)) {
    return assetIco;
  }

  const icoPath = path.join(app.getPath('userData'), 'tray-icon.ico');
  const png = buildLiquidTilePng(32);

  // 标准 Windows ICO 头 (6 字节 ICONDIR + 16 字节 ICONDIRENTRY) 内嵌 PNG 数据
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: 1 = ICO
  header.writeUInt16LE(1, 4); // Image count: 1
  header[6] = 32; // Width
  header[7] = 32; // Height
  header[8] = 0; // Color palette
  header[9] = 0; // Reserved
  header.writeUInt16LE(1, 10); // Color planes
  header.writeUInt16LE(32, 12); // Bits per pixel
  header.writeUInt32LE(png.length, 14); // Image byte size
  header.writeUInt32LE(22, 18); // Image offset

  fs.mkdirSync(path.dirname(icoPath), { recursive: true });
  fs.writeFileSync(icoPath, Buffer.concat([header, png]));
  return icoPath;
}

interface Win32IconBindings {
  sizeofBitmap: number;
  sizeofShFileInfo: number;
  PrivateExtractIconsW: (
    szFileName: string,
    nIconIndex: number,
    cxIcon: number,
    cyIcon: number,
    phicon: number[],
    piconid: number[],
    nIcons: number,
    flags: number
  ) => number;
  GetIconInfo: (hIcon: number, piconinfo: Record<string, number>) => boolean;
  DestroyIcon: (hIcon: number) => boolean;
  GetObjectW: (h: number, c: number, pv: Record<string, number>) => number;
  CreateCompatibleDC: (hdc: number) => number;
  DeleteDC: (hdc: number) => boolean;
  DeleteObject: (ho: number) => boolean;
  GetDIBits: (
    hdc: number,
    hbm: number,
    start: number,
    cLines: number,
    lpvBits: Buffer,
    lpbmi: Buffer,
    usage: number
  ) => number;
  SHGetFileInfoW: (
    pszPath: string,
    dwFileAttributes: number,
    psfi: Record<string, unknown>,
    cbFileInfo: number,
    uFlags: number
  ) => number;
}

let win32IconBindings: Win32IconBindings | null = null;
let win32IconLoadAttempted = false;

function getWin32IconBindings(): Win32IconBindings | null {
  if (win32IconLoadAttempted) return win32IconBindings;
  win32IconLoadAttempted = true;
  if (process.platform !== 'win32') return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const gdi32 = koffi.load('gdi32.dll');
    const shell32 = koffi.load('shell32.dll');

    const ICONINFO = koffi.struct('LIQUIDDESK_ICONINFO', {
      fIcon: 'int32',
      xHotspot: 'uint32',
      yHotspot: 'uint32',
      hbmMask: 'intptr_t',
      hbmColor: 'intptr_t'
    });

    const BITMAP = koffi.struct('LIQUIDDESK_BITMAP', {
      bmType: 'int32',
      bmWidth: 'int32',
      bmHeight: 'int32',
      bmWidthBytes: 'int32',
      bmPlanes: 'uint16',
      bmBitsPixel: 'uint16',
      bmBits: 'void*'
    });

    const SHFILEINFOW = koffi.struct('LIQUIDDESK_SHFILEINFOW', {
      hIcon: 'intptr_t',
      iIcon: 'int32',
      dwAttributes: 'uint32',
      szDisplayName: koffi.array('uint16', 260),
      szTypeName: koffi.array('uint16', 80)
    });

    const PrivateExtractIconsW = user32.func(
      'uint32_t __stdcall PrivateExtractIconsW(const char16_t* szFileName, int nIconIndex, int cxIcon, int cyIcon, _Out_ intptr_t* phicon, _Out_ uint32_t* piconid, uint32_t nIcons, uint32_t flags)'
    );
    const GetIconInfo = user32.func('bool __stdcall GetIconInfo(intptr_t hIcon, _Out_ LIQUIDDESK_ICONINFO* piconinfo)');
    const DestroyIcon = user32.func('bool __stdcall DestroyIcon(intptr_t hIcon)');

    const GetObjectW = gdi32.func('int __stdcall GetObjectW(intptr_t h, int c, _Out_ LIQUIDDESK_BITMAP* pv)');
    const CreateCompatibleDC = gdi32.func('intptr_t __stdcall CreateCompatibleDC(intptr_t hdc)');
    const DeleteDC = gdi32.func('bool __stdcall DeleteDC(intptr_t hdc)');
    const DeleteObject = gdi32.func('bool __stdcall DeleteObject(intptr_t ho)');
    const GetDIBits = gdi32.func(
      'int __stdcall GetDIBits(intptr_t hdc, intptr_t hbm, uint32_t start, uint32_t cLines, void* lpvBits, void* lpbmi, uint32_t usage)'
    );
    const SHGetFileInfoW = shell32.func(
      'intptr_t __stdcall SHGetFileInfoW(const char16_t* pszPath, uint32_t dwFileAttributes, _Out_ LIQUIDDESK_SHFILEINFOW* psfi, uint32_t cbFileInfo, uint32_t uFlags)'
    );

    win32IconBindings = {
      sizeofBitmap: koffi.sizeof(BITMAP),
      sizeofShFileInfo: koffi.sizeof(SHFILEINFOW),
      PrivateExtractIconsW,
      GetIconInfo,
      DestroyIcon,
      GetObjectW,
      CreateCompatibleDC,
      DeleteDC,
      DeleteObject,
      GetDIBits,
      SHGetFileInfoW
    };
  } catch {
    win32IconBindings = null;
  }

  return win32IconBindings;
}

function extractWinIconPng(filePath: string, iconIndex = 0, desiredSize = 64): Buffer | null {
  const api = getWin32IconBindings();
  if (!api) return null;

  const phicon = [0];
  const piconid = [0];
  let hIcon = 0;
  let hbmColor = 0;
  let hbmMask = 0;
  let hdc = 0;

  try {
    const count = api.PrivateExtractIconsW(filePath, iconIndex, desiredSize, desiredSize, phicon, piconid, 1, 0);
    hIcon = phicon[0] || 0;
    if (count === 0 || !hIcon) return null;

    const iconInfo: Record<string, number> = {};
    if (!api.GetIconInfo(hIcon, iconInfo)) return null;
    hbmColor = iconInfo.hbmColor || 0;
    hbmMask = iconInfo.hbmMask || 0;
    if (!hbmColor) return null;

    const bm: Record<string, number> = {};
    if (api.GetObjectW(hbmColor, api.sizeofBitmap, bm) <= 0) return null;
    const w = bm.bmWidth || 0;
    const h = bm.bmHeight || 0;
    if (w <= 0 || h <= 0 || w > 512 || h > 512) return null;

    hdc = api.CreateCompatibleDC(0);
    if (!hdc) return null;

    const bmi = Buffer.alloc(40);
    bmi.writeUInt32LE(40, 0); // biSize
    bmi.writeInt32LE(w, 4); // biWidth
    bmi.writeInt32LE(-h, 8); // top-down DIB
    bmi.writeUInt16LE(1, 12); // biPlanes
    bmi.writeUInt16LE(32, 14); // biBitCount
    bmi.writeUInt32LE(0, 16); // BI_RGB

    const colorBuf = Buffer.alloc(w * h * 4);
    if (api.GetDIBits(hdc, hbmColor, 0, h, colorBuf, bmi, 0) <= 0) return null;

    let hasAlpha = false;
    for (let i = 3; i < colorBuf.length; i += 4) {
      if (colorBuf[i] !== 0) {
        hasAlpha = true;
        break;
      }
    }

    let maskBuf: Buffer | null = null;
    if (!hasAlpha && hbmMask) {
      maskBuf = Buffer.alloc(w * h * 4);
      if (api.GetDIBits(hdc, hbmMask, 0, h, maskBuf, bmi, 0) <= 0) {
        maskBuf = null;
      }
    }

    const rgba = Buffer.alloc(w * h * 4);
    let visiblePixels = 0;
    for (let i = 0; i < colorBuf.length; i += 4) {
      const b = colorBuf[i];
      const g = colorBuf[i + 1];
      const r = colorBuf[i + 2];
      const a = hasAlpha ? colorBuf[i + 3] : maskBuf ? (maskBuf[i] === 0 ? 255 : 0) : 255;

      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = a;
      if (a > 0) visiblePixels++;
    }

    if (visiblePixels === 0) return null;
    return encodeRgbaPng(w, h, rgba);
  } catch {
    return null;
  } finally {
    if (hbmColor) {
      try {
        api.DeleteObject(hbmColor);
      } catch {
        // ignore
      }
    }
    if (hbmMask) {
      try {
        api.DeleteObject(hbmMask);
      } catch {
        // ignore
      }
    }
    if (hdc) {
      try {
        api.DeleteDC(hdc);
      } catch {
        // ignore
      }
    }
    if (hIcon) {
      try {
        api.DestroyIcon(hIcon);
      } catch {
        // ignore
      }
    }
  }
}

function expandEnvAndResolve(rawPath?: string): string | null {
  if (!rawPath) return null;
  let cleaned = rawPath.trim();
  if (!cleaned) return null;
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return null;

  const envMap = new Map<string, string>();
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') {
      envMap.set(k.toLowerCase(), v);
    }
  }

  const expanded = cleaned.replace(/%([^%]+)%/g, (match, name: string) => {
    return envMap.get(name.toLowerCase()) ?? match;
  });

  if (fs.existsSync(expanded)) {
    return expanded;
  }

  const pf86Prefix = 'c:\\program files (x86)\\';
  const pfPrefix = 'c:\\program files\\';
  const lower = expanded.toLowerCase();
  if (lower.startsWith(pf86Prefix)) {
    const alt = 'C:\\Program Files\\' + expanded.slice(pf86Prefix.length);
    if (fs.existsSync(alt)) return alt;
  } else if (lower.startsWith(pfPrefix)) {
    const alt = 'C:\\Program Files (x86)\\' + expanded.slice(pfPrefix.length);
    if (fs.existsSync(alt)) return alt;
  }

  return null;
}

const WIN_BINARY_ICON_EXTS = new Set(['.exe', '.dll', '.ico', '.icl', '.scr', '.cpl']);
const IMAGE_ICON_EXTS = new Set(['.png', '.jpg', '.jpeg', '.jfif', '.bmp', '.webp', '.gif']);
const RICH_THUMB_EXTS = new Set(['.psd', '.psb', '.tif', '.tiff']);
const PDF_THUMB_EXTS = new Set(['.ai', '.pdf']);

function getThumbCachePath(filePath: string, mtimeMs: number): string {
  const dir = path.join(app.getPath('userData'), 'thumb-cache');
  const hash = crypto
    .createHash('sha1')
    .update(`${path.resolve(filePath).toLowerCase()}::${Math.floor(mtimeMs)}`)
    .digest('hex');
  return path.join(dir, `${hash}.png`);
}

function readDiskThumb(filePath: string, mtimeMs: number): NativeImage | null {
  try {
    const cacheFile = getThumbCachePath(filePath, mtimeMs);
    if (!fs.existsSync(cacheFile)) return null;
    const img = nativeImage.createFromPath(cacheFile);
    return img.isEmpty() ? null : img;
  } catch {
    return null;
  }
}

function writeDiskThumb(filePath: string, mtimeMs: number, img: NativeImage): void {
  try {
    const cacheFile = getThumbCachePath(filePath, mtimeMs);
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, img.toPNG());
  } catch {
    // 忽略磁盘缓存写入失败
  }
}

export function saveDiskThumbDataUrl(filePath: string, mtimeMs: number, dataUrl: string): void {
  try {
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl);
    if (!match) return;
    const buf = Buffer.from(match[1], 'base64');
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return;
    writeDiskThumb(filePath, mtimeMs, img);
    const key = `v4::${filePath}::${Math.floor(mtimeMs)}`;
    iconCache.set(key, dataUrl);
    dragImageCache.set(
      path.resolve(filePath).toLowerCase(),
      img.resize({ width: 48, height: 48, quality: 'good' })
    );
  } catch {
    // 忽略保存异常
  }
}

function resizeThumbIfNeeded(img: NativeImage, maxDim = 160): NativeImage {
  const s = img.getSize();
  const longest = Math.max(s.width, s.height);
  if (longest <= maxDim || longest === 0) return img;
  const scale = maxDim / longest;
  return img.resize({
    width: Math.max(1, Math.round(s.width * scale)),
    height: Math.max(1, Math.round(s.height * scale)),
    quality: 'good'
  });
}

function decodeUtf16Chars(chars: unknown): string {
  if (!Array.isArray(chars)) return '';
  let out = '';
  for (const c of chars) {
    if (typeof c !== 'number' || c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function extractFolderIconPng(dirPath: string): Buffer | null {
  const api = getWin32IconBindings();
  if (!api) return null;

  try {
    const info: Record<string, unknown> = {};
    const ok = api.SHGetFileInfoW(dirPath, 0x10, info, api.sizeofShFileInfo, 0x1000);
    if (ok) {
      const iconFile = decodeUtf16Chars(info.szDisplayName).trim();
      const iIcon = typeof info.iIcon === 'number' ? info.iIcon : -3;
      if (iconFile) {
        const png = extractWinIconPng(iconFile, iIcon, 64);
        if (png) return png;
      }
    }
  } catch {
    // fallback below
  }

  return extractWinIconPng('C:\\Windows\\System32\\imageres.dll', -3, 64);
}

const inFlightThumbs = new Set<string>();
const resolvedRichThumbKeys = new Set<string>();

function scheduleRichThumbWarm(
  filePath: string,
  mtimeMs: number,
  onReady?: () => void
): void {
  const key = `${path.resolve(filePath).toLowerCase()}::${Math.floor(mtimeMs)}`;
  if (inFlightThumbs.has(key)) return;
  inFlightThumbs.add(key);
  void renderBoxThumbnail(filePath, 160)
    .then((rendered) => {
      if (rendered && !rendered.isEmpty()) {
        writeDiskThumb(filePath, mtimeMs, rendered);
        const cacheKey = `v4::${filePath}::${Math.floor(mtimeMs)}`;
        resolvedRichThumbKeys.add(cacheKey);
        iconCache.set(cacheKey, rendered.toDataURL());
        dragImageCache.set(
          path.resolve(filePath).toLowerCase(),
          rendered.resize({ width: 48, height: 48, quality: 'good' })
        );
        onReady?.();
      }
    })
    .catch(() => {
      // ignore
    })
    .finally(() => {
      inFlightThumbs.delete(key);
    });
}

async function extractIconFromSource(
  sourcePath: string,
  iconIndex = 0,
  onAsyncThumbReady?: () => void
): Promise<NativeImage | null> {
  try {
    if (fs.existsSync(sourcePath) && fs.statSync(sourcePath).isDirectory()) {
      const folderPng = extractFolderIconPng(sourcePath);
      if (folderPng) {
        const img = nativeImage.createFromBuffer(folderPng);
        if (!img.isEmpty()) return img;
      }
    }
  } catch {
    // fallback below
  }

  const ext = path.extname(sourcePath).toLowerCase();

  if (WIN_BINARY_ICON_EXTS.has(ext)) {
    const png = extractWinIconPng(sourcePath, iconIndex, 64);
    if (png) {
      const img = nativeImage.createFromBuffer(png);
      if (!img.isEmpty()) return img;
    }
    if (ext === '.ico') {
      try {
        const img = nativeImage.createFromPath(sourcePath);
        if (!img.isEmpty()) return img;
      } catch {
        // ignore
      }
    }
  }

  if (IMAGE_ICON_EXTS.has(ext)) {
    try {
      const img = nativeImage.createFromPath(sourcePath);
      if (!img.isEmpty()) return resizeThumbIfNeeded(img, 160);
    } catch {
      // ignore
    }
  }

  if (RICH_THUMB_EXTS.has(ext)) {
    try {
      const mtimeMs = fs.statSync(sourcePath).mtimeMs;
      const diskHit = readDiskThumb(sourcePath, mtimeMs);
      if (diskHit) return diskHit;

      // PSD/PSB 内置缩略图通常在 2~20ms 内即可解出，优先快速直出；超时或大 TIFF 走后台异步生成
      if (ext === '.psd' || ext === '.psb') {
        const fast = await Promise.race<NativeImage | null>([
          renderBoxThumbnail(sourcePath, 160).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 350))
        ]);
        if (fast && !fast.isEmpty()) {
          writeDiskThumb(sourcePath, mtimeMs, fast);
          resolvedRichThumbKeys.add(`v4::${sourcePath}::${Math.floor(mtimeMs)}`);
          return fast;
        }
      }

      scheduleRichThumbWarm(sourcePath, mtimeMs, onAsyncThumbReady);
    } catch {
      // ignore
    }
  }

  if (PDF_THUMB_EXTS.has(ext)) {
    try {
      const mtimeMs = fs.statSync(sourcePath).mtimeMs;
      const diskHit = readDiskThumb(sourcePath, mtimeMs);
      if (diskHit) return diskHit;
    } catch {
      // ignore
    }
  }

  if (iconIndex === 0) {
    try {
      const img = await app.getFileIcon(sourcePath, { size: 'large' });
      if (!img.isEmpty()) return img;
    } catch {
      // ignore
    }
  }

  return null;
}

async function resolveShortcutAndExtractIcon(
  filePath: string,
  depth = 0,
  onAsyncThumbReady?: () => void
): Promise<NativeImage | null> {
  if (depth > 2) return null;
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.lnk') {
    try {
      const shortcut = shell.readShortcutLink(filePath);
      if (shortcut.icon) {
        const iconPath = expandEnvAndResolve(shortcut.icon);
        if (iconPath) {
          const img = await extractIconFromSource(iconPath, shortcut.iconIndex ?? 0, onAsyncThumbReady);
          if (img && !img.isEmpty()) return img;
        }
      }
      if (shortcut.target) {
        const targetPath = expandEnvAndResolve(shortcut.target);
        if (targetPath) {
          const targetExt = path.extname(targetPath).toLowerCase();
          if (targetExt === '.lnk' || targetExt === '.url') {
            const nested = await resolveShortcutAndExtractIcon(targetPath, depth + 1, onAsyncThumbReady);
            if (nested && !nested.isEmpty()) return nested;
          } else {
            const img = await extractIconFromSource(targetPath, 0, onAsyncThumbReady);
            if (img && !img.isEmpty()) return img;
          }
        }
      }
    } catch {
      // ignore malformed .lnk
    }
  } else if (ext === '.url') {
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 0 && stat.size < 65536) {
        const text = await fs.promises.readFile(filePath, 'utf8');
        const iconFileMatch = text.match(/^\s*IconFile\s*=\s*(.+)\s*$/im);
        const iconIndexMatch = text.match(/^\s*IconIndex\s*=\s*(-?\d+)\s*$/im);
        if (iconFileMatch?.[1]) {
          const iconPath = expandEnvAndResolve(iconFileMatch[1]);
          const iconIdx = iconIndexMatch?.[1] ? Number.parseInt(iconIndexMatch[1], 10) || 0 : 0;
          if (iconPath) {
            const img = await extractIconFromSource(iconPath, iconIdx, onAsyncThumbReady);
            if (img && !img.isEmpty()) return img;
          }
        }
      }
    } catch {
      // ignore malformed .url
    }
  } else {
    const img = await extractIconFromSource(filePath, 0, onAsyncThumbReady);
    if (img && !img.isEmpty()) return img;
  }

  try {
    const fallback = await app.getFileIcon(filePath, { size: 'large' });
    if (!fallback.isEmpty()) return fallback;
  } catch {
    // ignore
  }

  return null;
}

export async function getFileIconDataUrl(
  filePath: string,
  mtimeMs: number,
  onAsyncThumbReady?: () => void
): Promise<string> {
  const key = `v4::${filePath}::${Math.floor(mtimeMs)}`;
  const hit = iconCache.get(key);
  if (hit) {
    iconCache.delete(key);
    iconCache.set(key, hit);
    return hit;
  }

  try {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.svg') {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 0 && stat.size <= 2 * 1024 * 1024) {
        const text = await fs.promises.readFile(filePath, 'utf-8');
        const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
        iconCache.set(key, svgUrl);
        return svgUrl;
      }
    }

    const img = await resolveShortcutAndExtractIcon(filePath, 0, onAsyncThumbReady);
    if (img && !img.isEmpty()) {
      // 如果后台异步缩略图已先完成写入，禁止用较慢的系统默认图标覆盖
      if (resolvedRichThumbKeys.has(key) && iconCache.has(key)) {
        return iconCache.get(key)!;
      }
      const dataUrl = img.toDataURL();
      if (iconCache.size >= MAX_CACHE) {
        const oldestKey = iconCache.keys().next().value;
        if (oldestKey) iconCache.delete(oldestKey);
      }
      iconCache.set(key, dataUrl);
      const dragKey = path.resolve(filePath).toLowerCase();
      const dragImg = img.resize({ width: 48, height: 48, quality: 'good' });
      if (dragImageCache.size >= MAX_CACHE) {
        const oldestDrag = dragImageCache.keys().next().value;
        if (oldestDrag) dragImageCache.delete(oldestDrag);
      }
      dragImageCache.set(dragKey, dragImg);
      return dataUrl;
    }
  } catch {
    // 忽略单个文件图标获取失败
  }

  return getFallbackDragImage().toDataURL();
}

export function getCachedDragNativeImage(filePath: string): NativeImage {
  const dragKey = path.resolve(filePath).toLowerCase();
  const cached = dragImageCache.get(dragKey);
  if (cached && !cached.isEmpty()) {
    return cached;
  }
  return getFallbackDragImage();
}

export async function getDragNativeImage(filePath: string): Promise<NativeImage> {
  const cached = dragImageCache.get(path.resolve(filePath).toLowerCase());
  if (cached && !cached.isEmpty()) {
    return cached;
  }
  try {
    const img = await resolveShortcutAndExtractIcon(filePath);
    if (img && !img.isEmpty()) {
      const dragImg = img.resize({ width: 48, height: 48, quality: 'good' });
      dragImageCache.set(path.resolve(filePath).toLowerCase(), dragImg);
      return dragImg;
    }
  } catch {
    // fallback below
  }
  return getFallbackDragImage();
}
