import { app, nativeImage, type NativeImage } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PreviewResult } from '../shared/types';

const RASTER_EXTS = new Set(['.png', '.jpg', '.jpeg', '.jfif', '.webp', '.bmp', '.ico', '.gif']);
const MAX_RAW_GIF = 30 * 1024 * 1024;
const MAX_PSD_BYTES = 900 * 1024 * 1024;

function toDataUrl(img: NativeImage, preferPng: boolean): string {
  if (preferPng) return img.toDataURL();
  const jpg = img.toJPEG(92);
  return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}

function fitImage(img: NativeImage, maxDim: number): { img: NativeImage; w: number; h: number; ow: number; oh: number } {
  const size = img.getSize();
  const ow = size.width;
  const oh = size.height;
  const longest = Math.max(ow, oh);
  if (longest <= maxDim) return { img, w: ow, h: oh, ow, oh };
  const scale = maxDim / longest;
  const w = Math.max(1, Math.round(ow * scale));
  const h = Math.max(1, Math.round(oh * scale));
  return { img: img.resize({ width: w, height: h, quality: 'best' }), w, h, ow, oh };
}

// ---------- PSD / PSB 合成图解析（读取文档内置的合成预览数据） ----------

function unpackBits(src: Buffer, dstLen: number): Buffer {
  const dst = Buffer.alloc(dstLen);
  let i = 0;
  let o = 0;
  while (i < src.length && o < dstLen) {
    const n = src.readInt8(i++);
    if (n >= 0) {
      const c = n + 1;
      src.copy(dst, o, i, Math.min(i + c, src.length));
      i += c;
      o += c;
    } else if (n !== -128) {
      const c = 1 - n;
      dst.fill(src[i++], o, Math.min(o + c, dstLen));
      o += c;
    }
  }
  return dst;
}

function findPsdThumbnail(resources: Buffer): Buffer | null {
  let off = 0;
  while (off + 12 <= resources.length) {
    if (resources.toString('latin1', off, off + 4) !== '8BIM') break;
    const id = resources.readUInt16BE(off + 4);
    const nameLen = resources[off + 6];
    const nameTotal = 1 + nameLen + ((1 + nameLen) % 2);
    const sizePos = off + 6 + nameTotal;
    if (sizePos + 4 > resources.length) break;
    const size = resources.readUInt32BE(sizePos);
    const dataPos = sizePos + 4;
    if (id === 1036 && dataPos + 28 <= resources.length) {
      const fmt = resources.readUInt32BE(dataPos);
      if (fmt === 1) {
        return resources.subarray(dataPos + 28, Math.min(dataPos + size, resources.length));
      }
    }
    off = dataPos + size + (size % 2);
  }
  return null;
}

