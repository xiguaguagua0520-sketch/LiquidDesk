import { app, net, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateCheckResult, UpdateDownloadProgress } from '../shared/types';

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function fetchJson(url: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = net.request({ method: 'GET', url });
    req.setHeader('User-Agent', `LiquidDesk/${app.getVersion()}`);
    req.setHeader('Accept', 'application/json');
    let body = '';
    req.on('response', (res) => {
      if (res.statusCode && res.statusCode >= 400) {
        reject(new Error(`服务器返回 HTTP ${res.statusCode}`));
        return;
      }
      res.on('data', (chunk) => {
        body += chunk.toString('utf-8');
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body) as Record<string, unknown>);
        } catch {
          reject(new Error('更新源返回的不是有效 JSON'));
        }
      });
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

export async function checkRemoteUpdate(feedUrl: string): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const trimmed = (feedUrl || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      currentVersion,
      hasUpdate: false,
      error: '请先填写远程更新源地址（支持 latest.json 或 GitHub Releases API）'
    };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      currentVersion,
      hasUpdate: false,
      error: '更新源地址必须以 http:// 或 https:// 开头'
    };
  }

  try {
    let data: Record<string, unknown>;
    try {
      data = await fetchJson(trimmed);
    } catch (firstErr) {
      // 如果使用 api.github.com 遇到 403 限流（常见于代理共享 IP），自动回退到免限流的 raw latest.json
      const ghMatch = /^https?:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)\/releases\/latest/i.exec(trimmed);
      if (ghMatch) {
        const rawFallback = `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/main/latest.json`;
        data = await fetchJson(rawFallback);
      } else {
        throw firstErr;
      }
    }
    // 兼容标准 latest.json 与 GitHub Releases API (/releases/latest)
    let remoteVersion = '';
    let notes = '';
    let downloadUrl = '';
    let publishedAt = '';

    if (typeof data.version === 'string') {
      remoteVersion = data.version.trim();
      notes = typeof data.notes === 'string' ? data.notes : '';
      downloadUrl = typeof data.downloadUrl === 'string' ? data.downloadUrl.trim() : '';
      publishedAt = typeof data.publishedAt === 'string' ? data.publishedAt : '';
    } else if (typeof data.tag_name === 'string') {
      remoteVersion = data.tag_name.trim().replace(/^v/i, '');
      notes = typeof data.body === 'string' ? data.body : '';
      publishedAt = typeof data.published_at === 'string' ? data.published_at.slice(0, 10) : '';
      const assets = Array.isArray(data.assets) ? (data.assets as Array<Record<string, unknown>>) : [];
      const exeAsset = assets.find(
        (a) => typeof a.name === 'string' && /\.exe$/i.test(a.name) && typeof a.browser_download_url === 'string'
      );
      if (exeAsset && typeof exeAsset.browser_download_url === 'string') {
        downloadUrl = exeAsset.browser_download_url;
      } else if (typeof data.html_url === 'string') {
        downloadUrl = data.html_url;
      }
    }

    if (!remoteVersion) {
      return {
        ok: false,
        currentVersion,
        hasUpdate: false,
        error: '更新源 JSON 缺少 version / tag_name 字段'
      };
    }

    const hasUpdate = compareSemver(remoteVersion, currentVersion) > 0;
    return {
      ok: true,
      currentVersion,
      latestVersion: remoteVersion,
      hasUpdate,
      notes,
      downloadUrl,
      publishedAt
    };
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      hasUpdate: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function downloadAndLaunchUpdate(
  downloadUrl: string,
  version: string,
  onProgress: (p: UpdateDownloadProgress) => void
): Promise<{ ok: boolean; filePath?: string; error?: string }> {
  const trimmed = (downloadUrl || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: '无效的下载地址' };
  }

  // 非 .exe 页面（如 GitHub Release 网页）直接打开浏览器
  if (!/\.exe(\?.*)?$/i.test(trimmed)) {
    await shell.openExternal(trimmed);
    return { ok: true };
  }

  const updateDir = path.join(app.getPath('userData'), 'updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const safeVer = version.replace(/[^0-9A-Za-z._-]/g, '_') || 'latest';
  const destPath = path.join(updateDir, `LiquidDesk-${safeVer}.exe`);
  const tmpPath = `${destPath}.downloading`;

  try {
    await new Promise<void>((resolve, reject) => {
      const req = net.request({ method: 'GET', url: trimmed });
      req.setHeader('User-Agent', `LiquidDesk/${app.getVersion()}`);
      req.on('response', (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`下载失败：HTTP ${res.statusCode}`));
          return;
        }
        const totalHeader = res.headers['content-length'];
        const totalBytes = Number(Array.isArray(totalHeader) ? totalHeader[0] : totalHeader) || 0;
        let receivedBytes = 0;
        const out = fs.createWriteStream(tmpPath);

        res.on('data', (chunk) => {
          out.write(chunk);
          receivedBytes += chunk.length;
          const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          onProgress({ percent, receivedBytes, totalBytes });
        });
        res.on('end', () => {
          out.end(() => resolve());
        });
        res.on('error', (err) => {
          out.destroy();
          reject(err);
        });
      });
      req.on('error', (err) => reject(err));
      req.end();
    });

    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    fs.renameSync(tmpPath, destPath);

    // 启动新版本独立程序并退出当前旧实例
    const child = spawn(destPath, [], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => {
      app.quit();
    }, 600);
    return { ok: true, filePath: destPath };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
