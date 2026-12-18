import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderSearch,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { DiskNode, FileCategory } from '../types/disk';
import { CATEGORY_META, computeCategoryBreakdown } from '../utils/categoryPalette';
import { isProtectedSystemPathClient } from '../utils/devCacheHelpers';
import { formatBytes, isFilterTokenActive } from '../utils/filterParser';
import { getCategoryFilterToken } from '../utils/spaceInsights';
import { FileTypeIcon } from './FileTypeIcon';

interface InspectorSidebarProps {
  activeNode: DiskNode | null;
  viewRoot: DiskNode | null;
  hoveredNodeId?: string | null;
  filterQuery?: string;
  deltaByPath?: Record<string, number> | null;
  widthPx?: number;
  isNativeTauri: boolean;
  onSelectNode: (node: DiskNode) => void;
  onHoverNode?: (node: DiskNode | null) => void;
  onDrillDown: (node: DiskNode) => void;
  onOpenItem: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
  onFilterCategory?: (category: FileCategory) => void;
}

export const InspectorSidebar: React.FC<InspectorSidebarProps> = ({
  activeNode,
  viewRoot,
  hoveredNodeId = null,
  filterQuery = '',
  deltaByPath,
  widthPx,
  isNativeTauri,
  onSelectNode,
  onHoverNode,
  onDrillDown,
  onOpenItem,
  onRevealInFolder,
  onMoveToTrash,
  onContextMenuNode,
  onFilterCategory,
}) => {
  const [confirmingTrash, setConfirmingTrash] = useState(false);

  useEffect(() => {
    setConfirmingTrash(false);
  }, [activeNode?.id]);

  const categoryTarget = activeNode?.isDir ? activeNode : viewRoot;
  const breakdown = useMemo(
    () => (categoryTarget ? computeCategoryBreakdown(categoryTarget) : []),
    [categoryTarget]
  );

  if (!activeNode || !viewRoot) {
    return null;
  }

  const sharePercent = viewRoot.size > 0 ? (activeNode.size / viewRoot.size) * 100 : 100;
  const isAggregatedCluster = activeNode.id.startsWith('agg-');
  const canDrillDown =
    activeNode.isDir &&
    !isAggregatedCluster &&
    activeNode.path !== viewRoot.path &&
    ((activeNode.children?.length ?? 0) > 0 ||
      Boolean(activeNode.hasMoreChildren) ||
      activeNode.size > 0);
  const canDelete =
    activeNode.path !== viewRoot.path &&
    !isAggregatedCluster &&
    !isProtectedSystemPathClient(activeNode.path);

  const subItems = (viewRoot.children ?? []).slice(0, 14);
  const activeDelta = deltaByPath?.[activeNode.path] ?? 0;

  const metaLine = activeNode.isDir
    ? `文件夹 · ${activeNode.fileCount.toLocaleString()} 个文件`
    : `${activeNode.extension ? activeNode.extension.toUpperCase() + ' · ' : ''}${
        (CATEGORY_META[activeNode.category] ?? CATEGORY_META.other).shortLabel
      } · ${activeNode.modifiedDaysAgo === 0 ? '今日修改' : `${activeNode.modifiedDaysAgo} 天前`}`;

  return (
    <aside
      aria-label="详情面板"
      style={widthPx ? ({ '--inspector-w': `${widthPx}px` } as React.CSSProperties) : undefined}
      className="w-full lg:w-[var(--inspector-w,320px)] border-t lg:border-t-0 lg:border-l border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] flex flex-col shrink-0 select-none"
    >
      {/* Section 1: Selected Node Identity, Capacity & Actions */}
      <div className="p-4 border-b border-slate-200/80 dark:border-[#242936]">
        <div className="flex items-start gap-3">
          {activeNode.isDir ? (
            <div className="w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 bg-amber-50/80 text-amber-600 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25">
              <Folder className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
          ) : (
            <div className="w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 bg-slate-50/80 border-slate-200/80 dark:bg-[#1D2230] dark:border-[#2D3548]">
              <FileTypeIcon
                extension={activeNode.extension}
                category={activeNode.category}
                fileName={activeNode.name}
                size={26}
              />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h2
              className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate leading-snug"
              title={activeNode.name}
            >
              {activeNode.name}
            </h2>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {metaLine}
            </div>
          </div>
        </div>

        {/* Structured Path Box */}
        <div
          title={activeNode.path}
          className="mt-3 px-2.5 py-1.5 rounded-md bg-[#F6F8FA] dark:bg-[#111319] border border-slate-200/75 dark:border-[#232834] font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all line-clamp-2 select-text"
        >
          {activeNode.path}
        </div>

        {/* Primary Size & View Share Meter */}
        <div className="mt-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
                {formatBytes(activeNode.size)}
              </span>
              {activeDelta >= 100 * 1024 * 1024 && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-400">
                  <TrendingUp className="w-3 h-3" aria-hidden="true" />
                  +{formatBytes(activeDelta, 1)}
                </span>
              )}
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              占当前视图{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {sharePercent.toFixed(1)}%
              </strong>
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full bg-slate-100 dark:bg-[#242936] rounded-full overflow-hidden">
            <div
              style={{ width: `${Math.max(2, sharePercent)}%` }}
              className="h-full bg-slate-800 dark:bg-indigo-400 rounded-full transition-all"
            />
          </div>
        </div>

        {/* Action Buttons — Fixed 2-row grid prevents layout shift during sidebar double-click */}
        {!isAggregatedCluster && (
          <div className="mt-3.5 space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!canDrillDown}
                onClick={() => canDrillDown && onDrillDown(activeNode)}
                title={
                  canDrillDown
                    ? '进入此文件夹并继续向下透视 5 层 (Enter)'
                    : activeNode.isDir
                      ? '当前已在此目录中'
                      : '文件不可下钻'
                }
                className={`inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  canDrillDown
                    ? 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 cursor-pointer'
                    : 'border border-slate-200/80 dark:border-[#272D3C] bg-slate-50 dark:bg-[#191D27] text-slate-400 dark:text-slate-500 cursor-not-allowed'
                }`}
              >
                <ArrowDownRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>进入文件夹</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenItem(activeNode)}
                className="inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] bg-white dark:bg-[#1E222D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252A38] transition-colors whitespace-nowrap cursor-pointer"
              >
                {activeNode.isDir ? (
                  <FolderOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{activeNode.isDir ? '打开文件夹' : '打开文件'}</span>
              </button>
            </div>

            {!confirmingTrash ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onRevealInFolder(activeNode)}
                  className="inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] bg-white dark:bg-[#1E222D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252A38] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FolderSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>打开目录</span>
                </button>

                <button
                  type="button"
                  disabled={!canDelete}
                  onClick={() => canDelete && setConfirmingTrash(true)}
                  title={
                    canDelete
                      ? isNativeTauri
                        ? '安全移入系统回收站'
                        : '预览模拟移除此项'
                      : '系统根目录或受保护路径禁止删除'
                  }
                  className={`inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    canDelete
                      ? 'border-slate-200 dark:border-[#2E3446] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-500/40 hover:bg-rose-50/60 dark:hover:bg-rose-500/10 cursor-pointer'
                      : 'border-slate-200/70 dark:border-[#252B39] bg-slate-50/70 dark:bg-[#191D27] text-slate-300 dark:text-slate-600 cursor-not-allowed'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{isNativeTauri ? '移入回收站' : '移除此项'}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingTrash(false);
                    onMoveToTrash(activeNode);
                  }}
                  className="flex-1 h-7 px-2 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white whitespace-nowrap cursor-pointer"
                >
                  确认移入回收站
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingTrash(false)}
                  className="h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252A38] whitespace-nowrap cursor-pointer"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 2: Interactive Category Composition & Click-to-Filter Legend */}
      {breakdown.length > 0 && (
        <div className="px-4 py-3 border-b border-slate-200/80 dark:border-[#242936]">
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {activeNode.isDir ? '目录空间构成' : '当前视图构成'}
            </span>
            <span className="text-slate-400 dark:text-slate-500">点击分类快速过滤</span>
          </div>

          {/* Stacked Multi-Category Bar */}
          <div className="h-2 w-full rounded-full overflow-hidden flex gap-[1px] bg-slate-100 dark:bg-[#242936]">
            {breakdown.map((item) => (
              <button
                key={item.category}
                type="button"
                onClick={() => onFilterCategory?.(item.category)}
                style={{ width: `${Math.max(1.5, item.percent)}%` }}
                title={`${item.label}: ${formatBytes(item.bytes)} (${item.percent.toFixed(1)}%) — 点击过滤此类文件`}
                aria-label={`过滤 ${item.shortLabel}`}
                className={`h-full ${item.swatchClass} hover:opacity-85 transition-opacity cursor-pointer`}
              />
            ))}
          </div>

          {/* Interactive 2-Column Legend Grid */}
          <div className="mt-2 grid grid-cols-2 gap-1">
            {breakdown.slice(0, 6).map((item) => {
              const token = getCategoryFilterToken(item.category);
              const isActive = isFilterTokenActive(filterQuery, token);
              return (
                <button
                  key={item.category}
                  type="button"
                  data-testid={`legend-cat-${item.category}`}
                  aria-pressed={isActive}
                  onClick={() => onFilterCategory?.(item.category)}
                  title={isActive ? `取消过滤「${item.shortLabel}」` : `仅查看「${item.shortLabel}」类型文件`}
                  className={`flex items-center justify-between gap-1.5 text-[11px] min-w-0 px-1.5 py-1 rounded transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 ring-1 ring-indigo-300 dark:ring-indigo-500/40 font-medium'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-[#222836]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-[2px] shrink-0 ${item.swatchClass}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.shortLabel}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[10px] opacity-80 shrink-0">
                    {item.percent >= 10 ? `${item.percent.toFixed(0)}%` : `${item.percent.toFixed(1)}%`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Section 3: Ranked Sub-Items List with Bidirectional Hover Highlight */}
      <div className="flex-1 px-3 py-3 overflow-y-auto min-h-0">
        <div className="px-1.5 pb-2 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            子项体积排行
          </span>
          <span className="text-slate-400 dark:text-slate-500">双击下钻 · 右键打开</span>
        </div>

        <div className="space-y-0.5">
          {subItems.map((item) => {
            const denom = viewRoot.size > 0 ? viewRoot.size : 1;
            const pct = (item.size / denom) * 100;
            const isSelected = item.id === activeNode.id;
            const isHovered = hoveredNodeId === item.id;
            const catMeta = CATEGORY_META[item.category] ?? CATEGORY_META.other;
            const itemDelta = deltaByPath?.[item.path] ?? 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNode(item)}
                onMouseEnter={() => onHoverNode?.(item)}
                onMouseLeave={() => onHoverNode?.(null)}
                onDoubleClick={() => {
                  if (item.isDir) onDrillDown(item);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onSelectNode(item);
                  onContextMenuNode(e, item);
                }}
                className={`w-full text-left rounded-md px-2 py-1.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-100 dark:bg-[#242A38]'
                    : isHovered
                      ? 'bg-sky-50 dark:bg-sky-500/15 ring-1 ring-sky-300/70 dark:ring-sky-500/35'
                      : 'hover:bg-slate-50 dark:hover:bg-[#1E222E]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 min-w-0 font-medium text-slate-800 dark:text-slate-200">
                    {item.isDir ? (
                      <Folder
                        className="w-3.5 h-3.5 shrink-0 text-amber-500/90 dark:text-amber-400/90"
                        aria-hidden="true"
                      />
                    ) : (
                      <FileTypeIcon
                        extension={item.extension}
                        category={item.category}
                        fileName={item.name}
                        size={16}
                      />
                    )}
                    <span className="truncate">{item.name}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {itemDelta >= 100 * 1024 * 1024 && (
                      <span className="text-[9px] font-mono font-semibold text-rose-600 dark:text-rose-400">
                        +{formatBytes(itemDelta, 0)}
                      </span>
                    )}
                    <span className="font-mono tabular-nums text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      {formatBytes(item.size)}
                    </span>
                  </span>
                </div>

                <div className="mt-1 flex items-center gap-2">
                  <div className="flex-1 h-1 bg-slate-100 dark:bg-[#232834] rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                      className={`h-full rounded-full ${
                        item.isDir
                          ? 'bg-slate-400 dark:bg-slate-500'
                          : catMeta.swatchClass
                      }`}
                    />
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 w-9 text-right">
                    {pct.toFixed(1)}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
