import React, { useMemo, useState } from 'react';
import { ArrowUpRight, FolderSearch, Trash2 } from 'lucide-react';
import { DiskNode, FileCategory } from '../types/disk';
import { formatBytes } from '../utils/filterParser';
import { flattenLeafFiles } from '../utils/treemapEngine';

interface LargestFilesViewProps {
  viewRoot: DiskNode;
  isNativeTauri: boolean;
  onLocateInTreemap: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
}

const CATEGORY_NAMES: Record<FileCategory, string> = {
  media: '音视频/图像',
  archive: '压缩/镜像',
  code: '代码/构建',
  system: '系统/缓存',
  document: '文档',
  other: '其他',
};

export const LargestFilesView: React.FC<LargestFilesViewProps> = ({
  viewRoot,
  isNativeTauri,
  onLocateInTreemap,
  onRevealInFolder,
  onMoveToTrash,
}) => {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const files = useMemo(() => {
    return flattenLeafFiles(viewRoot).slice(0, 120);
  }, [viewRoot]);

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-950">
      {files.length === 0 ? (
        <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
          当前目录或过滤条件下没有文件。
        </div>
      ) : (
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <tr>
              <th className="py-2 px-4">文件与路径</th>
              <th className="py-2 px-3 whitespace-nowrap">类型</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">修改时间</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">占比</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">大小</th>
              <th className="py-2 px-4 text-right whitespace-nowrap">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
            {files.map((file) => {
              const pct = viewRoot.size > 0 ? (file.size / viewRoot.size) * 100 : 0;
              const isConfirming = confirmId === file.id;

              return (
                <tr
                  key={file.id}
                  className="hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
                >
                  <td className="py-2 px-4 max-w-lg">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {file.name}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {file.path}
                    </div>
                  </td>
                  <td className="py-2 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {CATEGORY_NAMES[file.category]}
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
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                        <span>定位</span>
                      </button>

                      {isNativeTauri && (
                        <button
                          type="button"
                          onClick={() => onRevealInFolder(file)}
                          aria-label={`在文件夹中显示 ${file.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <FolderSearch className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}

                      {!isConfirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirmId(file.id)}
                          aria-label={`删除 ${file.name}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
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
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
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
