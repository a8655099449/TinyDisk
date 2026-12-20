import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  Clock,
  Database,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  PackageX,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSortField,
  CleanupExecutionResult,
  InstalledApp,
  LeftoverGroupKey,
  LeftoverItem,
  UninstallExecutionResult,
} from '../types/uninstaller';
import {
  cleanAppLeftovers,
  enrichInstalledApps,
  forceUninstallApp,
  getCachedInstalledApps,
  listInstalledApps,
  openAppInstallLocation,
  runStandardUninstall,
  scanAppLeftovers,
  updateCachedInstalledApps,
} from '../services/uninstallerAdapter';
import {
  filterAndSortInstalledApps,
  formatInstallDate,
  formatLastUsedRelative,
  getAppCategoryLabel,
  getAppSizeBreakdown,
  getDefaultSelectedLeftoverIds,
  getLeftoverKindLabel,
  getRegistryHiveLabel,
  groupLeftoversByCategory,
  isFilesystemLeftover,
  mergeAppEnrichmentPatches,
  pickNextEnrichmentBatch,
  summarizeSelectedLeftovers,
} from '../utils/uninstallerHelpers';
import { formatBytes } from '../utils/filterParser';

type ModalStage = 'list' | 'busy' | 'force_confirm' | 'leftovers';
type ReviewMode = 'standard' | 'force' | 'leftovers_only';

export interface FreedSpaceReportEntry {
  name: string;
  path: string;
  bytes: number;
  action: 'trash' | 'permanent' | 'preview';
}

interface AppUninstallerModalProps {
  isOpen: boolean;
  isNativeTauri: boolean;
  onClose: () => void;
  onFreedSpace?: (entries: FreedSpaceReportEntry[]) => void;
  onShowToast?: (message: string) => void;
}

const FALLBACK_AVATAR_BG = [
  'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/20',
  'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/20',
  'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/20',
  'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/20',
  'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/20',
];

const AppIconAvatar: React.FC<{ app: InstalledApp }> = ({ app }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [app.iconDataUrl]);

  if (app.iconDataUrl && !imgFailed) {
    return (
      <img
        src={app.iconDataUrl}
        alt=""
        data-testid={`app-icon-${app.id}`}
        onError={() => setImgFailed(true)}
        className="w-9 h-9 rounded-lg object-contain shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
      />
    );
  }

  let hash = 0;
  for (let i = 0; i < app.name.length; i++) {
    hash = (hash * 31 + app.name.charCodeAt(i)) >>> 0;
  }
  const tone = FALLBACK_AVATAR_BG[hash % FALLBACK_AVATAR_BG.length];
  const initial = (app.name.trim()[0] || '?').toUpperCase();

  return (
    <div
      data-testid={`app-icon-${app.id}`}
      className={`w-9 h-9 rounded-lg border flex items-center justify-center text-sm font-bold shrink-0 select-none ${tone}`}
    >
      {initial}
    </div>
  );
};

