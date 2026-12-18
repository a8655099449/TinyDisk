import React, { useMemo, useState } from 'react';
import { ArrowUpRight, ExternalLink, FolderSearch, Trash2 } from 'lucide-react';
import { DiskNode } from '../types/disk';
import { CATEGORY_META } from '../utils/categoryPalette';
import { formatBytes } from '../utils/filterParser';
import { flattenLeafFiles } from '../utils/treemapEngine';
import { FileTypeIcon } from './FileTypeIcon';

interface LargestFilesViewProps {
  viewRoot: DiskNode;
  isNativeTauri: boolean;
  onLocateInTreemap: (node: DiskNode) => void;
  onOpenItem: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
}

export const LargestFilesView: React.FC<LargestFilesViewProps> = ({
  viewRoot,
  isNativeTauri,
  onLocateInTreemap,
  onOpenItem,
  onRevealInFolder,
  onMoveToTrash,
  onContextMenuNode,
}) => {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const files = useMemo(() => {
    return flattenLeafFiles(viewRoot).slice(0, 120);
  }, [viewRoot]);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-[#14171F]">
      {files.length === 0 ? (
        <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
          当前目录或过滤条件下没有文件。
        </div>
      ) : (
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#1B1F2A] border-b border-slate-200/90 dark:border-[#2A3040] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <tr>
              <th className="py-2 px-4">文件与路径（支持右键操作）</th>
              <th className="py-2 px-3 whitespace-nowrap">类型</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">修改时间</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">占比</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">大小</th>
              <th className="py-2 px-4 text-right whitespace-nowrap">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#232836] text-xs">
            {files.map((file) => {
              const pct = viewRoot.size > 0 ? (file.size / viewRoot.size) * 100 : 0;
              const isConfirming = confirmId === file.id;

              return (
                <tr
                  key={file.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onContextMenuNode(e, file);
                  }}
                  className="hover:bg-slate-50/90 dark:hover:bg-[#1B1F2A] transition-colors"
                >
                  <td className="py-2 px-4 max-w-lg">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileTypeIcon
                        extension={file.extension}
                        category={file.category}
                        fileName={file.name}
                        size={24}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                          {file.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {file.path}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-2 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-[2px] shrink-0 ${
                          (CATEGORY_META[file.category] ?? CATEGORY_META.other).swatchClass
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {(CATEGORY_META[file.category] ?? CATEGORY_META.other).shortLabel}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {file.modifiedDaysAgo === 0 ? '今日' : `${file.modifiedDaysAgo}天前`}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {pct.toFixed(1)}%
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                    {formatBytes(file.size)}
                  </td>
                  <td className="py-2 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onLocateInTreemap(file)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#323A4C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#262C3B] cursor-pointer"
                      >
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                        <span>定位</span>
                      </button>

                      {isNativeTauri && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenItem(file)}
                            aria-label={`打开文件 ${file.name}`}
                            title="打开文件"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#323A4C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#262C3B] cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRevealInFolder(file)}
                            aria-label={`打开所在目录 ${file.name}`}
                            title="打开所在目录"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#323A4C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#262C3B] cursor-pointer"
                          >
                            <FolderSearch className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </>
                      )}

                      {!isConfirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirmId(file.id)}
                          aria-label={`删除 ${file.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#323A4C] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmId(null);
                              onMoveToTrash(file);
                            }}
                            className="px-2 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
                          >
                            确认
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-[#323A4C] text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            取消
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};
