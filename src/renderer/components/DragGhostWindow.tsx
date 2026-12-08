import { useEffect, useState } from 'react';
import type { DragGhostPayload } from '../../shared/types';

export default function DragGhostWindow() {
  const [ghost, setGhost] = useState<DragGhostPayload | null>(null);

  useEffect(() => {
    return window.deskApi.onDragGhostUpdate((payload) => {
      setGhost(payload);
    });
  }, []);

  if (!ghost) return null;

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        padding: 6,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'flex-start',
        pointerEvents: 'none',
        background: 'transparent'
      }}
    >
      <div
        className="lg-float-pill"
        style={{
          padding: '6px 12px 6px 8px',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          maxWidth: 224,
          boxShadow: '0 10px 26px rgba(15, 23, 42, 0.24)'
        }}
      >
        {ghost.icon && (
          <img
            src={ghost.icon}
            alt=""
            draggable={false}
            style={{
              width: 34,
              height: 34,
              objectFit: 'contain',
              borderRadius: 6,
              flexShrink: 0
            }}
          />
        )}
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--lg-text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {ghost.label}
        </span>
        {ghost.count > 1 && (
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              padding: '1px 6px',
              borderRadius: 999,
              background: 'var(--lg-accent)',
              color: '#fff',
              flexShrink: 0
            }}
          >
            {ghost.count}
          </span>
        )}
      </div>
    </div>
  );
}
