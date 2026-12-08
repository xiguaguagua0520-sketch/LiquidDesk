/**
 * 在渲染进程中从 DataTransfer 提取本地文件路径。
 * 注意：Electron 34 的 contextBridge 无法直接序列化 FileList，必须在渲染进程逐个取 File
 * 再调用 preload 的 webUtils.getPathForFile(file)。
 */
export function extractDroppedPaths(dt: DataTransfer | null): string[] {
  if (!dt) return [];
  const out: string[] = [];
  const seen = new Set<string>();

  const pushPath = (raw: string | undefined | null) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  // 1. 优先遍历 DataTransfer.files（在渲染进程内逐个传入 File 对象）
  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const file = dt.files[i];
      if (!file) continue;
      pushPath(window.deskApi.getPathForFile(file));
      const legacyPath = (file as File & { path?: string }).path;
      if (legacyPath) pushPath(legacyPath);
    }
  }

  // 2. 回退遍历 DataTransfer.items
  if (out.length === 0 && dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i];
      if (item && item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          pushPath(window.deskApi.getPathForFile(file));
        }
      }
    }
  }

  // 3. 回退解析 text/uri-list（部分外部程序提供 file:/// URI）
  if (out.length === 0) {
    try {
      const uriList = dt.getData('text/uri-list');
      if (uriList) {
        for (const line of uriList.split(/\r?\n/)) {
          const t = line.trim();
          if (!t || t.startsWith('#')) continue;
          if (/^file:\/\//i.test(t)) {
            let decoded = decodeURIComponent(t.replace(/^file:\/\//i, ''));
            if (/^\/[a-zA-Z]:/.test(decoded)) {
              decoded = decoded.slice(1);
            }
            pushPath(decoded.replace(/\//g, '\\'));
          }
        }
      }
    } catch {
      // 忽略
    }
  }

  return out;
}
