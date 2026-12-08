import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, FolderOpen, Maximize2, Minus, Plus, X } from 'lucide-react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PreviewContext } from '../../shared/types';

interface Shown {
  url: string;
  w: number;
  h: number;
  /** 原始像素宽度（用于计算实际缩放百分比） */
  realW: number;
  info: string;
  note?: string;
}

interface PdfDocLike {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (o: { scale: number }) => { width: number; height: number };
    render: (o: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
      background?: string;
    }) => { promise: Promise<void> };
  }>;
  destroy: () => Promise<void>;
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]+/);
  return parts[parts.length - 1] || p;
}

export default function PreviewWindow() {
  const [ctx, setCtx] = useState<PreviewContext>({ paths: [], index: 0 });
  const [shown, setShown] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfPages, setPdfPages] = useState(0);
  const [pdfPage, setPdfPage] = useState(1);

  const [fitMode, setFitMode] = useState(true);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ w: 800, h: 600 });

  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const tokenRef = useRef(0);
  const pdfRef = useRef<PdfDocLike | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  const currentPath = ctx.paths[ctx.index];

  useEffect(() => {
    void window.deskApi.getPreviewContext().then(setCtx);
    return window.deskApi.onPreviewContext((next) => setCtx(next));
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => setStageSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const renderPdfPage = useCallback(async (doc: PdfDocLike, pageNo: number, token: number) => {
    const page = await doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(6, Math.max(0.5, 2200 / Math.max(base.width, base.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const c2d = canvas.getContext('2d');
    if (!c2d) throw new Error('无法创建画布');
    await page.render({ canvasContext: c2d, viewport, background: '#ffffff' }).promise;
    if (token !== tokenRef.current) return null;
    return {
      url: canvas.toDataURL('image/png'),
      w: canvas.width,
      h: canvas.height,
      realW: base.width,
      baseW: base.width,
      baseH: base.height
    };
  }, []);

  useEffect(() => {
    if (!currentPath) return;
    const token = ++tokenRef.current;
    setLoading(true);
    setError(null);
    setPdfPage(1);
    setPdfPages(0);
    setFitMode(true);

    void (async () => {
      if (pdfRef.current) {
        void pdfRef.current.destroy().catch(() => undefined);
        pdfRef.current = null;
      }
      try {
        const res = await window.deskApi.renderPreview(currentPath);
        if (token !== tokenRef.current) return;
        if (!res.ok) {
          setShown(null);
          setError(res.error || '无法预览该文件');
          setLoading(false);
          return;
        }

        if (res.kind === 'pdf') {
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
          const bytes = await window.deskApi.readPreviewBytes(currentPath);
          const doc = (await pdfjs.getDocument({ data: bytes }).promise) as unknown as PdfDocLike;
          if (token !== tokenRef.current) {
            void doc.destroy();
            return;
          }
          pdfRef.current = doc;
          setPdfPages(doc.numPages);
          const out = await renderPdfPage(doc, 1, token);
          if (!out || token !== tokenRef.current) return;
          setShown({
            url: out.url,
            w: out.w,
            h: out.h,
            realW: out.baseW,
            info: `${Math.round(out.baseW)} × ${Math.round(out.baseH)} pt · ${doc.numPages} 页 · ${formatSize(res.size)}`
          });
        } else {
          const w = res.width || 1;
          const h = res.height || 1;
          const ow = res.origWidth || w;
          const oh = res.origHeight || h;
          setShown({
            url: res.dataUrl || '',
            w,
            h,
            realW: ow,
            info: `${ow} × ${oh} px · ${formatSize(res.size)}`,
            note: res.note
          });
        }
        setLoading(false);
      } catch (err) {
        if (token !== tokenRef.current) return;
        setShown(null);
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();
  }, [currentPath, renderPdfPage]);

  const gotoPdfPage = useCallback(
    async (next: number) => {
      const doc = pdfRef.current;
      if (!doc || next < 1 || next > doc.numPages) return;
      const token = ++tokenRef.current;
      setLoading(true);
      try {
        const out = await renderPdfPage(doc, next, token);
        if (!out || token !== tokenRef.current) return;
        setPdfPage(next);
        setShown((prev) =>
          prev
            ? {
                ...prev,
                url: out.url,
                w: out.w,
                h: out.h,
                realW: out.baseW,
                info: `${Math.round(out.baseW)} × ${Math.round(out.baseH)} pt · 第 ${next}/${doc.numPages} 页`
              }
            : prev
        );
        setFitMode(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (token === tokenRef.current) setLoading(false);
      }
    },
    [renderPdfPage]
  );

  const fitScale = useMemo(() => {
    if (!shown) return 1;
    const s = Math.min((stageSize.w * 0.96) / shown.w, (stageSize.h * 0.96) / shown.h);
    return Math.max(0.01, Math.min(s, 4));
  }, [shown, stageSize]);

  useEffect(() => {
    if (fitMode) {
      setView({ scale: fitScale, x: 0, y: 0 });
    }
  }, [fitMode, fitScale]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    const cur = viewRef.current;
    const next = Math.max(0.02, Math.min(32, cur.scale * factor));
    const ratio = next / cur.scale;
    setFitMode(false);
    setView({ scale: next, x: cx - (cx - cur.x) * ratio, y: cy - (cy - cur.y) * ratio });
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2;
      const cy = e.clientY - rect.top - rect.height / 2;
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, cx, cy);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const goto = useCallback(
    (delta: number) => {
      setCtx((prev) => {
        const next = prev.index + delta;
        if (next < 0 || next >= prev.paths.length) return prev;
        return { ...prev, index: next };
      });
    },
    []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        void window.deskApi.closeCurrentWindow();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goto(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goto(1);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        void gotoPdfPage(pdfPage + 1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        void gotoPdfPage(pdfPage - 1);
      } else if (e.key === '+' || e.key === '=') {
        zoomAt(1.2, 0, 0);
      } else if (e.key === '-') {
        zoomAt(1 / 1.2, 0, 0);
      } else if (e.key === '0') {
        setFitMode(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goto, gotoPdfPage, pdfPage, zoomAt]);

  const actualPercent = shown ? Math.round(view.scale * (shown.w / Math.max(1, shown.realW)) * 100) : 100;

  const showActualSize = () => {
    if (!shown) return;
    setFitMode(false);
    setView({ scale: shown.realW / shown.w, x: 0, y: 0 });
  };

  return (
    <div className="lg-window-frame">
      <div className="lg-glass lg-glass-modal">
        <header
          className="drag-region"
          style={{
            height: 46,
            minHeight: 46,
            padding: '0 12px 0 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
              title={currentPath}
            >
              {currentPath ? baseName(currentPath) : '预览'}
            </span>
            <span style={{ fontSize: 11, color: 'var(--lg-text-secondary)', whiteSpace: 'nowrap' }}>
              {ctx.paths.length > 1 ? `${ctx.index + 1} / ${ctx.paths.length}` : ''}
              {ctx.paths.length > 1 && shown ? ' · ' : ''}
              {shown ? shown.info : loading ? '正在加载…' : ''}
            </span>
          </div>

          <div className="no-drag lg-toolbar-capsule" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {pdfPages > 1 && (
              <>
                <button
                  type="button"
                  className="lg-tool-btn"
                  title="上一页 (PageUp)"
                  disabled={pdfPage <= 1}
                  onClick={() => void gotoPdfPage(pdfPage - 1)}
                >
                  <ChevronLeft size={13} />
                </button>
                <span style={{ fontSize: 11, padding: '0 4px' }}>
                  {pdfPage}/{pdfPages}
                </span>
                <button
                  type="button"
                  className="lg-tool-btn"
                  title="下一页 (PageDown)"
                  disabled={pdfPage >= pdfPages}
                  onClick={() => void gotoPdfPage(pdfPage + 1)}
                >
                  <ChevronRight size={13} />
                </button>
              </>
            )}
            <button
              type="button"
              className="lg-tool-btn"
              title="缩小 (-)"
              onClick={() => zoomAt(1 / 1.2, 0, 0)}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              style={{ width: 'auto', padding: '0 7px', fontSize: 11 }}
              title="实际大小"
              onClick={showActualSize}
            >
              {actualPercent}%
            </button>
            <button type="button" className="lg-tool-btn" title="放大 (+)" onClick={() => zoomAt(1.2, 0, 0)}>
              <Plus size={13} />
            </button>
            <button type="button" className="lg-tool-btn" title="适应窗口 (0)" onClick={() => setFitMode(true)}>
              <Maximize2 size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title="用默认程序打开"
              disabled={!currentPath}
              onClick={() => currentPath && void window.deskApi.openItem(currentPath)}
            >
              <ExternalLink size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title="在资源管理器中显示"
              disabled={!currentPath}
              onClick={() => currentPath && void window.deskApi.revealItem(currentPath)}
            >
              <FolderOpen size={12.5} />
            </button>
            <button
              type="button"
              className="lg-tool-btn"
              title="关闭 (Esc)"
              onClick={() => void window.deskApi.closeCurrentWindow()}
            >
              <X size={13} />
            </button>
          </div>
        </header>

        <div
          ref={stageRef}
          style={{
            flex: 1,
            position: 'relative',
            overflow: 'hidden',
            margin: '0 12px 12px',
            borderRadius: 16,
            background: 'rgba(255,255,255,0.22)',
            cursor: dragRef.current ? 'grabbing' : 'grab',
            touchAction: 'none'
          }}
          onPointerDown={(e) => {
            (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
            dragRef.current = { sx: e.clientX, sy: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            const dx = e.clientX - d.sx;
            const dy = e.clientY - d.sy;
            if (Math.abs(dx) + Math.abs(dy) < 3 && fitMode) return;
            setFitMode(false);
            setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onDoubleClick={() => {
            if (fitMode) showActualSize();
            else setFitMode(true);
          }}
        >
          {shown && (
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: shown.w,
                height: shown.h,
                transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px)) scale(${view.scale})`,
                transformOrigin: 'center center',
                backgroundColor: '#ffffff',
                backgroundImage:
                  'linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)',
                backgroundSize: '16px 16px',
                backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
                boxShadow: '0 10px 40px -8px rgba(0,0,0,0.28)',
                willChange: 'transform'
              }}
            >
              <img
                src={shown.url}
                alt=""
                draggable={false}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  userSelect: 'none',
                  imageRendering: view.scale * (shown.w / Math.max(1, shown.realW)) >= 3 ? 'pixelated' : 'auto'
                }}
              />
            </div>
          )}

          {(loading || error) && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                fontSize: 13,
                color: error ? 'var(--lg-warn)' : 'var(--lg-text-secondary)',
                pointerEvents: 'none'
              }}
            >
              {error || '正在解析预览…'}
            </div>
          )}

          {shown?.note && (
            <div
              className="lg-float-pill"
              style={{
                position: 'absolute',
                left: '50%',
                bottom: 10,
                transform: 'translateX(-50%)',
                padding: '4px 12px',
                fontSize: 11,
                whiteSpace: 'nowrap',
                pointerEvents: 'none'
              }}
            >
              {shown.note}
            </div>
          )}

          {ctx.paths.length > 1 && (
            <>
              <button
                type="button"
                className="lg-tool-btn"
                title="上一个 (←)"
                disabled={ctx.index <= 0}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => goto(-1)}
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', width: 34, height: 34 }}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="lg-tool-btn"
                title="下一个 (→)"
                disabled={ctx.index >= ctx.paths.length - 1}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => goto(1)}
                style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 34, height: 34 }}
              >
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
