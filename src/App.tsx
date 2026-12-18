/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnalyzerToolbar, TargetOption } from './components/AnalyzerToolbar';
import { DiskOverviewView, OverviewDiskItem } from './components/DiskOverviewView';
import { TreemapCanvasView } from './components/TreemapCanvasView';
import { InspectorSidebar } from './components/InspectorSidebar';
import { LargestFilesView } from './components/LargestFilesView';
import { ScanProgressBar } from './components/ScanProgressBar';
import { AboutUpdateModal } from './components/AboutUpdateModal';
import { NodeContextMenu } from './components/NodeContextMenu';
import { DRIVE_PRESETS } from './data/presetDrives';
import {
  ColorMode,
  DiskNode,
  ScanProgressPayload,
  ViewMode,
  VolumeInfo,
} from './types/disk';
import { filterDiskTree, formatBytes } from './utils/filterParser';
import { findNodeByPath, removeNodeByPath } from './utils/treemapEngine';
import {
  buildProgressivePreviewSnapshot,
  MAX_VIEWPORT_DEPTH,
  mergeSubtreeByPath,
  needsDeeperSubtree,
} from './utils/scanProgress';
import {
  isWebCompatibilityMode,
  safeLocalStorage,
  shouldFallbackFromBrowserPickerError,
} from './utils/safeStorage';
import { checkGitHubLatestRelease, ReleaseCheckResult } from './utils/updater';
import {
  cancelNativeScan,
  getNativeSubtree,
  isTauriDesktop,
  listSystemVolumes,
  moveItemToNativeTrash,
  openNativeItem,
  pickNativeDirectory,
  revealInNativeFolder,
  scanBrowserDirectoryHandle,
  scanBrowserFileList,
  scanNativeDirectory,
} from './services/scannerAdapter';

