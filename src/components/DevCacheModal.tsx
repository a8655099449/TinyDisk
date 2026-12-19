import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Copy,
  Download,
  FolderMinus,
  FolderSearch,
  Loader2,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { DevCacheItem, DuplicateGroup, EmptyDirItem } from '../types/disk';
import {
  DEFAULT_SKIP_CACHE_NAMES,
  normalizeSkipNamesList,
} from '../utils/devCacheHelpers';
import { formatBytes } from '../utils/filterParser';
import { selectRedundantDuplicatePaths } from '../utils/spaceInsights';
import { FileTypeIcon } from './FileTypeIcon';

type CleanupTab = 'caches' | 'duplicates' | 'empty';

interface DevCacheModalProps {
  isOpen: boolean;
  isNativeTauri: boolean;
  isLoading: boolean;
  isLoadingDuplicates?: boolean;
  targetLabel: string;
  items: DevCacheItem[];
  duplicateGroups: DuplicateGroup[];
  emptyDirs: EmptyDirItem[];
  customSkipNames: string[];
  onClose: () => void;
  onRefresh: () => void;
  onScanDuplicates?: () => void;
  onCancelDuplicates?: () => void;
  onExportCleanupCsv?: () => void;
  onRevealPath: (path: string, name: string) => void;
  onCleanPaths: (paths: string[], estimatedBytes: number) => Promise<void>;
  onUpdateSkipNames: (nextNames: string[]) => void;
}

