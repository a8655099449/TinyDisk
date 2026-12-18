import React from 'react';
import {
  ArrowUp,
  Check,
  ChevronRight,
  Filter,
  FolderOpen,
  Info,
  LayoutGrid,
  List,
  Minus,
  Moon,
  PanelRight,
  Plus,
  RefreshCw,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { APP_VERSION } from '../constants/version';
import { ColorMode, DiskNode, ViewMode, VolumeInfo } from '../types/disk';
import { formatBytes } from '../utils/filterParser';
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
  filterQuery: string;
  maxDepth: number;
  colorMode: ColorMode;
  viewMode: ViewMode;
  showInspector: boolean;
  isDark: boolean;
  hasUpdateAvailable?: boolean;
  volumes?: VolumeInfo[];
  onSelectTarget: (val: string) => void;
  onNavigateOverview: () => void;
  onPickFolder: () => void;
  onRescan: () => void;
  onToggleSkipDevCaches: () => void;
  onNavigateBreadcrumb: (node: DiskNode) => void;
  onNavigateUp: () => void;
  onChangeFilter: (q: string) => void;
  onChangeDepth: (depth: number) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleInspector: () => void;
  onToggleTheme: () => void;
  onOpenAbout: () => void;
}

const QUICK_FILTERS = [
  { label: '>1GB', query: '>1GB' },
  { label: '音视频', query: '*.mp4;*.mov;*.mkv' },
  { label: '压缩/镜像', query: '*.zip;*.rar;*.7z;*.dmg;*.iso;*.vhdx;*.raw' },
];

const SKIPPED_CACHES_TOOLTIP =
  '极速模式默认跳过海量碎片缓存目录（不进入递归）：node_modules, .pnpm-store, pnpm-store, .npm, .yarn, .bun, .turbo, .next, .nuxt, .vite, .git, .cargo, .rustup, .gradle, .m2, .nuget, __pycache__, .venv, Pods, WinSxS, $Recycle.Bin';

export const AnalyzerToolbar: React.FC<AnalyzerToolbarProps> = ({
  targetValue,
  targetOptions,
  isNativeTauri,
  isScanning,
  skipDevCaches,
  breadcrumbs,
  filterQuery,
  maxDepth,
  colorMode,
  viewMode,
  showInspector,
  isDark,
  hasUpdateAvailable = false,
  volumes,
  onSelectTarget,
  onNavigateOverview,
  onPickFolder,
  onRescan,
  onToggleSkipDevCaches,
  onNavigateBreadcrumb,
  onNavigateUp,
  onChangeFilter,
  onChangeDepth,
  onChangeColorMode,
  onChangeViewMode,
  onToggleInspector,
  onToggleTheme,
  onOpenAbout,
}) => {
  const isOverview = !targetValue || targetValue === 'overview';
  const canGoUp = !isOverview;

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

  return (
    <header className="border-b border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] select-none shrink-0">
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
            className="h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] bg-[#F7F9FC] dark:bg-[#1E232F] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-[215px] truncate cursor-pointer"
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
              title="重新检索"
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

              <button
                type="button"
                onClick={onNavigateUp}
                disabled={!canGoUp}
                aria-label="返回上一级目录"
                className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252B3A] disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>上级</span>
              </button>

              {/* Finder-Style Clean Path Breadcrumbs */}
              <nav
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
                  return (
                    <React.Fragment key={crumb.path}>
                      <ChevronRight
                        className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0"
                        aria-hidden="true"
                      />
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

      {/* Row 2 (Shown ONLY inside an active Disk/Folder): Filter + Perspective Depth (1-12) + Color Mode */}
      {!isOverview && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-100 dark:border-[#202532] bg-[#FAFBFD] dark:bg-[#14171F]">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-sm">
              <label htmlFor="filter-input" className="sr-only">
                过滤表达式
              </label>
              <Filter
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="filter-input"
                type="text"
                value={filterQuery}
                onChange={(e) => onChangeFilter(e.target.value)}
                placeholder="过滤: >500MB  或  *.mp4;*.mov  或  >30days"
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
                const active = filterQuery.trim() === pf.query;
                return (
                  <button
                    key={pf.query}
                    type="button"
                    onClick={() => onChangeFilter(active ? '' : pf.query)}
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
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {fastScanToggle}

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
    </header>
  );
};
