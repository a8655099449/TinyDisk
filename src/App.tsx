/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CheckCircle2, FolderUp, Info, Sparkles, X } from 'lucide-react';
import { AnalyzerToolbar, TargetOption } from './components/AnalyzerToolbar';
import { DiskOverviewView, OverviewDiskItem } from './components/DiskOverviewView';
import { TreemapCanvasView } from './components/TreemapCanvasView';
import { InspectorSidebar } from './components/InspectorSidebar';
import { LargestFilesView } from './components/LargestFilesView';
import { ScanProgressBar } from './components/ScanProgressBar';
import { AboutUpdateModal } from './components/AboutUpdateModal';
import { AppUninstallerModal } from './components/AppUninstallerModal';
import { DevCacheModal } from './components/DevCacheModal';
import { NodeContextMenu } from './components/NodeContextMenu';
import { ShortcutsModal } from './components/ShortcutsModal';
import { DRIVE_PRESETS } from './data/presetDrives';
import {
  ColorMode,
  DevCacheItem,
  DiskNode,
  DuplicateGroup,
  EmptyDirItem,
  ExtensionSummaryItem,
  FileCategory,
  FreedSessionEntry,
  ScanProgressPayload,
  ScanSnapshot,
  ViewMode,
  VolumeInfo,
} from './types/disk';
import {
  filterDiskTree,
  formatBytes,
  serializeFilterRules,
  toggleFilterToken,
} from './utils/filterParser';
import { findNodeByPath, removeNodeByPath } from './utils/treemapEngine';
import {
  buildProgressivePreviewSnapshot,
  MAX_VIEWPORT_DEPTH,
  mergeSubtreeByPath,
  needsDeeperSubtree,
  upsertChildNodeByParentPath,
} from './utils/scanProgress';
import {
  buildCleanupItemsCsv,
  buildDiskSummaryMarkdown,
  buildExtensionSummaryCsv,
  buildLargestFilesCsv,
  downloadTextReport,
} from './utils/reportExporter';
import {
  isWebCompatibilityMode,
  safeLocalStorage,
  shouldFallbackFromBrowserPickerError,
} from './utils/safeStorage';
import { checkGitHubLatestRelease, ReleaseCheckResult } from './utils/updater';
import {
  canGoBack as hasNavBack,
  canGoForward as hasNavForward,
  createNavHistory,
  NavHistoryState,
  pushNavHistory,
  stepNavBack,
  stepNavForward,
} from './utils/navHistory';
import {
  DEFAULT_SKIP_CACHE_NAMES,
  isProtectedSystemPathClient,
  normalizeSkipNamesList,
} from './utils/devCacheHelpers';
import {
  extractEmptyDirsFromTree,
  extractSpaceCleanupItemsFromTree,
  findDuplicateGroupsInTree,
  getCategoryFilterToken,
} from './utils/spaceInsights';
import {
  createDemoBaselineSnapshot,
  createScanSnapshot,
  diffScanSnapshots,
} from './utils/snapshotDiff';
import {
  archiveAndCleanNativePath,
  cancelNativeDuplicateScan,
  cancelNativeScan,
  findNativeDuplicateFiles,
  getNativeExtensionSummary,
  getNativeLargestFiles,
  getNativeSubtree,
  isTauriDesktop,
  listNativeEmptyDirs,
  listSystemVolumes,
  listenNativeFileDrop,
  moveItemsToNativeTrash,
  moveItemToNativeTrash,
  openFullDiskAccessSettings,
  openNativeItem,
  permanentlyDeleteNativeItems,
  pickNativeDirectory,
  queryNativeArenaFiles,
  rescanNativeSubtree,
  revealInNativeFolder,
  scanBrowserDirectoryHandle,
  scanBrowserFileList,
  scanNativeDevCaches,
  scanNativeDirectory,
} from './services/scannerAdapter';

const STORAGE_KEY_DARK = 'tinydisk.isDark';
const STORAGE_KEY_SKIP_CACHES = 'tinydisk.skipDevCaches';
const STORAGE_KEY_COLOR_MODE = 'tinydisk.colorMode';
const STORAGE_KEY_CUSTOM_SKIPS = 'tinydisk.customSkipNames';
const STORAGE_KEY_INSPECTOR_WIDTH = 'tinydisk.inspectorWidth';
const STORAGE_KEY_SNAPSHOTS = 'tinydisk.snapshots';

const DEFAULT_INSPECTOR_WIDTH = 320;
const MIN_INSPECTOR_WIDTH = 260;
const MAX_INSPECTOR_WIDTH = 480;

function loadInitialSkipNames(): string[] {
  const saved = safeLocalStorage.getItem(STORAGE_KEY_CUSTOM_SKIPS);
  if (!saved) return [...DEFAULT_SKIP_CACHE_NAMES];
  try {
    const parsed = JSON.parse(saved);
    if (Array.isArray(parsed)) {
      const normalized = normalizeSkipNamesList(parsed.map(String));
      if (normalized.length > 0) return normalized;
    }
  } catch {
    // Ignore malformed saved JSON
  }
  return [...DEFAULT_SKIP_CACHE_NAMES];
}

function loadInitialInspectorWidth(): number {
  const saved = safeLocalStorage.getItem(STORAGE_KEY_INSPECTOR_WIDTH);
  if (!saved) return DEFAULT_INSPECTOR_WIDTH;
  const parsed = Number.parseInt(saved, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_INSPECTOR_WIDTH;
  return Math.min(MAX_INSPECTOR_WIDTH, Math.max(MIN_INSPECTOR_WIDTH, parsed));
}

function loadSavedSnapshots(): Record<string, ScanSnapshot> {
  const saved = safeLocalStorage.getItem(STORAGE_KEY_SNAPSHOTS);
  if (!saved) return {};
  try {
    const parsed = JSON.parse(saved);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ScanSnapshot>;
    }
  } catch {
    // Ignore malformed saved JSON
  }
  return {};
}