export const DevCacheModal: React.FC<DevCacheModalProps> = ({
  isOpen,
  isNativeTauri,
  isLoading,
  isLoadingDuplicates = false,
  targetLabel,
  items,
  duplicateGroups,
  emptyDirs,
  customSkipNames,
  onClose,
  onRefresh,
  onScanDuplicates,
  onCancelDuplicates,
  onExportCleanupCsv,
  onRevealPath,
  onCleanPaths,
  onUpdateSkipNames,
}) => {
  const [activeTab, setActiveTab] = useState<CleanupTab>('caches');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [confirmingClean, setConfirmingClean] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [showSkipEditor, setShowSkipEditor] = useState(false);
  const [newSkipInput, setNewSkipInput] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPaths(new Set());
    setConfirmingClean(false);
  }, [isOpen, activeTab, items, duplicateGroups, emptyDirs]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const totalCacheBytes = useMemo(
    () => items.reduce((acc, item) => acc + item.size, 0),
    [items]
  );

  const totalDupReclaimable = useMemo(
    () => duplicateGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0),
    [duplicateGroups]
  );

  const selectedBytes = useMemo(() => {
    if (activeTab === 'caches') {
      return items
        .filter((i) => selectedPaths.has(i.path))
        .reduce((acc, i) => acc + i.size, 0);
    }
    if (activeTab === 'duplicates') {
      let sum = 0;
      for (const g of duplicateGroups) {
        for (const f of g.files) {
          if (selectedPaths.has(f.path)) sum += f.size;
        }
      }
      return sum;
    }
    return 0;
  }, [activeTab, duplicateGroups, items, selectedPaths]);

  if (!isOpen) return null;

  const safeCacheItems = items.filter((i) => (i.safetyTier ?? 'safe') === 'safe');
  const allCachesSelected = items.length > 0 && selectedPaths.size === items.length;
  const allEmptySelected = emptyDirs.length > 0 && selectedPaths.size === emptyDirs.length;

  const toggleItem = (path: string) => {
    setConfirmingClean(false);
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

  const handleConfirmClean = async () => {
    const targets = Array.from(selectedPaths);
    if (targets.length === 0) return;
    setIsCleaning(true);
    try {
      await onCleanPaths(targets, selectedBytes);
      setSelectedPaths(new Set());
      setConfirmingClean(false);
    } finally {
      setIsCleaning(false);
    }
  };

  const handleAddSkipName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newSkipInput.trim();
    if (!cleaned) return;
    onUpdateSkipNames(normalizeSkipNamesList([...customSkipNames, cleaned]));
    setNewSkipInput('');
  };

  const handleRemoveSkipName = (name: string) => {
    onUpdateSkipNames(customSkipNames.filter((n) => n !== name));
  };

  const handleSelectTab = (tab: CleanupTab) => {
    setActiveTab(tab);
    setConfirmingClean(false);
    setSelectedPaths(new Set());
    if (tab === 'duplicates' && isNativeTauri && duplicateGroups.length === 0 && onScanDuplicates) {
      onScanDuplicates();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dev-cache-modal-title"
        data-testid="dev-cache-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl rounded-xl border border-slate-200/90 dark:border-[#2A3142] bg-white dark:bg-[#171A22] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-[#242936] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="dev-cache-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                空间体检与深度清理中心
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                范围：{targetLabel} · 预计可释放{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {formatBytes(totalCacheBytes + totalDupReclaimable)}
                </strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onExportCleanupCsv && (
              <button
                type="button"
                data-testid="export-cleanup-csv-btn"
                disabled={items.length === 0 && duplicateGroups.length === 0 && emptyDirs.length === 0}
                onClick={onExportCleanupCsv}
                title="导出当前体检清单为 CSV 报表"
                className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#232836] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>导出清单</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSkipEditor((v) => !v)}
              aria-pressed={showSkipEditor}
              className={`inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                showSkipEditor
                  ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500/50 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#232836]'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>跳过规则 ({customSkipNames.length})</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭空间体检弹窗"
              className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#232836] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 3-Tab Navigation Strip */}
        <div
          role="tablist"
          aria-label="空间体检分类"
          className="px-5 pt-2.5 pb-0 border-b border-slate-200/80 dark:border-[#242936] bg-[#FAFBFD] dark:bg-[#14171F] flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            data-testid="cleanup-tab-caches"
            aria-selected={activeTab === 'caches'}
            onClick={() => handleSelectTab('caches')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'caches'
                ? 'border-indigo-600 dark:border-indigo-400 text-indigo-700 dark:text-indigo-300'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>缓存与空间黑洞</span>
            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#242B3B]">
              {items.length} · {formatBytes(totalCacheBytes, 0)}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            data-testid="cleanup-tab-duplicates"
            aria-selected={activeTab === 'duplicates'}
            onClick={() => handleSelectTab('duplicates')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'duplicates'
                ? 'border-indigo-600 dark:border-indigo-400 text-indigo-700 dark:text-indigo-300'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>重复文件去重</span>
            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#242B3B]">
              {duplicateGroups.length} 组
              {totalDupReclaimable > 0 ? ` · ${formatBytes(totalDupReclaimable, 0)}` : ''}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            data-testid="cleanup-tab-empty"
            aria-selected={activeTab === 'empty'}
            onClick={() => handleSelectTab('empty')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'empty'
                ? 'border-indigo-600 dark:border-indigo-400 text-indigo-700 dark:text-indigo-300'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FolderMinus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>空目录清扫</span>
            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#242B3B]">
              {emptyDirs.length}
            </span>
          </button>
        </div>

        {/* Collapsible Custom Skip Rules Editor */}
        {showSkipEditor && (
          <div className="px-5 py-3.5 bg-[#F7F9FC] dark:bg-[#12151C] border-b border-slate-200/80 dark:border-[#242936] space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                自定义「极速跳过缓存」目录名
              </span>
              <button
                type="button"
                onClick={() => onUpdateSkipNames([...DEFAULT_SKIP_CACHE_NAMES])}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>恢复默认</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {customSkipNames.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#1D2230] border border-slate-200 dark:border-[#2E364A] font-mono text-[11px] text-slate-700 dark:text-slate-200"
                >
                  <span>{name}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveSkipName(name)}
                    aria-label={`移除跳过目录 ${name}`}
                    className="text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
            <form onSubmit={handleAddSkipName} className="flex items-center gap-2">
              <input
                type="text"
                value={newSkipInput}
                onChange={(e) => setNewSkipInput(e.target.value)}
                placeholder="输入目录名，例如 .cache 或 dist"
                className="flex-1 h-7 px-2.5 text-xs font-mono rounded-md border border-slate-200 dark:border-[#2C3344] bg-white dark:bg-[#191D26] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 h-7 px-3 text-xs font-semibold rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>添加</span>
              </button>
            </form>
          </div>
        )}

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto min-h-[260px]">
          {activeTab === 'caches' && (
            isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-500" aria-hidden="true" />
                <span>正在检测开发依赖、系统缓存与空间黑洞…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="py-16 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                <p>当前范围内未检测到可清理的开发缓存或应用黑洞目录。</p>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#232836] cursor-pointer"
                >
                  重新体检扫描
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-[#232836]">
                <div className="px-4 py-2 bg-slate-50/90 dark:bg-[#1B1F2A] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 sticky top-0 z-10 border-b border-slate-200/70 dark:border-[#262D3E]">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmingClean(false);
                        setSelectedPaths(
                          allCachesSelected ? new Set() : new Set(items.map((i) => i.path))
                        );
                      }}
                      className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                    >
                      {allCachesSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      ) : (
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{allCachesSelected ? '取消全选' : '全选全部'}</span>
                    </button>

                    {safeCacheItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmingClean(false);
                          setSelectedPaths(new Set(safeCacheItems.map((i) => i.path)));
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30 font-medium hover:opacity-90 cursor-pointer"
                      >
                        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                        <span>仅选安全可重建项 ({safeCacheItems.length})</span>
                      </button>
                    )}
                  </div>
                  <span className="font-mono tabular-nums">按占用空间排序</span>
                </div>

                {items.map((item) => {
                  const checked = selectedPaths.has(item.path);
                  const isCaution = item.safetyTier === 'caution';
                  return (
                    <div
                      key={item.id}
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                        checked
                          ? 'bg-indigo-50/60 dark:bg-indigo-500/10'
                          : 'hover:bg-slate-50/80 dark:hover:bg-[#1B1F2A]'
                      }`}
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggleItem(item.path)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                        ) : (
                          <Square className="w-4 h-4 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.parentProject ? `${item.parentProject} / ${item.name}` : item.name}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                                isCaution
                                  ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/30'
                                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30'
                              }`}
                            >
                              {isCaution ? (
                                <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                              ) : (
                                <ShieldCheck className="w-2.5 h-2.5" aria-hidden="true" />
                              )}
                              {isCaution ? '建议确认' : '安全可重建'}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-[#252B3B] text-slate-600 dark:text-slate-300 shrink-0">
                              {item.cacheKind}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.path}
                          </div>
                          {item.description && (
                            <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate">
                              {item.description}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {formatBytes(item.size)}
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            {item.fileCount.toLocaleString()} 文件
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRevealPath(item.path, item.name)}
                          title="打开所在目录"
                          aria-label={`打开 ${item.name} 所在目录`}
                          className="p-1.5 rounded border border-slate-200 dark:border-[#2E3546] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#242A38] cursor-pointer"
                        >
                          <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {activeTab === 'duplicates' && (
            isLoadingDuplicates ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-500" aria-hidden="true" />
                <span>Rust 引擎正在多线程并行执行三阶段指纹校验（体积分组 → 头尾 4KB → SHA-256）…</span>
                {onCancelDuplicates && (
                  <button
                    type="button"
                    data-testid="cancel-duplicates-btn"
                    onClick={onCancelDuplicates}
                    className="mt-1 px-3 py-1 rounded-md border border-slate-200 dark:border-[#323A4C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#232836] font-medium cursor-pointer"
                  >
                    取消重复文件扫描
                  </button>
                )}
              </div>
            ) : duplicateGroups.length === 0 ? (
              <div className="py-16 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                <p>当前目录下未发现超过 1MB 的重复文件。</p>
                {onScanDuplicates && (
                  <button
                    type="button"
                    onClick={onScanDuplicates}
                    className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#232836] cursor-pointer"
                  >
                    重新检索重复文件
                  </button>
                )}
              </div>
            ) : (
              <div data-testid="duplicate-groups-list">
                <div className="px-4 py-2 bg-slate-50/90 dark:bg-[#1B1F2A] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 sticky top-0 z-10 border-b border-slate-200/70 dark:border-[#262D3E]">
                  <button
                    type="button"
                    data-testid="select-redundant-duplicates-btn"
                    onClick={() => {
                      setConfirmingClean(false);
                      setSelectedPaths(new Set(selectRedundantDuplicatePaths(duplicateGroups)));
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/35 font-semibold hover:opacity-90 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    <span>智能勾选冗余副本（每组保留最新/最短路径）</span>
                  </button>
                  <span className="font-mono tabular-nums">
                    共 {duplicateGroups.length} 组 · 可省 {formatBytes(totalDupReclaimable)}
                  </span>
                </div>

                <div className="p-4 space-y-3">
                  {duplicateGroups.map((group) => (
                    <div
                      key={group.id}
                      className="rounded-lg border border-slate-200/90 dark:border-[#293144] overflow-hidden bg-white dark:bg-[#1A1F2A]"
                    >
                      <div className="px-3.5 py-2 bg-slate-50/80 dark:bg-[#202635] border-b border-slate-100 dark:border-[#2A3245] flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {group.files.length} 个完全一致副本 · 单文件 {formatBytes(group.fileSize)}
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400 font-semibold">
                          去重可释放 {formatBytes(group.reclaimableBytes)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-[#242B3B]">
                        {group.files.map((file, idx) => {
                          const checked = selectedPaths.has(file.path);
                          const isRecommendedKeep = idx === 0;
                          return (
                            <div
                              key={file.id}
                              className={`px-3.5 py-2 flex items-center justify-between gap-2 ${
                                checked ? 'bg-indigo-50/50 dark:bg-indigo-500/10' : ''
                              }`}
                            >
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                onClick={() => toggleItem(file.path)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                              >
                                {checked ? (
                                  <CheckSquare className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                                ) : (
                                  <Square className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
                                )}
                                <FileTypeIcon
                                  extension={file.extension}
                                  category={file.category}
                                  fileName={file.name}
                                  size={20}
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {file.name}
                                    </span>
                                    {isRecommendedKeep && (
                                      <span className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/30 shrink-0">
                                        推荐保留
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-400 truncate">
                                    {file.path} ·{' '}
                                    {file.modifiedDaysAgo === 0 ? '今日修改' : `${file.modifiedDaysAgo}天前`}
                                  </div>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => onRevealPath(file.path, file.name)}
                                title="打开所在目录"
                                className="p-1.5 rounded border border-slate-200 dark:border-[#2E3546] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              >
                                <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}

          {activeTab === 'empty' && (
            emptyDirs.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                当前扫描范围内没有残留空文件夹，目录结构非常整洁。
              </div>
            ) : (
              <div data-testid="empty-dirs-list" className="divide-y divide-slate-100 dark:divide-[#232836]">
                <div className="px-4 py-2 bg-slate-50/90 dark:bg-[#1B1F2A] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 sticky top-0 z-10 border-b border-slate-200/70 dark:border-[#262D3E]">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmingClean(false);
                      setSelectedPaths(
                        allEmptySelected ? new Set() : new Set(emptyDirs.map((d) => d.path))
                      );
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                  >
                    {allEmptySelected ? (
                      <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    ) : (
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{allEmptySelected ? '取消全选' : `全选空目录 (${emptyDirs.length})`}</span>
                  </button>
                  <span>0 字节残留空壳目录</span>
                </div>

                {emptyDirs.map((dir) => {
                  const checked = selectedPaths.has(dir.path);
                  return (
                    <div
                      key={dir.id}
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                        checked ? 'bg-indigo-50/50 dark:bg-indigo-500/10' : ''
                      }`}
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggleItem(dir.path)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                        ) : (
                          <Square className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {dir.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">
                            {dir.path}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRevealPath(dir.path, dir.name)}
                        title="打开所在目录"
                        className="p-1.5 rounded border border-slate-200 dark:border-[#2E3546] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <FolderSearch className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-5 py-3 border-t border-slate-200/80 dark:border-[#242936] bg-[#FAFBFD] dark:bg-[#14171F] flex items-center justify-between gap-3 text-xs">
          <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {selectedPaths.size > 0
              ? activeTab === 'empty'
                ? `已选 ${selectedPaths.size} 个空目录`
                : `已选 ${selectedPaths.size} 项 · 预计释放 ${formatBytes(selectedBytes)}`
              : '勾选无需保留的项目即可批量安全移入回收站'}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!confirmingClean ? (
              <button
                type="button"
                disabled={selectedPaths.size === 0 || isCleaning}
                onClick={() => setConfirmingClean(true)}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isNativeTauri ? '移入系统回收站' : '清理已选项 (预览模拟)'}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isCleaning}
                  onClick={() => void handleConfirmClean()}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                >
                  {isCleaning && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  <span>
                    {activeTab === 'empty'
                      ? `确认清理 ${selectedPaths.size} 个空目录`
                      : `确认释放 ${formatBytes(selectedBytes)}`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isCleaning}
                  onClick={() => setConfirmingClean(false)}
                  className="h-8 px-3 text-xs font-medium rounded-md border border-slate-200 dark:border-[#2E3546] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#232836] cursor-pointer"
                >
                  取消
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
