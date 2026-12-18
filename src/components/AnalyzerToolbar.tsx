import React from 'react';
import {
  ArrowUp,
  Filter,
  FolderOpen,
  LayoutGrid,
  List,
  Minus,
  Moon,
  PanelRight,
  Plus,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import { ColorMode, DiskNode, ViewMode, VolumeInfo } from '../types/disk';
import { formatBytes } from '../utils/filterParser';

export interface TargetOption {
  value: string;
  label: string;
}

interface AnalyzerToolbarProps {
  targetValue: string;
  targetOptions: TargetOption[];
  isNativeTauri: boolean;
  isScanning: boolean;
  breadcrumbs: DiskNode[];
  filterQuery: string;
  maxDepth: number;
  colorMode: ColorMode;
  viewMode: ViewMode;
  showInspector: boolean;
  isDark: boolean;
  volumes?: VolumeInfo[];
  onSelectTarget: (val: string) => void;
  onPickFolder: () => void;
  onRescan: () => void;
  onNavigateBreadcrumb: (node: DiskNode) => void;
  onNavigateUp: () => void;
  onChangeFilter: (q: string) => void;
  onChangeDepth: (depth: number) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleInspector: () => void;
  onToggleTheme: () => void;
}

const QUICK_FILTERS = [
  { label: '>1GB', query: '>1GB' },
  { label: '视频媒体', query: '*.mp4;*.mov;*.mkv' },
  { label: '压缩/镜像', query: '*.zip;*.rar;*.7z;*.dmg;*.iso;*.vhdx;*.raw' },
];

export const AnalyzerToolbar: React.FC<AnalyzerToolbarProps> = ({
  targetValue,
  targetOptions,
  isNativeTauri,
  isScanning,
  breadcrumbs,
  filterQuery,
  maxDepth,
  colorMode,
  viewMode,
  showInspector,
  isDark,
  volumes,
  onSelectTarget,
  onPickFolder,
  onRescan,
  onNavigateBreadcrumb,
  onNavigateUp,
  onChangeFilter,
  onChangeDepth,
  onChangeColorMode,
  onChangeViewMode,
  onToggleInspector,
  onToggleTheme,
}) => {
  const canGoUp = breadcrumbs.length > 1;

  return (
    <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 select-none shrink-0">
      {/* Row 1: Disk / Folder Picker + Path Navigation + View Controls */}
      <div className="flex items-center justify-between gap-3 px-3 h-11 border-b border-slate-100 dark:border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <label htmlFor="volume-select" className="sr-only">
            选择磁盘或目录
          </label>
          <select
            id="volume-select"
            value={targetValue}
            disabled={isScanning}
            onChange={(e) => onSelectTarget(e.target.value)}
            className="h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 max-w-[220px] truncate cursor-pointer"
          >
            {isNativeTauri && !targetValue && (
              <option value="">选择磁盘分区…</option>
            )}
            {isNativeTauri &&
              (volumes ?? []).map((v) => (
                <option key={v.mountPoint} value={v.mountPoint}>
                  {v.name} ({formatBytes(v.freeBytes, 0)} 可用)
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
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-semibold rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>选择目录</span>
          </button>

          {isNativeTauri && targetValue && (
            <button
              type="button"
              onClick={onRescan}
              disabled={isScanning}
              aria-label="重新扫描当前目录"
              title="重新扫描"
              className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 mx-0.5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={onNavigateUp}
            disabled={!canGoUp || isScanning}
            aria-label="返回上一级目录"
            className="inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>上级</span>
          </button>

          {/* Compact Breadcrumb Path */}
          <nav
            aria-label="当前路径"
            className="flex items-center gap-1 text-xs overflow-x-auto min-w-0"
          >
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.path}>
                  {idx > 0 && (
                    <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                      /
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateBreadcrumb(crumb)}
                    className={`px-1.5 py-0.5 rounded font-mono transition-colors whitespace-nowrap cursor-pointer ${
                      isLast
                        ? 'font-semibold text-slate-900 dark:text-amber-300 bg-amber-500/10'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        {/* Right Side: View Switcher + Inspector Toggle + Theme */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="视图模式"
            className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('treemap')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'treemap'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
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
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <List className="w-3.5 h-3.5" aria-hidden="true" />
              <span>列表</span>
            </button>
          </div>

          {viewMode === 'treemap' && (
            <button
              type="button"
              onClick={onToggleInspector}
              aria-label={showInspector ? '隐藏右侧详情栏' : '显示右侧详情栏'}
              aria-pressed={showInspector}
              title="切换详情侧栏"
              className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition-colors cursor-pointer ${
                showInspector
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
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
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {isDark ? (
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Filter Expression & Nesting Depth / Color Mode */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-md">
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
              className="w-full h-7 pl-7 pr-7 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500"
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
                      ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {pf.label}
                </button>
              );
            })}
          </div>
        </div>

        {viewMode === 'treemap' && (
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center h-7 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
              <button
                type="button"
                onClick={() => onChangeDepth(Math.max(1, maxDepth - 1))}
                disabled={maxDepth <= 1}
                aria-label="减少目录嵌套层级"
                className="px-1.5 h-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer"
              >
                <Minus className="w-3 h-3" aria-hidden="true" />
              </button>
              <span className="px-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                层级 {maxDepth}
              </span>
              <button
                type="button"
                onClick={() => onChangeDepth(Math.min(6, maxDepth + 1))}
                disabled={maxDepth >= 6}
                aria-label="增加目录嵌套层级"
                className="px-1.5 h-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-35 cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>

            <div
              role="group"
              aria-label="颜色模式"
              className="inline-flex items-center p-0.5 h-7 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80"
            >
              <button
                type="button"
                onClick={() => onChangeColorMode('classic')}
                className={`px-2 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  colorMode === 'classic'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                经典
              </button>
              <button
                type="button"
                onClick={() => onChangeColorMode('category')}
                className={`px-2 h-full text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  colorMode === 'category'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                类型
              </button>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
