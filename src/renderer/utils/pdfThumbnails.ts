import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const memoryCache = new Map<string, string>();
const failedKeys = new Set<string>();
let queue: Promise<void> = Promise.resolve();
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return mod;
    });
  }
  return pdfjsPromise;
}

export function getCachedPdfThumb(filePath: string, mtimeMs: number): string | null {
  return memoryCache.get(`${filePath}::${Math.floor(mtimeMs)}`) ?? null;
}

export function requestPdfThumbnail(filePath: string, mtimeMs: number): Promise<string | null> {
  const key = `${filePath}::${Math.floor(mtimeMs)}`;
  const hit = memoryCache.get(key);
  if (hit) return Promise.resolve(hit);
  if (failedKeys.has(key)) return Promise.resolve(null);

  return new Promise((resolve) => {
    queue = queue
      .then(async () => {
        const hitAgain = memoryCache.get(key);
        if (hitAgain) {
          resolve(hitAgain);
          return;
        }
        try {
          const check = await window.deskApi.renderPreview(filePath);
          if (!check.ok || check.kind !== 'pdf') {
            failedKeys.add(key);
            resolve(null);
            return;
          }
          const bytes = await window.deskApi.readPreviewBytes(filePath);
          const pdfjs = await getPdfJs();
          const doc = await pdfjs.getDocument({ data: bytes }).promise;
          try {
            const page = await doc.getPage(1);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(2, Math.max(0.1, 160 / Math.max(base.width, base.height)));
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.ceil(viewport.width));
            canvas.height = Math.max(1, Math.ceil(viewport.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              failedKeys.add(key);
              resolve(null);
              return;
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport }).promise;
            const dataUrl = canvas.toDataURL('image/png');
            memoryCache.set(key, dataUrl);
            void window.deskApi.savePreviewThumb(filePath, mtimeMs, dataUrl);
            resolve(dataUrl);
          } finally {
            void doc.destroy().catch(() => undefined);
          }
        } catch {
          failedKeys.add(key);
          resolve(null);
        }
      })
      .catch(() => resolve(null));
  });
}
