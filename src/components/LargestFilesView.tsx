import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  CheckSquare,
  Download,
  ExternalLink,
  FileStack,
  Filter,
  Flame,
  FolderSearch,
  List,
  Square,
  Trash2,
} from 'lucide-react';
import { DiskNode, ExtensionSummaryItem } from '../types/disk';
import { CATEGORY_META } from '../utils/categoryPalette';
import { isProtectedSystemPathClient } from '../utils/devCacheHelpers';
import { formatBytes } from '../utils/filterParser';
import { summarizeByExtension } from '../utils/spaceInsights';
import { flattenLeafFiles } from '../utils/treemapEngine';
import { FileTypeIcon } from './FileTypeIcon';

type SortField = 'size' | 'modifiedDaysAgo' | 'name' | 'category';
type SortDir = 'asc' | 'desc';
type ListMode = 'files' | 'extensions';

interface LargestFilesViewProps {
  viewRoot: DiskNode;
  externalFiles?: DiskNode[] | null;
  nativeExtensionSummary?: ExtensionSummaryItem[] | null;
  isNativeTauri: boolean;
  onLocateInTreemap: (node: DiskNode) => void;
  onOpenItem: (node: DiskNode) => void;
  onRevealInFolder: (node: DiskNode) => void;
  onMoveToTrash: (node: DiskNode) => void;
  onBatchMoveToTrash: (nodes: DiskNode[]) => Promise<void>;
  onBatchPermanentDelete?: (nodes: DiskNode[]) => Promise<void>;
  onFilterExtension?: (extension: string) => void;
  onExportReport?: (
    format: 'csv' | 'markdown',
    mode: 'files' | 'extensions',
    files: DiskNode[],
    extensions: ExtensionSummaryItem[]
  ) => void;
  onContextMenuNode: (e: React.MouseEvent, node: DiskNode) => void;
}

const PAGE_SIZE = 150;

