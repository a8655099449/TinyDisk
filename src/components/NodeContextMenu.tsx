import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDownRight,
  ArrowUpRight,
  Copy,
  ExternalLink,
  Flame,
  Folder,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { DiskNode } from '../types/disk';
import { formatBytes } from '../utils/filterParser';
import { FileTypeIcon } from './FileTypeIcon';

interface NodeContextMenuProps {
  x: number;
  y: number;
  node: DiskNode;
  isNativeTauri: boolean;
  canDrillDown: boolean;
  canDelete: boolean;
  onClose: () => void;
  onDrillDown?: (node: DiskNode) => void;
  onOpenItem: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onLocateInTreemap?: (node: DiskNode) => void;
  onRescanSubtree?: (node: DiskNode) => void;
  onArchiveAndClean?: (node: DiskNode) => void;
  onCopyPath: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
  onPermanentDelete?: (node: DiskNode) => void;
}

export const NodeContextMenu: React.FC<NodeContextMenuProps> = ({
  x,
  y,
  node,
  isNativeTauri,
  canDrillDown,
  canDelete,
  onClose,
  onDrillDown,
  onOpenItem,
  onRevealInFolder,
  onLocateInTreemap,
  onRescanSubtree,
  onArchiveAndClean,
  onCopyPath,
  onMoveToTrash,
  onPermanentDelete,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.min(Math.max(pad, x), maxLeft),
      top: Math.min(Math.max(pad, y), maxTop),
    });
  }, [x, y, node.id, confirmPermanent]);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleDismiss = () => onClose();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('scroll', handleDismiss, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, true);
    };
  }, [onClose]);

  const runAndClose = (action: () => void) => {
    onClose();
    action();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${node.name} 操作菜单`}
      data-testid="node-context-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-64 rounded-lg border border-slate-200/95 dark:border-[#2E364A] bg-white/98 dark:bg-[#191D27]/98 backdrop-blur-md shadow-xl py-1.5 text-xs select-none"
    >
      {/* Header identity strip */}
      <div className="px-3 py-1.5 border-b border-slate-100 dark:border-[#242B3B] flex items-center gap-2">
        {node.isDir ? (
          <Folder className="w-4 h-4 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
        ) : (
          <FileTypeIcon
            extension={node.extension}
            category={node.category}
            fileName={node.name}
            size={20}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
            {node.name}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {node.isDir ? '文件夹' : node.extension ? `${node.extension.toUpperCase()} 文件` : '文件'} ·{' '}
            {formatBytes(node.size)}
          </div>
        </div>
      </div>

      {/* Primary navigation / open actions */}
      <div className="py-1">
        {node.isDir && canDrillDown && onDrillDown && (
          <button
            type="button"
            role="menuitem"
            onClick={() => runAndClose(() => onDrillDown(node))}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-800 dark:text-slate-100 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors cursor-pointer"
          >
            <ArrowDownRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>进入文件夹（继续透视）</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => runAndClose(() => onOpenItem(node))}
          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#242A39] transition-colors cursor-pointer"
        >
          {node.isDir ? (
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          ) : (
            <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          )}
          <span>{node.isDir ? '打开文件夹' : '打开文件'}</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => runAndClose(() => onRevealInFolder(node))}
          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#242A39] transition-colors cursor-pointer"
        >
          <FolderSearch className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <span>打开所在目录</span>
        </button>

        {node.isDir && onRescanSubtree && (
          <button
            type="button"
            role="menuitem"
            onClick={() => runAndClose(() => onRescanSubtree(node))}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#242A39] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>局部快速刷新此目录</span>
          </button>
        )}

        {!node.isDir && onLocateInTreemap && (
          <button
            type="button"
            role="menuitem"
            onClick={() => runAndClose(() => onLocateInTreemap(node))}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#242A39] transition-colors cursor-pointer"
          >
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>在树图中定位</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => runAndClose(() => onCopyPath(node))}
          className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#242A39] transition-colors cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <span>复制完整路径</span>
        </button>
      </div>

      {canDelete && (
        <div className="pt-1 border-t border-slate-100 dark:border-[#242B3B]">
          {onArchiveAndClean && (
            <button
              type="button"
              role="menuitem"
              onClick={() => runAndClose(() => onArchiveAndClean(node))}
              className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>压缩归档 (.tar.gz) 并释放原项</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => runAndClose(() => onMoveToTrash(node))}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isNativeTauri ? '移入系统回收站' : '移除此项 (预览模拟)'}</span>
          </button>

          {onPermanentDelete && (
            !confirmPermanent ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => setConfirmPermanent(true)}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>永久彻底删除（绕过回收站）</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => runAndClose(() => onPermanentDelete(node))}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-left font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>再次点击确认永久删除！</span>
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
};
