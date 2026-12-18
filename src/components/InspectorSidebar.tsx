import React, { useEffect, useState } from 'react';
import { ArrowDownRight, FolderSearch, Trash2 } from 'lucide-react';
import { DiskNode, FileCategory } from '../types/disk';
import { formatBytes } from '../utils/filterParser';

interface InspectorSidebarProps {
  activeNode: DiskNode;
  viewRoot: DiskNode;
  isNativeTauri: boolean;
  onDrillDown: (node: DiskNode) => void;
  onSelectNode: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
}

const CATEGORY_LABELS: Record<FileCategory, string> = {
  media: '音视频 / 图像',
  archive: '压缩包 / 镜像',
  code: '代码 / 构建产物',
  system: '系统 / 缓存',
  document: '文档',
  other: '通用数据',
};

export const InspectorSidebar: React.FC<InspectorSidebarProps> = ({
  activeNode,
  viewRoot,
  isNativeTauri,
  onDrillDown,
  onSelectNode,
  onRevealInFolder,
  onMoveToTrash,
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
    (activeNode.children?.length ?? 0) > 0;
  const canDelete = activeNode.path !== viewRoot.path && !isAggregatedCluster;

  const subItems = (activeNode.isDir ? activeNode.children : viewRoot.children)?.slice(0, 10) ?? [];

  return (
    <aside
      aria-label="详情面板"
      className="w-full lg:w-72 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0"
    >
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          {activeNode.isDir ? '文件夹' : CATEGORY_LABELS[activeNode.category]}
          <span aria-hidden="true"> · </span>
          <span>
            {activeNode.modifiedDaysAgo === 0 ? '今日修改' : `${activeNode.modifiedDaysAgo} 天前`}
          </span>
        </div>

        <h2 className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 break-all leading-snug">
          {activeNode.name}
        </h2>

        <p className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 break-all line-clamp-2" title={activeNode.path}>
          {activeNode.path}
        </p>

        <div className="mt-3 grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">占用空间</div>
            <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatBytes(activeNode.size)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">当前视图占比</div>
            <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {sharePercent.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {activeNode.fileCount.toLocaleString()} 个文件
        </div>

        {/* Actions */}
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center gap-1.5">
            {canDrillDown && (
              <button
                type="button"
                onClick={() => onDrillDown(activeNode)}
                className="flex-1 inline-flex items-center justify-center gap-1 h-7 px-2.5 text-xs font-semibold rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 whitespace-nowrap cursor-pointer"
              >
                <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>进入目录</span>
              </button>
            )}

            {isNativeTauri && (
              <button
                type="button"
                onClick={() => onRevealInFolder(activeNode)}
                className="flex-1 inline-flex items-center justify-center gap-1 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                <span>打开位置</span>
              </button>
            )}
          </div>

          {canDelete && !confirmingTrash && (
            <button
              type="button"
              onClick={() => setConfirmingTrash(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/40 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isNativeTauri ? '移入系统回收站' : '移除节点 (预览模拟)'}</span>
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
                className="h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                取消
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-items quick list */}
      <div className="flex-1 p-3 overflow-y-auto min-h-0">
        <div className="px-1.5 pb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {activeNode.isDir ? '子项体积排行' : '同级体积排行'}
        </div>

        <div className="space-y-0.5">
          {subItems.map((item) => {
            const denom = activeNode.isDir && activeNode.size > 0 ? activeNode.size : viewRoot.size;
            const pct = denom > 0 ? (item.size / denom) * 100 : 0;
            const isSelected = item.id === activeNode.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNode(item)}
                onDoubleClick={() => {
                  if (item.isDir) onDrillDown(item);
                }}
                className={`w-full text-left rounded-md px-2 py-1.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-amber-500/12'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {item.isDir ? `${item.name}/` : item.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {formatBytes(item.size)}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <div className="flex-1 h-1 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                      className="h-full bg-amber-500 dark:bg-amber-400"
                    />
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 w-10 text-right">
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
