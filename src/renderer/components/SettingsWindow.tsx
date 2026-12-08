import React, { useEffect, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  LayoutGrid,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  Trash2,
  Wand2,
  X
} from 'lucide-react';
import appIcon from '../../../assets/app-icon.png';
import { extractDroppedPaths } from '../utils/dropPaths';
import type {
  AppConfig,
  BackdropMaterial,
  BoxType,
  DesktopImportCandidate,
  DropAction,
  GlassPreset,
  IconSize,
  OrganizeMode,
  OrganizePlanItem,
  OrganizeRule,
  UpdateCheckResult,
  UpdateDownloadProgress
} from '../../shared/types';

interface SettingsWindowProps {
  config: AppConfig;
}

type SettingsTab = 'boxes' | 'organize' | 'appearance' | 'import';

function normalizeExtInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，;；\s]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .map((t) => (t.startsWith('.') ? t : `.${t}`))
    )
  );
}

const ACCENT_OPTIONS = ['#0ea5e9', '#14b8a6', '#34c759', '#ff9500', '#a855f7', '#ff3b30'];

export default function SettingsWindow({ config }: SettingsWindowProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('boxes');
  const [toast, setToast] = useState<string | null>(null);

  // 新建盒子表单
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<BoxType>('portal');
  const [newPath, setNewPath] = useState('');
  const [newDropAction, setNewDropAction] = useState<DropAction>('move');
  const [newAccent, setNewAccent] = useState('#0ea5e9');
  const [newRetention, setNewRetention] = useState(7);

  // 全局路径编辑
  const [dataRootDraft, setDataRootDraft] = useState(config.dataRoot);
  const [tempRootDraft, setTempRootDraft] = useState(config.defaultTempRoot);

  // 桌面导入
  const [desktopItems, setDesktopItems] = useState<DesktopImportCandidate[]>([]);
  const [selectedImport, setSelectedImport] = useState<string[]>([]);
  const [importTargetBoxId, setImportTargetBoxId] = useState<string>(config.boxes[0]?.id || '');
  const [importMode, setImportMode] = useState<'shortcut' | 'move'>('shortcut');
  const [scanning, setScanning] = useState(false);

  // 智能自动整理
  const [organizePlan, setOrganizePlan] = useState<OrganizePlanItem[]>([]);
  const [selectedPlanPaths, setSelectedPlanPaths] = useState<string[]>([]);
  const [planModeOverride, setPlanModeOverride] = useState<OrganizeMode>(config.autoOrganize.defaultMode);
  const [canUndoOrganize, setCanUndoOrganize] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [ruleExtDrafts, setRuleExtDrafts] = useState<Record<string, string>>({});

  // 远程更新
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [updateFeedDraft, setUpdateFeedDraft] = useState(config.appearance.updateFeedUrl || '');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);

  useEffect(() => {
    void window.deskApi.getAppVersion().then(setAppVersion);
    return window.deskApi.onUpdateProgress((p) => setUpdateProgress(p));
  }, []);

  useEffect(() => {
    setDataRootDraft(config.dataRoot);
    setTempRootDraft(config.defaultTempRoot);
    setUpdateFeedDraft(config.appearance.updateFeedUrl || '');
    if (!config.boxes.some((b) => b.id === importTargetBoxId) && config.boxes[0]) {
      setImportTargetBoxId(config.boxes[0].id);
    }
  }, [config, importTargetBoxId]);

  useEffect(() => {
    const unsub = window.deskApi.onSettingsTab((tab) => {
      if (tab === 'boxes' || tab === 'organize' || tab === 'appearance' || tab === 'import') {
        setActiveTab(tab);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const drafts: Record<string, string> = {};
    for (const r of config.autoOrganize.rules) {
      drafts[r.id] = r.extensions.join(', ');
    }
    setRuleExtDrafts(drafts);
  }, [config.autoOrganize.rules]);

  const loadOrganizePreview = async (modeArg?: OrganizeMode) => {
    setPreviewLoading(true);
    try {
      const [plan, undoAvail] = await Promise.all([
        window.deskApi.previewDesktopOrganize(modeArg),
        window.deskApi.hasUndoOrganize()
      ]);
      setOrganizePlan(plan);
      setSelectedPlanPaths(plan.map((p) => p.sourcePath));
      setCanUndoOrganize(undoAvail);
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'organize') {
      void loadOrganizePreview(planModeOverride);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((p) => (p === msg ? null : p)), 2500);
  };

  const handleCreateBox = async () => {
    if (!newTitle.trim()) {
      flash('请输入盒子名称');
      return;
    }
    if (newPath.trim() && /^c:/i.test(newPath.trim())) {
      flash('自定义路径不能设置在 C 盘，请选择其他磁盘');
      return;
    }
    try {
      await window.deskApi.createBox({
        title: newTitle.trim(),
        type: newType,
        folderPath: newPath.trim() || undefined,
        dropAction: newDropAction,
        accentColor: newAccent,
        retentionDays: newType === 'temp' ? newRetention : 0
      });
      setNewTitle('');
      setNewPath('');
      flash('已创建新的液态玻璃盒子');
    } catch (err) {
      flash(err instanceof Error ? err.message : '路径设置失败，不能放在 C 盘');
    }
  };

  const handleDropFolderCreate = async (e: React.DragEvent) => {
    e.preventDefault();
    const paths = extractDroppedPaths(e.dataTransfer);
    if (paths.length === 0) return;
    const first = paths[0];
    if (/^c:/i.test(first.trim())) {
      flash('不能绑定 C 盘文件夹，请拖入 D 盘或 E 盘等其他磁盘文件夹');
      return;
    }
    const folderName = first.split(/[\\/]+/).filter(Boolean).pop() || '自定义目录';
    await window.deskApi.createBox({
      title: folderName,
      type: 'portal',
      folderPath: first,
      dropAction: 'move'
    });
    flash(`已直接为「${folderName}」创建直通盒子`);
  };

  const loadDesktopScan = async () => {
    setScanning(true);
    try {
      const items = await window.deskApi.scanDesktopItems();
      setDesktopItems(items);
      setSelectedImport(items.map((i) => i.path));
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'import' && desktopItems.length === 0) {
      void loadDesktopScan();
    }
  }, [activeTab, desktopItems.length]);

  const handleImportDesktop = async () => {
    if (selectedImport.length === 0 || !importTargetBoxId) return;
    const res = await window.deskApi.importDesktopItems(selectedImport, importTargetBoxId, importMode);
    flash(
      `导入完成：成功 ${res.processed} 项${res.errors.length > 0 ? `，失败 ${res.errors.length} 项` : ''}`
    );
    if (importMode === 'move') {
      void loadDesktopScan();
    }
  };

  return (
    <div className="lg-settings-solid">
      {/* 左侧导航栏 */}
      <aside className="lg-sidebar">
          <div
            className="drag-region"
            style={{
              padding: '6px 8px 12px',
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            <img src={appIcon} alt="LiquidDesk" draggable={false} style={{ width: 22, height: 22, objectFit: 'contain' }} />
            <span style={{ fontWeight: 600, fontSize: 13.5, letterSpacing: -0.2 }}>LiquidDesk</span>
          </div>

          {[
            { id: 'boxes' as const, label: '空间与目录', icon: Layers },
            { id: 'organize' as const, label: '自动整理', icon: Wand2 },
            { id: 'appearance' as const, label: '外观风格', icon: Palette },
            { id: 'import' as const, label: '桌面导入', icon: Download }
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`lg-nav-item ${activeTab === tab.id ? 'active' : ''}`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}

          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 10 }}>
            <button
              type="button"
              className="lg-btn"
              style={{ width: '100%', padding: '6px 10px', fontSize: 11.5 }}
              onClick={() => void window.deskApi.bringAllToFront()}
            >
              置于顶层
            </button>
            <button
              type="button"
              className="lg-btn"
              style={{ width: '100%', padding: '6px 10px', fontSize: 11.5 }}
              onClick={() => void window.deskApi.sendAllToBottom()}
            >
              贴合桌面
            </button>
          </div>
        </aside>

        {/* 右侧主体区域 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {/* 顶部窗口控制条 */}
          <header
            className="drag-region"
            style={{
              height: 46,
              minHeight: 46,
              padding: '0 16px 0 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {activeTab === 'boxes'
                ? '空间与目录'
                : activeTab === 'organize'
                ? '自动整理'
                : activeTab === 'appearance'
                ? '外观风格'
                : '桌面导入'}
            </span>
            <div className="lg-toolbar-capsule no-drag">
              <button
                type="button"
                className="lg-tool-btn"
                onClick={() => void window.deskApi.minimizeCurrentWindow()}
                title="最小化"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="lg-tool-btn"
                onClick={() => void window.deskApi.closeCurrentWindow()}
                title="关闭"
              >
                <X size={13} />
              </button>
            </div>
          </header>

          <main className="lg-scroll" style={{ flex: 1, padding: '4px 20px 20px' }}>
            {activeTab === 'boxes' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {/* 存储路径分组 */}
                <div>
                  <div className="lg-section-title">存储目录</div>
                  <div className="lg-group">
                    <div className="lg-row">
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 500 }}>主收纳目录</div>
                        <div style={{ fontSize: 11, color: 'var(--lg-text-tertiary)' }}>
                          {config.dataRoot}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="lg-btn lg-btn-accent"
                        style={{ padding: '6px 14px', fontSize: 12 }}
                        onClick={() => void window.deskApi.openWelcomeSetup()}
                      >
                        更改...
                      </button>
                    </div>

                    <div className="lg-row">
                      <span style={{ fontSize: 12.5, minWidth: 110 }}>默认收纳目录</span>
                      <div style={{ display: 'flex', gap: 6, flex: 1 }}>
                        <input
                          className="lg-input"
                          style={{ flex: 1 }}
                          value={dataRootDraft}
                          onChange={(e) => setDataRootDraft(e.target.value)}
                        />
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 12px', fontSize: 12 }}
                          onClick={async () => {
                            const picked = await window.deskApi.pickFolder(dataRootDraft);
                            if (picked) {
                              if (/^c:/i.test(picked.trim())) {
                                flash('自定义路径不能设置在 C 盘，请选择其他磁盘');
                                return;
                              }
                              setDataRootDraft(picked);
                              await window.deskApi.setRoots({ dataRoot: picked });
                              flash('已更新默认收纳根目录');
                            }
                          }}
                        >
                          选择
                        </button>
                      </div>
                    </div>

                    <div className="lg-row">
                      <span style={{ fontSize: 12.5, minWidth: 110 }}>默认临时目录</span>
                      <div style={{ display: 'flex', gap: 6, flex: 1 }}>
                        <input
                          className="lg-input"
                          style={{ flex: 1 }}
                          value={tempRootDraft}
                          onChange={(e) => setTempRootDraft(e.target.value)}
                        />
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 12px', fontSize: 12 }}
                          onClick={async () => {
                            const picked = await window.deskApi.pickFolder(tempRootDraft);
                            if (picked) {
                              if (/^c:/i.test(picked.trim())) {
                                flash('自定义路径不能设置在 C 盘，请选择其他磁盘');
                                return;
                              }
                              setTempRootDraft(picked);
                              await window.deskApi.setRoots({ defaultTempRoot: picked });
                              flash('已更新默认临时根目录');
                            }
                          }}
                        >
                          选择
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 新建盒子分组 */}
                <div onDragOver={(e) => e.preventDefault()} onDrop={handleDropFolderCreate}>
                  <div className="lg-section-title">新建分区</div>
                  <div className="lg-group">
                    <div className="lg-row" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 8 }}>
                      <input
                        className="lg-input"
                        placeholder="分区名称"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                      />
                      <select
                        className="lg-input"
                        value={newType}
                        onChange={(e) => {
                          const t = e.target.value as BoxType;
                          setNewType(t);
                          setNewDropAction(t === 'shortcut' ? 'shortcut' : 'move');
                        }}
                      >
                        <option value="portal">目录直通盒</option>
                        <option value="temp">临时文件夹盒</option>
                        <option value="shortcut">快捷分类盒</option>
                      </select>
                      <select
                        className="lg-input"
                        value={newDropAction}
                        onChange={(e) => setNewDropAction(e.target.value as DropAction)}
                      >
                        <option value="move">默认拖入：直接移动</option>
                        <option value="shortcut">默认拖入：快捷方式</option>
                        <option value="copy">默认拖入：复制副本</option>
                      </select>
                    </div>

                    <div className="lg-row" style={{ gap: 8 }}>
                      <input
                        className="lg-input"
                        style={{ flex: 1 }}
                        placeholder="自定义绑定路径（留空则自动建在非 C 盘默认根目录下）"
                        value={newPath}
                        onChange={(e) => setNewPath(e.target.value)}
                      />
                      <button
                        type="button"
                        className="lg-btn"
                        style={{ padding: '5px 12px', fontSize: 12 }}
                        onClick={async () => {
                          const picked = await window.deskApi.pickFolder(
                            newType === 'temp' ? config.defaultTempRoot : config.dataRoot
                          );
                          if (picked) setNewPath(picked);
                        }}
                      >
                        浏览
                      </button>
                      {newType === 'temp' && (
                        <input
                          type="number"
                          min={0}
                          max={3650}
                          title="临时文件保留天数（0 = 无限期）"
                          placeholder="0=无限期"
                          className="lg-input"
                          style={{ width: 82 }}
                          value={newRetention}
                          onChange={(e) => setNewRetention(Math.max(0, Number(e.target.value) || 0))}
                        />
                      )}
                    </div>

                    <div className="lg-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span style={{ fontSize: 12, color: 'var(--lg-text-secondary)' }}>标识色</span>
                        {ACCENT_OPTIONS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setNewAccent(c)}
                            style={{
                              width: 15,
                              height: 15,
                              borderRadius: '50%',
                              background: c,
                              border: newAccent === c ? '2px solid #fff' : 'none',
                              boxShadow: newAccent === c ? `0 0 8px ${c}` : 'none',
                              cursor: 'pointer'
                            }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        className="lg-btn lg-btn-accent"
                        style={{ padding: '6px 14px', fontSize: 12 }}
                        onClick={() => void handleCreateBox()}
                      >
                        <Plus size={14} /> 创建盒子
                      </button>
                    </div>
                  </div>
                </div>

                {/* 已有盒子列表 */}
                <div>
                  <div className="lg-section-title">全部分区（{config.boxes.length}）</div>
                  <div className="lg-group">
                    {config.boxes.map((box) => (
                      <div key={box.id} className="lg-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: '50%',
                              background: box.accentColor,
                              flexShrink: 0
                            }}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>
                              {box.title}
                              <span
                                style={{
                                  marginLeft: 8,
                                  fontSize: 11,
                                  color: 'var(--lg-text-tertiary)'
                                }}
                              >
                                {box.type === 'temp'
                                  ? box.retentionDays > 0
                                    ? `临时盒 · 保留${box.retentionDays}天`
                                    : '临时盒 · 无限期'
                                  : box.type === 'shortcut'
                                  ? '快捷盒'
                                  : '直通盒'}
                              </span>
                            </div>
                            <div
                              style={{
                                fontSize: 11,
                                color: 'var(--lg-text-secondary)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {box.folderPath}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="lg-btn"
                            style={{ padding: '4px 10px', fontSize: 11.5 }}
                            onClick={async () => {
                              const picked = await window.deskApi.pickFolder(box.folderPath);
                              if (picked) {
                                if (/^c:/i.test(picked.trim())) {
                                  flash('自定义路径不能设置在 C 盘，请选择其他磁盘');
                                  return;
                                }
                                await window.deskApi.updateBox(box.id, { folderPath: picked });
                                flash(`已更改「${box.title}」路径`);
                              }
                            }}
                          >
                            换路径
                          </button>
                          <div className="lg-toolbar-capsule">
                            <button
                              type="button"
                              className="lg-tool-btn"
                              title="打开目录"
                              onClick={() => void window.deskApi.openItem(box.folderPath)}
                            >
                              <FolderOpen size={13} />
                            </button>
                            <button
                              type="button"
                              className="lg-tool-btn"
                              title={box.visible ? '隐藏' : '显示'}
                              onClick={() =>
                                void window.deskApi.updateBox(box.id, { visible: !box.visible })
                              }
                            >
                              {box.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                            </button>
                            <button
                              type="button"
                              className="lg-tool-btn"
                              title="移除盒子（保留磁盘原文件）"
                              onClick={async () => {
                                await window.deskApi.deleteBox(box.id);
                                flash(`已移除「${box.title}」`);
                              }}
                            >
                              <Trash2 size={13} color="var(--lg-danger)" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'organize' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div>
                  <div className="lg-section-title">自动化与排版</div>
                  <div className="lg-group">
                    <label className="lg-row" style={{ cursor: 'pointer' }}>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 500 }}>自动整理桌面新增文件</div>
                        <div style={{ fontSize: 11, color: 'var(--lg-text-secondary)', marginTop: 2 }}>
                          实时监控个人桌面与公共桌面，新安装程序与新增文件自动归入对应分区
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        className="lg-switch"
                        checked={config.autoOrganize.watchDesktop}
                        onChange={async (e) => {
                          await window.deskApi.updateAutoOrganize({ watchDesktop: e.target.checked });
                          flash(e.target.checked ? '已开启自动整理' : '已关闭自动整理');
                        }}
                      />
                    </label>
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5 }}>分区排列</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 12px', fontSize: 11.5 }}
                          onClick={async () => {
                            await window.deskApi.autoArrangeBoxes('right');
                            flash('已靠右对齐');
                          }}
                        >
                          <LayoutGrid size={12.5} /> 靠右
                        </button>
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 12px', fontSize: 11.5 }}
                          onClick={async () => {
                            await window.deskApi.autoArrangeBoxes('left');
                            flash('已靠左对齐');
                          }}
                        >
                          <LayoutGrid size={12.5} /> 靠左
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="lg-section-title">整理预览</div>
                  <div className="lg-group">
                    <div className="lg-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <span style={{ fontSize: 12, color: 'var(--lg-text-secondary)' }}>
                        匹配到 {organizePlan.length} 个桌面项目
                      </span>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <div className="lg-segmented">
                          <button
                            type="button"
                            className={`lg-seg-btn ${planModeOverride === 'move' ? 'active' : ''}`}
                            onClick={() => {
                              setPlanModeOverride('move');
                              void window.deskApi.updateAutoOrganize({ defaultMode: 'move' });
                              void loadOrganizePreview('move');
                            }}
                          >
                            移动整理
                          </button>
                          <button
                            type="button"
                            className={`lg-seg-btn ${planModeOverride === 'shortcut' ? 'active' : ''}`}
                            onClick={() => {
                              setPlanModeOverride('shortcut');
                              void window.deskApi.updateAutoOrganize({ defaultMode: 'shortcut' });
                              void loadOrganizePreview('shortcut');
                            }}
                          >
                            仅建快捷
                          </button>
                        </div>
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 11px', fontSize: 11.5 }}
                          onClick={() => void loadOrganizePreview(planModeOverride)}
                        >
                          {previewLoading ? '扫描中...' : '刷新'}
                        </button>
                      </div>
                    </div>

                    <div className="lg-row" style={{ display: 'block', padding: '8px 10px' }}>
                      <div className="lg-scroll" style={{ maxHeight: 180, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        {organizePlan.length === 0 ? (
                          <div style={{ padding: 14, textAlign: 'center', fontSize: 12, color: 'var(--lg-text-tertiary)' }}>
                            当前桌面没有匹配待整理的项目
                          </div>
                        ) : (
                          organizePlan.map((item) => {
                            const checked = selectedPlanPaths.includes(item.sourcePath);
                            return (
                              <div
                                key={item.sourcePath}
                                className="lg-tile"
                                style={{
                                  padding: '5px 8px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8
                                }}
                              >
                                <label
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    minWidth: 0,
                                    flex: 1,
                                    cursor: 'pointer'
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedPlanPaths((prev) =>
                                        prev.includes(item.sourcePath)
                                          ? prev.filter((p) => p !== item.sourcePath)
                                          : [...prev, item.sourcePath]
                                      )
                                    }
                                  />
                                  <img
                                    src={item.iconDataUrl}
                                    alt=""
                                    style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
                                  />
                                  <span style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {item.displayName}
                                  </span>
                                  <span style={{ fontSize: 10.5, color: 'var(--lg-text-tertiary)', flexShrink: 0 }}>
                                    {item.ruleName}
                                  </span>
                                </label>
                                <select
                                  className="lg-input"
                                  style={{ padding: '3px 6px', fontSize: 11.5 }}
                                  value={item.targetBoxId}
                                  onChange={(e) => {
                                    const nextId = e.target.value;
                                    const nextBox = config.boxes.find((b) => b.id === nextId);
                                    setOrganizePlan((prev) =>
                                      prev.map((p) =>
                                        p.sourcePath === item.sourcePath
                                          ? {
                                              ...p,
                                              targetBoxId: nextId,
                                              targetBoxTitle: nextBox?.title || p.targetBoxTitle
                                            }
                                          : p
                                      )
                                    );
                                  }}
                                >
                                  {config.boxes.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      → {b.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <div className="lg-row">
                      <button
                        type="button"
                        disabled={!canUndoOrganize}
                        className="lg-btn"
                        style={{ padding: '6px 12px', fontSize: 12 }}
                        onClick={async () => {
                          const res = await window.deskApi.undoLastOrganize();
                          flash(`已撤销并还原 ${res.restored} 项到桌面`);
                          void loadOrganizePreview(planModeOverride);
                        }}
                      >
                        <RotateCcw size={13} /> 撤销上次整理
                      </button>

                      <button
                        type="button"
                        disabled={selectedPlanPaths.length === 0}
                        className="lg-btn lg-btn-accent"
                        style={{ padding: '6px 15px', fontSize: 12 }}
                        onClick={async () => {
                          const execItems = organizePlan
                            .filter((p) => selectedPlanPaths.includes(p.sourcePath))
                            .map((p) => ({
                              sourcePath: p.sourcePath,
                              targetBoxId: p.targetBoxId,
                              mode: p.mode
                            }));
                          const res = await window.deskApi.runDesktopOrganize(execItems);
                          setCanUndoOrganize(res.canUndo);
                          flash(
                            `已整理 ${res.processed} 项${res.errors.length > 0 ? `，失败 ${res.errors.length} 项` : ''}`
                          );
                          void loadOrganizePreview(planModeOverride);
                        }}
                      >
                        <Wand2 size={13} /> 执行整理 ({selectedPlanPaths.length})
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <span className="lg-section-title" style={{ paddingBottom: 0 }}>自定义分类规则</span>
                    <button
                      type="button"
                      className="lg-btn"
                      style={{ padding: '4px 10px', fontSize: 11.5 }}
                      onClick={async () => {
                        const firstBox = config.boxes[0]?.id || '';
                        const nextRule: OrganizeRule = {
                          id: `rule-${Date.now().toString(36)}`,
                          name: '自定义规则',
                          enabled: true,
                          matchType: 'extensions',
                          extensions: ['.psd', '.ai'],
                          targetBoxId: firstBox,
                          mode: config.autoOrganize.defaultMode
                        };
                        await window.deskApi.updateAutoOrganize({
                          rules: [nextRule, ...config.autoOrganize.rules]
                        });
                        flash('已新增规则');
                      }}
                    >
                      <Plus size={12} /> 新增规则
                    </button>
                  </div>
                  <div className="lg-group">
                    {config.autoOrganize.rules.map((rule) => (
                      <div
                        key={rule.id}
                        className="lg-row"
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '38px 120px 1fr 124px 76px 26px',
                          gap: 6
                        }}
                      >
                        <input
                          type="checkbox"
                          className="lg-switch"
                          checked={rule.enabled}
                          onChange={(e) => {
                            const nextRules = config.autoOrganize.rules.map((r) =>
                              r.id === rule.id ? { ...r, enabled: e.target.checked } : r
                            );
                            void window.deskApi.updateAutoOrganize({ rules: nextRules });
                          }}
                        />
                        <input
                          className="lg-input"
                          style={{ padding: '4px 7px', fontSize: 11.5 }}
                          value={rule.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            const nextRules = config.autoOrganize.rules.map((r) =>
                              r.id === rule.id ? { ...r, name: val } : r
                            );
                            void window.deskApi.updateAutoOrganize({ rules: nextRules });
                          }}
                        />
                        {rule.matchType === 'extensions' ? (
                          <input
                            className="lg-input"
                            style={{ padding: '4px 7px', fontSize: 11.5 }}
                            placeholder=".pdf, .docx"
                            value={ruleExtDrafts[rule.id] ?? rule.extensions.join(', ')}
                            onChange={(e) =>
                              setRuleExtDrafts((prev) => ({ ...prev, [rule.id]: e.target.value }))
                            }
                            onBlur={() => {
                              const parsed = normalizeExtInput(ruleExtDrafts[rule.id] ?? '');
                              const nextRules = config.autoOrganize.rules.map((r) =>
                                r.id === rule.id ? { ...r, extensions: parsed } : r
                              );
                              void window.deskApi.updateAutoOrganize({ rules: nextRules });
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: 11.5, color: 'var(--lg-text-tertiary)', paddingLeft: 4 }}>
                            {rule.matchType === 'folders' ? '匹配文件夹' : '兜底所有其余项目'}
                          </span>
                        )}
                        <select
                          className="lg-input"
                          style={{ padding: '4px 6px', fontSize: 11.5 }}
                          value={rule.targetBoxId}
                          onChange={(e) => {
                            const nextRules = config.autoOrganize.rules.map((r) =>
                              r.id === rule.id ? { ...r, targetBoxId: e.target.value } : r
                            );
                            void window.deskApi.updateAutoOrganize({ rules: nextRules });
                          }}
                        >
                          {config.boxes.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.title}
                            </option>
                          ))}
                        </select>
                        <select
                          className="lg-input"
                          style={{ padding: '4px 6px', fontSize: 11.5 }}
                          value={rule.mode}
                          onChange={(e) => {
                            const m = e.target.value as OrganizeMode;
                            const nextRules = config.autoOrganize.rules.map((r) =>
                              r.id === rule.id ? { ...r, mode: m } : r
                            );
                            void window.deskApi.updateAutoOrganize({ rules: nextRules });
                          }}
                        >
                          <option value="move">移动</option>
                          <option value="shortcut">快捷</option>
                        </select>
                        <button
                          type="button"
                          className="lg-tool-btn"
                          disabled={rule.matchType === 'fallback'}
                          onClick={() => {
                            const nextRules = config.autoOrganize.rules.filter((r) => r.id !== rule.id);
                            void window.deskApi.updateAutoOrganize({ rules: nextRules });
                          }}
                        >
                          <Trash2 size={13} color={rule.matchType === 'fallback' ? 'gray' : 'var(--lg-danger)'} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'appearance' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div>
                  <div className="lg-section-title">外观</div>
                  <div className="lg-group">
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5 }}>主题</span>
                      <div className="lg-segmented">
                        {[
                          { id: 'crystal' as GlassPreset, name: '晶透亮白' },
                          { id: 'aurora' as GlassPreset, name: '冰蓝清透' },
                          { id: 'obsidian' as GlassPreset, name: '烟熏暗色' }
                        ].map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`lg-seg-btn ${config.appearance.preset === item.id ? 'active' : ''}`}
                            onClick={() => void window.deskApi.updateAppearance({ preset: item.id })}
                          >
                            {item.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="lg-row">
                      <span style={{ fontSize: 12.5 }}>Windows 底层模糊</span>
                      <select
                        className="lg-input"
                        value={config.appearance.backdrop}
                        onChange={(e) =>
                          void window.deskApi.updateAppearance({
                            backdrop: e.target.value as BackdropMaterial
                          })
                        }
                      >
                        <option value="none">纯透明玻璃透镜（最清透，推荐）</option>
                        <option value="acrylic">Acrylic 亚克力磨砂模糊</option>
                        <option value="mica">Mica 云母壁纸透色</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="lg-section-title">光学细节与尺寸</div>
                  <div className="lg-group">
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5, minWidth: 120 }}>
                        玻璃浓度 ({Math.round(config.appearance.opacity * 100)}%)
                      </span>
                      <input
                        type="range"
                        style={{ flex: 1 }}
                        min={0}
                        max={0.65}
                        step={0.01}
                        value={config.appearance.opacity}
                        onChange={(e) =>
                          void window.deskApi.updateAppearance({ opacity: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5, minWidth: 120 }}>
                        高光边亮度 ({Math.round(config.appearance.specular * 100)}%)
                      </span>
                      <input
                        type="range"
                        style={{ flex: 1 }}
                        min={0.2}
                        max={1}
                        step={0.04}
                        value={config.appearance.specular}
                        onChange={(e) =>
                          void window.deskApi.updateAppearance({ specular: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5, minWidth: 120 }}>
                        同心圆角 ({config.appearance.cornerRadius}px)
                      </span>
                      <input
                        type="range"
                        style={{ flex: 1 }}
                        min={14}
                        max={30}
                        step={1}
                        value={config.appearance.cornerRadius}
                        onChange={(e) =>
                          void window.deskApi.updateAppearance({ cornerRadius: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="lg-row">
                      <span style={{ fontSize: 12.5 }}>图标大小预设</span>
                      <div className="lg-segmented">
                        {(
                          [
                            { id: 'sm', label: '紧凑', px: 32 },
                            { id: 'md', label: '标准', px: 42 },
                            { id: 'lg', label: '大图标', px: 54 }
                          ] as Array<{ id: IconSize; label: string; px: number }>
                        ).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className={`lg-seg-btn ${config.appearance.iconSize === s.id ? 'active' : ''}`}
                            onClick={() =>
                              void window.deskApi.updateAppearance({ iconSize: s.id, iconPx: s.px })
                            }
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="lg-row" style={{ gap: 14 }}>
                      <span style={{ fontSize: 12.5, minWidth: 128 }}>
                        精细尺寸 ({config.appearance.iconPx ?? (config.appearance.iconSize === 'sm' ? 32 : config.appearance.iconSize === 'lg' ? 54 : 42)}px)
                      </span>
                      <input
                        type="range"
                        className="lg-slider"
                        style={{ flex: 1 }}
                        min={24}
                        max={72}
                        step={2}
                        value={
                          config.appearance.iconPx ??
                          (config.appearance.iconSize === 'sm'
                            ? 32
                            : config.appearance.iconSize === 'lg'
                            ? 54
                            : 42)
                        }
                        onChange={(e) =>
                          void window.deskApi.updateAppearance({ iconPx: Number(e.target.value) })
                        }
                      />
                      <span style={{ fontSize: 11, color: 'var(--lg-text-tertiary)', whiteSpace: 'nowrap' }}>
                        支持盒内 Ctrl + 滚轮缩放
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'import' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div>
                  <div className="lg-section-title">交互习惯与快捷键</div>
                  <div className="lg-group">
                    {[
                      { key: 'snapToGrid' as const, label: '拖动盒子时自动 16px 网格对齐吸附' },
                      { key: 'autoExpandOnHover' as const, label: '折叠后鼠标悬停自动临时展开' },
                      { key: 'lockLayout' as const, label: '锁定全部盒子位置与大小' },
                      { key: 'launchAtLogin' as const, label: '开机自动启动 LiquidDesk' },
                      { key: 'explorerThumbnails' as const, label: 'Windows 文件夹显示 PSD / PSB / AI 缩略图' }
                    ].map((opt) => (
                      <label key={opt.key} className="lg-row" style={{ cursor: 'pointer' }}>
                        <span style={{ fontSize: 12.5 }}>{opt.label}</span>
                        <input
                          type="checkbox"
                          className="lg-switch"
                          checked={config.appearance[opt.key]}
                          onChange={(e) =>
                            void window.deskApi.updateAppearance({ [opt.key]: e.target.checked })
                          }
                        />
                      </label>
                    ))}
                    <div className="lg-row" style={{ fontSize: 11.5, color: 'var(--lg-text-secondary)' }}>
                      快捷键：Alt+Shift+D 唤出/贴回桌面 · Alt+Space / Alt+Q 全局预览与快搜
                    </div>
                  </div>
                </div>

                <div>
                  <div className="lg-section-title">远程更新（当前版本 v{appVersion}）</div>
                  <div className="lg-group">
                    <div className="lg-row" style={{ gap: 8 }}>
                      <input
                        className="lg-input"
                        style={{ flex: 1 }}
                        value={updateFeedDraft}
                        onChange={(e) => setUpdateFeedDraft(e.target.value)}
                        placeholder="输入远程更新源地址（latest.json 或 GitHub Releases API）"
                      />
                      <button
                        type="button"
                        className="lg-btn"
                        style={{ padding: '6px 12px', fontSize: 12, whiteSpace: 'nowrap' }}
                        onClick={async () => {
                          await window.deskApi.updateAppearance({ updateFeedUrl: updateFeedDraft.trim() });
                          flash('已保存远程更新源地址');
                        }}
                      >
                        保存源
                      </button>
                      <button
                        type="button"
                        className="lg-btn lg-btn-accent"
                        disabled={updateChecking}
                        style={{ padding: '6px 14px', fontSize: 12, whiteSpace: 'nowrap' }}
                        onClick={async () => {
                          setUpdateChecking(true);
                          setUpdateResult(null);
                          try {
                            await window.deskApi.updateAppearance({ updateFeedUrl: updateFeedDraft.trim() });
                            const res = await window.deskApi.checkForUpdates(updateFeedDraft.trim());
                            setUpdateResult(res);
                            if (!res.ok) {
                              flash(res.error || '检查更新失败');
                            } else if (!res.hasUpdate) {
                              flash(`当前已是最新版本 v${res.currentVersion}`);
                            }
                          } finally {
                            setUpdateChecking(false);
                          }
                        }}
                      >
                        {updateChecking ? '检查中...' : '检查更新'}
                      </button>
                    </div>

                    {updateResult && (
                      <div className="lg-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                        {!updateResult.ok ? (
                          <div style={{ fontSize: 12, color: 'var(--lg-danger)' }}>
                            {updateResult.error || '检查更新失败'}
                          </div>
                        ) : !updateResult.hasUpdate ? (
                          <div style={{ fontSize: 12, color: 'var(--lg-ok)' }}>
                            已是最新版本（v{updateResult.currentVersion}）
                          </div>
                        ) : (
                          <>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                                发现新版本 v{updateResult.latestVersion}
                                {updateResult.publishedAt ? `（${updateResult.publishedAt}）` : ''}
                              </div>
                              {updateResult.downloadUrl && (
                                <button
                                  type="button"
                                  className="lg-btn lg-btn-accent"
                                  disabled={updateDownloading}
                                  style={{ padding: '5px 12px', fontSize: 12 }}
                                  onClick={async () => {
                                    if (!updateResult.downloadUrl) return;
                                    setUpdateDownloading(true);
                                    setUpdateProgress({ percent: 0, receivedBytes: 0, totalBytes: 0 });
                                    const dl = await window.deskApi.downloadAndInstallUpdate(
                                      updateResult.downloadUrl,
                                      updateResult.latestVersion || 'latest'
                                    );
                                    if (!dl.ok) {
                                      setUpdateDownloading(false);
                                      flash(dl.error || '下载更新失败');
                                    }
                                  }}
                                >
                                  {updateDownloading
                                    ? `下载中 ${updateProgress?.percent ?? 0}%`
                                    : '下载并立即更新'}
                                </button>
                              )}
                            </div>
                            {updateResult.notes && (
                              <div
                                style={{
                                  fontSize: 11.5,
                                  color: 'var(--lg-text-secondary)',
                                  whiteSpace: 'pre-wrap',
                                  lineHeight: 1.5
                                }}
                              >
                                {updateResult.notes}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="lg-section-title">从现有 Windows 桌面批量导入（{desktopItems.length} 项）</div>
                  <div className="lg-group">
                    <div className="lg-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <select
                        className="lg-input"
                        value={importTargetBoxId}
                        onChange={(e) => setImportTargetBoxId(e.target.value)}
                      >
                        {config.boxes.map((b) => (
                          <option key={b.id} value={b.id}>
                            导入到：{b.title}
                          </option>
                        ))}
                      </select>
                      <select
                        className="lg-input"
                        value={importMode}
                        onChange={(e) => setImportMode(e.target.value as 'shortcut' | 'move')}
                      >
                        <option value="shortcut">仅建快捷方式</option>
                        <option value="move">直接迁移进盒子</option>
                      </select>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="lg-btn"
                          style={{ padding: '5px 11px', fontSize: 11.5 }}
                          onClick={() => void loadDesktopScan()}
                        >
                          {scanning ? '扫描中...' : '刷新'}
                        </button>
                        <button
                          type="button"
                          className="lg-btn lg-btn-accent"
                          style={{ padding: '5px 13px', fontSize: 11.5 }}
                          onClick={() => void handleImportDesktop()}
                        >
                          导入已选 ({selectedImport.length})
                        </button>
                      </div>
                    </div>

                    <div className="lg-row" style={{ display: 'block', padding: '8px 10px' }}>
                      <div
                        className="lg-scroll"
                        style={{
                          maxHeight: 190,
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                          gap: 5
                        }}
                      >
                        {desktopItems.map((item) => {
                          const checked = selectedImport.includes(item.path);
                          return (
                            <div
                              key={item.path}
                              onClick={() =>
                                setSelectedImport((prev) =>
                                  prev.includes(item.path)
                                    ? prev.filter((p) => p !== item.path)
                                    : [...prev, item.path]
                                )
                              }
                              className={`lg-tile ${checked ? 'selected' : ''}`}
                              style={{
                                padding: '6px 8px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8
                              }}
                            >
                              <img
                                src={item.iconDataUrl}
                                alt=""
                                style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
                              />
                              <span
                                style={{
                                  fontSize: 11.5,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis'
                                }}
                              >
                                {item.displayName}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>

        {toast && (
          <div
            className="lg-float-pill"
            style={{
              position: 'absolute',
              bottom: 16,
              right: 20,
              padding: '7px 14px',
              fontSize: 12,
              zIndex: 90
            }}
          >
            {toast}
          </div>
        )}
    </div>
  );
}
