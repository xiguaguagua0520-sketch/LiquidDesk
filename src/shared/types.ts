export type BoxType = 'portal' | 'temp' | 'shortcut';
export type DropAction = 'move' | 'copy' | 'shortcut';
export type GlassPreset = 'obsidian' | 'crystal' | 'aurora';
export type BackdropMaterial = 'acrylic' | 'mica' | 'none';
export type SortBy = 'custom' | 'name' | 'mtime' | 'type' | 'size';
export type SortOrder = 'asc' | 'desc';
export type ViewMode = 'grid' | 'list';
export type IconSize = 'sm' | 'md' | 'lg';
export type OrganizeMatchType = 'extensions' | 'folders' | 'fallback';
export type OrganizeMode = 'move' | 'shortcut';

export interface OrganizeRule {
  id: string;
  name: string;
  enabled: boolean;
  matchType: OrganizeMatchType;
  extensions: string[];
  targetBoxId: string;
  mode: OrganizeMode;
}

export interface AutoOrganizeConfig {
  watchDesktop: boolean;
  defaultMode: OrganizeMode;
  rules: OrganizeRule[];
}

export interface OrganizePlanItem {
  sourcePath: string;
  name: string;
  displayName: string;
  isDirectory: boolean;
  source: 'user' | 'public';
  iconDataUrl: string;
  ruleId: string;
  ruleName: string;
  targetBoxId: string;
  targetBoxTitle: string;
  mode: OrganizeMode;
}

export interface OrganizeExecItem {
  sourcePath: string;
  targetBoxId: string;
  mode: OrganizeMode;
}

export interface OrganizeExecResult {
  processed: number;
  skipped: number;
  errors: string[];
  canUndo: boolean;
}

export interface UndoOrganizeResult {
  restored: number;
  errors: string[];
}

export interface WorkspaceSetupInput {
  rootFolder: string;
  unifyMoveMode: boolean;
  migrateExisting: boolean;
}

export interface WorkspaceSetupResult {
  config: AppConfig;
  migratedFiles: number;
  errors: string[];
}

export interface BoxConfig {
  id: string;
  title: string;
  type: BoxType;
  folderPath: string;
  dropAction: DropAction;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  pinnedOnTop: boolean;
  visible: boolean;
  viewMode: ViewMode;
  sortBy: SortBy;
  sortOrder: SortOrder;
  accentColor: string;
  retentionDays: number;
  archivePath?: string;
  groupByCategory?: boolean;
  iconPx?: number;
  customOrder?: string[];
  customCategories?: Record<string, string>;
  order: number;
}

export interface AppearanceConfig {
  preset: GlassPreset;
  backdrop: BackdropMaterial;
  opacity: number;
  specular: number;
  cornerRadius: number;
  iconSize: IconSize;
  iconPx?: number;
  snapToGrid: boolean;
  autoExpandOnHover: boolean;
  lockLayout: boolean;
  launchAtLogin: boolean;
  explorerThumbnails: boolean;
  updateFeedUrl?: string;
}

export interface AppConfig {
  version: number;
  setupCompleted: boolean;
  dataRoot: string;
  defaultTempRoot: string;
  appearance: AppearanceConfig;
  boxes: BoxConfig[];
  autoOrganize: AutoOrganizeConfig;
}

export interface FileItem {
  name: string;
  displayName: string;
  path: string;
  isDirectory: boolean;
  extension: string;
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
  ageDays: number;
  isExpired: boolean;
  isShortcut: boolean;
  iconDataUrl: string;
  category?: string;
  categoryLabel?: string;
  categoryOrder?: number;
  categoryColor?: string;
}

export interface BoxFilesResult {
  boxId: string;
  folderPath: string;
  exists: boolean;
  error?: string;
  items: FileItem[];
  expiredCount: number;
}

export interface DropResult {
  processed: number;
  skipped: number;
  errors: string[];
  createdPaths: string[];
}

export interface CleanupResult {
  count: number;
  errors: string[];
  archiveDir?: string;
}

export interface DesktopImportCandidate {
  name: string;
  displayName: string;
  path: string;
  isDirectory: boolean;
  source: 'user' | 'public';
  iconDataUrl: string;
}

export interface SearchHit {
  boxId: string;
  boxTitle: string;
  boxType: BoxType;
  accentColor: string;
  item: FileItem;
}

export interface BoxRuntimeState {
  boxId: string;
  isHoverExpanded: boolean;
  isPinnedOnTop: boolean;
}

export interface CreateBoxInput {
  title: string;
  type: BoxType;
  folderPath?: string;
  dropAction?: DropAction;
  accentColor?: string;
  retentionDays?: number;
  archivePath?: string;
}

export const PREVIEWABLE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.jfif',
  '.webp',
  '.bmp',
  '.gif',
  '.ico',
  '.svg',
  '.tif',
  '.tiff',
  '.psd',
  '.psb',
  '.ai',
  '.pdf'
];

export interface PreviewResult {
  ok: boolean;
  name: string;
  size: number;
  kind?: 'image' | 'pdf';
  dataUrl?: string;
  width?: number;
  height?: number;
  origWidth?: number;
  origHeight?: number;
  note?: string;
  error?: string;
}

export interface PreviewContext {
  paths: string[];
  index: number;
}

export interface CrossDragHoverPayload {
  active: boolean;
  sourceBoxId: string;
  count: number;
  label: string;
  action: DropAction;
}

export interface CrossDragDropResult extends DropResult {
  targetBoxId?: string;
  targetBoxTitle?: string;
}

export interface DragGhostPayload {
  icon: string;
  label: string;
  count: number;
}

export interface UpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  notes?: string;
  downloadUrl?: string;
  publishedAt?: string;
  error?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  receivedBytes: number;
  totalBytes: number;
}