async function decodePsd(
  filePath: string,
  maxDim: number
): Promise<{ img: NativeImage; ow: number; oh: number; note?: string } | null> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const stat = await fh.stat();
    const head = Buffer.alloc(26);
    await fh.read(head, 0, 26, 0);
    if (head.toString('latin1', 0, 4) !== '8BPS') return null;

    const version = head.readUInt16BE(4);
    const channels = head.readUInt16BE(12);
    const h = head.readUInt32BE(14);
    const w = head.readUInt32BE(18);
    const depth = head.readUInt16BE(22);
    const mode = head.readUInt16BE(24);
    const big = version === 2;

    const readU32 = async (p: number): Promise<number> => {
      const b = Buffer.alloc(4);
      await fh.read(b, 0, 4, p);
      return b.readUInt32BE(0);
    };

    let pos = 26;
    const cmLen = await readU32(pos);
    pos += 4 + cmLen;
    const resLen = await readU32(pos);
    pos += 4;
    const resStart = pos;
    pos += resLen;
    let lmLen: number;
    if (big) {
      const b = Buffer.alloc(8);
      await fh.read(b, 0, 8, pos);
      lmLen = Number(b.readBigUInt64BE(0));
      pos += 8;
    } else {
      lmLen = await readU32(pos);
      pos += 4;
    }
    pos += lmLen;
    const dataStart = pos;

    const fallbackThumbnail = async () => {
      const len = Math.min(resLen, 32 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, resStart);
      const jpeg = findPsdThumbnail(buf);
      if (!jpeg) return null;
      const img = nativeImage.createFromBuffer(jpeg);
      if (img.isEmpty()) return null;
      return { img, ow: w, oh: h, note: '仅显示文档内置缩略图（未检测到可用合成图）' };
    };

    if (maxDim <= 256) {
      const fastThumb = await fallbackThumbnail();
      if (fastThumb) {
        const s = fastThumb.img.getSize();
        if (Math.max(s.width, s.height) >= 48) {
          return fastThumb;
        }
      }
    }

    const colorCh = mode === 1 ? 1 : mode === 3 ? 3 : mode === 4 ? 4 : 0;
    const bytesPer = depth === 16 ? 2 : depth === 8 ? 1 : 0;
    if (!colorCh || !bytesPer || channels < colorCh || w === 0 || h === 0) {
      return fallbackThumbnail();
    }
    if (w * h * bytesPer * colorCh > MAX_PSD_BYTES || stat.size < dataStart + 2) {
      return fallbackThumbnail();
    }

    const cmpBuf = Buffer.alloc(2);
    await fh.read(cmpBuf, 0, 2, dataStart);
    const compression = cmpBuf.readUInt16BE(0);
    if (compression !== 0 && compression !== 1) {
      return fallbackThumbnail();
    }

    const step = Math.max(1, Math.ceil(Math.max(w, h) / maxDim));
    const ow = Math.max(1, Math.floor(w / step));
    const oh = Math.max(1, Math.floor(h / step));
    const rowBytes = w * bytesPer;
    const planeBytes = rowBytes * h;

    let rowOffsets: number[] | null = null;
    let rowLengths: number[] | null = null;
    if (compression === 1) {
      const entrySize = big ? 4 : 2;
      const count = channels * h;
      const table = Buffer.alloc(count * entrySize);
      await fh.read(table, 0, table.length, dataStart + 2);
      rowOffsets = new Array(count);
      rowLengths = new Array(count);
      let acc = dataStart + 2 + table.length;
      for (let i = 0; i < count; i++) {
        const len = big ? table.readUInt32BE(i * 4) : table.readUInt16BE(i * 2);
        rowOffsets[i] = acc;
        rowLengths[i] = len;
        acc += len;
      }
    }

    const readRow = async (channel: number, y: number): Promise<Buffer> => {
      if (compression === 0) {
        const buf = Buffer.alloc(rowBytes);
        await fh.read(buf, 0, rowBytes, dataStart + 2 + channel * planeBytes + y * rowBytes);
        return buf;
      }
      const idx = channel * h + y;
      const len = rowLengths![idx];
      const src = Buffer.alloc(len);
      await fh.read(src, 0, len, rowOffsets![idx]);
      return unpackBits(src, rowBytes);
    };

    const out = Buffer.alloc(ow * oh * 4);
    for (let oy = 0; oy < oh; oy++) {
      const y = Math.min(h - 1, oy * step);
      const rows: Buffer[] = [];
      for (let c = 0; c < colorCh; c++) {
        rows.push(await readRow(c, y));
      }
      for (let ox = 0; ox < ow; ox++) {
        const sx = Math.min(w - 1, ox * step) * bytesPer;
        const o = (oy * ow + ox) * 4;
        let r: number;
        let g: number;
        let b: number;
        if (colorCh === 1) {
          r = g = b = rows[0][sx];
        } else if (colorCh === 3) {
          r = rows[0][sx];
          g = rows[1][sx];
          b = rows[2][sx];
        } else {
          const k = rows[3][sx];
          r = Math.round((rows[0][sx] * k) / 255);
          g = Math.round((rows[1][sx] * k) / 255);
          b = Math.round((rows[2][sx] * k) / 255);
        }
        out[o] = b;
        out[o + 1] = g;
        out[o + 2] = r;
        out[o + 3] = 255;
      }
    }

    const img = nativeImage.createFromBitmap(out, { width: ow, height: oh });
    return { img, ow: w, oh: h };
  } finally {
    await fh.close();
  }
}

// ---------- TIFF（借助系统 System.Drawing 解码） ----------

const TIFF_SCRIPT = `param($in,$out,$max)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($in)
$w = $img.Width
$h = $img.Height
$s = [Math]::Min(1.0, [double]$max / [Math]::Max($w, $h))
$nw = [int][Math]::Max(1, [Math]::Round($w * $s))
$nh = [int][Math]::Max(1, [Math]::Round($h * $s))
$bmp = New-Object System.Drawing.Bitmap($nw, $nh, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($img, 0, 0, $nw, $nh)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose(); $img.Dispose()
Write-Output "$w,$h"
`;