export const AppUninstallerModal: React.FC<AppUninstallerModalProps> = ({
  isOpen,
  isNativeTauri,
  onClose,
  onFreedSpace,
  onShowToast,
}) => {
  const [stage, setStage] = useState<ModalStage>('list');
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [enrichProgress, setEnrichProgress] = useState<{ done: number; total: number } | null>(
    null
  );

  // List filters
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<AppSortField>('size');
  const [onlyLarge, setOnlyLarge] = useState(false);
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [includeSystem, setIncludeSystem] = useState(false);

  // Refs for cancellation-safe prioritized background enrichment
  const appsRef = useRef<InstalledApp[]>([]);
  const filteredAppsRef = useRef<InstalledApp[]>([]);
  const enrichedIdsRef = useRef<Set<string>>(new Set());
  const enrichRunIdRef = useRef(0);

  // Active workflow state
  const [activeApp, setActiveApp] = useState<InstalledApp | null>(null);
  const [reviewMode, setReviewMode] = useState<ReviewMode>('standard');
  const [busyTitle, setBusyTitle] = useState('');
  const [busySubtitle, setBusySubtitle] = useState('');
  const [uninstallResult, setUninstallResult] = useState<UninstallExecutionResult | null>(null);
  const [leftovers, setLeftovers] = useState<LeftoverItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<CleanupExecutionResult | null>(null);
  const [isCleaning, setIsCleaning] = useState(false);

  const runBackgroundEnrichment = useCallback(async (runId: number, showSystem: boolean) => {
    while (enrichRunIdRef.current === runId) {
      const total = appsRef.current.length;
      const batch = pickNextEnrichmentBatch(
        filteredAppsRef.current,
        appsRef.current,
        enrichedIdsRef.current,
        20
      );
      if (batch.length === 0) {
        if (enrichRunIdRef.current === runId) {
          setEnrichProgress(null);
        }
        return;
      }

      if (enrichRunIdRef.current === runId) {
        setEnrichProgress({ done: enrichedIdsRef.current.size, total });
      }

      try {
        const patches = await enrichInstalledApps(batch);
        if (enrichRunIdRef.current !== runId) return;

        for (const item of batch) {
          enrichedIdsRef.current.add(item.id);
        }

        const merged = mergeAppEnrichmentPatches(appsRef.current, patches);
        appsRef.current = merged;
        setApps(merged);
        updateCachedInstalledApps(showSystem, merged, enrichedIdsRef.current);

        if (enrichedIdsRef.current.size >= merged.length) {
          setEnrichProgress(null);
          return;
        }
        setEnrichProgress({ done: enrichedIdsRef.current.size, total: merged.length });
      } catch {
        // Non-fatal: mark batch done and continue enriching remaining apps
        for (const item of batch) {
          enrichedIdsRef.current.add(item.id);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, []);

  const loadApps = useCallback(
    async (showSystem: boolean, forceRefresh = false) => {
      const runId = ++enrichRunIdRef.current;
      setListError(null);

      if (!forceRefresh) {
        const cached = getCachedInstalledApps(showSystem);
        if (cached) {
          appsRef.current = cached.apps;
          enrichedIdsRef.current = cached.enrichedIds;
          setApps(cached.apps);
          setIsLoadingList(false);
          if (cached.enrichedIds.size < cached.apps.length) {
            void runBackgroundEnrichment(runId, showSystem);
          } else {
            setEnrichProgress(null);
          }
          return;
        }
      }

      setIsLoadingList(true);
      setEnrichProgress(null);
      try {
        const list = await listInstalledApps(showSystem, forceRefresh);
        if (enrichRunIdRef.current !== runId) return;

        const cachedAfter = getCachedInstalledApps(showSystem);
        const alreadyEnriched = cachedAfter?.enrichedIds ?? new Set<string>();
        appsRef.current = list;
        enrichedIdsRef.current = alreadyEnriched;
        setApps(list);
        setIsLoadingList(false);

        if (alreadyEnriched.size < list.length) {
          void runBackgroundEnrichment(runId, showSystem);
        }
      } catch (err) {
        if (enrichRunIdRef.current !== runId) return;
        setListError(err instanceof Error ? err.message : String(err));
        setIsLoadingList(false);
      }
    },
    [runBackgroundEnrichment]
  );

  useEffect(() => {
    if (!isOpen) {
      enrichRunIdRef.current += 1;
      setEnrichProgress(null);
      return;
    }
    setStage('list');
    setActiveApp(null);
    setUninstallResult(null);
    setLeftovers([]);
    setSelectedIds(new Set());
    setCleanupResult(null);
    setPermanentDelete(false);
    void loadApps(includeSystem, false);
  }, [isOpen, includeSystem, loadApps]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'busy' && !isCleaning) {
        if (stage === 'force_confirm' || stage === 'leftovers') {
          setStage('list');
          setCleanupResult(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, stage, isCleaning, onClose]);

  const filteredApps = useMemo(
    () =>
      filterAndSortInstalledApps(apps, {
        query: searchQuery,
        sortField,
        onlyLarge,
        onlyUnused,
        includeSystem,
      }),
    [apps, searchQuery, sortField, onlyLarge, onlyUnused, includeSystem]
  );

  filteredAppsRef.current = filteredApps;

  const footprintTotals = useMemo(() => {
    let totalBytes = 0;
    let bodyBytes = 0;
    let cacheBytes = 0;
    for (const app of filteredApps) {
      const b = getAppSizeBreakdown(app);
      totalBytes += b.totalBytes;
      bodyBytes += b.appBytes;
      cacheBytes += b.cacheBytes;
    }
    return { totalBytes, bodyBytes, cacheBytes };
  }, [filteredApps]);

  const groupedLeftovers = useMemo(() => groupLeftoversByCategory(leftovers), [leftovers]);

  const totalLeftoverBytes = useMemo(
    () => leftovers.reduce((acc, item) => acc + Math.max(0, item.sizeBytes), 0),
    [leftovers]
  );

  const selectedSummary = useMemo(
    () => summarizeSelectedLeftovers(leftovers, selectedIds),
    [leftovers, selectedIds]
  );

  const hasAdminRetryItems = useMemo(
    () => Boolean(cleanupResult?.failedItems.some((item) => item.needsAdmin)),
    [cleanupResult]
  );

  if (!isOpen) return null;

  const returnToList = async (refresh = false) => {
    setStage('list');
    setActiveApp(null);
    setUninstallResult(null);
    setLeftovers([]);
    setSelectedIds(new Set());
    setCleanupResult(null);
    setPermanentDelete(false);
    if (refresh) {
      await loadApps(includeSystem, true);
    }
  };

  const handleStandardUninstall = async (app: InstalledApp) => {
    if (app.isProtected) {
      onShowToast?.(`系统安全保护：禁止卸载「${app.name}」（${app.protectReason}）`);
      return;
    }
    setActiveApp(app);
    setReviewMode('standard');
    setUninstallResult(null);
    setCleanupResult(null);
    setPermanentDelete(false);
    setStage('busy');
    setBusyTitle(`正在等待「${app.name}」卸载程序完成…`);
    setBusySubtitle('请在系统弹出的卸载向导中完成操作，结束后将自动深度扫描残留文件与注册表项');

    try {
      const result = await runStandardUninstall(app);
      setUninstallResult(result);

      setBusyTitle(`正在扫描「${app.name}」的磁盘与注册表残留…`);
      setBusySubtitle('检查 AppData / Library 缓存、开机自启项、快捷方式与软件注册表键');
      const discovered = await scanAppLeftovers(app, false);
      setLeftovers(discovered);
      setSelectedIds(getDefaultSelectedLeftoverIds(discovered));
      setStage('leftovers');
      void loadApps(includeSystem, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast?.(`卸载执行失败：${msg}`);
      setStage('list');
    }
  };

  const handleScanLeftoversOnly = async (app: InstalledApp) => {
    setActiveApp(app);
    setReviewMode('leftovers_only');
    setUninstallResult(null);
    setCleanupResult(null);
    setPermanentDelete(false);
    setStage('busy');
    setBusyTitle(`正在深度扫描「${app.name}」相关缓存与残留项…`);
    setBusySubtitle('仅检测用户配置、缓存目录、快捷方式与注册表键，不会删除应用本体');

    try {
      const discovered = await scanAppLeftovers(app, false);
      setLeftovers(discovered);
      setSelectedIds(getDefaultSelectedLeftoverIds(discovered));
      setStage('leftovers');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast?.(`残留扫描失败：${msg}`);
      setStage('list');
    }
  };

  const handleStartForceUninstall = (app: InstalledApp) => {
    if (app.isProtected) {
      onShowToast?.(`受保护应用禁止强制卸载：${app.protectReason || '系统关键组件'}`);
      return;
    }
    setActiveApp(app);
    setReviewMode('force');
    setUninstallResult(null);
    setCleanupResult(null);
    setPermanentDelete(false);
    setStage('force_confirm');
  };

  const handleConfirmForceScan = async () => {
    if (!activeApp) return;
    setStage('busy');
    setBusyTitle(`正在扫描「${activeApp.name}」强制卸载清单…`);
    setBusySubtitle('正在定位安装主目录、配置缓存、自启动项与卸载注册表项');

    try {
      const discovered = await scanAppLeftovers(activeApp, true);
      setLeftovers(discovered);
      setSelectedIds(getDefaultSelectedLeftoverIds(discovered));
      setStage('leftovers');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast?.(`扫描强制卸载清单失败：${msg}`);
      setStage('list');
    }
  };

  const reportFreedBytes = (
    itemsAttempted: LeftoverItem[],
    result: CleanupExecutionResult
  ) => {
    if (!onFreedSpace || result.succeededIds.length === 0) return;
    const succeededSet = new Set(result.succeededIds);
    const entries: FreedSpaceReportEntry[] = itemsAttempted
      .filter((item) => succeededSet.has(item.id) && item.sizeBytes > 0)
      .map((item) => ({
        name: `${activeApp?.name ?? '应用残留'} · ${getLeftoverKindLabel(item.kind)}`,
        path: item.path,
        bytes: item.sizeBytes,
        action: !isNativeTauri ? 'preview' : permanentDelete ? 'permanent' : 'trash',
      }));
    if (entries.length > 0) {
      onFreedSpace(entries);
    }
  };

  const runCleanupBatch = async (itemsToClean: LeftoverItem[], elevate: boolean) => {
    if (itemsToClean.length === 0) return;
    setIsCleaning(true);
    try {
      const result =
        reviewMode === 'force' && activeApp
          ? await forceUninstallApp(activeApp, itemsToClean, permanentDelete, elevate)
          : await cleanAppLeftovers(itemsToClean, permanentDelete, elevate);

      reportFreedBytes(itemsToClean, result);

      const succeededSet = new Set(result.succeededIds);
      setLeftovers((prev) => prev.filter((item) => !succeededSet.has(item.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of succeededSet) {
          next.delete(id);
        }
        return next;
      });
      setCleanupResult(result);

      if (result.failedItems.length === 0) {
        onShowToast?.(
          result.freedBytes > 0
            ? `已清理 ${result.succeededIds.length} 项残留，释放 ${formatBytes(result.freedBytes)}`
            : `已清理 ${result.succeededIds.length} 项残留`
        );
      } else {
        onShowToast?.(
          `已清理 ${result.succeededIds.length} 项，另有 ${result.failedItems.length} 项需要处理`
        );
      }
      void loadApps(includeSystem, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast?.(`清理执行失败：${msg}`);
    } finally {
      setIsCleaning(false);
    }
  };

  const handleExecuteClean = async () => {
    if (selectedSummary.selectedItems.length === 0) return;
    await runCleanupBatch(selectedSummary.selectedItems, false);
  };

  const handleRetryWithUac = async () => {
    if (!cleanupResult) return;
    const failedIds = new Set(
      cleanupResult.failedItems.filter((f) => f.needsAdmin).map((f) => f.id)
    );
    const retryItems = leftovers.filter((item) => failedIds.has(item.id));
    if (retryItems.length === 0) return;
    await runCleanupBatch(retryItems, true);
  };

  const handleOpenPath = async (targetPath: string, label: string) => {
    if (!targetPath) return;
    try {
      await openAppInstallLocation(targetPath);
      if (!isNativeTauri) {
        onShowToast?.(`预览模式：桌面端将直接打开「${label}」所在位置`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast?.(`打开目录失败：${msg}`);
    }
  };

  const toggleLeftoverId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleGroupSelection = (groupItems: LeftoverItem[]) => {
    const allChecked = groupItems.every((item) => selectedIds.has(item.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of groupItems) {
        if (allChecked) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
      }
      return next;
    });
  };

  const renderGroupIcon = (key: LeftoverGroupKey) => {
    if (key === 'disk') return <HardDrive className="w-4 h-4 text-blue-500" />;
    if (key === 'registry') return <Database className="w-4 h-4 text-violet-500" />;
    return <Zap className="w-4 h-4 text-amber-500" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-[2px]"
      onClick={() => {
        if (stage !== 'busy' && !isCleaning) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-uninstaller-modal-title"
        data-testid="app-uninstaller-modal"
        className="w-full max-w-[980px] h-[85vh] max-h-[800px] flex flex-col bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700/80 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {(stage === 'leftovers' || stage === 'force_confirm') && (
              <button
                type="button"
                onClick={() => void returnToList(false)}
                disabled={isCleaning}
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
                title="返回应用列表"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-8 h-8 rounded-lg bg-rose-500/10 dark:bg-rose-500/15 border border-rose-500/20 flex items-center justify-center shrink-0">
              <PackageX className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="app-uninstaller-modal-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
                >
                  应用卸载与残留清理
                </h2>
                {!isNativeTauri && (
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 px-1.5 py-0.5 rounded">
                    Web 预览模拟
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {stage === 'list' &&
                  '清晰透视本体与缓存占用、上次使用时间；系统级应用已自动标注并锁定防误删'}
                {stage === 'busy' && (activeApp?.name ?? '正在处理')}
                {stage === 'force_confirm' && `高风险操作确认 · ${activeApp?.name ?? ''}`}
                {stage === 'leftovers' &&
                  `${activeApp?.name ?? ''} · ${
                    reviewMode === 'force'
                      ? '强制卸载待清理清单'
                      : reviewMode === 'leftovers_only'
                      ? '专项缓存与残留扫描'
                      : '卸载后残留复核'
                  }`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={stage === 'busy' || isCleaning}
            aria-label="关闭应用卸载窗口"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* STAGE 1: MAIN INSTALLED APPS LIST */}
        {stage === 'list' && (
          <>
            {/* Filter & Control Toolbar */}
            <div className="px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-[190px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-testid="uninstaller-search-input"
                  placeholder="搜索应用名称、发布商或系统标签..."
                  className="w-full h-8 pl-8 pr-7 text-xs rounded-md bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="清空搜索"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={sortField}
                onChange={(e) => setSortField(e.target.value as AppSortField)}
                data-testid="uninstaller-sort-select"
                aria-label="排序方式"
                className="h-8 px-2.5 text-xs rounded-md bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="size">按总占用</option>
                <option value="cacheSize">按缓存占用</option>
                <option value="lastUsed">按最久未用</option>
                <option value="name">按名称 A-Z</option>
                <option value="installDate">按安装日期</option>
              </select>

              <button
                type="button"
                data-testid="uninstaller-large-filter"
                onClick={() => setOnlyLarge((v) => !v)}
                className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  onlyLarge
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                &gt; 200 MB
              </button>

              <button
                type="button"
                data-testid="uninstaller-unused-filter"
                onClick={() => setOnlyUnused((v) => !v)}
                title="仅筛选超过 90 天未使用的应用，便于清理闲置软件"
                className={`inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  onlyUnused
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>长期未用</span>
              </button>

              <label className="inline-flex items-center gap-1.5 h-8 px-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  data-testid="uninstaller-show-system"
                  checked={includeSystem}
                  onChange={(e) => setIncludeSystem(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                />
                <span>显示隐藏系统组件</span>
              </label>

              <button
                type="button"
                onClick={() => void loadApps(includeSystem, true)}
                disabled={isLoadingList}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
                <span>刷新</span>
              </button>
            </div>

            {/* Compact Metadata Summary Strip */}
            <div className="px-5 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
              <div className="flex items-center gap-2 tabular-nums flex-wrap">
                <span>
                  共 <strong className="text-slate-700 dark:text-slate-200">{filteredApps.length}</strong> 个应用
                </span>
                <span>·</span>
                <span>
                  总占用{' '}
                  <strong className="text-slate-700 dark:text-slate-200">
                    {formatBytes(footprintTotals.totalBytes)}
                  </strong>
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-[2px] bg-blue-500 inline-block" />
                  本体 {formatBytes(footprintTotals.bodyBytes)}
                </span>
                <span>+</span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-[2px] bg-amber-400 inline-block" />
                  缓存{' '}
                  <strong className="text-amber-700 dark:text-amber-400">
                    {formatBytes(footprintTotals.cacheBytes)}
                  </strong>
                </span>
                {enrichProgress && (
                  <>
                    <span>·</span>
                    <span
                      data-testid="uninstaller-enrich-indicator"
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400"
                    >
                      <Loader2 className="w-3 h-3 animate-spin" />
                      后台补充图标与缓存 {enrichProgress.done}/{enrichProgress.total}
                    </span>
                  </>
                )}
              </div>
              <div className="hidden md:flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>系统照片/视频/驱动与核心运行库已锁定禁止卸载</span>
              </div>
            </div>

            {/* App Rows Container */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {isLoadingList ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-2.5 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
                  <p className="text-xs">正在快速读取已安装应用列表…</p>
                </div>
              ) : listError ? (
                <div className="p-8 flex flex-col items-center justify-center text-center gap-3">
                  <AlertTriangle className="w-8 h-8 text-amber-500" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    读取应用列表失败
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">{listError}</p>
                  <button
                    type="button"
                    onClick={() => void loadApps(includeSystem, true)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700"
                  >
                    重试读取
                  </button>
                </div>
              ) : filteredApps.length === 0 ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500">
                  <PackageX className="w-8 h-8 opacity-40" />
                  <p className="text-xs">没有匹配当前筛选条件的应用</p>
                </div>
              ) : (
                filteredApps.map((app) => {
                  const sizeInfo = getAppSizeBreakdown(app);
                  const lastUsed = formatLastUsedRelative(app.lastUsedAt);
                  const categoryLabel = getAppCategoryLabel(app.appCategory, app.isProtected);
                  const bodyPct =
                    sizeInfo.totalBytes > 0
                      ? Math.max(0, Math.min(100, (sizeInfo.appBytes / sizeInfo.totalBytes) * 100))
                      : 100;
                  const cachePct =
                    sizeInfo.totalBytes > 0 ? Math.max(0, 100 - bodyPct) : 0;

                  return (
                    <div
                      key={app.id}
                      data-testid={`uninstaller-app-row-${app.id}`}
                      className={`px-5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition-colors ${
                        app.isProtected
                          ? 'bg-slate-50/45 dark:bg-slate-800/20 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {/* Left: Icon + Name + Category Badge + Publisher & Last-Used Time */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <AppIconAvatar app={app} />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {app.name}
                            </span>
                            {app.version && (
                              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                v{app.version}
                              </span>
                            )}
                            {app.isProtected && (
                              <span
                                data-testid={`protected-badge-${app.id}`}
                                title={app.protectReason || '受保护的系统应用或核心组件，已锁定防止误卸载'}
                                className={`inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded border ${
                                  app.appCategory === 'system_app'
                                    ? 'text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/50 border-orange-200/80 dark:border-orange-800/60'
                                    : 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-800/60'
                                }`}
                              >
                                <Lock className="w-3 h-3 shrink-0" />
                                <span>{categoryLabel || '系统受保护'}</span>
                              </span>
                            )}
                          </div>

                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                            <span className="truncate max-w-[180px]">
                              {app.publisher || '未知发布商'}
                            </span>
                            <span>·</span>
                            <span className="shrink-0">{getRegistryHiveLabel(app.registryHive)}</span>
                            <span>·</span>
                            <span
                              data-testid={`last-used-${app.id}`}
                              title={
                                lastUsed.exactDate
                                  ? `上次使用日期：${lastUsed.exactDate}（安装日期：${formatInstallDate(app.installDate)}）`
                                  : `安装日期：${formatInstallDate(app.installDate)}`
                              }
                              className={`inline-flex items-center gap-1 shrink-0 tabular-nums ${
                                lastUsed.isStale
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <Clock className="w-3 h-3 shrink-0 opacity-80" />
                              <span>{lastUsed.label}</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Middle-Right: Body Size vs Cache Size Breakdown */}
                      <div className="flex items-center justify-between lg:justify-end gap-4 shrink-0">
                        <div
                          data-testid={`app-size-breakdown-${app.id}`}
                          className="text-left lg:text-right min-w-[172px] tabular-nums"
                        >
                          <div className="flex items-center lg:justify-end gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {sizeInfo.totalBytes > 0 ? formatBytes(sizeInfo.totalBytes) : '未统计'}
                            </span>
                            {sizeInfo.totalBytes > 0 && (
                              <div
                                className="w-14 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex shrink-0"
                                title={`本体 ${formatBytes(sizeInfo.appBytes)} + 缓存 ${formatBytes(sizeInfo.cacheBytes)}`}
                              >
                                <div
                                  style={{ width: `${bodyPct}%` }}
                                  className="h-full bg-blue-500 dark:bg-blue-400"
                                />
                                {sizeInfo.cacheBytes > 0 && (
                                  <div
                                    style={{ width: `${Math.max(6, cachePct)}%` }}
                                    className="h-full bg-amber-400 dark:bg-amber-400"
                                  />
                                )}
                              </div>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            <span>本体 {formatBytes(sizeInfo.appBytes)}</span>
                            <span className="mx-1 text-slate-300 dark:text-slate-600">·</span>
                            <span
                              className={
                                sizeInfo.cacheBytes >= 50 * 1024 * 1024
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : ''
                              }
                            >
                              缓存 {formatBytes(sizeInfo.cacheBytes)}
                            </span>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`btn-standard-uninstall-${app.id}`}
                            onClick={() => void handleStandardUninstall(app)}
                            disabled={app.isProtected}
                            title={
                              app.isProtected
                                ? `已锁定防误删：${app.protectReason}`
                                : '运行应用自带卸载程序，完成后自动深度扫描残留'
                            }
                            className="h-7 px-2.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-500 disabled:cursor-not-allowed"
                          >
                            {app.isProtected ? '已锁定' : '常规卸载'}
                          </button>

                          <button
                            type="button"
                            data-testid={`btn-force-uninstall-${app.id}`}
                            onClick={() => handleStartForceUninstall(app)}
                            disabled={app.isProtected}
                            title={
                              app.isProtected
                                ? `已锁定保护：${app.protectReason || '系统关键组件禁止强制卸载'}`
                                : '终止运行中进程并直接清理主目录、注册表与自启项'
                            }
                            className="h-7 px-2.5 text-xs font-medium rounded-md border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
                          >
                            强制卸载
                          </button>

                          <button
                            type="button"
                            data-testid={`btn-scan-leftovers-${app.id}`}
                            onClick={() => void handleScanLeftoversOnly(app)}
                            title={
                              app.isProtected
                                ? '仅扫描该应用的可安全清理缓存，不影响应用本体'
                                : '仅扫描关联缓存与残留数据，不卸载应用本体'
                            }
                            className="h-7 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            {app.isProtected ? '仅清缓存' : '仅扫残留'}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleOpenPath(app.installLocation, app.name)}
                            disabled={!app.installLocation}
                            title={
                              app.installLocation
                                ? `打开安装目录：${app.installLocation}`
                                : '无记录的安装目录'
                            }
                            aria-label={`打开 ${app.name} 安装目录`}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* STAGE 2: NON-BLOCKING BUSY / PROGRESS */}
        {stage === 'busy' && (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/60 flex items-center justify-center">
              <Loader2 className="w-6 h-6 text-blue-600 dark:text-blue-400 animate-spin" />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {busyTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {busySubtitle}
              </p>
            </div>
          </div>
        )}

        {/* STAGE 3: HIGH-RISK FORCE UNINSTALL CONFIRMATION */}
        {stage === 'force_confirm' && activeApp && (
          <div
            data-testid="force-uninstall-confirm-panel"
            className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center"
          >
            <div className="w-full max-w-xl rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/40 dark:bg-rose-950/20 p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-rose-100 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    确认对「{activeApp.name}」执行强制卸载？
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    强制卸载适用于原生卸载程序损坏、无法打开或存在顽固驻留的软件。执行时将按安全护栏顺序完成以下步骤：
                  </p>
                </div>
              </div>

              <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 pl-1">
                <li className="flex items-start gap-2">
                  <span className="font-semibold text-rose-600 dark:text-rose-400">1.</span>
                  <span>精准终止可执行文件位于该应用安装目录内的运行中进程（绝不误杀其他进程）。</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-semibold text-rose-600 dark:text-rose-400">2.</span>
                  <span>扫描主安装目录、用户配置缓存、快捷方式、开机自启项与注册表卸载键并呈现清单。</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-semibold text-rose-600 dark:text-rose-400">3.</span>
                  <span>由您在下一步复核勾选后再清理，默认优先移入系统回收站以便误删恢复。</span>
                </li>
              </ul>

              <div className="rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">应用名称</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {activeApp.name} {activeApp.version ? `v${activeApp.version}` : ''}
                  </span>
                </div>
                {activeApp.installLocation && (
                  <div className="flex items-start justify-between gap-4">
                    <span className="text-slate-500 shrink-0">安装目录</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 text-right break-all">
                      {activeApp.installLocation}
                    </span>
                  </div>
                )}
                {activeApp.registryKeyPath && (
                  <div className="flex items-start justify-between gap-4">
                    <span className="text-slate-500 shrink-0">卸载注册表</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 text-right break-all">
                      {activeApp.registryKeyPath}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => void returnToList(false)}
                  className="h-8 px-3.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  取消返回
                </button>
                <button
                  type="button"
                  data-testid="confirm-force-uninstall-btn"
                  onClick={() => void handleConfirmForceScan()}
                  className="h-8 px-4 text-xs font-medium rounded-md bg-rose-600 text-white hover:bg-rose-700 transition-colors"
                >
                  确认并扫描强制卸载项
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STAGE 4: LEFTOVER REVIEW & CLEANUP RESULT */}
        {stage === 'leftovers' && (
          <>
            {/* Top Summary & Status Banner */}
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 space-y-2.5 shrink-0">
              {uninstallResult && (
                <div className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-800/50 rounded-lg px-3 py-2">
                  <Sparkles className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                  <span>{uninstallResult.message}</span>
                </div>
              )}

              {cleanupResult && (
                <div
                  data-testid="cleanup-result-banner"
                  className={`rounded-lg border px-3.5 py-2.5 space-y-2 ${
                    cleanupResult.failedItems.length === 0
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/60'
                      : 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
                      {cleanupResult.failedItems.length === 0 ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <span>
                        已成功清理 {cleanupResult.succeededIds.length} 项
                        {cleanupResult.freedBytes > 0
                          ? `（释放 ${formatBytes(cleanupResult.freedBytes)}）`
                          : ''}
                        {cleanupResult.failedItems.length > 0
                          ? `，${cleanupResult.failedItems.length} 项未能直接清理`
                          : ''}
                      </span>
                    </div>

                    {hasAdminRetryItems && (
                      <button
                        type="button"
                        data-testid="uac-retry-btn"
                        disabled={isCleaning}
                        onClick={() => void handleRetryWithUac()}
                        className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700 transition-colors disabled:opacity-50"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>以管理员权限清理剩余项 (UAC)</span>
                      </button>
                    )}
                  </div>

                  {cleanupResult.failedItems.length > 0 && (
                    <div className="space-y-1 max-h-24 overflow-y-auto pt-1 border-t border-amber-200/60 dark:border-amber-800/50">
                      {cleanupResult.failedItems.map((failed) => (
                        <div
                          key={failed.id}
                          className="text-[11px] text-amber-900 dark:text-amber-200 flex items-start justify-between gap-2"
                        >
                          <span className="font-mono break-all">{failed.path}</span>
                          <span className="shrink-0 opacity-85">{failed.error}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {leftovers.length > 0 ? (
                    <>
                      共发现 <strong className="text-slate-900 dark:text-slate-100">{leftovers.length}</strong>{' '}
                      处残留项 · 预计可释放{' '}
                      <strong className="text-blue-600 dark:text-blue-400">
                        {formatBytes(totalLeftoverBytes)}
                      </strong>
                    </>
                  ) : (
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      未发现剩余残留项，系统已清理干净
                    </span>
                  )}
                </div>

                {leftovers.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedIds(getDefaultSelectedLeftoverIds(leftovers))}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      仅选高置信度
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds(new Set(leftovers.map((i) => i.id)))}
                      className="text-slate-600 dark:text-slate-300 hover:underline"
                    >
                      全选
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds(new Set())}
                      className="text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      全不选
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Grouped Leftover Items */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {groupedLeftovers.length === 0 ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-2.5 text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    所有检测到的残留项均已处理完成
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    您可以返回应用列表继续卸载或体检其他软件
                  </p>
                </div>
              ) : (
                groupedLeftovers.map((group) => {
                  const allChecked = group.items.every((item) => selectedIds.has(item.id));
                  return (
                    <section
                      key={group.key}
                      data-testid={`leftover-group-${group.key}`}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900"
                    >
                      <div className="px-3.5 py-2.5 bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleGroupSelection(group.items)}
                          className="flex items-center gap-2 text-left min-w-0"
                        >
                          {allChecked ? (
                            <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          {renderGroupIcon(group.key)}
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            {group.title}
                          </span>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:inline">
                            · {group.subtitle}
                          </span>
                        </button>

                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {group.items.length} 项
                          {group.totalBytes > 0 ? ` · ${formatBytes(group.totalBytes)}` : ''}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {group.items.map((item) => {
                          const checked = selectedIds.has(item.id);
                          return (
                            <div
                              key={item.id}
                              data-testid={`leftover-row-${item.id}`}
                              className="px-3.5 py-2.5 flex items-start justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                            >
                              <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  data-testid={`leftover-checkbox-${item.id}`}
                                  checked={checked}
                                  onChange={() => toggleLeftoverId(item.id)}
                                  className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 shrink-0"
                                />
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                                      {getLeftoverKindLabel(item.kind)}
                                    </span>
                                    {item.confidence === 'medium' && (
                                      <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/60 px-1.5 py-0.5 rounded">
                                        中置信度 · 请核对
                                      </span>
                                    )}
                                    {item.requiresAdmin && (
                                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                        · 需管理员权限
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                                    {item.path}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {item.reason}
                                  </div>
                                </div>
                              </label>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums min-w-[60px] text-right">
                                  {item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : '—'}
                                </span>
                                {isFilesystemLeftover(item.kind) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenPath(item.path, item.path)}
                                    title="在文件管理器中定位"
                                    className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
            </div>

            {/* Footer Action Bar */}
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">清理方式：</span>
                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setPermanentDelete(false)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      !permanentDelete
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    移入回收站（推荐）
                  </button>
                  <button
                    type="button"
                    onClick={() => setPermanentDelete(true)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      permanentDelete
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    永久删除
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void returnToList(true)}
                  disabled={isCleaning}
                  className="h-8 px-3 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-40"
                >
                  返回应用列表
                </button>

                {leftovers.length > 0 && (
                  <button
                    type="button"
                    data-testid="execute-leftover-clean-btn"
                    disabled={isCleaning || selectedSummary.count === 0}
                    onClick={() => void handleExecuteClean()}
                    className={`inline-flex items-center gap-1.5 h-8 px-4 text-xs font-medium rounded-md text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      reviewMode === 'force' || permanentDelete
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isCleaning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {reviewMode === 'force' ? '执行强制卸载' : '清理选中残留'}（
                      {selectedSummary.count} 项
                      {selectedSummary.totalBytes > 0
                        ? ` · ${formatBytes(selectedSummary.totalBytes)}`
                        : ''}
                      ）
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
