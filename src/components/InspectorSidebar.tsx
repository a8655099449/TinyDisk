import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderSearch,
  Trash2,
} from 'lucide-react';
import { DiskNode } from '../types/disk';
import { CATEGORY_META, computeCategoryBreakdown } from '../utils/categoryPalette';
import { formatBytes } from '../utils/filterParser';
import { FileTypeIcon } from './FileTypeIcon';

interface InspectorSidebarProps {
  activeNode: DiskNode;
  viewRoot: DiskNode;
  isNativeTauri: boolean;
  onDrillDown: (node: DiskNode) => void;
  onSelectNode: (node: DiskNode) => void;
  onOpenItem: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
}

export const InspectorSidebar: React.FC<InspectorSidebarProps> = ({
  activeNode,
  viewRoot,
  isNativeTauri,
  onDrillDown,
  onSelectNode,
  onOpenItem,
  onRevealInFolder,
  onMoveToTrash,
  onContextMenuNode,
}) => {
  const [confirmingTrash, setConfirmingTrash] = useState(false);

  useEffect(() => {
    setConfirmingTrash(false);
  }, [activeNode.id]);

  const sharePercent =
    viewRoot.size > 0 ? Math.min(100, (activeNode.size / viewRoot.size) * 100) : 0;
  const isAggregatedCluster = activeNode.id.startsWith('agg-');
  const canDrillDown =
    activeNode.isDir &&
    activeNode.path !== viewRoot.path &&
    ((activeNode.children?.length ?? 0) > 0 ||
      Boolean(activeNode.hasMoreChildren) ||
      activeNode.size > 0);
  const canDelete = activeNode.path !== viewRoot.path && !isAggregatedCluster;

  const categoryTarget = activeNode.isDir ? activeNode : viewRoot;
  const breakdown = useMemo(
    () => computeCategoryBreakdown(categoryTarget),
    [categoryTarget]
  );

  const subItems =
    (activeNode.isDir ? activeNode.children : viewRoot.children)?.slice(0, 14) ?? [];

  const metaLine = activeNode.isDir
    ? `文件夹 · ${activeNode.fileCount.toLocaleString()} 个文件`
    : `${activeNode.extension ? activeNode.extension.toUpperCase() + ' · ' : ''}${
        (CATEGORY_META[activeNode.category] ?? CATEGORY_META.other).shortLabel
      } · ${activeNode.modifiedDaysAgo === 0 ? '今日修改' : `${activeNode.modifiedDaysAgo} 天前`}`;

  return (
    <aside
      aria-label="详情面板"
      className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] flex flex-col shrink-0 select-none"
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
            <span className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
              {formatBytes(activeNode.size)}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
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

        {/* Action Buttons */}
        {(!isAggregatedCluster || canDrillDown || canDelete) && (
          <div className="mt-3.5 space-y-1.5">
            {canDrillDown && (
              <button
                type="button"
                onClick={() => onDrillDown(activeNode)}
                title="进入此文件夹并继续向下透视 5 层"
                className="w-full inline-flex items-center justify-center gap-1.5 h-7 px-3 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>进入文件夹</span>
              </button>
            )}

            {!isAggregatedCluster && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenItem(activeNode)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] bg-white dark:bg-[#1E222D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252A38] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {activeNode.isDir ? (
                    <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{activeNode.isDir ? '打开文件夹' : '打开文件'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onRevealInFolder(activeNode)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] bg-white dark:bg-[#1E222D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#252A38] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>打开目录</span>
                </button>
              </div>
            )}

            {canDelete && !confirmingTrash && (
              <button
                type="button"
                onClick={() => setConfirmingTrash(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3446] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-500/40 hover:bg-rose-50/60 dark:hover:bg-rose-500/10 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isNativeTauri ? '移入系统回收站' : '移除此项 (预览模拟)'}</span>
              </button>
            )}

            {canDelete && confirmingTrash && (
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

      {/* Section 2: Category Composition & Color Legend */}
      {breakdown.length > 0 && (
        <div className="px-4 py-3 border-b border-slate-200/80 dark:border-[#242936]">
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {activeNode.isDir ? '目录空间构成' : '当前视图构成'}
            </span>
            <span className="text-slate-400 dark:text-slate-500">与左图色块对应</span>
          </div>

          {/* Stacked Multi-Category Bar */}
          <div className="h-2 w-full rounded-full overflow-hidden flex gap-[1px] bg-slate-100 dark:bg-[#242936]">
            {breakdown.map((item) => (
              <div
                key={item.category}
                style={{ width: `${Math.max(1.5, item.percent)}%` }}
                title={`${item.label}: ${formatBytes(item.bytes)} (${item.percent.toFixed(1)}%)`}
                className={`h-full ${item.swatchClass}`}
              />
            ))}
          </div>

          {/* Compact 2-Column Legend Grid */}
          <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
            {breakdown.slice(0, 6).map((item) => (
              <div
                key={item.category}
                className="flex items-center justify-between gap-1.5 text-[11px] min-w-0"
              >
                <span className="flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-300">
                  <span
                    className={`w-2 h-2 rounded-[2px] shrink-0 ${item.swatchClass}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.shortLabel}</span>
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {item.percent >= 10 ? `${item.percent.toFixed(0)}%` : `${item.percent.toFixed(1)}%`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section 3: Ranked Sub-Items List */}
      <div className="flex-1 px-3 py-3 overflow-y-auto min-h-0">
        <div className="px-1.5 pb-2 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            {activeNode.isDir ? '子项体积排行' : '同级体积排行'}
          </span>
          <span className="text-slate-400 dark:text-slate-500">双击下钻 · 右键打开</span>
        </div>

        <div className="space-y-0.5">
          {subItems.map((item) => {
            const denom =
              activeNode.isDir && activeNode.size > 0 ? activeNode.size : viewRoot.size;
            const pct = denom > 0 ? (item.size / denom) * 100 : 0;
            const isSelected = item.id === activeNode.id;
            const catMeta = CATEGORY_META[item.category] ?? CATEGORY_META.other;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNode(item)}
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
                  <span className="font-mono tabular-nums text-[11px] font-medium text-slate-700 dark:text-slate-300 shrink-0">
                    {formatBytes(item.size)}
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