function collectNodesByPathSet(root: DiskNode, pathSet: Set<string>): DiskNode[] {
  if (pathSet.size === 0) return [];
  const found: DiskNode[] = [];
  const walk = (node: DiskNode) => {
    if (pathSet.has(node.path)) {
      found.push(node);
    }
    if (node.children) {
      for (const child of node.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

export default function App() {
  const isNative = useMemo(() => isTauriDesktop(), []);

  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [isLoadingVolumes, setIsLoadingVolumes] = useState<boolean>(isNative);
  const [targetValue, setTargetValue] = useState<string>('overview');
  const [selectedOverviewDiskId, setSelectedOverviewDiskId] = useState<string | null>(null);
  const [customTargets, setCustomTargets] = useState<TargetOption[]>([]);

  const [macosRoot, setMacosRoot] = useState<DiskNode>(DRIVE_PRESETS.macos.root);
  const [windowsRoot, setWindowsRoot] = useState<DiskNode>(DRIVE_PRESETS.windows.root);
  const [scannedTreeMap, setScannedTreeMap] = useState<Record<string, DiskNode>>({});
  const [permissionDeniedByTarget, setPermissionDeniedByTarget] = useState<
    Record<string, number>
  >({});

  const [isScanning, setIsScanning] = useState(false);
  const [skipDevCaches, setSkipDevCaches] = useState<boolean>(() => {
    const saved = safeLocalStorage.getItem(STORAGE_KEY_SKIP_CACHES);
    return saved === null ? true : saved === 'true';
  });
  const [customSkipNames, setCustomSkipNames] = useState<string[]>(loadInitialSkipNames);
  const [scanProgress, setScanProgress] = useState<ScanProgressPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [viewPath, setViewPath] = useState<string>('');
  const [navHistory, setNavHistory] = useState<NavHistoryState>(() => createNavHistory());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [locatedNodeId, setLocatedNodeId] = useState<string | null>(null);
  const [treemapSelectedPaths, setTreemapSelectedPaths] = useState<Set<string>>(
    () => new Set()
  );

  const [filterQuery, setFilterQuery] = useState<string>('');
  const deferredFilterQuery = useDeferredValue(filterQuery);
  const [maxDepth, setMaxDepth] = useState<number>(MAX_VIEWPORT_DEPTH);
  const [colorMode, setColorMode] = useState<ColorMode>(() => {
    const saved = safeLocalStorage.getItem(STORAGE_KEY_COLOR_MODE);
    return saved === 'classic' ? 'classic' : 'category';
  });
  const [viewMode, setViewMode] = useState<ViewMode>('treemap');
  const [showInspector, setShowInspector] = useState<boolean>(true);
  const [inspectorWidth, setInspectorWidth] = useState<number>(loadInitialInspectorWidth);
  const [isResizingInspector, setIsResizingInspector] = useState<boolean>(false);
  const [isDark, setIsDark] = useState<boolean>(
    () => safeLocalStorage.getItem(STORAGE_KEY_DARK) === 'true'
  );
  const [scannedPresetIds, setScannedPresetIds] = useState<Record<string, boolean>>({});
  const [previewScanTree, setPreviewScanTree] = useState<DiskNode | null>(null);
  const [nativeListFiles, setNativeListFiles] = useState<DiskNode[] | null>(null);
  const [nativeExtensionSummary, setNativeExtensionSummary] = useState<
    ExtensionSummaryItem[] | null
  >(null);

  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateResult, setUpdateResult] = useState<ReleaseCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // Unified Space Cleanup Center state (Caches & Space Blackholes + Duplicates + Empty Dirs)
  const [showDevCacheModal, setShowDevCacheModal] = useState<boolean>(false);
  const [showUninstallerModal, setShowUninstallerModal] = useState<boolean>(false);
  const [isLoadingDevCaches, setIsLoadingDevCaches] = useState<boolean>(false);
  const [isLoadingDuplicates, setIsLoadingDuplicates] = useState<boolean>(false);
  const [devCacheItems, setDevCacheItems] = useState<DevCacheItem[]>([]);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [emptyDirs, setEmptyDirs] = useState<EmptyDirItem[]>([]);

  // Snapshot Diff ("是谁吃满了我的盘？")
  const [snapshotDiffActive, setSnapshotDiffActive] = useState<boolean>(false);
  const [savedSnapshotsByRoot, setSavedSnapshotsByRoot] =
    useState<Record<string, ScanSnapshot>>(loadSavedSnapshots);

  // Session Freed Space Tracker
  const [freedSessionEntries, setFreedSessionEntries] = useState<FreedSessionEntry[]>([]);
  const [showFreedPopover, setShowFreedPopover] = useState<boolean>(false);

  // Drag & Drop overlay state
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: DiskNode;
    allowLocate?: boolean;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const userDrilledDuringScanRef = useRef<boolean>(false);
  const activeScanTokenRef = useRef<number>(0);
  const previewTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const locateTimerRef = useRef<number | null>(null);
  const dragDepthRef = useRef<number>(0);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  const recordFreedEntries = useCallback(
    (
      entries: Array<{
        name: string;
        path: string;
        bytes: number;
        action: FreedSessionEntry['action'];
      }>
    ) => {
      if (entries.length === 0) return;
      const now = Date.now();
      setFreedSessionEntries((prev) => [
        ...entries.map((entry, idx) => ({
          id: `freed-${now}-${idx}-${entry.path}`,
          name: entry.name,
          path: entry.path,
          bytes: Math.max(0, entry.bytes),
          action: entry.action,
          timestamp: now,
        })),
        ...prev,
      ]);
    },
    []
  );

  const totalFreedSessionBytes = useMemo(
    () => freedSessionEntries.reduce((acc, item) => acc + item.bytes, 0),
    [freedSessionEntries]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (locateTimerRef.current !== null) window.clearTimeout(locateTimerRef.current);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    safeLocalStorage.setItem(STORAGE_KEY_DARK, String(isDark));
  }, [isDark]);

  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEY_SKIP_CACHES, String(skipDevCaches));
  }, [skipDevCaches]);

  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEY_COLOR_MODE, colorMode);
  }, [colorMode]);

  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEY_CUSTOM_SKIPS, JSON.stringify(customSkipNames));
  }, [customSkipNames]);

  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEY_INSPECTOR_WIDTH, String(inspectorWidth));
  }, [inspectorWidth]);

  useEffect(() => {
    // Cap persisted snapshots to 4 most recent roots to keep localStorage lightweight
    const entries = Object.entries(savedSnapshotsByRoot)
      .sort((a, b) => b[1].capturedAt - a[1].capturedAt)
      .slice(0, 4);
    safeLocalStorage.setItem(
      STORAGE_KEY_SNAPSHOTS,
      JSON.stringify(Object.fromEntries(entries))
    );
  }, [savedSnapshotsByRoot]);

  // Clear Treemap multi-select whenever navigating to a different folder or drive
  useEffect(() => {
    setTreemapSelectedPaths(new Set());
    setHoveredNodeId(null);
  }, [viewPath, targetValue]);

  const handleCheckUpdates = useCallback(async (force = false) => {
    setIsCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await checkGitHubLatestRelease({ force });
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCheckingUpdate(false);
    }
  }, []);

  // Quiet startup background update probe (never blocks UI or surfaces network errors)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkGitHubLatestRelease()
        .then((res) => setUpdateResult(res))
        .catch(() => {
          // Ignore silent probe errors when offline or rate-limited
        });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  // Discover real machine disks when running inside Tauri v2 desktop window
  useEffect(() => {
    if (!isNative) return;
    setIsLoadingVolumes(true);
    listSystemVolumes()
      .then((vols) => {
        setVolumes(vols);
        if (vols.length > 0) {
          setSelectedOverviewDiskId((prev) => prev ?? vols[0].mountPoint);
        }
      })
      .catch((err) => {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setIsLoadingVolumes(false);
      });
  }, [isNative]);

  const overviewDisks: OverviewDiskItem[] = useMemo(() => {
    if (isNative) {
      const realDisks: OverviewDiskItem[] = volumes.map((vol) => {
        const used = Math.max(0, vol.totalBytes - vol.freeBytes);
        return {
          id: vol.mountPoint,
          name: vol.name,
          mountPoint: vol.mountPoint,
          subtitle: vol.excludeFromTotal
            ? `${vol.mountPoint} · 与系统卷共享空间`
            : vol.mountPoint,
          totalBytes: vol.totalBytes,
          freeBytes: vol.freeBytes,
          usedBytes: used,
          isScanned: Boolean(scannedTreeMap[vol.mountPoint]),
          excludeFromTotal: Boolean(vol.excludeFromTotal),
        };
      });

      const customFolders: OverviewDiskItem[] = customTargets.map((ct) => {
        const cached = scannedTreeMap[ct.value];
        const size = cached?.size ?? 0;
        return {
          id: ct.value,
          name: cached?.name ?? ct.label,
          mountPoint: ct.value,
          subtitle: '自定义扫描目录',
          totalBytes: size,
          freeBytes: 0,
          usedBytes: size,
          isScanned: Boolean(cached),
          excludeFromTotal: true,
        };
      });

      return [...realDisks, ...customFolders];
    }

    const presetDisks: OverviewDiskItem[] = [
      {
        id: 'preset:windows',
        name: DRIVE_PRESETS.windows.label,
        mountPoint: 'C:\\',
        subtitle: DRIVE_PRESETS.windows.osName,
        totalBytes: DRIVE_PRESETS.windows.totalCapacityBytes,
        freeBytes: DRIVE_PRESETS.windows.freeBytes,
        usedBytes: Math.max(
          0,
          DRIVE_PRESETS.windows.totalCapacityBytes - DRIVE_PRESETS.windows.freeBytes
        ),
        isScanned: true,
      },
      {
        id: 'preset:macos',
        name: 'Macintosh HD (/)',
        mountPoint: '/',
        subtitle: DRIVE_PRESETS.macos.osName,
        totalBytes: DRIVE_PRESETS.macos.totalCapacityBytes,
        freeBytes: DRIVE_PRESETS.macos.freeBytes,
        usedBytes: Math.max(
          0,
          DRIVE_PRESETS.macos.totalCapacityBytes - DRIVE_PRESETS.macos.freeBytes
        ),
        isScanned: true,
      },
    ];

    const browserFolders: OverviewDiskItem[] = customTargets.map((ct) => {
      const tree = scannedTreeMap[ct.value];
      const size = tree?.size ?? 0;
      return {
        id: ct.value,
        name: tree?.name ?? ct.label,
        mountPoint: tree?.path ?? ct.label,
        subtitle: '本地导入文件夹',
        totalBytes: size,
        freeBytes: 0,
        usedBytes: size,
        isScanned: true,
        excludeFromTotal: true,
      };
    });

    return [...presetDisks, ...browserFolders];
  }, [isNative, volumes, customTargets, scannedTreeMap]);

  const stopPreviewTimer = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopPreviewTimer();
  }, [stopPreviewTimer]);

  const navigateToPath = useCallback((nextPath: string, resetHistory = false) => {
    setViewPath(nextPath);
    setNavHistory((prev) =>
      resetHistory ? createNavHistory(nextPath) : pushNavHistory(prev, nextPath)
    );
  }, []);

  const runBrowserPresetScan = useCallback(
    (presetKey: 'preset:macos' | 'preset:windows') => {
      stopPreviewTimer();
      const token = ++activeScanTokenRef.current;
      userDrilledDuringScanRef.current = false;

      const fullRoot = presetKey === 'preset:macos' ? macosRoot : windowsRoot;
      const estimatedTotal = fullRoot.size;

      setErrorBanner(null);
      setIsScanning(true);
      setTargetValue(presetKey);
      navigateToPath(fullRoot.path, true);
      setSelectedNodeId(null);
      setPreviewScanTree(null);
      setScanProgress({
        filesScanned: 0,
        bytesScanned: 0,
        currentPath: fullRoot.path,
        skippedDirs: skipDevCaches ? 3 : 0,
        estimatedTotalBytes: estimatedTotal,
        progressPercent: 4,
      });

      const steps = [0.12, 0.24, 0.37, 0.5, 0.64, 0.78, 0.9, 1];
      let stepIdx = 0;

      const tick = () => {
        if (activeScanTokenRef.current !== token) return;
        const fraction = steps[stepIdx];
        const snap = buildProgressivePreviewSnapshot(fullRoot, fraction);
        const isLast = stepIdx === steps.length - 1;

        setPreviewScanTree(isLast ? null : snap.tree);
        setScanProgress({
          filesScanned: snap.filesScanned,
          bytesScanned: snap.bytesScanned,
          currentPath: snap.lastPath,
          skippedDirs: skipDevCaches ? Math.round(14 * fraction) : 0,
          estimatedTotalBytes: estimatedTotal,
          progressPercent: isLast ? 100 : Math.round(fraction * 96),
        });

        if (isLast) {
          setScannedPresetIds((prev) => ({ ...prev, [presetKey]: true }));
          previewTimerRef.current = window.setTimeout(() => {
            if (activeScanTokenRef.current !== token) return;
            setIsScanning(false);
            setScanProgress(null);
            setPreviewScanTree(null);
          }, 180);
          return;
        }

        stepIdx += 1;
        previewTimerRef.current = window.setTimeout(tick, 110);
      };

      previewTimerRef.current = window.setTimeout(tick, 80);
    },
    [macosRoot, navigateToPath, skipDevCaches, stopPreviewTimer, windowsRoot]
  );

  const runNativeScan = useCallback(
    async (
      pathToScan: string,
      skipCachesOverride?: boolean,
      skipNamesOverride?: string[]
    ) => {
      const effectiveSkip = skipCachesOverride ?? skipDevCaches;
      const effectiveSkipNames = skipNamesOverride ?? customSkipNames;
      const token = ++activeScanTokenRef.current;
      userDrilledDuringScanRef.current = false;

      const matchingVolume = volumes.find((v) => v.mountPoint === pathToScan);
      const volumeUsedBytes = matchingVolume
        ? Math.max(0, matchingVolume.totalBytes - matchingVolume.freeBytes)
        : 0;

      setErrorBanner(null);
      setIsScanning(true);
      setTargetValue(pathToScan);
      navigateToPath(pathToScan, true);
      setSelectedNodeId(null);
      setNativeListFiles(null);
      setPermissionDeniedByTarget((prev) => ({ ...prev, [pathToScan]: 0 }));
      setScanProgress({
        filesScanned: 0,
        bytesScanned: 0,
        currentPath: pathToScan,
        skippedDirs: 0,
        permissionDeniedDirs: 0,
        estimatedTotalBytes: volumeUsedBytes,
      });

      let lastDeniedCount = 0;

      try {
        const tree = await scanNativeDirectory(
          pathToScan,
          (p) => {
            if (activeScanTokenRef.current === token) {
              lastDeniedCount = p.permissionDeniedDirs ?? lastDeniedCount;
              setScanProgress({
                ...p,
                estimatedTotalBytes: p.estimatedTotalBytes || volumeUsedBytes,
              });
            }
          },
          (partialTree) => {
            if (activeScanTokenRef.current !== token) return;
            setScannedTreeMap((prev) => ({ ...prev, [pathToScan]: partialTree }));
            if (!userDrilledDuringScanRef.current) {
              navigateToPath(partialTree.path, true);
            }
          },
          effectiveSkip,
          effectiveSkipNames
        );

        if (activeScanTokenRef.current !== token) return;
        setScannedTreeMap((prev) => ({ ...prev, [pathToScan]: tree }));
        setSavedSnapshotsByRoot((prev) => {
          if (prev[tree.path]) return prev;
          return {
            ...prev,
            [tree.path]: createScanSnapshot(tree, '首次扫描基准'),
          };
        });
        setPermissionDeniedByTarget((prev) => ({
          ...prev,
          [pathToScan]: lastDeniedCount,
        }));
        if (!userDrilledDuringScanRef.current) {
          navigateToPath(tree.path, true);
        }
      } catch (err) {
        if (activeScanTokenRef.current !== token) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('SCAN_CANCELLED')) {
          setErrorBanner(msg);
        }
      } finally {
        if (activeScanTokenRef.current === token) {
          setIsScanning(false);
          setScanProgress(null);
        }
      }
    },
    [customSkipNames, navigateToPath, skipDevCaches, volumes]
  );

  // Listen to native Tauri Drag & Drop events for instant folder scanning
  useEffect(() => {
    if (!isNative) return;
    let unlisten: (() => void) | undefined;
    void listenNativeFileDrop((paths) => {
      const firstPath = paths[0];
      if (!firstPath) return;
      const knownVolume = volumes.some((v) => v.mountPoint === firstPath);
      if (!knownVolume) {
        setCustomTargets((prev) =>
          prev.some((p) => p.value === firstPath)
            ? prev
            : [...prev, { value: firstPath, label: firstPath }]
        );
      }
      showToast(`已拖入目录，正在极速扫描：${firstPath}`);
      void runNativeScan(firstPath);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [isNative, runNativeScan, showToast, volumes]);

  const handleCancelScan = useCallback(() => {
    activeScanTokenRef.current += 1;
    stopPreviewTimer();
    setIsScanning(false);
    setScanProgress(null);
    setPreviewScanTree(null);
    if (isNative) {
      void cancelNativeScan();
    }
  }, [isNative, stopPreviewTimer]);

  const handleToggleSkipDevCaches = useCallback(() => {
    const next = !skipDevCaches;
    setSkipDevCaches(next);
    if (
      isNative &&
      targetValue &&
      targetValue !== 'overview' &&
      !targetValue.startsWith('preset:')
    ) {
      void runNativeScan(targetValue, next);
    }
  }, [isNative, runNativeScan, skipDevCaches, targetValue]);

  const activeDriveRoot: DiskNode | null = useMemo(() => {
    if (!targetValue || targetValue === 'overview') return null;
    if (targetValue === 'preset:macos') {
      return isScanning && previewScanTree ? previewScanTree : macosRoot;
    }
    if (targetValue === 'preset:windows') {
      return isScanning && previewScanTree ? previewScanTree : windowsRoot;
    }
    return scannedTreeMap[targetValue] ?? null;
  }, [targetValue, isScanning, previewScanTree, macosRoot, windowsRoot, scannedTreeMap]);

  const filteredDriveRoot: DiskNode | null = useMemo(() => {
    if (!activeDriveRoot) return null;
    return filterDiskTree(activeDriveRoot, deferredFilterQuery) ?? activeDriveRoot;
  }, [activeDriveRoot, deferredFilterQuery]);

  const viewRoot: DiskNode | null = useMemo(() => {
    if (!filteredDriveRoot) return null;
    const matched = findNodeByPath(filteredDriveRoot, viewPath);
    if (matched && matched.isDir) return matched;
    return filteredDriveRoot;
  }, [filteredDriveRoot, viewPath]);

  const treemapSelectedNodes: DiskNode[] = useMemo(() => {
    if (!viewRoot || treemapSelectedPaths.size === 0) return [];
    return collectNodesByPathSet(viewRoot, treemapSelectedPaths);
  }, [viewRoot, treemapSelectedPaths]);

  const filterMatchStats = useMemo(() => {
    if (!deferredFilterQuery.trim() || !viewRoot) return null;
    return {
      fileCount: viewRoot.fileCount,
      totalBytes: viewRoot.size,
    };
  }, [deferredFilterQuery, viewRoot]);

  // Snapshot Diff calculation ("是谁吃满了我的盘？")
  // Real physical drives / local folders only compare against real saved baselines (never fabricated growth).
  const snapshotDiff = useMemo(() => {
    if (!activeDriveRoot || isScanning) return null;
    const savedBaseline = savedSnapshotsByRoot[activeDriveRoot.path];
    if (savedBaseline) {
      return diffScanSnapshots(activeDriveRoot, savedBaseline);
    }
    if (targetValue.startsWith('preset:')) {
      return diffScanSnapshots(
        activeDriveRoot,
        createDemoBaselineSnapshot(activeDriveRoot)
      );
    }
    return null;
  }, [activeDriveRoot, isScanning, savedSnapshotsByRoot, targetValue]);

  const activeDeltaByPath = useMemo(() => {
    if (!snapshotDiffActive || !snapshotDiff) return null;
    return snapshotDiff.deltaByPath;
  }, [snapshotDiff, snapshotDiffActive]);

  const handleSaveSnapshotNow = useCallback(() => {
    if (!activeDriveRoot) return;
    const snap = createScanSnapshot(activeDriveRoot, '手动基准快照');
    setSavedSnapshotsByRoot((prev) => ({
      ...prev,
      [activeDriveRoot.path]: snap,
    }));
    showToast(`已将当前「${activeDriveRoot.name}」保存为新基准快照`);
  }, [activeDriveRoot, showToast]);

  // In Tauri desktop mode, query full-depth Rust Arena for LargestFilesView (and exact extension summary)
  useEffect(() => {
    if (
      !isNative ||
      viewMode !== 'list' ||
      isScanning ||
      !activeDriveRoot ||
      !viewRoot ||
      !targetValue ||
      targetValue === 'overview' ||
      targetValue.startsWith('preset:')
    ) {
      setNativeListFiles(null);
      setNativeExtensionSummary(null);
      return;
    }

    let cancelled = false;
    const trimmedFilter = deferredFilterQuery.trim();
    const filesRequest = trimmedFilter
      ? queryNativeArenaFiles(
          activeDriveRoot.path,
          viewRoot.path,
          serializeFilterRules(trimmedFilter),
          500
        )
      : getNativeLargestFiles(activeDriveRoot.path, viewRoot.path, 500);

    const extRequest = trimmedFilter
      ? Promise.resolve(null)
      : getNativeExtensionSummary(activeDriveRoot.path, viewRoot.path, 120);

    void Promise.allSettled([filesRequest, extRequest]).then(([filesRes, extRes]) => {
      if (cancelled) return;
      setNativeListFiles(filesRes.status === 'fulfilled' ? filesRes.value : null);
      setNativeExtensionSummary(extRes.status === 'fulfilled' ? extRes.value : null);
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeDriveRoot,
    deferredFilterQuery,
    isNative,
    isScanning,
    targetValue,
    viewMode,
    viewRoot,
  ]);

  const breadcrumbs: DiskNode[] = useMemo(() => {
    if (!filteredDriveRoot || !viewRoot) return [];
    const chain: DiskNode[] = [filteredDriveRoot];
    if (viewRoot.path === filteredDriveRoot.path) return chain;

    let cursor: DiskNode = filteredDriveRoot;
    const target = viewRoot.path;

    const isAncestorOrEqual = (ancestorPath: string, childPath: string) => {
      if (childPath === ancestorPath) return true;
      const trimmed = ancestorPath.replace(/[/\\]+$/, '');
      if (!trimmed) {
        return childPath.startsWith('/');
      }
      return (
        childPath.startsWith(trimmed + '/') || childPath.startsWith(trimmed + '\\')
      );
    };

    while (cursor.path !== target && cursor.children) {
      const next = cursor.children.find(
        (c) => c.isDir && isAncestorOrEqual(c.path, target)
      );
      if (!next) break;
      chain.push(next);
      cursor = next;
    }
    return chain;
  }, [filteredDriveRoot, viewRoot]);

  const activeInspectedNode: DiskNode | null = useMemo(() => {
    if (!viewRoot) return null;
    if (!selectedNodeId) return viewRoot;
    function findById(node: DiskNode): DiskNode | null {
      if (node.id === selectedNodeId) return node;
      for (const c of node.children ?? []) {
        const hit = findById(c);
        if (hit) return hit;
      }
      return null;
    }
    return findById(viewRoot) ?? viewRoot;
  }, [selectedNodeId, viewRoot]);

  const targetOptions: TargetOption[] = useMemo(() => {
    if (isNative) {
      return customTargets;
    }
    return [
      { value: 'preset:windows', label: 'Windows (C:) (Win11 示例)' },
      { value: 'preset:macos', label: 'Macintosh HD (macOS 示例)' },
      ...customTargets,
    ];
  }, [isNative, customTargets]);

  const handleNavigateOverview = useCallback(() => {
    setErrorBanner(null);
    setTargetValue('overview');
    setSelectedNodeId(null);
    setSnapshotDiffActive(false);
    setNavHistory(createNavHistory());
  }, []);

  const handleSelectTarget = useCallback(
    (val: string) => {
      if (!val || val === 'overview') {
        handleNavigateOverview();
        return;
      }
      setErrorBanner(null);
      setSelectedOverviewDiskId(val);

      if (isNative) {
        if (scannedTreeMap[val] && !isScanning) {
          setTargetValue(val);
          navigateToPath(scannedTreeMap[val].path, true);
          setSelectedNodeId(null);
        } else {
          void runNativeScan(val);
        }
        return;
      }

      if ((val === 'preset:macos' || val === 'preset:windows') && !scannedPresetIds[val]) {
        runBrowserPresetScan(val);
        return;
      }

      setTargetValue(val);
      const nextTree =
        val === 'preset:macos'
          ? macosRoot
          : val === 'preset:windows'
            ? windowsRoot
            : scannedTreeMap[val];
      if (nextTree) {
        navigateToPath(nextTree.path, true);
        setSelectedNodeId(null);
      }
    },
    [
      handleNavigateOverview,
      isNative,
      isScanning,
      macosRoot,
      navigateToPath,
      runBrowserPresetScan,
      runNativeScan,
      scannedPresetIds,
      scannedTreeMap,
      windowsRoot,
    ]
  );

  const importBrowserDirectoryHandle = useCallback(
    async (handle: FileSystemDirectoryHandle) => {
      setErrorBanner(null);
      setIsScanning(true);
      try {
        const tree = await scanBrowserDirectoryHandle(handle, (p) => setScanProgress(p));
        const key = `local:${tree.name}`;
        setScannedTreeMap((prev) => ({ ...prev, [key]: tree }));
        setCustomTargets((prev) =>
          prev.some((p) => p.value === key)
            ? prev
            : [...prev, { value: key, label: `本地目录: ${tree.name}` }]
        );
        setTargetValue(key);
        navigateToPath(tree.path, true);
        setSelectedNodeId(null);
        showToast(`已扫描本地目录：${tree.name}（${formatBytes(tree.size)}）`);
      } finally {
        setIsScanning(false);
        setScanProgress(null);
      }
    },
    [navigateToPath, showToast]
  );

  const handlePickFolder = async () => {
    setErrorBanner(null);

    if (isNative) {
      try {
        const picked = await pickNativeDirectory();
        if (!picked) return;
        const knownVolume = volumes.some((v) => v.mountPoint === picked);
        if (!knownVolume) {
          setCustomTargets((prev) =>
            prev.some((p) => p.value === picked)
              ? prev
              : [...prev, { value: picked, label: picked }]
          );
        }
        await runNativeScan(picked);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    if (!isWebCompatibilityMode() && typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker();
        await importBrowserDirectoryHandle(handle);
        return;
      } catch (err) {
        setIsScanning(false);
        setScanProgress(null);
        if (!shouldFallbackFromBrowserPickerError(err)) {
          return;
        }
      }
    }

    folderInputRef.current?.click();
  };

  const handleBrowserFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsScanning(true);
    try {
      const tree = scanBrowserFileList(files);
      const key = `local:${tree.name}`;
      setScannedTreeMap((prev) => ({ ...prev, [key]: tree }));
      setCustomTargets((prev) =>
        prev.some((p) => p.value === key)
          ? prev
          : [...prev, { value: key, label: `本地目录: ${tree.name}` }]
      );
      setTargetValue(key);
      navigateToPath(tree.path, true);
      setSelectedNodeId(null);
    } finally {
      setIsScanning(false);
      e.target.value = '';
    }
  };

  // Browser Drag & Drop handlers
  const handleWindowDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleWindowDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWindowDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (isNative) return; // Native Tauri handles drops via listenNativeFileDrop

    const items = Array.from(e.dataTransfer.items ?? []);
    for (const item of items) {
      const withHandle = item as DataTransferItem & {
        getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
      };
      if (typeof withHandle.getAsFileSystemHandle === 'function') {
        try {
          const handle = await withHandle.getAsFileSystemHandle();
          if (handle && handle.kind === 'directory') {
            await importBrowserDirectoryHandle(handle as FileSystemDirectoryHandle);
            return;
          }
        } catch {
          // Fall through to helpful notice
        }
      }
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const tree = scanBrowserFileList(e.dataTransfer.files);
      const key = `local:${tree.name}`;
      setScannedTreeMap((prev) => ({ ...prev, [key]: tree }));
      setCustomTargets((prev) =>
        prev.some((p) => p.value === key)
          ? prev
          : [...prev, { value: key, label: `本地目录: ${tree.name}` }]
      );
      setTargetValue(key);
      navigateToPath(tree.path, true);
      setSelectedNodeId(null);
      showToast(`已导入拖放文件（${formatBytes(tree.size)}）`);
    } else {
      showToast('请拖入文件夹，或点击左上角「扫描文件夹」选择目录');
    }
  };

  const ensureDeeperSubtreeLoaded = useCallback(
    (node: DiskNode) => {
      if (
        !isNative ||
        isScanning ||
        !activeDriveRoot ||
        !targetValue ||
        targetValue === 'overview' ||
        targetValue.startsWith('preset:') ||
        !needsDeeperSubtree(node, maxDepth)
      ) {
        return;
      }

      const currentTarget = targetValue;
      const rootPath = activeDriveRoot.path;
      const desiredDepth = Math.max(maxDepth + 1, 6);

      void getNativeSubtree(rootPath, node.path, desiredDepth)
        .then((freshSubtree) => {
          if (freshSubtree) {
            setScannedTreeMap((prev) => {
              const existing = prev[currentTarget];
              if (!existing) return prev;
              return {
                ...prev,
                [currentTarget]: mergeSubtreeByPath(existing, node.path, freshSubtree),
              };
            });
          }
        })
        .catch((err) => {
          setErrorBanner(err instanceof Error ? err.message : String(err));
        });
    },
    [activeDriveRoot, isNative, isScanning, maxDepth, targetValue]
  );

  const handleDrillDown = useCallback(
    (node: DiskNode) => {
      if (!node.isDir) return;
      if (isScanning) {
        userDrilledDuringScanRef.current = node.path !== activeDriveRoot?.path;
      }
      navigateToPath(node.path, false);
      setSelectedNodeId(node.id);
      if (viewMode !== 'treemap') setViewMode('treemap');
      ensureDeeperSubtreeLoaded(node);
    },
    [activeDriveRoot?.path, ensureDeeperSubtreeLoaded, isScanning, navigateToPath, viewMode]
  );

  const handleNavigatePathDirect = useCallback(
    (path: string) => {
      const source = filteredDriveRoot ?? activeDriveRoot;
      if (!source) return;
      const matched = findNodeByPath(source, path);
      if (matched && matched.isDir) {
        handleDrillDown(matched);
      } else if (matched) {
        const sepIdx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        const parentPath = sepIdx > 0 ? path.slice(0, sepIdx) : source.path;
        navigateToPath(parentPath, false);
        setSelectedNodeId(matched.id);
        setViewMode('treemap');
      }
    },
    [activeDriveRoot, filteredDriveRoot, handleDrillDown, navigateToPath]
  );

  const handleNavigateBack = useCallback(() => {
    const { next, path } = stepNavBack(navHistory);
    if (!path) return;
    setNavHistory(next);
    setViewPath(path);
    setSelectedNodeId(null);
    if (filteredDriveRoot) {
      const targetNode = findNodeByPath(filteredDriveRoot, path);
      if (targetNode) ensureDeeperSubtreeLoaded(targetNode);
    }
  }, [ensureDeeperSubtreeLoaded, filteredDriveRoot, navHistory]);

  const handleNavigateForward = useCallback(() => {
    const { next, path } = stepNavForward(navHistory);
    if (!path) return;
    setNavHistory(next);
    setViewPath(path);
    setSelectedNodeId(null);
    if (filteredDriveRoot) {
      const targetNode = findNodeByPath(filteredDriveRoot, path);
      if (targetNode) ensureDeeperSubtreeLoaded(targetNode);
    }
  }, [ensureDeeperSubtreeLoaded, filteredDriveRoot, navHistory]);

  const handleNavigateUp = useCallback(() => {
    if (!targetValue || targetValue === 'overview') return;
    if (breadcrumbs.length <= 1) {
      handleNavigateOverview();
      return;
    }
    const parent = breadcrumbs[breadcrumbs.length - 2];
    if (isScanning) {
      userDrilledDuringScanRef.current = parent.path !== activeDriveRoot?.path;
    }
    navigateToPath(parent.path, false);
    setSelectedNodeId(parent.id);
  }, [
    activeDriveRoot?.path,
    breadcrumbs,
    handleNavigateOverview,
    isScanning,
    navigateToPath,
    targetValue,
  ]);

  const triggerLocatePulse = useCallback((nodeId: string) => {
    setLocatedNodeId(nodeId);
    if (locateTimerRef.current !== null) {
      window.clearTimeout(locateTimerRef.current);
    }
    locateTimerRef.current = window.setTimeout(() => {
      setLocatedNodeId(null);
      locateTimerRef.current = null;
    }, 1700);
  }, []);

  const handleLocateInTreemap = useCallback(
    (fileNode: DiskNode) => {
      if (!filteredDriveRoot) return;
      const sepIdx = Math.max(fileNode.path.lastIndexOf('/'), fileNode.path.lastIndexOf('\\'));
      const parentPath = sepIdx > 0 ? fileNode.path.slice(0, sepIdx) : filteredDriveRoot.path;
      const parentDir = findNodeByPath(filteredDriveRoot, parentPath) ?? filteredDriveRoot;
      navigateToPath(parentDir.path, false);
      setSelectedNodeId(fileNode.id);
      setViewMode('treemap');
      triggerLocatePulse(fileNode.id);
    },
    [filteredDriveRoot, navigateToPath, triggerLocatePulse]
  );

  const handleToggleTreemapMultiSelect = useCallback((node: DiskNode) => {
    if (node.id.startsWith('agg-') || isProtectedSystemPathClient(node.path)) return;
    setTreemapSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(node.path)) {
        next.delete(node.path);
      } else {
        next.add(node.path);
      }
      return next;
    });
  }, []);

  const handleFilterCategory = useCallback((category: FileCategory) => {
    const token = getCategoryFilterToken(category);
    if (!token) return;
    setFilterQuery((prev) => toggleFilterToken(prev, token));
  }, []);

  const handleFilterExtension = useCallback((ext: string) => {
    const cleaned = ext.replace(/^\.+/, '').trim().toLowerCase();
    if (!cleaned) return;
    setFilterQuery(`*.${cleaned}`);
  }, []);

  const handleOpenContextMenu = useCallback(
    (e: React.MouseEvent, node: DiskNode, allowLocate = false) => {
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        node,
        allowLocate,
      });
    },
    []
  );

  const handleOpenItem = useCallback(
    async (node: DiskNode) => {
      if (!isNative) {
        showToast(
          `当前为 Web 预览模式，安装 TinyDisk 桌面版后可直接打开「${node.name}」`
        );
        return;
      }
      try {
        await openNativeItem(node.path);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, showToast]
  );

  const handleRevealPath = useCallback(
    async (path: string, displayName: string) => {
      if (!isNative) {
        showToast(
          `当前为 Web 预览模式，安装 TinyDisk 桌面版后可在资源管理器中定位「${displayName}」`
        );
        return;
      }
      try {
        await revealInNativeFolder(path);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, showToast]
  );

  const handleRevealInFolder = useCallback(
    (node: DiskNode) => {
      void handleRevealPath(node.path, node.name);
    },
    [handleRevealPath]
  );

  const handleCopyPath = useCallback(
    async (node: DiskNode) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(node.path);
          showToast(`已复制路径：${node.path}`);
          return;
        }
      } catch {
        // Fallback below if clipboard API is restricted
      }
      showToast(`路径：${node.path}`);
    },
    [showToast]
  );

  const prunePathsFromClientState = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      const removeAll = (tree: DiskNode) =>
        paths.reduce((acc, p) => removeNodeByPath(acc, p), tree);

      if (targetValue === 'preset:macos') {
        setMacosRoot(removeAll);
      } else if (targetValue === 'preset:windows') {
        setWindowsRoot(removeAll);
      } else if (targetValue && targetValue !== 'overview') {
        setScannedTreeMap((prev) => {
          const cur = prev[targetValue];
          if (!cur) return prev;
          return { ...prev, [targetValue]: removeAll(cur) };
        });
      }

      const pathSet = new Set(paths);
      setNativeListFiles((prev) =>
        prev ? prev.filter((f) => !pathSet.has(f.path)) : prev
      );
      setDevCacheItems((prev) => prev.filter((c) => !pathSet.has(c.path)));
      setEmptyDirs((prev) => prev.filter((d) => !pathSet.has(d.path)));
      setDuplicateGroups((prev) =>
        prev
          .map((group) => {
            const remaining = group.files.filter((f) => !pathSet.has(f.path));
            return {
              ...group,
              files: remaining,
              reclaimableBytes: Math.max(0, remaining.length - 1) * group.fileSize,
            };
          })
          .filter((group) => group.files.length >= 2)
      );
      setTreemapSelectedPaths((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const p of paths) next.delete(p);
        return next;
      });
    },
    [targetValue]
  );

  const insertArchivedNodeIntoClientState = useCallback(
    (parentPath: string, archiveNode: DiskNode) => {
      const upsert = (tree: DiskNode) =>
        upsertChildNodeByParentPath(tree, parentPath, archiveNode);

      if (targetValue === 'preset:macos') {
        setMacosRoot(upsert);
      } else if (targetValue === 'preset:windows') {
        setWindowsRoot(upsert);
      } else if (targetValue && targetValue !== 'overview') {
        setScannedTreeMap((prev) => {
          const cur = prev[targetValue];
          if (!cur) return prev;
          return { ...prev, [targetValue]: upsert(cur) };
        });
      }
    },
    [targetValue]
  );

  const handleMoveToTrash = useCallback(
    async (node: DiskNode) => {
      if (isProtectedSystemPathClient(node.path)) {
        setErrorBanner(`安全保护：禁止直接删除系统关键路径 (${node.path})`);
        return;
      }
      setErrorBanner(null);
      try {
        if (isNative) {
          await moveItemToNativeTrash(node.path);
        }
        prunePathsFromClientState([node.path]);
        setSelectedNodeId(null);
        recordFreedEntries([
          { name: node.name, path: node.path, bytes: node.size, action: isNative ? 'trash' : 'preview' },
        ]);
        showToast(
          `${isNative ? '已移入回收站' : '已模拟移除'}：${node.name}（释放 ${formatBytes(node.size)}）`
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, prunePathsFromClientState, recordFreedEntries, showToast]
  );

  const handleBatchMoveToTrash = useCallback(
    async (nodes: DiskNode[]) => {
      const safeNodes = nodes.filter((n) => !isProtectedSystemPathClient(n.path));
      if (safeNodes.length === 0) return;
      setErrorBanner(null);
      try {
        const targetPaths = safeNodes.map((n) => n.path);
        const deletedPaths = isNative
          ? await moveItemsToNativeTrash(targetPaths)
          : targetPaths;
        prunePathsFromClientState(deletedPaths);
        const deletedSet = new Set(deletedPaths);
        const deletedNodes = safeNodes.filter((n) => deletedSet.has(n.path));
        const freedBytes = deletedNodes.reduce((acc, n) => acc + n.size, 0);
        recordFreedEntries(
          deletedNodes.map((n) => ({
            name: n.name,
            path: n.path,
            bytes: n.size,
            action: isNative ? ('trash' as const) : ('preview' as const),
          }))
        );
        showToast(
          `${isNative ? '已批量移入回收站' : '已批量模拟移除'} ${deletedPaths.length} 项（释放 ${formatBytes(freedBytes)}）`
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, prunePathsFromClientState, recordFreedEntries, showToast]
  );

  const handleBatchPermanentDelete = useCallback(
    async (nodes: DiskNode[]) => {
      const safeNodes = nodes.filter((n) => !isProtectedSystemPathClient(n.path));
      if (safeNodes.length === 0) return;
      setErrorBanner(null);
      try {
        const targetPaths = safeNodes.map((n) => n.path);
        const deletedPaths = isNative
          ? await permanentlyDeleteNativeItems(targetPaths)
          : targetPaths;
        prunePathsFromClientState(deletedPaths);
        const deletedSet = new Set(deletedPaths);
        const deletedNodes = safeNodes.filter((n) => deletedSet.has(n.path));
        const freedBytes = deletedNodes.reduce((acc, n) => acc + n.size, 0);
        recordFreedEntries(
          deletedNodes.map((n) => ({
            name: n.name,
            path: n.path,
            bytes: n.size,
            action: 'permanent' as const,
          }))
        );
        showToast(
          `${isNative ? '已永久彻底删除' : '已模拟彻底删除'} ${deletedPaths.length} 项（释放 ${formatBytes(freedBytes)}）`
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, prunePathsFromClientState, recordFreedEntries, showToast]
  );

  const handlePermanentDeleteSingle = useCallback(
    async (node: DiskNode) => {
      await handleBatchPermanentDelete([node]);
      setSelectedNodeId(null);
    },
    [handleBatchPermanentDelete]
  );

  const handleArchiveAndClean = useCallback(
    async (node: DiskNode) => {
      if (isProtectedSystemPathClient(node.path)) {
        setErrorBanner(`安全保护：禁止压缩归档系统关键路径 (${node.path})`);
        return;
      }
      setErrorBanner(null);
      const sepIdx = Math.max(node.path.lastIndexOf('/'), node.path.lastIndexOf('\\'));
      const parentPath =
        sepIdx > 0 ? node.path.slice(0, sepIdx) : (activeDriveRoot?.path ?? '/');

      try {
        if (isNative) {
          showToast(`正在压缩归档「${node.name}」为 .tar.gz…`);
          const res = await archiveAndCleanNativePath(node.path);
          prunePathsFromClientState([node.path]);
          if (res.archiveNode) {
            insertArchivedNodeIntoClientState(parentPath, res.archiveNode);
          }
          setSelectedNodeId(res.archiveNode?.id ?? null);
          recordFreedEntries([
            {
              name: `${node.name} → .tar.gz`,
              path: res.archivePath,
              bytes: res.savedBytes,
              action: 'archive',
            },
          ]);
          showToast(
            `已归档至 ${res.archivePath}（原项已移入回收站，净省 ${formatBytes(res.savedBytes)}）`
          );
        } else {
          const estimatedSaved = Math.round(node.size * 0.62);
          const archiveBytes = Math.max(1024, node.size - estimatedSaved);
          const archiveNode: DiskNode = {
            id: `archive-${Date.now()}-${node.id}`,
            name: `${node.name}.tar.gz`,
            path: `${node.path}.tar.gz`,
            size: archiveBytes,
            isDir: false,
            category: 'archive',
            extension: 'gz',
            modifiedDaysAgo: 0,
            fileCount: 1,
          };
          prunePathsFromClientState([node.path]);
          insertArchivedNodeIntoClientState(parentPath, archiveNode);
          setSelectedNodeId(archiveNode.id);
          recordFreedEntries([
            {
              name: `${node.name} → .tar.gz`,
              path: archiveNode.path,
              bytes: estimatedSaved,
              action: 'archive',
            },
          ]);
          showToast(
            `已模拟归档「${archiveNode.name}」并释放原项（净省约 ${formatBytes(estimatedSaved)}）`
          );
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [
      activeDriveRoot?.path,
      insertArchivedNodeIntoClientState,
      isNative,
      prunePathsFromClientState,
      recordFreedEntries,
      showToast,
    ]
  );

  const handleRescanSubtree = useCallback(
    async (node: DiskNode) => {
      if (!node.isDir) return;
      if (!isNative || !activeDriveRoot || targetValue.startsWith('preset:')) {
        showToast(`已局部刷新目录「${node.name}」`);
        return;
      }
      try {
        showToast(`正在局部刷新「${node.name}」…`);
        const fresh = await rescanNativeSubtree(
          node.path,
          skipDevCaches,
          customSkipNames,
          activeDriveRoot.path
        );
        if (fresh) {
          setScannedTreeMap((prev) => {
            const cur = prev[targetValue];
            if (!cur) return prev;
            return {
              ...prev,
              [targetValue]: mergeSubtreeByPath(cur, node.path, fresh),
            };
          });
          showToast(`已刷新「${node.name}」（${formatBytes(fresh.size)}）`);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [
      activeDriveRoot,
      customSkipNames,
      isNative,
      showToast,
      skipDevCaches,
      targetValue,
    ]
  );

  const resolveCleanupSourceRoot = useCallback(() => {
    return (
      activeDriveRoot ??
      (selectedOverviewDiskId === 'preset:windows' ? windowsRoot : macosRoot)
    );
  }, [activeDriveRoot, macosRoot, selectedOverviewDiskId, windowsRoot]);

  const resolveNativeCleanupTargetPath = useCallback(() => {
    return targetValue && targetValue !== 'overview' && !targetValue.startsWith('preset:')
      ? targetValue
      : selectedOverviewDiskId || volumes[0]?.mountPoint || null;
  }, [selectedOverviewDiskId, targetValue, volumes]);

  const loadDevCaches = useCallback(async () => {
    setIsLoadingDevCaches(true);
    try {
      if (isNative) {
        const activeTargetPath = resolveNativeCleanupTargetPath();
        if (!activeTargetPath) {
          setDevCacheItems([]);
          setEmptyDirs([]);
          return;
        }
        const [cachesRes, emptyRes] = await Promise.allSettled([
          scanNativeDevCaches(activeTargetPath, customSkipNames),
          listNativeEmptyDirs(activeTargetPath, 200),
        ]);
        setDevCacheItems(cachesRes.status === 'fulfilled' ? cachesRes.value : []);
        setEmptyDirs(emptyRes.status === 'fulfilled' ? emptyRes.value : []);
      } else {
        const sourceRoot = resolveCleanupSourceRoot();
        setDevCacheItems(extractSpaceCleanupItemsFromTree(sourceRoot, customSkipNames));
        setEmptyDirs(extractEmptyDirsFromTree(sourceRoot));
        setDuplicateGroups(findDuplicateGroupsInTree(sourceRoot));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setDevCacheItems([]);
      setEmptyDirs([]);
    } finally {
      setIsLoadingDevCaches(false);
    }
  }, [
    customSkipNames,
    isNative,
    resolveCleanupSourceRoot,
    resolveNativeCleanupTargetPath,
  ]);

  const handleScanDuplicates = useCallback(async () => {
    setIsLoadingDuplicates(true);
    try {
      if (isNative) {
        const activeTargetPath = resolveNativeCleanupTargetPath();
        if (!activeTargetPath) {
          setDuplicateGroups([]);
          return;
        }
        const groups = await findNativeDuplicateFiles(activeTargetPath, 1_048_576, 150);
        setDuplicateGroups(groups);
      } else {
        const sourceRoot = resolveCleanupSourceRoot();
        setDuplicateGroups(findDuplicateGroupsInTree(sourceRoot));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('DUP_SCAN_CANCELLED')) {
        showToast('已取消重复文件扫描');
      } else {
        setErrorBanner(msg);
      }
    } finally {
      setIsLoadingDuplicates(false);
    }
  }, [isNative, resolveCleanupSourceRoot, resolveNativeCleanupTargetPath, showToast]);

  const handleCancelDuplicates = useCallback(() => {
    if (isNative) {
      void cancelNativeDuplicateScan();
    }
    setIsLoadingDuplicates(false);
    showToast('正在中止重复文件扫描…');
  }, [isNative, showToast]);

  const handleExportListReport = useCallback(
    (
      format: 'csv' | 'markdown',
      mode: 'files' | 'extensions',
      files: DiskNode[],
      extensions: ExtensionSummaryItem[]
    ) => {
      if (!viewRoot) return;
      const safeName =
        viewRoot.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 32) || 'disk';
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      if (format === 'csv') {
        const isExt = mode === 'extensions';
        const content = isExt
          ? buildExtensionSummaryCsv(extensions, viewRoot.path)
          : buildLargestFilesCsv(files, viewRoot.path, viewRoot.size);
        const filename = isExt
          ? `TinyDisk_扩展名统计_${safeName}_${stamp}.csv`
          : `TinyDisk_大文件明细_${safeName}_${stamp}.csv`;
        downloadTextReport(content, filename, 'text/csv;charset=utf-8');
        showToast(`已导出分析报表：${filename}`);
      } else {
        const content = buildDiskSummaryMarkdown(
          viewRoot.path,
          viewRoot.size,
          viewRoot.fileCount,
          files,
          extensions
        );
        const filename = `TinyDisk_空间分析报告_${safeName}_${stamp}.md`;
        downloadTextReport(content, filename, 'text/markdown;charset=utf-8');
        showToast(`已导出 Markdown 报告：${filename}`);
      }
    },
    [showToast, viewRoot]
  );

  const handleExportCleanupCsv = useCallback(() => {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const label = activeDriveRoot?.name || targetValue || '当前磁盘';
    const filename = `TinyDisk_空间体检清单_${stamp}.csv`;
    const content = buildCleanupItemsCsv(devCacheItems, label);
    downloadTextReport(content, filename, 'text/csv;charset=utf-8');
    showToast(`已导出空间体检清单：${filename}`);
  }, [activeDriveRoot?.name, devCacheItems, showToast, targetValue]);

  const handleOpenDevCacheModal = useCallback(() => {
    setShowDevCacheModal(true);
    void loadDevCaches();
  }, [loadDevCaches]);

  const handleCleanDevCaches = useCallback(
    async (paths: string[], estimatedBytes: number) => {
      const safePaths = paths.filter((p) => !isProtectedSystemPathClient(p));
      if (safePaths.length === 0) return;
      setErrorBanner(null);
      try {
        const deletedPaths = isNative
          ? await moveItemsToNativeTrash(safePaths)
          : safePaths;
        prunePathsFromClientState(deletedPaths);

        const itemLookup = new Map<string, { name: string; size: number }>();
        for (const item of devCacheItems) {
          itemLookup.set(item.path, { name: item.name, size: item.size });
        }
        for (const group of duplicateGroups) {
          for (const f of group.files) {
            itemLookup.set(f.path, { name: f.name, size: f.size });
          }
        }
        for (const dir of emptyDirs) {
          itemLookup.set(dir.path, { name: dir.name, size: 0 });
        }

        const freedEntries = deletedPaths.map((p) => {
          const hit = itemLookup.get(p);
          const fallbackName = p.split(/[/\\]/).filter(Boolean).pop() || p;
          return {
            name: hit?.name ?? fallbackName,
            path: p,
            bytes: hit?.size ?? 0,
            action: isNative ? ('trash' as const) : ('preview' as const),
          };
        });
        const actualFreed =
          freedEntries.reduce((acc, e) => acc + e.bytes, 0) || estimatedBytes;
        recordFreedEntries(freedEntries);
        showToast(
          `${isNative ? '已安全移入回收站' : '已模拟清理'} ${deletedPaths.length} 项（释放 ${formatBytes(actualFreed)}）`
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [
      devCacheItems,
      duplicateGroups,
      emptyDirs,
      isNative,
      prunePathsFromClientState,
      recordFreedEntries,
      showToast,
    ]
  );

  // Resizable InspectorSidebar pointer drag handler
  const handleStartResizeInspector = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = inspectorWidth;
      setIsResizingInspector(true);

      const onPointerMove = (ev: PointerEvent) => {
        const delta = startX - ev.clientX;
        const nextWidth = Math.min(
          MAX_INSPECTOR_WIDTH,
          Math.max(MIN_INSPECTOR_WIDTH, startWidth + delta)
        );
        setInspectorWidth(nextWidth);
      };

      const onPointerUp = () => {
        setIsResizingInspector(false);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    },
    [inspectorWidth]
  );

  // Mouse side buttons (Back = button 3, Forward = button 4)
  useEffect(() => {
    const onMouseUp = (e: MouseEvent) => {
      if (!targetValue || targetValue === 'overview') return;
      if (e.button === 3 && hasNavBack(navHistory)) {
        e.preventDefault();
        handleNavigateBack();
      } else if (e.button === 4 && hasNavForward(navHistory)) {
        e.preventDefault();
        handleNavigateForward();
      }
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [handleNavigateBack, handleNavigateForward, navHistory, targetValue]);

  // Desktop keyboard shortcuts (Ctrl/Cmd+F, Alt+Left/Right, Backspace, Enter, Escape, ?)
  useEffect(() => {
    const isOverviewNow = !targetValue || targetValue === 'overview';
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const isEditable =
        targetEl?.tagName === 'INPUT' ||
        targetEl?.tagName === 'TEXTAREA' ||
        targetEl?.tagName === 'SELECT' ||
        Boolean(targetEl?.isContentEditable);

      if (e.key === 'Escape') {
        if (showShortcutsModal) {
          setShowShortcutsModal(false);
          return;
        }
        if (showFreedPopover) {
          setShowFreedPopover(false);
          return;
        }
        if (showAboutModal || showDevCacheModal) return;
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (treemapSelectedPaths.size > 0) {
          setTreemapSelectedPaths(new Set());
          return;
        }
        if (filterQuery) {
          setFilterQuery('');
          return;
        }
        if (selectedNodeId) {
          setSelectedNodeId(null);
        }
        return;
      }

      if (showAboutModal || showDevCacheModal || showShortcutsModal) return;

      if (!isEditable && (e.key === '?' || (e.shiftKey && e.key === '/'))) {
        e.preventDefault();
        setShowShortcutsModal(true);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (!isOverviewNow && filterInputRef.current) {
          e.preventDefault();
          filterInputRef.current.focus();
          filterInputRef.current.select();
        }
        return;
      }

      if (e.altKey && e.key === 'ArrowLeft') {
        if (!isOverviewNow && hasNavBack(navHistory)) {
          e.preventDefault();
          handleNavigateBack();
        }
        return;
      }

      if (e.altKey && e.key === 'ArrowRight') {
        if (!isOverviewNow && hasNavForward(navHistory)) {
          e.preventDefault();
          handleNavigateForward();
        }
        return;
      }

      if (isEditable || isOverviewNow) return;

      if (e.key === 'Backspace') {
        e.preventDefault();
        handleNavigateUp();
        return;
      }

      if (
        e.key === 'Enter' &&
        activeInspectedNode &&
        activeInspectedNode.isDir &&
        activeInspectedNode.path !== viewRoot?.path
      ) {
        e.preventDefault();
        handleDrillDown(activeInspectedNode);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeInspectedNode,
    contextMenu,
    filterQuery,
    handleDrillDown,
    handleNavigateBack,
    handleNavigateForward,
    handleNavigateUp,
    navHistory,
    selectedNodeId,
    showAboutModal,
    showDevCacheModal,
    showFreedPopover,
    showShortcutsModal,
    targetValue,
    treemapSelectedPaths.size,
    viewRoot?.path,
  ]);

  const isOverview = !targetValue || targetValue === 'overview';
  const currentDeniedCount =
    !isOverview && targetValue ? permissionDeniedByTarget[targetValue] ?? 0 : 0;
  const activeDiskOverviewMeta = useMemo(
    () => overviewDisks.find((d) => d.id === targetValue) ?? null,
    [overviewDisks, targetValue]
  );
  const unaccountedSpaceInfo = useMemo(() => {
    if (
      isOverview ||
      isScanning ||
      !activeDriveRoot ||
      !viewRoot ||
      viewRoot.path !== activeDriveRoot.path ||
      filterQuery.trim().length > 0 ||
      !activeDiskOverviewMeta ||
      activeDiskOverviewMeta.excludeFromTotal
    ) {
      return null;
    }
    const gap = activeDiskOverviewMeta.usedBytes - activeDriveRoot.size;
    if (gap < 1024 ** 3 || gap / Math.max(1, activeDiskOverviewMeta.usedBytes) < 0.03) {
      return null;
    }
    return {
      gapBytes: gap,
      osUsedBytes: activeDiskOverviewMeta.usedBytes,
      scannedBytes: activeDriveRoot.size,
    };
  }, [
    activeDiskOverviewMeta,
    activeDriveRoot,
    filterQuery,
    isOverview,
    isScanning,
    viewRoot,
  ]);
  const devCacheTargetLabel = !isOverview
    ? activeDriveRoot?.name || targetValue
    : overviewDisks.find((d) => d.id === selectedOverviewDiskId)?.name ||
      overviewDisks[0]?.name ||
      '当前磁盘';

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={(e) => void handleWindowDrop(e)}
      className={`h-screen w-screen flex flex-col bg-[#EEF1F6] dark:bg-[#111319] text-slate-800 dark:text-slate-100 overflow-hidden ${
        isResizingInspector ? 'select-none cursor-col-resize' : ''
      }`}
    >
      <input
        ref={folderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        onChange={handleBrowserFileInput}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      <AnalyzerToolbar
        targetValue={targetValue}
        targetOptions={targetOptions}
        isNativeTauri={isNative}
        isScanning={isScanning}
        skipDevCaches={skipDevCaches}
        breadcrumbs={breadcrumbs}
        canGoBack={hasNavBack(navHistory)}
        canGoForward={hasNavForward(navHistory)}
        filterQuery={filterQuery}
        filterMatchStats={filterMatchStats}
        filterInputRef={filterInputRef}
        maxDepth={maxDepth}
        colorMode={colorMode}
        viewMode={viewMode}
        showInspector={showInspector}
        isDark={isDark}
        hasUpdateAvailable={updateResult?.status === 'update-available'}
        snapshotDiffActive={snapshotDiffActive}
        snapshotDiff={snapshotDiff}
        volumes={volumes}
        onSelectTarget={handleSelectTarget}
        onNavigateOverview={handleNavigateOverview}
        onPickFolder={handlePickFolder}
        onRescan={() => {
          if (!targetValue || targetValue === 'overview') return;
          if (isNative) {
            if (viewRoot && activeDriveRoot && viewRoot.path !== activeDriveRoot.path) {
              void handleRescanSubtree(viewRoot);
            } else {
              void runNativeScan(targetValue);
            }
          } else if (targetValue === 'preset:macos' || targetValue === 'preset:windows') {
            runBrowserPresetScan(targetValue);
          }
        }}
        onToggleSkipDevCaches={handleToggleSkipDevCaches}
        onOpenDevCacheModal={handleOpenDevCacheModal}
        onOpenUninstaller={() => setShowUninstallerModal(true)}
        onToggleSnapshotDiff={() => setSnapshotDiffActive((prev) => !prev)}
        onSaveSnapshotNow={handleSaveSnapshotNow}
        onNavigateBreadcrumb={handleDrillDown}
        onNavigatePathDirect={handleNavigatePathDirect}
        onNavigateUp={handleNavigateUp}
        onNavigateBack={handleNavigateBack}
        onNavigateForward={handleNavigateForward}
        onChangeFilter={setFilterQuery}
        onChangeDepth={(d) => setMaxDepth(Math.min(MAX_VIEWPORT_DEPTH, Math.max(1, d)))}
        onChangeColorMode={setColorMode}
        onChangeViewMode={setViewMode}
        onToggleInspector={() => setShowInspector((s) => !s)}
        onToggleTheme={() => setIsDark((d) => !d)}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        onOpenAbout={() => setShowAboutModal(true)}
      />

      {/* Non-Blocking Streaming Scan Progress Strip with Live Progress Bar */}
      {isScanning && viewRoot && (
        <ScanProgressBar
          progress={scanProgress}
          variant="banner"
          onCancel={handleCancelScan}
        />
      )}

      {errorBanner && (
        <div
          role="alert"
          className="px-4 py-1.5 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between shrink-0"
        >
          <span className="truncate">{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="ml-4 underline shrink-0 cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* Main Desktop Viewport */}
      <main className="relative flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {isOverview ? (
          <DiskOverviewView
            disks={overviewDisks}
            selectedDiskId={selectedOverviewDiskId}
            showInspector={showInspector}
            skipDevCaches={skipDevCaches}
            isLoadingVolumes={isLoadingVolumes}
            onSelectDisk={(diskId) => setSelectedOverviewDiskId(diskId)}
            onEnterDisk={handleSelectTarget}
            onPickFolder={handlePickFolder}
            onOpenUninstaller={() => setShowUninstallerModal(true)}
          />
        ) : !viewRoot ? (
          <ScanProgressBar
            progress={scanProgress}
            variant="card"
            onCancel={handleCancelScan}
          />
        ) : viewMode === 'treemap' ? (
          <>
            <TreemapCanvasView
              viewRoot={viewRoot}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              locatedNodeId={locatedNodeId}
              maxDepth={maxDepth}
              colorMode={colorMode}
              isNativeTauri={isNative}
              multiSelectedPaths={treemapSelectedPaths}
              multiSelectedNodes={treemapSelectedNodes}
              deltaByPath={activeDeltaByPath}
              onSelectNode={(node) => setSelectedNodeId(node.id)}
              onHoverNode={(node) => setHoveredNodeId(node?.id ?? null)}
              onDrillDown={handleDrillDown}
              onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, false)}
              onToggleMultiSelect={handleToggleTreemapMultiSelect}
              onClearMultiSelect={() => setTreemapSelectedPaths(new Set())}
              onBatchMoveToTrash={handleBatchMoveToTrash}
              onBatchPermanentDelete={handleBatchPermanentDelete}
              onResetFilter={() => setFilterQuery('')}
            />
            {showInspector && activeInspectedNode && (
              <>
                {/* Draggable Split Handle (Desktop) */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="拖动调整右侧详情面板宽度，双击恢复默认宽度"
                  title="拖动调整宽度 · 双击恢复默认 (320px)"
                  onPointerDown={handleStartResizeInspector}
                  onDoubleClick={() => setInspectorWidth(DEFAULT_INSPECTOR_WIDTH)}
                  className={`hidden lg:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors ${
                    isResizingInspector
                      ? 'bg-indigo-500/40'
                      : 'bg-transparent hover:bg-indigo-500/25'
                  }`}
                >
                  <span className="w-[2px] h-8 rounded-full bg-slate-300 dark:bg-slate-600/80" />
                </div>

                <InspectorSidebar
                  activeNode={activeInspectedNode}
                  viewRoot={viewRoot}
                  hoveredNodeId={hoveredNodeId}
                  filterQuery={filterQuery}
                  deltaByPath={activeDeltaByPath}
                  widthPx={inspectorWidth}
                  isNativeTauri={isNative}
                  onDrillDown={handleDrillDown}
                  onSelectNode={(node) => setSelectedNodeId(node.id)}
                  onHoverNode={(node) => setHoveredNodeId(node?.id ?? null)}
                  onOpenItem={handleOpenItem}
                  onRevealInFolder={handleRevealInFolder}
                  onMoveToTrash={handleMoveToTrash}
                  onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, false)}
                  onFilterCategory={handleFilterCategory}
                />
              </>
            )}
          </>
        ) : (
          <LargestFilesView
            viewRoot={viewRoot}
            externalFiles={nativeListFiles}
            nativeExtensionSummary={nativeExtensionSummary}
            isNativeTauri={isNative}
            onLocateInTreemap={handleLocateInTreemap}
            onOpenItem={handleOpenItem}
            onRevealInFolder={handleRevealInFolder}
            onMoveToTrash={handleMoveToTrash}
            onBatchMoveToTrash={handleBatchMoveToTrash}
            onBatchPermanentDelete={handleBatchPermanentDelete}
            onFilterExtension={handleFilterExtension}
            onExportReport={handleExportListReport}
            onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, true)}
          />
        )}

        {/* Drag & Drop Folder Overlay */}
        {isDragOver && (
          <div
            data-testid="drag-drop-overlay"
            className="absolute inset-0 z-40 bg-indigo-950/35 dark:bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none"
          >
            <div className="rounded-xl border-2 border-dashed border-indigo-400 bg-white/95 dark:bg-[#181C26]/95 px-8 py-6 shadow-2xl flex flex-col items-center gap-2 text-center">
              <div className="w-11 h-11 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <FolderUp className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                松开即可立即扫描此文件夹
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                支持从访达 / 资源管理器直接拖入任意目录
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Minimal Native Desktop Bottom Status Bar */}
      <footer className="relative h-7 px-3.5 border-t border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] flex items-center justify-between gap-4 text-[11px] text-slate-500 dark:text-slate-400 shrink-0 select-none">
        <div className="font-mono truncate flex items-center gap-2 min-w-0">
          <span className="truncate">
            {isOverview
              ? `全部磁盘 · 共 ${overviewDisks.length} 个分区`
              : viewRoot
                ? `${viewRoot.path}${filterQuery.trim() ? ` · 过滤: ${filterQuery.trim()}` : ''}`
                : `正在检索 ${targetValue}…`}
          </span>
          {unaccountedSpaceInfo && (
            <button
              type="button"
              data-testid="unaccounted-space-chip"
              onClick={() =>
                showToast(
                  `系统卷已用 ${formatBytes(unaccountedSpaceInfo.osUsedBytes)}，当前已统计 ${formatBytes(unaccountedSpaceInfo.scannedBytes)}；差额 ${formatBytes(unaccountedSpaceInfo.gapBytes)} 主要为跳过的开发缓存、APFS 快照或受保护系统目录`
                )
              }
              title={`系统卷已用 ${formatBytes(unaccountedSpaceInfo.osUsedBytes)}，当前树图已统计 ${formatBytes(unaccountedSpaceInfo.scannedBytes)}；差额主要来自已跳过的开发缓存、受保护系统目录、APFS 本地快照或休眠交换文件。`}
              className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200/80 dark:bg-[#232938] dark:hover:bg-[#2C3346] text-slate-600 dark:text-slate-300 text-[10px] font-sans cursor-pointer transition-colors"
            >
              <Info className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
              <span>未计入 ~{formatBytes(unaccountedSpaceInfo.gapBytes, 1)}</span>
            </button>
          )}
          {currentDeniedCount > 0 &&
            (isNative ? (
              <button
                type="button"
                data-testid="permission-denied-btn"
                onClick={() => {
                  void openFullDiskAccessSettings();
                  showToast('正在打开系统「完全磁盘访问权限」设置页…');
                }}
                title="点击打开系统隐私设置，授予 TinyDisk「完全磁盘访问权限」后可扫描全部受保护目录"
                className="shrink-0 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[10px] font-sans cursor-pointer transition-colors"
              >
                跳过 {currentDeniedCount.toLocaleString()} 个无权限目录 · 前往授权
              </button>
            ) : (
              <span
                title="部分受系统保护的目录因缺少权限被跳过"
                className="shrink-0 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-sans"
              >
                跳过 {currentDeniedCount.toLocaleString()} 个无权限目录
              </span>
            ))}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Persistent Session Freed Space Badge */}
          {freedSessionEntries.length > 0 && (
            <div className="relative">
              <button
                type="button"
                data-testid="session-freed-badge"
                onClick={() => setShowFreedPopover((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-mono font-semibold tabular-nums cursor-pointer transition-colors"
                title="点击查看本次会话清理明细"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                <span>本次已释放 +{formatBytes(totalFreedSessionBytes)}</span>
              </button>

              {showFreedPopover && (
                <div
                  data-testid="session-freed-popover"
                  className="absolute right-0 bottom-full mb-2 w-80 rounded-xl border border-slate-200 dark:border-[#2C3345] bg-white dark:bg-[#181C26] shadow-2xl z-50 overflow-hidden text-left"
                >
                  <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-[#242B3A] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-xs text-slate-800 dark:text-slate-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                      <span>
                        本次清理战果（{freedSessionEntries.length} 项）
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFreedPopover(false)}
                      aria-label="关闭清理战果"
                      className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#232938]">
                    {freedSessionEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {entry.name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500 truncate">
                            {entry.action === 'permanent'
                              ? '永久删除'
                              : entry.action === 'archive'
                                ? '归档瘦身'
                                : entry.action === 'preview'
                                  ? '预览清理'
                                  : '移入回收站'}{' '}
                            · {entry.path}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                          +{formatBytes(entry.bytes)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="px-3.5 py-2 border-t border-slate-100 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#141720] flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                      累计释放 {formatBytes(totalFreedSessionBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFreedSessionEntries([]);
                        setShowFreedPopover(false);
                      }}
                      className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline cursor-pointer"
                    >
                      清空记录
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isOverview && viewRoot ? (
            <div className="font-mono tabular-nums shrink-0 flex items-center gap-2.5">
              {viewMode === 'treemap' && (
                <span
                  data-testid="depth-window-indicator"
                  className="text-slate-600 dark:text-slate-300"
                >
                  第 {breadcrumbs.length} 层 · 透视 {breadcrumbs.length}~
                  {breadcrumbs.length + maxDepth - 1} 层
                </span>
              )}
              <span>
                {viewRoot.fileCount.toLocaleString()} 个文件 · {formatBytes(viewRoot.size)}
              </span>
            </div>
          ) : (
            <div className="shrink-0">单击选中磁盘 · 双击进入磁盘 · 支持拖入文件夹</div>
          )}
        </div>
      </footer>

      {contextMenu && (
        <NodeContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          node={contextMenu.node}
          isNativeTauri={isNative}
          canDrillDown={
            contextMenu.node.isDir &&
            contextMenu.node.path !== viewRoot?.path &&
            ((contextMenu.node.children?.length ?? 0) > 0 ||
              Boolean(contextMenu.node.hasMoreChildren) ||
              contextMenu.node.size > 0)
          }
          canDelete={
            contextMenu.node.path !== viewRoot?.path &&
            !contextMenu.node.id.startsWith('agg-') &&
            !isProtectedSystemPathClient(contextMenu.node.path)
          }
          onClose={() => setContextMenu(null)}
          onDrillDown={handleDrillDown}
          onOpenItem={(node) => void handleOpenItem(node)}
          onRevealInFolder={(node) => void handleRevealInFolder(node)}
          onLocateInTreemap={
            contextMenu.allowLocate ? handleLocateInTreemap : undefined
          }
          onRescanSubtree={
            contextMenu.node.isDir
              ? (node) => void handleRescanSubtree(node)
              : undefined
          }
          onArchiveAndClean={(node) => void handleArchiveAndClean(node)}
          onCopyPath={(node) => void handleCopyPath(node)}
          onMoveToTrash={(node) => void handleMoveToTrash(node)}
          onPermanentDelete={(node) => void handlePermanentDeleteSingle(node)}
        />
      )}

      {toastMessage && (
        <div
          role="status"
          data-testid="app-toast"
          className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 max-w-md px-3.5 py-2 rounded-lg border border-slate-700/60 bg-slate-900/95 dark:bg-slate-100/95 text-white dark:text-slate-900 text-xs font-medium shadow-lg truncate pointer-events-none"
        >
          {toastMessage}
        </div>
      )}

      <DevCacheModal
        isOpen={showDevCacheModal}
        isNativeTauri={isNative}
        isLoading={isLoadingDevCaches}
        isLoadingDuplicates={isLoadingDuplicates}
        targetLabel={devCacheTargetLabel}
        items={devCacheItems}
        duplicateGroups={duplicateGroups}
        emptyDirs={emptyDirs}
        customSkipNames={customSkipNames}
        onClose={() => setShowDevCacheModal(false)}
        onRefresh={() => void loadDevCaches()}
        onScanDuplicates={() => void handleScanDuplicates()}
        onCancelDuplicates={handleCancelDuplicates}
        onExportCleanupCsv={handleExportCleanupCsv}
        onRevealPath={(path, name) => void handleRevealPath(path, name)}
        onCleanPaths={handleCleanDevCaches}
        onUpdateSkipNames={(nextNames) => {
          setCustomSkipNames(nextNames);
          showToast(`已更新极速跳过规则（共 ${nextNames.length} 项）`);
        }}
      />

      <AppUninstallerModal
        isOpen={showUninstallerModal}
        isNativeTauri={isNative}
        onClose={() => setShowUninstallerModal(false)}
        onFreedSpace={recordFreedEntries}
        onShowToast={showToast}
      />

      <ShortcutsModal
        open={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
      />

      <AboutUpdateModal
        isOpen={showAboutModal}
        isChecking={isCheckingUpdate}
        result={updateResult}
        error={updateError}
        onClose={() => setShowAboutModal(false)}
        onCheckUpdate={() => void handleCheckUpdates(true)}
      />
    </div>
  );
}
