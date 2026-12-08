import { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import appIcon from '../../../assets/app-icon.png';
import type { AppConfig } from '../../shared/types';

interface WelcomeWindowProps {
  config: AppConfig;
}

function isCDrivePath(p: string): boolean {
  return /^c:/i.test(p.trim());
}

export default function WelcomeWindow({ config }: WelcomeWindowProps) {
  const [drives, setDrives] = useState<string[]>([]);
  const [rootFolder, setRootFolder] = useState(
    isCDrivePath(config.dataRoot) ? 'E:\\LiquidDesk' : config.dataRoot
  );
  const [unifyMoveMode, setUnifyMoveMode] = useState(true);
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void window.deskApi.listNonSystemDrives().then((list) => {
      setDrives(list);
      if (isCDrivePath(rootFolder) && list.length > 0) {
        setRootFolder(`${list[list.length - 1].replace(/[\\]+$/, '')}\\LiquidDesk`);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const invalidCDrive = isCDrivePath(rootFolder);

  const handleConfirm = async () => {
    if (!rootFolder.trim()) {
      setErrorMsg('请选择路径');
      return;
    }
    if (isCDrivePath(rootFolder)) {
      setErrorMsg('不能使用 C 盘');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await window.deskApi.completeWorkspaceSetup({
        rootFolder: rootFolder.trim(),
        unifyMoveMode,
        migrateExisting: config.setupCompleted ? migrateExisting : true
      });
      if (res.errors.length > 0) {
        setErrorMsg(res.errors[0]);
        setSubmitting(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <div className="lg-window-frame">
      <div className="lg-glass lg-glass-modal">
        <header
          className="drag-region"
          style={{
            height: 46,
            minHeight: 46,
            padding: '0 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end'
          }}
        >
          <div className="lg-toolbar-capsule no-drag">
            <button
              type="button"
              className="lg-tool-btn"
              title="关闭"
              onClick={() => void window.deskApi.closeCurrentWindow()}
            >
              <X size={13} />
            </button>
          </div>
        </header>

        <div
          style={{
            flex: 1,
            padding: '0 24px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          {/* 官方图标与简洁标题 */}
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <img
              src={appIcon}
              alt="LiquidDesk"
              draggable={false}
              style={{ width: 64, height: 64, objectFit: 'contain' }}
            />
            <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: -0.2 }}>
              配置你的桌面空间
            </div>
            <div style={{ fontSize: 12, color: 'var(--lg-text-secondary)', lineHeight: 1.5 }}>
              选择一个非 C 盘目录，拖入与自动整理的文件将统一归档于此
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="lg-section-title" style={{ marginBottom: 0 }}>收纳目录</div>
            <div className="lg-group">
              <div className="lg-row" style={{ gap: 8 }}>
                <FolderOpen size={15} color="var(--lg-text-secondary)" style={{ flexShrink: 0 }} />
                <input
                  className="lg-input"
                  style={{ flex: 1 }}
                  value={rootFolder}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setRootFolder(e.target.value);
                  }}
                  placeholder="E:\LiquidDesk"
                />
                <button
                  type="button"
                  className="lg-btn"
                  style={{ padding: '6px 14px', whiteSpace: 'nowrap' }}
                  onClick={async () => {
                    const picked = await window.deskApi.pickFolder(rootFolder);
                    if (picked) {
                      if (isCDrivePath(picked)) {
                        setErrorMsg('不能使用 C 盘，请选择其他磁盘目录');
                        return;
                      }
                      setErrorMsg(null);
                      setRootFolder(picked);
                    }
                  }}
                >
                  选择目录
                </button>
              </div>

              {drives.length > 0 && (
                <div className="lg-row">
                  <span style={{ fontSize: 12.5, color: 'var(--lg-text-secondary)' }}>推荐磁盘</span>
                  <div className="lg-segmented">
                    {drives.map((drv) => {
                      const cleanDrive = drv.replace(/[\\]+$/, '');
                      const presetPath = `${cleanDrive}\\LiquidDesk`;
                      const active = rootFolder.trim().toLowerCase() === presetPath.toLowerCase();
                      return (
                        <button
                          key={drv}
                          type="button"
                          className={`lg-seg-btn ${active ? 'active' : ''}`}
                          onClick={() => {
                            setErrorMsg(null);
                            setRootFolder(presetPath);
                          }}
                        >
                          {presetPath}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="lg-row">
                <span style={{ fontSize: 12.5, color: 'var(--lg-text-secondary)' }}>迁入方式</span>
                <div className="lg-segmented">
                  <button
                    type="button"
                    className={`lg-seg-btn ${unifyMoveMode ? 'active' : ''}`}
                    onClick={() => setUnifyMoveMode(true)}
                  >
                    直接移动文件
                  </button>
                  <button
                    type="button"
                    className={`lg-seg-btn ${!unifyMoveMode ? 'active' : ''}`}
                    onClick={() => setUnifyMoveMode(false)}
                  >
                    创建快捷方式
                  </button>
                </div>
              </div>

              {config.setupCompleted && (
                <label className="lg-row" style={{ cursor: 'pointer' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--lg-text-secondary)' }}>迁移现有文件至新目录</span>
                  <input
                    type="checkbox"
                    className="lg-switch"
                    checked={migrateExisting}
                    onChange={(e) => setMigrateExisting(e.target.checked)}
                  />
                </label>
              )}
            </div>
          </div>

          {(invalidCDrive || errorMsg) && (
            <div style={{ fontSize: 11.5, color: 'var(--lg-warn)', textAlign: 'center' }}>
              {errorMsg || '不能使用 C 盘，请选择其他磁盘目录'}
            </div>
          )}
        </div>

        <footer
          style={{
            padding: '10px 24px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8
          }}
        >
          <button
            type="button"
            className="lg-btn"
            style={{ padding: '6px 14px' }}
            onClick={() => void window.deskApi.closeCurrentWindow()}
          >
            暂不设置
          </button>
          <button
            type="button"
            disabled={submitting || invalidCDrive}
            className="lg-btn lg-btn-accent"
            style={{ padding: '6px 18px' }}
            onClick={() => void handleConfirm()}
          >
            {submitting ? '正在应用配置...' : '进入液态桌面'}
          </button>
        </footer>
      </div>
    </div>
  );
}
