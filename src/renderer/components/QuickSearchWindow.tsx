import { useEffect, useState } from 'react';
import { FolderOpen, Search, X } from 'lucide-react';
import type { AppConfig, SearchHit } from '../../shared/types';

interface QuickSearchWindowProps {
  config: AppConfig;
}

export default function QuickSearchWindow({ config }: QuickSearchWindowProps) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      if (!query.trim()) {
        setHits([]);
        setActiveIdx(0);
        return;
      }
      const res = await window.deskApi.searchAllBoxes(query);
      setHits(res);
      setActiveIdx(0);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void window.deskApi.closeCurrentWindow();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(Math.max(0, hits.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && hits[activeIdx]) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          void window.deskApi.revealItem(hits[activeIdx].item.path);
        } else {
          void window.deskApi.openItem(hits[activeIdx].item.path);
        }
        void window.deskApi.closeCurrentWindow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hits, activeIdx]);

  return (
    <div className="lg-window-frame">
      <div className="lg-glass lg-glass-modal">
        <header
          className="drag-region"
          style={{
            height: 48,
            minHeight: 48,
            padding: '0 12px 0 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            borderBottom: '1px solid var(--lg-divider)'
          }}
        >
          <Search size={17} color="var(--lg-text-secondary)" style={{ flexShrink: 0 }} />
          <input
            autoFocus
            className="no-drag"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文件或应用..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--lg-text)',
              fontSize: 15
            }}
          />
          <div className="lg-toolbar-capsule no-drag">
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

        <div className="lg-scroll" style={{ flex: 1, padding: 8 }}>
          {!query.trim() ? (
            <div
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 12.5,
                color: 'var(--lg-text-tertiary)'
              }}
            >
              输入关键词搜索
            </div>
          ) : hits.length === 0 ? (
            <div
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 12.5,
                color: 'var(--lg-text-secondary)'
              }}
            >
              未找到与 “{query}” 匹配的项目
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {hits.map((hit, idx) => (
                <div
                  key={hit.item.path}
                  className={`lg-tile ${idx === activeIdx ? 'selected' : ''}`}
                  onClick={() => {
                    void window.deskApi.openItem(hit.item.path);
                    void window.deskApi.closeCurrentWindow();
                  }}
                  style={{
                    padding: '8px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <img
                      src={hit.item.iconDataUrl}
                      alt=""
                      style={{ width: 26, height: 26, objectFit: 'contain', flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 500,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {hit.item.displayName}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: 'var(--lg-text-tertiary)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {hit.item.path}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span className="lg-badge">{hit.boxTitle}</span>
                    <button
                      type="button"
                      className="lg-tool-btn"
                      title="在资源管理器中定位"
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.deskApi.revealItem(hit.item.path);
                      }}
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
