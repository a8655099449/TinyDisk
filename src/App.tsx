/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Square } from 'lucide-react';
import { AnalyzerToolbar, TargetOption } from './components/AnalyzerToolbar';
import { DiskOverviewView, OverviewDiskItem } from './components/DiskOverviewView';
import { TreemapCanvasView } from './components/TreemapCanvasView';
import { InspectorSidebar } from './components/InspectorSidebar';
import { LargestFilesView } from './components/LargestFilesView';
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
  cancelNativeScan,
  isTauriDesktop,
  listSystemVolumes,
  moveItemToNativeTrash,
  pickNativeDirectory,
  revealInNativeFolder,
  scanBrowserDirectoryHandle,
  scanBrowserFileList,
  scanNativeDirectory,
} from './services/scannerAdapter';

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
  const [skipDevCaches, setSkipDevCaches] = useState<boolean>(true);
  const [scanProgress, setScanProgress] = useState<ScanProgressPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [viewPath, setViewPath] = useState<string>('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [maxDepth, setMaxDepth] = useState<number>(5);
  const [colorMode, setColorMode] = useState<ColorMode>('category');
  const [viewMode, setViewMode] = useState<ViewMode>('treemap');
  const [showInspector, setShowInspector] = useState<boolean>(true);
  const [isDark, setIsDark] = useState<boolean>(false);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const userDrilledDuringScanRef = useRef<boolean>(false);
  const activeScanTokenRef = useRef<number>(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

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

  const runNativeScan = useCallback(
    async (pathToScan: string, skipCachesOverride?: boolean) => {
      const effectiveSkip = skipCachesOverride ?? skipDevCaches;
      const token = ++activeScanTokenRef.current;
      userDrilledDuringScanRef.current = false;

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
      });

      try {
        const tree = await scanNativeDirectory(
          pathToScan,
          (p) => {
            if (activeScanTokenRef.current === token) {
              setScanProgress(p);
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
    [skipDevCaches]
  );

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
    if (targetValue === 'preset:macos') return macosRoot;
    if (targetValue === 'preset:windows') return windowsRoot;
    return scannedTreeMap[targetValue] ?? null;
  }, [targetValue, macosRoot, windowsRoot, scannedTreeMap]);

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
    [handleNavigateOverview, isNative, isScanning, macosRoot, runNativeScan, scannedTreeMap, windowsRoot]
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

    if (typeof window.showDirectoryPicker === 'function' && window.self === window.top) {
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
        if (err instanceof DOMException && err.name === 'AbortError') return;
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

  const handleDrillDown = (node: DiskNode) => {
    if (!node.isDir) return;
    if (isScanning) {
      userDrilledDuringScanRef.current = node.path !== activeDriveRoot?.path;
      setViewPath(node.path);
      setSelectedNodeId(node.id);
      if (viewMode !== 'treemap') setViewMode('treemap');
      return;
    }
    // If drilling into a deep directory beyond initial 32-level export in Tauri, scan it on demand
    if (isNative && (!node.children || node.children.length === 0) && node.size > 0) {
      setCustomTargets((prev) =>
        prev.some((p) => p.value === node.path)
          ? prev
          : [...prev, { value: node.path, label: node.path }]
      );
      void runNativeScan(node.path);
      if (viewMode !== 'treemap') setViewMode('treemap');
      return;
    }
    setViewPath(node.path);
    setSelectedNodeId(node.id);
    if (viewMode !== 'treemap') setViewMode('treemap');
  };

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

  const handleRevealInFolder = async (node: DiskNode) => {
    try {
      await revealInNativeFolder(node.path);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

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
        volumes={volumes}
        onSelectTarget={handleSelectTarget}
        onNavigateOverview={handleNavigateOverview}
        onPickFolder={handlePickFolder}
        onRescan={() => {
          if (isNative && targetValue && targetValue !== 'overview') {
            void runNativeScan(targetValue);
          }
        }}
        onToggleSkipDevCaches={handleToggleSkipDevCaches}
        onNavigateBreadcrumb={handleDrillDown}
        onNavigateUp={handleNavigateUp}
        onChangeFilter={setFilterQuery}
        onChangeDepth={setMaxDepth}
        onChangeColorMode={setColorMode}
        onChangeViewMode={setViewMode}
        onToggleInspector={() => setShowInspector((s) => !s)}
        onToggleTheme={() => setIsDark((d) => !d)}
      />

      {/* Compact Non-Blocking ~32px Streaming Scan Status Strip (No Fullscreen Backdrop!) */}
      {isScanning && (
        <div
          role="status"
          aria-live="polite"
          className="h-8 px-3 bg-blue-50/95 dark:bg-blue-500/12 border-b border-blue-200/80 dark:border-blue-500/25 flex items-center justify-between gap-3 text-xs shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" aria-hidden="true" />
            <span className="font-semibold text-blue-800 dark:text-blue-200 whitespace-nowrap shrink-0">
              正在扫描…
            </span>
            {scanProgress && (
              <>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
                  已索引 {scanProgress.filesScanned.toLocaleString()} 个文件 ·{' '}
                  {formatBytes(scanProgress.bytesScanned)}
                  {(scanProgress.skippedDirs ?? 0) > 0
                    ? ` · 已跳过 ${(scanProgress.skippedDirs ?? 0).toLocaleString()} 个缓存目录`
                    : ''}
                </span>
                <span className="text-slate-400 dark:text-slate-600 shrink-0" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {scanProgress.currentPath}
                </span>
              </>
            )}
          </div>

          {isNative && (
            <button
              type="button"
              onClick={() => void cancelNativeScan()}
              className="inline-flex items-center gap-1 h-6 px-2.5 text-xs font-semibold rounded bg-rose-600 hover:bg-rose-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>停止扫描</span>
            </button>
          )}
        </div>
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
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <Loader2 className="w-6 h-6 text-blue-600 dark:text-blue-400 animate-spin" aria-hidden="true" />
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
              正在读取磁盘目录结构，实时分区图即将呈现…
            </p>
          </div>
        ) : viewMode === 'treemap' ? (
          <>
            <TreemapCanvasView
              viewRoot={viewRoot}
              selectedNodeId={selectedNodeId}
              maxDepth={maxDepth}
              colorMode={colorMode}
              onSelectNode={(node) => setSelectedNodeId(node.id)}
              onDrillDown={handleDrillDown}
              onResetFilter={() => setFilterQuery('')}
            />
            {showInspector && activeInspectedNode && (
              <InspectorSidebar
                activeNode={activeInspectedNode}
                viewRoot={viewRoot}
                isNativeTauri={isNative}
                onDrillDown={handleDrillDown}
                onSelectNode={(node) => setSelectedNodeId(node.id)}
                onRevealInFolder={handleRevealInFolder}
                onMoveToTrash={handleMoveToTrash}
              />
            )}
          </>
        ) : (
          <LargestFilesView
            viewRoot={viewRoot}
            isNativeTauri={isNative}
            onLocateInTreemap={handleLocateInTreemap}
            onRevealInFolder={handleRevealInFolder}
            onMoveToTrash={handleMoveToTrash}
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
              : `正在加载 ${targetValue}…`}
        </div>
        {!isOverview && viewRoot ? (
          <div className="font-mono tabular-nums shrink-0">
            {viewRoot.fileCount.toLocaleString()} 个文件 · {formatBytes(viewRoot.size)}
          </div>
        ) : (
          <div className="shrink-0">单击选中磁盘 · 双击进入磁盘</div>
        )}
      </footer>
    </div>
  );
}