export interface DeskApi {
  // 配置与盒子
  getConfig: () => Promise<AppConfig>;
  updateAppearance: (patch: Partial<AppearanceConfig>) => Promise<AppConfig>;
  setRoots: (roots: { dataRoot?: string; defaultTempRoot?: string }) => Promise<AppConfig>;
  createBox: (input: CreateBoxInput) => Promise<BoxConfig>;
  updateBox: (boxId: string, patch: Partial<BoxConfig>) => Promise<BoxConfig | null>;
  deleteBox: (boxId: string) => Promise<boolean>;
  toggleBoxCollapse: (boxId: string) => Promise<boolean>;
  setBoxHoverExpand: (boxId: string, expanded: boolean) => Promise<void>;
  toggleBoxPin: (boxId: string) => Promise<boolean>;
  showAllBoxes: () => Promise<void>;
  hideAllBoxes: () => Promise<void>;
  bringAllToFront: () => Promise<void>;
  sendAllToBottom: () => Promise<void>;

  // 文件操作
  listBoxFiles: (boxId: string) => Promise<BoxFilesResult>;
  handleDrop: (boxId: string, sourcePaths: string[], actionOverride?: DropAction) => Promise<DropResult>;
  dropIntoFolder: (
    targetFolderPath: string,
    sourcePaths: string[],
    actionOverride?: DropAction
  ) => Promise<DropResult>;
  openItem: (filePath: string) => Promise<string>;
  revealItem: (filePath: string) => Promise<void>;
  trashItems: (paths: string[]) => Promise<{ trashed: number; errors: string[] }>;
  renameItem: (oldPath: string, newName: string) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
  createFolder: (boxId: string, name?: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
  createTextFile: (boxId: string, name?: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
  moveItemsToBox: (paths: string[], targetBoxId: string) => Promise<DropResult>;
  cleanupExpiredItems: (boxId: string) => Promise<CleanupResult>;
  archiveExpiredItems: (boxId: string, customArchiveDir?: string) => Promise<CleanupResult>;

  // 文件预览
  openPreview: (paths: string[], index: number) => Promise<void>;
  getPreviewContext: () => Promise<PreviewContext>;
  renderPreview: (filePath: string) => Promise<PreviewResult>;
  readPreviewBytes: (filePath: string) => Promise<Uint8Array>;
  savePreviewThumb: (filePath: string, mtimeMs: number, dataUrl: string) => Promise<void>;
  onPreviewContext: (cb: (ctx: PreviewContext) => void) => () => void;

  // 拖拽与系统工具
  getPathForFile: (file: File) => string;
  getPathsForFiles: (files: FileList | File[]) => string[];
  startNativeDrag: (boxId: string, paths: string[]) => void;
  updateCrossBoxDrag: (
    sourceBoxId: string,
    count: number,
    label: string,
    actionOverride?: DropAction
  ) => void;
  cancelCrossBoxDrag: () => void;
  finishCrossBoxDrag: (
    sourceBoxId: string,
    paths: string[],
    actionOverride?: DropAction
  ) => Promise<CrossDragDropResult>;
  startDragGhost: (icon: string, label: string, count: number) => void;
  moveDragGhost: () => void;
  hideDragGhost: () => void;
  pickFolder: (defaultPath?: string) => Promise<string | null>;
  copyText: (text: string) => Promise<void>;

  // 桌面导入 & 快搜 & 窗口控制
  scanDesktopItems: () => Promise<DesktopImportCandidate[]>;
  importDesktopItems: (
    paths: string[],
    targetBoxId: string,
    mode: 'shortcut' | 'move'
  ) => Promise<DropResult>;
  searchAllBoxes: (query: string) => Promise<SearchHit[]>;
  openSettings: (tab?: string) => Promise<void>;
  closeCurrentWindow: () => Promise<void>;
  minimizeCurrentWindow: () => Promise<void>;
  openSearchWindow: () => Promise<void>;

  // 智能自动整理 & 排版
  updateAutoOrganize: (patch: Partial<AutoOrganizeConfig>) => Promise<AppConfig>;
  previewDesktopOrganize: (modeOverride?: OrganizeMode) => Promise<OrganizePlanItem[]>;
  runDesktopOrganize: (items: OrganizeExecItem[]) => Promise<OrganizeExecResult>;
  undoLastOrganize: () => Promise<UndoOrganizeResult>;
  hasUndoOrganize: () => Promise<boolean>;
  autoArrangeBoxes: (edge?: 'right' | 'left') => Promise<AppConfig>;

  // 工作区自定义文件夹初始化与迁移
  listNonSystemDrives: () => Promise<string[]>;
  completeWorkspaceSetup: (input: WorkspaceSetupInput) => Promise<WorkspaceSetupResult>;
  openWelcomeSetup: () => Promise<void>;

  // 远程更新
  getAppVersion: () => Promise<string>;
  checkForUpdates: (customUrl?: string) => Promise<UpdateCheckResult>;
  downloadAndInstallUpdate: (
    downloadUrl: string,
    version: string
  ) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  onUpdateProgress: (cb: (progress: UpdateDownloadProgress) => void) => () => void;

  // 事件订阅
  onConfigUpdated: (cb: (config: AppConfig) => void) => () => void;
  onFilesUpdated: (cb: (payload: { boxId: string }) => void) => () => void;
  onBoxStateChanged: (cb: (state: BoxRuntimeState) => void) => () => void;
  onSettingsTab: (cb: (tab: string) => void) => () => void;
  onCrossDragHover: (cb: (payload: CrossDragHoverPayload) => void) => () => void;
  onDragGhostUpdate: (cb: (payload: DragGhostPayload | null) => void) => () => void;
}