const STORAGE_KEY_DARK = 'tinydisk.isDark';
const STORAGE_KEY_SKIP_CACHES = 'tinydisk.skipDevCaches';
const STORAGE_KEY_COLOR_MODE = 'tinydisk.colorMode';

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

  const [isScanning, setIsScanning] = useState(false);
  const [skipDevCaches, setSkipDevCaches] = useState<boolean>(() => {
    const saved = safeLocalStorage.getItem(STORAGE_KEY_SKIP_CACHES);
    return saved === null ? true : saved === 'true';
  });
  const [scanProgress, setScanProgress] = useState<ScanProgressPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [viewPath, setViewPath] = useState<string>('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [maxDepth, setMaxDepth] = useState<number>(MAX_VIEWPORT_DEPTH);
  const [colorMode, setColorMode] = useState<ColorMode>(() => {
    const saved = safeLocalStorage.getItem(STORAGE_KEY_COLOR_MODE);
    return saved === 'classic' ? 'classic' : 'category';
  });
  const [viewMode, setViewMode] = useState<ViewMode>('treemap');
  const [showInspector, setShowInspector] = useState<boolean>(true);
  const [isDark, setIsDark] = useState<boolean>(
    () => safeLocalStorage.getItem(STORAGE_KEY_DARK) === 'true'
  );
  const [scannedPresetIds, setScannedPresetIds] = useState<Record<string, boolean>>({});
  const [previewScanTree, setPreviewScanTree] = useState<DiskNode | null>(null);

  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateResult, setUpdateResult] = useState<ReleaseCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: DiskNode;
    allowLocate?: boolean;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const userDrilledDuringScanRef = useRef<boolean>(false);
  const activeScanTokenRef = useRef<number>(0);
  const previewTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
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
          subtitle: vol.mountPoint,
          totalBytes: vol.totalBytes,
          freeBytes: vol.freeBytes,
          usedBytes: used,
          isScanned: Boolean(scannedTreeMap[vol.mountPoint]),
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
      setViewPath(fullRoot.path);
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
    [macosRoot, skipDevCaches, stopPreviewTimer, windowsRoot]
  );

  const runNativeScan = useCallback(
    async (pathToScan: string, skipCachesOverride?: boolean) => {
      const effectiveSkip = skipCachesOverride ?? skipDevCaches;
      const token = ++activeScanTokenRef.current;
      userDrilledDuringScanRef.current = false;

      const matchingVolume = volumes.find((v) => v.mountPoint === pathToScan);
      const volumeUsedBytes = matchingVolume
        ? Math.max(0, matchingVolume.totalBytes - matchingVolume.freeBytes)
        : 0;

      setErrorBanner(null);
      setIsScanning(true);
      setTargetValue(pathToScan);
      setViewPath(pathToScan);
      setSelectedNodeId(null);
      setScanProgress({
        filesScanned: 0,
        bytesScanned: 0,
        currentPath: pathToScan,
        skippedDirs: 0,
        estimatedTotalBytes: volumeUsedBytes,
      });

      try {
        const tree = await scanNativeDirectory(
          pathToScan,
          (p) => {
            if (activeScanTokenRef.current === token) {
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
              setViewPath(partialTree.path);
            }
          },
          effectiveSkip
        );

        if (activeScanTokenRef.current !== token) return;
        setScannedTreeMap((prev) => ({ ...prev, [pathToScan]: tree }));
        if (!userDrilledDuringScanRef.current) {
          setViewPath(tree.path);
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
    [skipDevCaches, volumes]
  );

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
    return filterDiskTree(activeDriveRoot, filterQuery) ?? activeDriveRoot;
  }, [activeDriveRoot, filterQuery]);

  const viewRoot: DiskNode | null = useMemo(() => {
    if (!filteredDriveRoot) return null;
    const matched = findNodeByPath(filteredDriveRoot, viewPath);
    if (matched && matched.isDir) return matched;
    return filteredDriveRoot;
  }, [filteredDriveRoot, viewPath]);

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
          setViewPath(scannedTreeMap[val].path);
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
        setViewPath(nextTree.path);
        setSelectedNodeId(null);
      }
    },
    [
      handleNavigateOverview,
      isNative,
      isScanning,
      macosRoot,
      runBrowserPresetScan,
      runNativeScan,
      scannedPresetIds,
      scannedTreeMap,
      windowsRoot,
    ]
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
        setIsScanning(true);
        const tree = await scanBrowserDirectoryHandle(handle, (p) => setScanProgress(p));
        const key = `local:${tree.name}`;
        setScannedTreeMap((prev) => ({ ...prev, [key]: tree }));
        setCustomTargets((prev) =>
          prev.some((p) => p.value === key)
            ? prev
            : [...prev, { value: key, label: `本地目录: ${tree.name}` }]
        );
        setTargetValue(key);
        setViewPath(tree.path);
        setSelectedNodeId(null);
        setIsScanning(false);
        setScanProgress(null);
        return;
      } catch (err) {
        setIsScanning(false);
        setScanProgress(null);
        if (!shouldFallbackFromBrowserPickerError(err)) {
          return;
        }
        // Silently fall through to hidden <input type="file" webkitdirectory> on iframe/SecurityError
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
      setViewPath(tree.path);
      setSelectedNodeId(null);
    } finally {
      setIsScanning(false);
      e.target.value = '';
    }
  };

  const handleDrillDown = useCallback(
    (node: DiskNode) => {
      if (!node.isDir) return;
      if (isScanning) {
        userDrilledDuringScanRef.current = node.path !== activeDriveRoot?.path;
        setViewPath(node.path);
        setSelectedNodeId(node.id);
        if (viewMode !== 'treemap') setViewMode('treemap');
        return;
      }

      setViewPath(node.path);
      setSelectedNodeId(node.id);
      if (viewMode !== 'treemap') setViewMode('treemap');

      // In Tauri desktop, whenever drilling into a folder whose subtree needs more layers
      // to render a fresh 5-level relative perspective, fetch the next 6 levels from the cached Rust Arena (<1ms)
      // and splice them directly into the drive tree so all breadcrumbs remain intact.
      if (
        isNative &&
        activeDriveRoot &&
        targetValue &&
        targetValue !== 'overview' &&
        !targetValue.startsWith('preset:') &&
        needsDeeperSubtree(node, maxDepth)
      ) {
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
      }
    },
    [activeDriveRoot, isNative, isScanning, maxDepth, targetValue, viewMode]
  );

  const handleNavigateUp = () => {
    if (!targetValue || targetValue === 'overview') return;
    if (breadcrumbs.length <= 1) {
      handleNavigateOverview();
      return;
    }
    const parent = breadcrumbs[breadcrumbs.length - 2];
    if (isScanning) {
      userDrilledDuringScanRef.current = parent.path !== activeDriveRoot?.path;
    }
    setViewPath(parent.path);
    setSelectedNodeId(parent.id);
  };

  const handleLocateInTreemap = (fileNode: DiskNode) => {
    if (!filteredDriveRoot) return;
    const sepIdx = Math.max(fileNode.path.lastIndexOf('/'), fileNode.path.lastIndexOf('\\'));
    const parentPath = sepIdx > 0 ? fileNode.path.slice(0, sepIdx) : filteredDriveRoot.path;
    const parentDir = findNodeByPath(filteredDriveRoot, parentPath) ?? filteredDriveRoot;
    setViewPath(parentDir.path);
    setSelectedNodeId(fileNode.id);
    setViewMode('treemap');
  };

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

  const handleRevealInFolder = useCallback(
    async (node: DiskNode) => {
      if (!isNative) {
        showToast(
          `当前为 Web 预览模式，安装 TinyDisk 桌面版后可在资源管理器中定位「${node.name}」`
        );
        return;
      }
      try {
        await revealInNativeFolder(node.path);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [isNative, showToast]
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

  const handleMoveToTrash = async (node: DiskNode) => {
    setErrorBanner(null);
    try {
      if (isNative) {
        await moveItemToNativeTrash(node.path);
      }

      if (targetValue === 'preset:macos') {
        setMacosRoot((prev) => removeNodeByPath(prev, node.path));
      } else if (targetValue === 'preset:windows') {
        setWindowsRoot((prev) => removeNodeByPath(prev, node.path));
      } else {
        setScannedTreeMap((prev) => {
          const cur = prev[targetValue];
          if (!cur) return prev;
          return { ...prev, [targetValue]: removeNodeByPath(cur, node.path) };
        });
      }
      setSelectedNodeId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const isOverview = !targetValue || targetValue === 'overview';

  return (
    <div className="h-screen w-screen flex flex-col bg-[#EEF1F6] dark:bg-[#111319] text-slate-800 dark:text-slate-100 overflow-hidden">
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
        filterQuery={filterQuery}
        maxDepth={maxDepth}
        colorMode={colorMode}
        viewMode={viewMode}
        showInspector={showInspector}
        isDark={isDark}
        hasUpdateAvailable={updateResult?.status === 'update-available'}
        volumes={volumes}
        onSelectTarget={handleSelectTarget}
        onNavigateOverview={handleNavigateOverview}
        onPickFolder={handlePickFolder}
        onRescan={() => {
          if (!targetValue || targetValue === 'overview') return;
          if (isNative) {
            void runNativeScan(targetValue);
          } else if (targetValue === 'preset:macos' || targetValue === 'preset:windows') {
            runBrowserPresetScan(targetValue);
          }
        }}
        onToggleSkipDevCaches={handleToggleSkipDevCaches}
        onNavigateBreadcrumb={handleDrillDown}
        onNavigateUp={handleNavigateUp}
        onChangeFilter={setFilterQuery}
        onChangeDepth={(d) => setMaxDepth(Math.min(MAX_VIEWPORT_DEPTH, Math.max(1, d)))}
        onChangeColorMode={setColorMode}
        onChangeViewMode={setViewMode}
        onToggleInspector={() => setShowInspector((s) => !s)}
        onToggleTheme={() => setIsDark((d) => !d)}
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
              maxDepth={maxDepth}
              colorMode={colorMode}
              onSelectNode={(node) => setSelectedNodeId(node.id)}
              onDrillDown={handleDrillDown}
              onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, false)}
              onResetFilter={() => setFilterQuery('')}
            />
            {showInspector && activeInspectedNode && (
              <InspectorSidebar
                activeNode={activeInspectedNode}
                viewRoot={viewRoot}
                isNativeTauri={isNative}
                onDrillDown={handleDrillDown}
                onSelectNode={(node) => setSelectedNodeId(node.id)}
                onOpenItem={handleOpenItem}
                onRevealInFolder={handleRevealInFolder}
                onMoveToTrash={handleMoveToTrash}
                onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, false)}
              />
            )}
          </>
        ) : (
          <LargestFilesView
            viewRoot={viewRoot}
            isNativeTauri={isNative}
            onLocateInTreemap={handleLocateInTreemap}
            onOpenItem={handleOpenItem}
            onRevealInFolder={handleRevealInFolder}
            onMoveToTrash={handleMoveToTrash}
            onContextMenuNode={(e, node) => handleOpenContextMenu(e, node, true)}
          />
        )}
      </main>

      {/* Minimal Native Desktop Bottom Status Bar */}
      <footer className="h-7 px-3.5 border-t border-slate-200/90 dark:border-[#242936] bg-white dark:bg-[#171A22] flex items-center justify-between gap-4 text-[11px] text-slate-500 dark:text-slate-400 shrink-0 select-none">
        <div className="font-mono truncate">
          {isOverview
            ? `全部磁盘 · 共 ${overviewDisks.length} 个分区`
            : viewRoot
              ? `${viewRoot.path}${filterQuery.trim() ? ` · 过滤: ${filterQuery.trim()}` : ''}`
              : `正在检索 ${targetValue}…`}
        </div>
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
          <div className="shrink-0">单击选中磁盘 · 双击进入磁盘</div>
        )}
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
            !contextMenu.node.id.startsWith('agg-')
          }
          onClose={() => setContextMenu(null)}
          onDrillDown={handleDrillDown}
          onOpenItem={(node) => void handleOpenItem(node)}
          onRevealInFolder={(node) => void handleRevealInFolder(node)}
          onLocateInTreemap={
            contextMenu.allowLocate ? handleLocateInTreemap : undefined
          }
          onCopyPath={(node) => void handleCopyPath(node)}
          onMoveToTrash={(node) => void handleMoveToTrash(node)}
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
