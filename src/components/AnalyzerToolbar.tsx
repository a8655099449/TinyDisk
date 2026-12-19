import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  Filter,
  Folder,
  FolderOpen,
  Info,
  Keyboard,
  LayoutGrid,
  List,
  Minus,
  Moon,
  PackageX,
  PanelRight,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { APP_VERSION } from '../constants/version';
import {
  ColorMode,
  DiskNode,
  SnapshotDiffResult,
  ViewMode,
  VolumeInfo,
} from '../types/disk';
import {
  formatBytes,
  isFilterTokenActive,
  toggleFilterToken,
} from '../utils/filterParser';
import { TinyDiskLogo } from './TinyDiskLogo';

export interface TargetOption {
  value: string;
  label: string;
}

interface AnalyzerToolbarProps {
  targetValue: string;
  targetOptions: TargetOption[];
  isNativeTauri: boolean;
  isScanning: boolean;
  skipDevCaches: boolean;
  breadcrumbs: DiskNode[];
  canGoBack: boolean;
  canGoForward: boolean;
  filterQuery: string;
  filterMatchStats?: { fileCount: number; totalBytes: number } | null;
  filterInputRef?: React.RefObject<HTMLInputElement | null>;
  maxDepth: number;
  colorMode: ColorMode;
  viewMode: ViewMode;
  showInspector: boolean;
  isDark: boolean;
  hasUpdateAvailable?: boolean;
  snapshotDiffActive?: boolean;
  snapshotDiff?: SnapshotDiffResult | null;
  volumes?: VolumeInfo[];
  onSelectTarget: (val: string) => void;
  onNavigateOverview: () => void;
  onPickFolder: () => void;
  onRescan: () => void;
  onToggleSkipDevCaches: () => void;
  onOpenDevCacheModal: () => void;
  onOpenUninstaller: () => void;
  onToggleSnapshotDiff?: () => void;
  onSaveSnapshotNow?: () => void;
  onNavigateBreadcrumb: (node: DiskNode) => void;
  onNavigatePathDirect?: (path: string) => void;
  onNavigateUp: () => void;
  onNavigateBack: () => void;
  onNavigateForward: () => void;
  onChangeFilter: (q: string) => void;
  onChangeDepth: (depth: number) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleInspector: () => void;
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
  onOpenAbout: () => void;
}

const QUICK_FILTERS = [
  { label: '>1GB', query: '>1GB' },
  { label: '>90天', query: '>90days' },
  { label: '音视频', query: '*.mp4;*.mov;*.mkv' },
  { label: '压缩/镜像', query: '*.zip;*.rar;*.7z;*.dmg;*.iso;*.vhdx;*.raw' },
];

const SKIPPED_CACHES_TOOLTIP =
  '极速模式默认跳过海量碎片缓存目录（不进入递归），可在「空间体检」中专项清理或自定义跳过规则';