function decodeTiff(
  filePath: string,
  maxDim: number
): Promise<{ img: NativeImage; ow: number; oh: number } | null> {
  return new Promise((resolve) => {
    try {
      const dir = path.join(app.getPath('userData'), 'preview-cache');
      fs.mkdirSync(dir, { recursive: true });
      const scriptPath = path.join(dir, 'tiff-decode.ps1');
      fs.writeFileSync(scriptPath, '\ufeff' + TIFF_SCRIPT, 'utf-8');
      const outPath = path.join(dir, `tiff-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`);
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, filePath, outPath, String(maxDim)],
        { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 },
        (err, stdout) => {
          try {
            if (err || !fs.existsSync(outPath)) {
              resolve(null);
              return;
            }
            const img = nativeImage.createFromPath(outPath);
            const m = /(\d+),(\d+)/.exec(String(stdout));
            fs.rmSync(outPath, { force: true });
            if (img.isEmpty()) {
              resolve(null);
              return;
            }
            const size = img.getSize();
            resolve({
              img,
              ow: m ? Number(m[1]) : size.width,
              oh: m ? Number(m[2]) : size.height
            });
          } catch {
            resolve(null);
          }
        }
      );
    } catch {
      resolve(null);
    }
  });
}

export function hasPdfHeader(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(1024);
      const n = fs.readSync(fd, buf, 0, 1024, 0);
      return buf.toString('latin1', 0, n).includes('%PDF-');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function readPreviewBytes(filePath: string): Buffer {
  return fs.readFileSync(filePath);
}

export async function renderBoxThumbnail(filePath: string, maxDim = 160): Promise<NativeImage | null> {
  const ext = path.extname(filePath).toLowerCase();
  try {
    if (ext === '.psd' || ext === '.psb') {
      const res = await decodePsd(filePath, maxDim);
      if (!res || res.img.isEmpty()) return null;
      return fitImage(res.img, maxDim).img;
    }
    if (ext === '.tif' || ext === '.tiff') {
      const res = await decodeTiff(filePath, maxDim);
      if (!res || res.img.isEmpty()) return null;
      return fitImage(res.img, maxDim).img;
    }
  } catch {
    // 忽略单个缩略图解码失败
  }
  return null;
}

export async function renderPreview(filePath: string, maxDim = 2400): Promise<PreviewResult> {
  const name = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  let size = 0;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return { ok: false, name, size, error: '文件不存在或无法读取' };
  }
  const base = { name, size };

  try {
    if (ext === '.svg') {
      const text = fs.readFileSync(filePath, 'utf-8');
      return {
        ...base,
        ok: true,
        kind: 'image',
        dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
      };
    }

    if (ext === '.gif' && size <= MAX_RAW_GIF) {
      const img = nativeImage.createFromPath(filePath);
      const s = img.getSize();
      return {
        ...base,
        ok: true,
        kind: 'image',
        dataUrl: `data:image/gif;base64,${fs.readFileSync(filePath).toString('base64')}`,
        width: s.width,
        height: s.height,
        origWidth: s.width,
        origHeight: s.height
      };
    }

    if (RASTER_EXTS.has(ext)) {
      const raw = nativeImage.createFromPath(filePath);
      if (raw.isEmpty()) return { ...base, ok: false, error: '无法解码该图片' };
      const fit = fitImage(raw, maxDim);
      const preferPng = ext !== '.jpg' && ext !== '.jpeg' && ext !== '.jfif';
      return {
        ...base,
        ok: true,
        kind: 'image',
        dataUrl: toDataUrl(fit.img, preferPng),
        width: fit.w,
        height: fit.h,
        origWidth: fit.ow,
        origHeight: fit.oh
      };
    }

    if (ext === '.psd' || ext === '.psb') {
      const res = await decodePsd(filePath, maxDim);
      if (!res) return { ...base, ok: false, error: '无法解析该 PSD 文件' };
      const fit = fitImage(res.img, maxDim);
      return {
        ...base,
        ok: true,
        kind: 'image',
        dataUrl: toDataUrl(fit.img, false),
        width: fit.w,
        height: fit.h,
        origWidth: res.ow,
        origHeight: res.oh,
        note: res.note
      };
    }

    if (ext === '.tif' || ext === '.tiff') {
      const res = await decodeTiff(filePath, maxDim);
      if (!res) return { ...base, ok: false, error: '无法解码该 TIFF 文件' };
      const s = res.img.getSize();
      return {
        ...base,
        ok: true,
        kind: 'image',
        dataUrl: toDataUrl(res.img, false),
        width: s.width,
        height: s.height,
        origWidth: res.ow,
        origHeight: res.oh
      };
    }

    if (ext === '.pdf' || ext === '.ai') {
      if (hasPdfHeader(filePath)) {
        return { ...base, ok: true, kind: 'pdf' };
      }
      return {
        ...base,
        ok: false,
        error: ext === '.ai' ? '该 AI 文件未包含 PDF 兼容数据，无法预览（请在 Illustrator 中勾选“创建 PDF 兼容文件”）' : '不是有效的 PDF 文件'
      };
    }

    return { ...base, ok: false, error: '暂不支持预览该类型文件' };
  } catch (err) {
    return { ...base, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
