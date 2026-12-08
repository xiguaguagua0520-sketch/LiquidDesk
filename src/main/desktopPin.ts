import type { BrowserWindow } from 'electron';

interface Win32Bindings {
  SetWindowPos: (
    hWnd: bigint,
    hWndInsertAfter: bigint,
    X: number,
    Y: number,
    cx: number,
    cy: number,
    uFlags: number
  ) => boolean;
  DwmSetWindowAttribute: (
    hWnd: bigint,
    dwAttribute: number,
    pvAttribute: Buffer,
    cbAttribute: number
  ) => number;
}

let bindings: Win32Bindings | null = null;
let loadAttempted = false;

const HWND_BOTTOM = 1n;
const HWND_TOPMOST = -1n;
const HWND_NOTOPMOST = -2n;

const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;

const DWMWA_NCRENDERING_POLICY = 2;
const DWMNCRP_DISABLED = 1;
const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
const DWMWA_BORDER_COLOR = 34;
const DWMWCP_DONOTROUND = 1;
const DWMWCP_ROUND = 2;
const DWMWA_COLOR_NONE = 0xfffffffe;

function getBindings(): Win32Bindings | null {
  if (loadAttempted) return bindings;
  loadAttempted = true;
  if (process.platform !== 'win32') return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');

    const SetWindowPos = user32.func(
      'bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)'
    );
    const DwmSetWindowAttribute = dwmapi.func(
      'int32_t __stdcall DwmSetWindowAttribute(intptr_t hWnd, uint32_t dwAttribute, void *pvAttribute, uint32_t cbAttribute)'
    );

    bindings = {
      SetWindowPos: (h, after, x, y, cx, cy, flags) =>
        Boolean(SetWindowPos(Number(h), Number(after), x, y, cx, cy, flags)),
      DwmSetWindowAttribute: (h, attr, buf, size) => DwmSetWindowAttribute(Number(h), attr, buf, size)
    };
  } catch {
    bindings = null;
  }
  return bindings;
}

function getHwnd(win: BrowserWindow): bigint | null {
  if (win.isDestroyed()) return null;
  try {
    const handle = win.getNativeWindowHandle();
    if (handle.length >= 8) {
      return handle.readBigInt64LE(0);
    }
    if (handle.length >= 4) {
      return BigInt(handle.readInt32LE(0));
    }
  } catch {
    return null;
  }
  return null;
}

export function applyLiquidWindowFrame(win: BrowserWindow, isTransparent = false): boolean {
  const api = getBindings();
  const hwnd = getHwnd(win);
  if (!api || hwnd === null) return false;

  try {
    const cornerPref = Buffer.alloc(4);
    cornerPref.writeUInt32LE(isTransparent ? DWMWCP_DONOTROUND : DWMWCP_ROUND, 0);
    api.DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, cornerPref, 4);

    const noBorder = Buffer.alloc(4);
    noBorder.writeUInt32LE(DWMWA_COLOR_NONE, 0);
    api.DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, noBorder, 4);

    if (isTransparent) {
      // 禁用 DWM 非客户区渲染，彻底消除透明圆角窗口外围的 Windows 11 系统淡色矩形边框/阴影
      const ncDisable = Buffer.alloc(4);
      ncDisable.writeUInt32LE(DWMNCRP_DISABLED, 0);
      api.DwmSetWindowAttribute(hwnd, DWMWA_NCRENDERING_POLICY, ncDisable, 4);
    }
    return true;
  } catch {
    return false;
  }
}

export function sendWindowToBottom(win: BrowserWindow): boolean {
  const api = getBindings();
  const hwnd = getHwnd(win);
  if (!api || hwnd === null) return false;

  try {
    return api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
  } catch {
    return false;
  }
}

export function setWindowTopmost(win: BrowserWindow, topmost: boolean): boolean {
  const api = getBindings();
  const hwnd = getHwnd(win);
  if (!api || hwnd === null) return false;

  try {
    return api.SetWindowPos(
      hwnd,
      topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
      0,
      0,
      0,
      0,
      SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
    );
  } catch {
    return false;
  }
}