export const AnalyzerToolbar: React.FC<AnalyzerToolbarProps> = ({
  targetValue,
  targetOptions,
  isNativeTauri,
  isScanning,
  skipDevCaches,
  breadcrumbs,
  canGoBack,
  canGoForward,
  filterQuery,
  filterMatchStats,
  filterInputRef,
  maxDepth,
  colorMode,
  viewMode,
  showInspector,
  isDark,
  hasUpdateAvailable = false,
  snapshotDiffActive = false,
  snapshotDiff = null,
  volumes,
  onSelectTarget,
  onNavigateOverview,
  onPickFolder,
  onRescan,
  onToggleSkipDevCaches,
  onOpenDevCacheModal,
  onOpenUninstaller,
  onToggleSnapshotDiff,
  onSaveSnapshotNow,
  onNavigateBreadcrumb,
  onNavigatePathDirect,
  onNavigateUp,
  onNavigateBack,
  onNavigateForward,
  onChangeFilter,
  onChangeDepth,
  onChangeColorMode,
  onChangeViewMode,
  onToggleInspector,
  onToggleTheme,
  onOpenShortcuts,
  onOpenAbout,
}) => {
  const isOverview = !targetValue || targetValue === 'overview';
  const canGoUp = !isOverview;
  const breadcrumbsNavRef = useRef<HTMLElement | null>(null);
  const [siblingMenu, setSiblingMenu] = useState<{
    parentNode: DiskNode;
    activeChildPath: string;
    x: number;
    y: number;
  } | null>(null);
  const [showDiffPopover, setShowDiffPopover] = useState(false);

  // Auto-scroll breadcrumbs to the rightmost active folder whenever depth changes
  useEffect(() => {
    const nav = breadcrumbsNavRef.current;
    if (!nav) return;
    nav.scrollLeft = nav.scrollWidth;
    setSiblingMenu(null);
  }, [breadcrumbs]);

  // Dismiss open popovers on outside click or Escape
  useEffect(() => {
    if (!siblingMenu && !showDiffPopover) return;
    const onDown = () => {
      setSiblingMenu(null);
      setShowDiffPopover(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSiblingMenu(null);
        setShowDiffPopover(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [siblingMenu, showDiffPopover]);

  const fastScanToggle = (
    <button
      type="button"
      onClick={onToggleSkipDevCaches}
      aria-pressed={skipDevCaches}
      title={SKIPPED_CACHES_TOOLTIP}
      className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        skipDevCaches
          ? 'border-slate-300 dark:border-[#343D52] bg-white dark:bg-[#222735] text-slate-800 dark:text-slate-100 font-medium shadow-2xs'
          : 'border-slate-200 dark:border-[#2B3142] bg-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
      }`}
    >
      <Zap
        className={`w-3.5 h-3.5 ${
          skipDevCaches ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
        }`}
        aria-hidden="true"
      />
      <span>极速跳过缓存</span>
      {skipDevCaches && (
        <Check className="w-3 h-3 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
      )}
    </button>
  );

  const cleanupCenterButton = (
    <button
      type="button"
      onClick={onOpenDevCacheModal}
      data-testid="open-cleanup-center-btn"
      title="空间体检中心：开发缓存清理、重复文件去重、空目录清扫与跳过规则"
      className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] bg-white dark:bg-[#1E232F] hover:bg-slate-50 dark:hover:bg-[#252B3A] text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
      <span>空间体检</span>
    </button>
  );

  const uninstallerButton = (
    <button
      type="button"
      onClick={onOpenUninstaller}
      data-testid="open-uninstaller-btn"
      title="应用卸载与残留清理：常规卸载、强制卸载与磁盘/注册表/自启残留清理"
      className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] bg-white dark:bg-[#1E232F] hover:bg-slate-50 dark:hover:bg-[#252B3A] text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <PackageX className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" aria-hidden="true" />
      <span>应用卸载</span>
    </button>
  );

  return (
    <header className="relative border-b border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] select-none shrink-0">
      {/* Row 1: Unified Desktop Chrome Bar */}
      <div className="flex items-center justify-between gap-3 px-3.5 h-11">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {/* TinyDisk Brand Wordmark */}
          <button
            type="button"
            onClick={onNavigateOverview}
            title="返回全部磁盘"
            className="flex items-center gap-1.5 pr-1 shrink-0 cursor-pointer focus-visible:outline-none"
          >
            <TinyDiskLogo size={18} />
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              TinyDisk
            </span>
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-[#282E3D] shrink-0" aria-hidden="true" />

          <label htmlFor="volume-select" className="sr-only">
            选择磁盘或目录
          </label>
          <select
            id="volume-select"
            value={isOverview ? 'overview' : targetValue}
            onChange={(e) => onSelectTarget(e.target.value)}
            className="h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] bg-[#F7F9FC] dark:bg-[#1E232F] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-[200px] truncate cursor-pointer"
          >
            <option value="overview">全部磁盘</option>
            {isNativeTauri &&
              (volumes ?? []).map((v) => (
                <option key={v.mountPoint} value={v.mountPoint}>
                  {v.name} · 剩余 {formatBytes(v.freeBytes, 0)}
                </option>
              ))}
            {targetOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onPickFolder}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] bg-white dark:bg-[#1E232F] hover:bg-slate-50 dark:hover:bg-[#252B3A] text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>选择目录</span>
          </button>

          {!isOverview && (
            <button
              type="button"
              onClick={onRescan}
              disabled={isScanning}
              aria-label="重新检索当前目录"
              title={breadcrumbs.length > 1 ? '局部快速刷新当前目录' : '重新检索整个磁盘'}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#252B3A] disabled:opacity-40 shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          {!isOverview && (
            <>
              <div className="h-4 w-px bg-slate-200 dark:bg-[#282E3D] mx-0.5 shrink-0" aria-hidden="true" />

              {/* Back / Forward History Controls */}
              <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#2E3546] overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={onNavigateBack}
                  disabled={!canGoBack}
                  aria-label="后退 (Alt+←)"
                  title="后退 (Alt+← 或鼠标侧键)"
                  className="inline-flex items-center justify-center w-6 h-7 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#252B3A] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onNavigateForward}
                  disabled={!canGoForward}
                  aria-label="前进 (Alt+→)"
                  title="前进 (Alt+→ 或鼠标侧键)"
                  className="inline-flex items-center justify-center w-6 h-7 border-l border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#252B3A] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                onClick={onNavigateUp}
                disabled={!canGoUp}
                aria-label="返回上一级目录"
                title="返回上级 (Backspace)"
                className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252B3A] disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>上级</span>
              </button>

              {/* Finder-Style Auto-Scrolling Path Breadcrumbs with Sibling Dropdowns */}
              <nav
                ref={breadcrumbsNavRef}
                aria-label="当前路径"
                className="flex items-center gap-0.5 text-xs overflow-x-auto min-w-0 pl-0.5"
              >
                <button
                  type="button"
                  onClick={onNavigateOverview}
                  className="px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#232836] transition-colors whitespace-nowrap cursor-pointer"
                >
                  全部磁盘
                </button>
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  const parentNode = idx > 0 ? breadcrumbs[idx - 1] : null;
                  const siblingDirs =
                    parentNode?.children?.filter((c) => c.isDir && c.size > 0) ?? [];
                  const hasSiblings = siblingDirs.length > 1;

                  return (
                    <React.Fragment key={crumb.path}>
                      {hasSiblings && parentNode ? (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            setSiblingMenu((prev) =>
                              prev?.parentNode.path === parentNode.path
                                ? null
                                : {
                                    parentNode,
                                    activeChildPath: crumb.path,
                                    x: Math.min(rect.left, window.innerWidth - 250),
                                    y: rect.bottom + 4,
                                  }
                            );
                          }}
                          aria-label={`展开 ${parentNode.name} 的子目录列表`}
                          title={`点击快速切换「${parentNode.name}」下的兄弟目录`}
                          className="inline-flex items-center justify-center w-4 h-5 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-[#252B3B] shrink-0 cursor-pointer"
                        >
                          <ChevronRight className="w-3 h-3" aria-hidden="true" />
                        </button>
                      ) : (
                        <ChevronRight
                          className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigateBreadcrumb(crumb)}
                        className={`px-1.5 py-0.5 rounded font-mono transition-colors whitespace-nowrap cursor-pointer ${
                          isLast
                            ? 'font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-[#242A38]'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-[#222734]'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  );
                })}
              </nav>
            </>
          )}
        </div>

        {/* Right Side Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isOverview && fastScanToggle}
          {isOverview && cleanupCenterButton}
          {isOverview && uninstallerButton}

          {!isOverview && (
            <div
              role="group"
              aria-label="视图模式"
              className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-[#212633] border border-slate-200/80 dark:border-[#2E3546]"
            >
              <button
                type="button"
                onClick={() => onChangeViewMode('treemap')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === 'treemap'
                    ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>树图</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode('list')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
                <span>列表</span>
              </button>
            </div>
          )}

          {(isOverview || viewMode === 'treemap') && (
            <button
              type="button"
              onClick={onToggleInspector}
              aria-label={showInspector ? '隐藏右侧详情栏' : '显示右侧详情栏'}
              aria-pressed={showInspector}
              title="切换详情侧栏"
              className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition-colors cursor-pointer ${
                showInspector
                  ? 'border-slate-300 dark:border-[#364056] bg-slate-100 dark:bg-[#242A38] text-slate-900 dark:text-slate-100'
                  : 'border-slate-200 dark:border-[#2E3546] text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#232836]'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="快捷键速查"
            title="快捷键速查 (?)"
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#232836] transition-colors cursor-pointer"
          >
            <Keyboard className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? '切换为浅色主题' : '切换为深色主题'}
            title="切换明暗外观"
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#232836] transition-colors cursor-pointer"
          >
            {isDark ? (
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenAbout}
            aria-label={hasUpdateAvailable ? '关于与检查更新（发现新版本）' : '关于与检查更新'}
            title={`关于 TinyDisk v${APP_VERSION} / 检查更新`}
            className="relative inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#232836] transition-colors cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            {hasUpdateAvailable && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#171A22]"
              />
            )}
          </button>
        </div>
      </div>

      {/* Row 2 (Shown ONLY inside an active Disk/Folder): Combinable Filter + Cleanup + Snapshot Diff + Depth + Color */}
      {!isOverview && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-100 dark:border-[#202532] bg-[#FAFBFD] dark:bg-[#14171F]">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-xs">
              <label htmlFor="filter-input" className="sr-only">
                过滤表达式
              </label>
              <Filter
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={filterInputRef}
                id="filter-input"
                type="text"
                value={filterQuery}
                onChange={(e) => onChangeFilter(e.target.value)}
                placeholder="过滤 (Ctrl+F): >500MB  *.mp4  >90days"
                className="w-full h-7 pl-7 pr-7 text-xs font-mono rounded-md border border-slate-200 dark:border-[#2C3344] bg-white dark:bg-[#191D26] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {filterQuery && (
                <button
                  type="button"
                  onClick={() => onChangeFilter('')}
                  aria-label="清空过滤条件"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-1">
              {QUICK_FILTERS.map((pf) => {
                const active = isFilterTokenActive(filterQuery, pf.query);
                return (
                  <button
                    key={pf.query}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeFilter(toggleFilterToken(filterQuery, pf.query))}
                    title={active ? `取消「${pf.label}」条件` : `叠加「${pf.label}」条件`}
                    className={`h-7 px-2 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-slate-800 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium'
                        : 'border-slate-200 dark:border-[#2A3040] bg-white dark:bg-[#191D26] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {pf.label}
                  </button>
                );
              })}
            </div>

            {filterQuery.trim() && filterMatchStats && (
              <span
                data-testid="filter-match-summary"
                className="hidden xl:inline-flex items-center text-[11px] font-mono tabular-nums text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 px-2 h-6 rounded border border-indigo-200/70 dark:border-indigo-500/30 whitespace-nowrap"
              >
                命中 {filterMatchStats.fileCount.toLocaleString()} 文件 ·{' '}
                {formatBytes(filterMatchStats.totalBytes)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {fastScanToggle}
            {cleanupCenterButton}
            {uninstallerButton}

            {onToggleSnapshotDiff && (
              <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  data-testid="snapshot-diff-btn"
                  aria-pressed={snapshotDiffActive}
                  onClick={() => {
                    if (!snapshotDiffActive) {
                      onToggleSnapshotDiff();
                      setShowDiffPopover(true);
                    } else {
                      setShowDiffPopover((v) => !v);
                    }
                  }}
                  title="与历史扫描快照对比，快速找出近期暴涨的目录"
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    snapshotDiffActive
                      ? 'border-rose-300 dark:border-rose-500/45 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-[#2E3546] bg-white dark:bg-[#1E232F] hover:bg-slate-50 dark:hover:bg-[#252B3A] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {snapshotDiffActive && snapshotDiff && snapshotDiff.totalDeltaBytes > 0
                      ? `增量 +${formatBytes(snapshotDiff.totalDeltaBytes, 1)}`
                      : '增量对比'}
                  </span>
                </button>

                {showDiffPopover && snapshotDiffActive && (
                  <div
                    data-testid="snapshot-diff-popover"
                    className="absolute right-0 top-9 z-40 w-80 rounded-xl border border-slate-200 dark:border-[#2F374A] bg-white dark:bg-[#181C26] shadow-2xl p-3 text-xs"
                  >
                    {snapshotDiff ? (
                      <>
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-[#252C3C]">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              空间增量排行（对比 {snapshotDiff.baselineLabel}）
                            </div>
                            <div className="text-[11px] font-mono text-rose-600 dark:text-rose-400 mt-0.5">
                              净增长{' '}
                              {snapshotDiff.totalDeltaBytes >= 0
                                ? `+${formatBytes(snapshotDiff.totalDeltaBytes)}`
                                : `-${formatBytes(Math.abs(snapshotDiff.totalDeltaBytes))}`}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setShowDiffPopover(false);
                              onToggleSnapshotDiff();
                            }}
                            className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#252C3D] cursor-pointer"
                          >
                            关闭对比
                          </button>
                        </div>

                        <div className="mt-2 max-h-60 overflow-y-auto space-y-1">
                          {snapshotDiff.topGainers.length === 0 ? (
                            <div className="py-4 text-center text-slate-400">
                              相较基准快照暂无明显体积增长。
                            </div>
                          ) : (
                            snapshotDiff.topGainers.map((g) => (
                              <button
                                key={g.path}
                                type="button"
                                onClick={() => {
                                  onNavigatePathDirect?.(g.path);
                                  setShowDiffPopover(false);
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-[#222838] flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                    {g.name}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-400 truncate">
                                    {g.path}
                                  </div>
                                </div>
                                <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                                  +{formatBytes(g.deltaBytes)}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            已记录首次扫描基准
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowDiffPopover(false);
                              onToggleSnapshotDiff();
                            }}
                            className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#252C3D] cursor-pointer"
                          >
                            关闭
                          </button>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          真实磁盘不会展示伪造增长数据。本次扫描已自动存为基准快照，下次重新扫描此目录或更新基准后即可精准定位空间暴涨项。
                        </p>
                      </div>
                    )}

                    {onSaveSnapshotNow && (
                      <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-[#252C3C] flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            onSaveSnapshotNow();
                            setShowDiffPopover(false);
                          }}
                          className="h-6 px-2.5 text-[11px] font-medium rounded border border-slate-200 dark:border-[#323B50] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#232A3A] cursor-pointer"
                        >
                          将当前状态设为新基准快照
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {viewMode === 'treemap' && (
              <>
                <div
                  title="缩容透视最多同屏显示 5 层；进入任意文件夹后将从该目录继续向下透视 5 层"
                  className="inline-flex items-center h-7 rounded-md border border-slate-200 dark:border-[#2E3546] bg-white dark:bg-[#1E232F]"
                >
                  <button
                    type="button"
                    onClick={() => onChangeDepth(Math.max(1, maxDepth - 1))}
                    disabled={maxDepth <= 1}
                    aria-label="减少同屏透视层级"
                    className="px-1.5 h-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer"
                  >
                    <Minus className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <span className="px-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    透视 {maxDepth} 层
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeDepth(Math.min(5, maxDepth + 1))}
                    disabled={maxDepth >= 5}
                    aria-label="增加同屏透视层级"
                    className="px-1.5 h-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="颜色模式"
                  className="inline-flex items-center p-0.5 h-7 rounded-md bg-slate-100 dark:bg-[#212633] border border-slate-200/80 dark:border-[#2E3546]"
                >
                  <button
                    type="button"
                    onClick={() => onChangeColorMode('category')}
                    className={`px-2 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      colorMode === 'category'
                        ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    分类
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeColorMode('classic')}
                    className={`px-2 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      colorMode === 'classic'
                        ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    双色
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Breadcrumb Sibling Quick-Switch Dropdown */}
      {siblingMenu && (
        <div
          data-testid="breadcrumb-sibling-menu"
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: siblingMenu.x, top: siblingMenu.y }}
          className="fixed z-50 w-60 max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-[#31394D] bg-white dark:bg-[#181C26] shadow-xl py-1 text-xs"
        >
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-[#242B3A]">
            {siblingMenu.parentNode.name} 下的目录
          </div>
          {(siblingMenu.parentNode.children ?? [])
            .filter((c) => c.isDir && c.size > 0)
            .slice(0, 16)
            .map((dir) => {
              const active = dir.path === siblingMenu.activeChildPath;
              return (
                <button
                  key={dir.path}
                  type="button"
                  onClick={() => {
                    onNavigateBreadcrumb(dir);
                    setSiblingMenu(null);
                  }}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#232938]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-hidden="true" />
                    <span className="truncate">{dir.name}</span>
                  </span>
                  <span className="font-mono text-[10px] opacity-75 shrink-0">
                    {formatBytes(dir.size, 0)}
                  </span>
                </button>
              );
            })}
        </div>
      )}
    </header>
  );
};
