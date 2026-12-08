import { app } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CLSID_KEY = 'HKCU\\Software\\Classes\\CLSID\\{7F3A9C2E-6B41-4D8E-9A15-5E2C8B4D10A1}';

function getProviderDir(): string {
  if (app.isPackaged) {
    const packagedDir = path.join(process.resourcesPath, 'native', 'LiquidThumbProvider');
    if (fs.existsSync(packagedDir)) return packagedDir;
  }
  return path.join(app.getAppPath(), 'native', 'LiquidThumbProvider');
}

function runScript(scriptPath: string): Promise<boolean> {
  if (process.platform !== 'win32' || !fs.existsSync(scriptPath)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { windowsHide: true, timeout: 15000 },
      (err) => {
        resolve(!err);
      }
    );
  });
}

function isClsidRegistered(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', CLSID_KEY], { windowsHide: true, timeout: 4000 }, (err) => {
      resolve(!err);
    });
  });
}

export async function setExplorerThumbnailsEnabled(enabled: boolean): Promise<boolean> {
  const dir = getProviderDir();
  const script = path.join(dir, enabled ? 'register.ps1' : 'unregister.ps1');
  return runScript(script);
}

/**
 * 启动时静默检查并同步系统资源管理器 PSD/PSB/AI 缩略图扩展（免管理员权限，幂等不阻塞）。
 */
export async function syncExplorerThumbnailsOnStartup(enabled: boolean): Promise<void> {
  if (process.platform !== 'win32') return;
  const dir = getProviderDir();
  const srcDll = path.join(dir, 'LiquidThumbProvider.dll');
  if (!fs.existsSync(srcDll)) return;

  const installedDll = path.join(
    process.env.LOCALAPPDATA || app.getPath('appData'),
    'LiquidDesk',
    'LiquidThumbProvider.dll'
  );

  if (!enabled) {
    if (await isClsidRegistered()) {
      await setExplorerThumbnailsEnabled(false);
    }
    return;
  }

  let needsRegister = !(await isClsidRegistered());
  if (!needsRegister) {
    try {
      const srcStat = fs.statSync(srcDll);
      const dstStat = fs.statSync(installedDll);
      if (srcStat.size !== dstStat.size) {
        needsRegister = true;
      }
    } catch {
      needsRegister = true;
    }
  }

  if (needsRegister) {
    await setExplorerThumbnailsEnabled(true);
  }
}
