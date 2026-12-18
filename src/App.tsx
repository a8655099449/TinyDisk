/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HardDrive, FolderOpen, Loader2 } from 'lucide-react';
import { AnalyzerToolbar, TargetOption } from './components/AnalyzerToolbar';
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
  const [targetValue, setTargetValue] = useState<string>(isNative ? '' : 'preset:macos');
  const [customTargets, setCustomTargets] = useState<TargetOption[]>([]);

  const [macosRoot, setMacosRoot] = useState<DiskNode>(DRIVE_PRESETS.macos.root);
  const [windowsRoot, setWindowsRoot] = useState<DiskNode>(DRIVE_PRESETS.windows.root);
  const [scannedTreeMap, setScannedTreeMap] = useState<Record<string, DiskNode>>({});

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [viewPath, setViewPath] = useState<string>(
    isNative ? '' : DRIVE_PRESETS.macos.root.path
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [maxDepth, setMaxDepth] = useState<number>(5);
  const [colorMode, setColorMode] = useState<ColorMode>('classic');
  const [viewMode, setViewMode] = useState<ViewMode>('treemap');
  const [showInspector, setShowInspector] = useState<boolean>(true);
  const [isDark, setIsDark] = useState<boolean>(true);

  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // Discover real machine disks when running inside Tauri v2 desktop window
  useEffect(() => {
    if (!isNative) return;
    listSystemVolumes()
      .then((vols) => setVolumes(vols))
      .catch((err) => {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      });
  }, [isNative]);

  const runNativeScan = useCallback(async (pathToScan: string) => {
    setErrorBanner(null);
    setIsScanning(true);
    setScanProgress({ filesScanned: 0, bytesScanned: 0, currentPath: pathToScan });
    try {
      const tree = await scanNativeDirectory(pathToScan, (p) => setScanProgress(p));
      setScannedTreeMap((prev) => ({ ...prev, [pathToScan]: tree }));
      setTargetValue(pathToScan);
      setViewPath(tree.path);
      setSelectedNodeId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  }, []);

  const activeDriveRoot: DiskNode | null = useMemo(() => {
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
        // Unix root "/"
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
      { value: 'preset:macos', label: 'macOS 示例盘 (Macintosh HD)' },
      { value: 'preset:windows', label: 'Windows 示例盘 (C:)' },
      ...customTargets,
    ];
  }, [isNative, customTargets]);

  const handleSelectTarget = (val: string) => {
    if (!val) return;
    setErrorBanner(null);
    if (isNative) {
      if (scannedTreeMap[val]) {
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
  };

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
    // If drilling into a deep directory beyond initial 7-level snapshot in Tauri, scan it on demand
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
    if (breadcrumbs.length <= 1) return;
    const parent = breadcrumbs[breadcrumbs.length - 2];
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

      // Immediately update active in-memory tree so treemap reflows in 1ms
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

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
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
        breadcrumbs={breadcrumbs}
        filterQuery={filterQuery}
        maxDepth={maxDepth}
        colorMode={colorMode}
        viewMode={viewMode}
        showInspector={showInspector}
        isDark={isDark}
        volumes={volumes}
        onSelectTarget={handleSelectTarget}
        onPickFolder={handlePickFolder}
        onRescan={() => {
          if (isNative && targetValue) void runNativeScan(targetValue);
        }}
        onNavigateBreadcrumb={handleDrillDown}
        onNavigateUp={handleNavigateUp}
        onChangeFilter={setFilterQuery}
        onChangeDepth={setMaxDepth}
        onChangeColorMode={setColorMode}
        onChangeViewMode={setViewMode}
        onToggleInspector={() => setShowInspector((s) => !s)}
        onToggleTheme={() => setIsDark((d) => !d)}
      />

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
        {isScanning && (
          <div className="absolute inset-0 z-30 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center text-white">
            <Loader2 className="w-7 h-7 text-amber-400 animate-spin" aria-hidden="true" />
            <div className="mt-3 text-sm font-semibold">正在高速扫描目录…</div>
            {scanProgress && (
              <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-300 space-y-1 max-w-lg">
                <div>
                  已索引 {scanProgress.filesScanned.toLocaleString()} 个文件 ·{' '}
                  {formatBytes(scanProgress.bytesScanned)}
                </div>
                <div className="truncate text-[11px] text-slate-400">
                  {scanProgress.currentPath}
                </div>
              </div>
            )}
          </div>
        )}

        {!viewRoot ? (
          /* Native Desktop Launch Screen: Select Disk or Directory to Scan */
          <div className="flex-1 flex flex-col items-center justify-center p-6 overflow-y-auto">
            <div className="w-full max-w-xl space-y-5">
              <div className="text-center">
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                  选择要分析的磁盘或文件夹
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  点击下方磁盘分区或指定任意目录即可开始空间树图扫描
                </p>
              </div>

              {volumes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {volumes.map((vol) => {
                    const used = Math.max(0, vol.totalBytes - vol.freeBytes);
                    const usedPct =
                      vol.totalBytes > 0
                        ? Math.min(100, (used / vol.totalBytes) * 100)
                        : 0;
                    return (
                      <button
                        key={vol.mountPoint}
                        type="button"
                        onClick={() => void runNativeScan(vol.mountPoint)}
                        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-500/60 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <HardDrive className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {vol.name}
                          </span>
                        </div>
                        <div className="mt-2.5 h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${usedPct}%` }}
                            className="h-full bg-amber-500"
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span>已用 {formatBytes(used, 0)}</span>
                          <span>剩余 {formatBytes(vol.freeBytes, 0)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" aria-hidden="true" />
                  <span>浏览并选择文件夹…</span>
                </button>
              </div>
            </div>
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
      <footer className="h-7 px-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 text-[11px] text-slate-500 dark:text-slate-400 shrink-0 select-none">
        <div className="font-mono truncate">
          {viewRoot ? viewRoot.path : '未选择目录'}
          {filterQuery.trim() ? ` · 过滤: ${filterQuery.trim()}` : ''}
        </div>
        {viewRoot && (
          <div className="font-mono tabular-nums shrink-0">
            {viewRoot.fileCount.toLocaleString()} 个文件 · {formatBytes(viewRoot.size)}
          </div>
        )}
      </footer>
    </div>
  );
}
