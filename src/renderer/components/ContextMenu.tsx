import { useEffect, useRef } from 'react';
import { ChevronRight } from 'lucide-react';

export interface MenuEntry {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  onClick?: () => void;
  children?: MenuEntry[];
}

interface ContextMenuProps {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
}

export default function ContextMenu({ x, y, entries, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const clampedX = Math.min(x, Math.max(8, window.innerWidth - 196));
  const clampedY = Math.min(y, Math.max(8, window.innerHeight - entries.length * 32 - 20));

  return (
    <div
      ref={ref}
      className="lg-popover"
      style={{
        position: 'fixed',
        left: clampedX,
        top: clampedY,
        minWidth: 180,
        padding: 5,
        zIndex: 9999
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry) => {
        if (entry.separator) {
          return (
            <div
              key={entry.id}
              style={{
                height: 1,
                margin: '4px 8px',
                background: 'var(--lg-divider)'
              }}
            />
          );
        }

        if (entry.children && entry.children.length > 0) {
          return (
            <div
              key={entry.id}
              style={{ position: 'relative' }}
              onMouseEnter={(e) => {
                const sub = e.currentTarget.querySelector('.lg-submenu') as HTMLDivElement | null;
                if (sub) sub.style.display = 'block';
              }}
              onMouseLeave={(e) => {
                const sub = e.currentTarget.querySelector('.lg-submenu') as HTMLDivElement | null;
                if (sub) sub.style.display = 'none';
              }}
            >
              <div className="lg-menu-item">
                <span>{entry.label}</span>
                <ChevronRight size={13} opacity={0.7} />
              </div>
              <div
                className="lg-popover lg-submenu"
                style={{
                  display: 'none',
                  position: 'absolute',
                  left: clampedX > window.innerWidth - 360 ? 'auto' : '100%',
                  right: clampedX > window.innerWidth - 360 ? '100%' : 'auto',
                  top: -4,
                  minWidth: 160,
                  padding: 5,
                  zIndex: 10000
                }}
              >
                {entry.children.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    disabled={sub.disabled}
                    className="lg-menu-item"
                    style={sub.danger ? { color: 'var(--lg-danger)' } : undefined}
                    onClick={() => {
                      sub.onClick?.();
                      onClose();
                    }}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            </div>
          );
        }

        return (
          <button
            key={entry.id}
            type="button"
            disabled={entry.disabled}
            className="lg-menu-item"
            style={entry.danger ? { color: 'var(--lg-danger)' } : undefined}
            onClick={() => {
              entry.onClick?.();
              onClose();
            }}
          >
            {entry.label}
          </button>
        );
      })}
    </div>
  );
}