export const LargestFilesView: React.FC<LargestFilesViewProps> = ({
  viewRoot,
  externalFiles,
  nativeExtensionSummary,
  isNativeTauri,
  onLocateInTreemap,
  onOpenItem,
  onRevealInFolder,
  onMoveToTrash,
  onBatchMoveToTrash,
  onBatchPermanentDelete,
  onFilterExtension,
  onExportReport,
  onContextMenuNode,
}) => {
  const [listMode, setListMode] = useState<ListMode>('files');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<SortField>('size');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [confirmBatch, setConfirmBatch] = useState<'none' | 'trash' | 'permanent'>('none');

  const rawFiles = useMemo(() => {
    if (externalFiles && externalFiles.length > 0) {
      return externalFiles;
    }
    return flattenLeafFiles(viewRoot);
  }, [externalFiles, viewRoot]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setSelectedPaths(new Set());
    setConfirmBatch('none');
    setConfirmId(null);
  }, [viewRoot.path, externalFiles]);

  const sortedFiles = useMemo(() => {
    const list = [...rawFiles];
    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortField) {
        case 'size':
          return (a.size - b.size) * mult;
        case 'modifiedDaysAgo':
          return (a.modifiedDaysAgo - b.modifiedDaysAgo) * mult;
        case 'name':
          return a.name.localeCompare(b.name, 'zh-CN') * mult;
        case 'category':
          return a.category.localeCompare(b.category) * mult || (b.size - a.size);
      }
    });
    return list;
  }, [rawFiles, sortField, sortDir]);

  const usingNativeExtensionSummary = Boolean(
    nativeExtensionSummary && nativeExtensionSummary.length > 0
  );

  const extensionSummary = useMemo(
    () =>
      usingNativeExtensionSummary
        ? (nativeExtensionSummary as ExtensionSummaryItem[])
        : summarizeByExtension(rawFiles, viewRoot.size),
    [nativeExtensionSummary, rawFiles, usingNativeExtensionSummary, viewRoot.size]
  );

  const visibleFiles = useMemo(
    () => sortedFiles.slice(0, visibleCount),
    [sortedFiles, visibleCount]
  );

  const selectableVisible = useMemo(
    () => visibleFiles.filter((f) => !isProtectedSystemPathClient(f.path)),
    [visibleFiles]
  );

  const selectedNodes = useMemo(
    () => sortedFiles.filter((f) => selectedPaths.has(f.path)),
    [sortedFiles, selectedPaths]
  );

  const selectedTotalBytes = useMemo(
    () => selectedNodes.reduce((acc, f) => acc + f.size, 0),
    [selectedNodes]
  );

  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((f) => selectedPaths.has(f.path));

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' || field === 'category' ? 'asc' : 'desc');
    }
  };

  const toggleSelectRow = (path: string) => {
    setConfirmBatch('none');
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setConfirmBatch('none');
    if (allVisibleSelected) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(selectableVisible.map((f) => f.path)));
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
    );
  };

  const handleConfirmBatchDelete = async (permanent: boolean) => {
    if (selectedNodes.length === 0) return;
    if (permanent && onBatchPermanentDelete) {
      await onBatchPermanentDelete(selectedNodes);
    } else {
      await onBatchMoveToTrash(selectedNodes);
    }
    setSelectedPaths(new Set());
    setConfirmBatch('none');
  };

  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-white dark:bg-[#14171F]">
      {/* Compact Sub-bar: Segmented Toggle between Single Files & Extension Summary */}
      <div className="px-4 py-2 border-b border-slate-200/80 dark:border-[#242A38] bg-[#F9FAFC] dark:bg-[#181C26] flex items-center justify-between gap-3 shrink-0">
        <div
          role="tablist"
          aria-label="列表展示模式"
          className="inline-flex items-center p-0.5 rounded-md bg-slate-200/70 dark:bg-[#232938] text-[11px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={listMode === 'files'}
            data-testid="list-mode-files"
            onClick={() => setListMode('files')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] font-medium transition-colors cursor-pointer ${
              listMode === 'files'
                ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <List className="w-3 h-3" aria-hidden="true" />
            <span>单文件明细</span>
            <span className="font-mono text-[10px] opacity-75">
              ({sortedFiles.length.toLocaleString()})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listMode === 'extensions'}
            data-testid="list-mode-extensions"
            onClick={() => {
              setListMode('extensions');
              setConfirmBatch('none');
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] font-medium transition-colors cursor-pointer ${
              listMode === 'extensions'
                ? 'bg-white dark:bg-[#14171F] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileStack className="w-3 h-3" aria-hidden="true" />
            <span>按扩展名汇总</span>
            <span className="font-mono text-[10px] opacity-75">
              ({extensionSummary.length})
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate hidden sm:flex items-center gap-1.5">
            {listMode === 'extensions' && usingNativeExtensionSummary && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30 font-sans text-[10px] font-medium shrink-0">
                全盘精确统计
              </span>
            )}
            <span className="truncate">
              {listMode === 'files'
                ? `展示当前目录 Top ${Math.min(visibleFiles.length, sortedFiles.length).toLocaleString()} 个大文件`
                : `共聚合 ${extensionSummary.length} 种文件扩展名 · 点击「筛选此类」即可聚焦`}
            </span>
          </div>

          {onExportReport && (
            <div className="inline-flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="export-csv-btn"
                onClick={() => onExportReport('csv', listMode, sortedFiles, extensionSummary)}
                title={
                  listMode === 'files'
                    ? '导出当前大文件明细为 CSV（兼容 Excel）'
                    : '导出扩展名占用统计为 CSV（兼容 Excel）'
                }
                className="inline-flex items-center gap-1 h-6 px-2 text-[11px] font-medium rounded border border-slate-200 dark:border-[#323A4C] bg-white dark:bg-[#1E232F] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#262C3B] transition-colors cursor-pointer"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>导出 CSV</span>
              </button>
              <button
                type="button"
                data-testid="export-md-btn"
                onClick={() => onExportReport('markdown', listMode, sortedFiles, extensionSummary)}
                title="导出当前目录空间体检 Markdown 汇总报告"
                className="inline-flex items-center gap-1 h-6 px-2 text-[11px] font-medium rounded border border-slate-200 dark:border-[#323A4C] bg-white dark:bg-[#1E232F] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#262C3B] transition-colors cursor-pointer"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>导出 MD</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {listMode === 'extensions' ? (
          extensionSummary.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
              当前目录或过滤条件下没有可统计的文件扩展名。
            </div>
          ) : (
            <table
              data-testid="extensions-summary-table"
              className="w-full text-left border-collapse"
            >
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#1B1F2A] border-b border-slate-200/90 dark:border-[#2A3040] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 pl-4 pr-3">扩展名</th>
                  <th className="py-2 px-3 whitespace-nowrap">分类</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">文件数</th>
                  <th className="py-2 px-3 whitespace-nowrap min-w-[160px]">空间占比</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">总大小</th>
                  <th className="py-2 px-3 max-w-xs">最大文件示例</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#232836] text-xs">
                {extensionSummary.map((item) => {
                  const meta = CATEGORY_META[item.category] ?? CATEGORY_META.other;
                  const canFilterExt = item.extension !== '(none)' && item.extension.length > 0;
                  return (
                    <tr
                      key={item.extension}
                      className="hover:bg-slate-50/90 dark:hover:bg-[#1B1F2A] transition-colors"
                    >
                      <td className="py-2.5 pl-4 pr-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5">
                          <FileTypeIcon
                            extension={canFilterExt ? item.extension : ''}
                            category={item.category}
                            fileName={item.largestFile.name || item.label}
                            size={22}
                          />
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                            {item.label}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-[2px] shrink-0 ${meta.swatchClass}`}
                            aria-hidden="true"
                          />
                          <span>{meta.shortLabel}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {item.fileCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-[#232938] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${meta.swatchClass}`}
                              style={{ width: `${Math.max(2, Math.min(100, item.percentOfView))}%` }}
                            />
                          </div>
                          <span className="w-11 text-right font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                            {item.percentOfView.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatBytes(item.totalBytes)}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <div className="truncate text-slate-600 dark:text-slate-300">
                          {item.largestFile.name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                          单文件最大 {formatBytes(item.largestFile.size)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {canFilterExt && onFilterExtension ? (
                          <button
                            type="button"
                            onClick={() => {
                              onFilterExtension(item.extension);
                              setListMode('files');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 font-medium cursor-pointer"
                          >
                            <Filter className="w-3 h-3" aria-hidden="true" />
                            <span>筛选此类</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : sortedFiles.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
            当前目录或过滤条件下没有文件。
          </div>
        ) : (
          <>
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#1B1F2A] border-b border-slate-200/90 dark:border-[#2A3040] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 pl-4 pr-2 w-8">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={allVisibleSelected}
                      onClick={toggleSelectAllVisible}
                      aria-label={allVisibleSelected ? '取消全选当前列表' : '全选当前列表'}
                      className="flex items-center justify-center text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      ) : (
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </th>
                  <th className="py-2 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <span>文件与路径（共 {sortedFiles.length.toLocaleString()} 个）</span>
                      {renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="py-2 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('category')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <span>类型</span>
                      {renderSortIcon('category')}
                    </button>
                  </th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('modifiedDaysAgo')}
                      className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <span>修改时间</span>
                      {renderSortIcon('modifiedDaysAgo')}
                    </button>
                  </th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">占比</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('size')}
                      className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <span>大小</span>
                      {renderSortIcon('size')}
                    </button>
                  </th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#232836] text-xs">
                {visibleFiles.map((file) => {
                  const pct = viewRoot.size > 0 ? (file.size / viewRoot.size) * 100 : 0;
                  const isConfirming = confirmId === file.id;
                  const isChecked = selectedPaths.has(file.path);
                  const isProtected = isProtectedSystemPathClient(file.path);

                  return (
                    <tr
                      key={file.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenuNode(e, file);
                      }}
                      className={`transition-colors ${
                        isChecked
                          ? 'bg-indigo-50/60 dark:bg-indigo-500/10'
                          : 'hover:bg-slate-50/90 dark:hover:bg-[#1B1F2A]'
                      }`}
                    >
                      <td className="py-2 pl-4 pr-2 w-8">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isChecked}
                          disabled={isProtected}
                          onClick={() => toggleSelectRow(file.path)}
                          aria-label={`选择 ${file.name}`}
                          className="flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 disabled:opacity-30 cursor-pointer"
                        >
                          {isChecked ? (
                            <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                          ) : (
                            <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </td>
                      <td className="py-2 px-3 max-w-lg">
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

                          {!isProtected &&
                            (!isConfirming ? (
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
                            ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {visibleCount < sortedFiles.length && (
              <div className="py-4 flex justify-center border-t border-slate-100 dark:border-[#232836]">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                  className="px-4 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E232F] cursor-pointer"
                >
                  加载更多（已显示 {visibleFiles.length} / {sortedFiles.length}）
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Floating Multi-Select Batch Action Bar */}
      {listMode === 'files' && selectedNodes.length > 0 && (
        <div
          data-testid="batch-action-bar"
          className="px-4 py-2.5 border-t border-slate-200/90 dark:border-[#2A3142] bg-[#F7F9FC] dark:bg-[#191E2A] flex items-center justify-between gap-3 text-xs shrink-0"
        >
          <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
            已勾选 <strong>{selectedNodes.length}</strong> 个文件 · 预计释放{' '}
            <strong className="text-indigo-600 dark:text-indigo-400">
              {formatBytes(selectedTotalBytes)}
            </strong>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSelectedPaths(new Set());
                setConfirmBatch('none');
              }}
              className="h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#323A4C] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252C3D] cursor-pointer"
            >
              取消选择
            </button>

            {onBatchPermanentDelete &&
              (confirmBatch !== 'permanent' ? (
                <button
                  type="button"
                  onClick={() => setConfirmBatch('permanent')}
                  title="跳过系统回收站直接彻底删除，立即回收磁盘空间"
                  className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium rounded-md border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15 cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>永久删除</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConfirmBatchDelete(true)}
                  className="inline-flex items-center gap-1 h-7 px-3 text-xs font-semibold rounded-md bg-rose-700 hover:bg-rose-800 text-white cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>不可恢复 · 确认永久删除</span>
                </button>
              ))}

            {confirmBatch !== 'trash' ? (
              <button
                type="button"
                onClick={() => setConfirmBatch('trash')}
                className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isNativeTauri ? '批量移入回收站' : '批量移除 (预览模拟)'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleConfirmBatchDelete(false)}
                className="h-7 px-3 text-xs font-semibold rounded-md bg-rose-700 hover:bg-rose-600 text-white cursor-pointer"
              >
                确认释放 {formatBytes(selectedTotalBytes)}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
