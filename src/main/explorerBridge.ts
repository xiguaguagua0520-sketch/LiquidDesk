import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

interface ExplorerWin32 {
  WindowFromPoint: (pt: { x: number; y: number }) => number;
  GetForegroundWindow: () => number;
  GetAncestor: (hwnd: number, gaFlags: number) => number;
  GetClassNameW: (hwnd: number, buf: Buffer, maxCount: number) => number;
  IsWindowVisible: (hwnd: number) => boolean;
}

let win32Api: ExplorerWin32 | null = null;
let loadAttempted = false;

const GA_ROOT = 2;
const EXPLORER_CLASSES = new Set(['CabinetWClass', 'ExploreWClass']);

function getWin32(): ExplorerWin32 | null {
  if (loadAttempted) return win32Api;
  loadAttempted = true;
  if (process.platform !== 'win32') return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const POINT = koffi.struct('EXPLORER_POINT', {
      x: 'int32',
      y: 'int32'
    });

    const WindowFromPoint = user32.func('intptr_t __stdcall WindowFromPoint(EXPLORER_POINT pt)');
    const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
    const GetAncestor = user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t gaFlags)');
    const GetClassNameW = user32.func(
      'int __stdcall GetClassNameW(intptr_t hWnd, void *lpClassName, int nMaxCount)'
    );
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hWnd)');

    void POINT;
    win32Api = {
      WindowFromPoint: (pt) => Number(WindowFromPoint(pt)),
      GetForegroundWindow: () => Number(GetForegroundWindow()),
      GetAncestor: (hwnd, gaFlags) => Number(GetAncestor(hwnd, gaFlags)),
      GetClassNameW: (hwnd, buf, max) => Number(GetClassNameW(hwnd, buf, max)),
      IsWindowVisible: (hwnd) => Boolean(IsWindowVisible(hwnd))
    };
  } catch {
    win32Api = null;
  }
  return win32Api;
}

function getWindowClassName(api: ExplorerWin32, hwnd: number): string {
  if (!hwnd) return '';
  const buf = Buffer.alloc(256);
  const len = api.GetClassNameW(hwnd, buf, 128);
  if (len <= 0) return '';
  return buf.toString('utf16le', 0, len * 2);
}

function runPowerShell(script: string, args: string[] = []): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script, ...args],
      { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

const FIND_FOLDER_PS = `
param([long]$targetHwnd)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$shell = New-Object -ComObject Shell.Application
$matched = @()
foreach ($w in $shell.Windows()) {
  try {
    if ([long]$w.HWND -eq $targetHwnd) {
      $p = $w.Document.Folder.Self.Path
      if ($p -and (Test-Path -LiteralPath $p -PathType Container)) {
        $matched += $p
      }
    }
  } catch {}
}
if ($matched.Count -gt 0) {
  Write-Output $matched[$matched.Count - 1]
}
`;

const GET_SELECTED_PS = `
param([long]$targetHwnd)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$shell = New-Object -ComObject Shell.Application
foreach ($w in $shell.Windows()) {
  try {
    if ([long]$w.HWND -eq $targetHwnd) {
      $sel = $w.Document.SelectedItems()
      if ($sel -and $sel.Count -gt 0) {
        $itemPath = $sel.Item(0).Path
        $folderPath = $w.Document.Folder.Self.Path
        if ($itemPath) {
          Write-Output ($folderPath + '|' + $itemPath)
          break
        }
      }
    }
  } catch {}
}
`;

/**
 * 检测指定物理像素坐标下方是否是已打开的 Windows 资源管理器文件夹窗口，
 * 若是则返回该文件夹的实际磁盘路径。
 */
export async function findExplorerFolderAtScreenPoint(
  physicalX: number,
  physicalY: number
): Promise<string | null> {
  const api = getWin32();
  if (!api) return null;

  const childHwnd = api.WindowFromPoint({
    x: Math.round(physicalX),
    y: Math.round(physicalY)
  });
  if (!childHwnd) return null;

  const rootHwnd = api.GetAncestor(childHwnd, GA_ROOT) || childHwnd;
  const cls = getWindowClassName(api, rootHwnd);
  if (!EXPLORER_CLASSES.has(cls)) {
    return null;
  }

  const out = await runPowerShell(FIND_FOLDER_PS, [String(rootHwnd)]);
  if (!out || !fs.existsSync(out)) return null;
  try {
    if (fs.statSync(out).isDirectory()) {
      return path.resolve(out);
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * 获取当前前台 Windows 资源管理器窗口中选中的文件（用于全局 Quick Look 预览）。
 */
export async function getActiveExplorerSelection(): Promise<{
  folderPath: string;
  selectedPath: string;
} | null> {
  const api = getWin32();
  if (!api) return null;

  const fgHwnd = api.GetForegroundWindow();
  if (!fgHwnd) return null;

  const rootHwnd = api.GetAncestor(fgHwnd, GA_ROOT) || fgHwnd;
  const cls = getWindowClassName(api, rootHwnd);
  if (!EXPLORER_CLASSES.has(cls)) {
    return null;
  }

  const out = await runPowerShell(GET_SELECTED_PS, [String(rootHwnd)]);
  if (!out || !out.includes('|')) return null;
  const sepIdx = out.indexOf('|');
  const folderPath = out.slice(0, sepIdx).trim();
  const selectedPath = out.slice(sepIdx + 1).trim();
  if (!selectedPath || !fs.existsSync(selectedPath)) return null;
  return { folderPath, selectedPath };
}
