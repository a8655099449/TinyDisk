import {
  DevCacheItem,
  DiskNode,
  DuplicateFileEntry,
  DuplicateGroup,
  EmptyDirItem,
  ExtensionSummaryItem,
  FileCategory,
} from '../types/disk';
import { classifyDevCacheLabel, extractDevCachesFromTree } from './devCacheHelpers';

/**
 * Maps a FileCategory from the InspectorSidebar legend to a combinable TinyDisk filter token.
 */
export function getCategoryFilterToken(category: FileCategory): string {
  switch (category) {
    case 'media':
      return '*.mp4;*.mov;*.mkv;*.avi;*.mp3;*.wav;*.flac;*.png;*.jpg;*.raw';
    case 'archive':
      return '*.zip;*.tar;*.gz;*.7z;*.rar;*.dmg;*.iso;*.pkg;*.img';
    case 'code':
      return '*.ts;*.tsx;*.js;*.rs;*.rlib;*.py;*.go;*.java;*.json;*.wasm;*.lock';
    case 'document':
      return '*.pdf;*.doc;*.docx;*.xls;*.xlsx;*.ppt;*.pptx;*.md;*.psd;*.fig;*.sketch';
    case 'system':
      return '*.app;*.exe;*.dll;*.sys;*.dat;*.bin;*.db;*.sqlite;*.raw;*.vhdx;*.log';
    default:
      return '>100MB';
  }
}

/**
 * Groups files by normalized extension for the LargestFilesView "按扩展名汇总" perspective.
 */
export function summarizeByExtension(
  files: DiskNode[],
  totalViewBytes: number
): ExtensionSummaryItem[] {
  const groups = new Map<
    string,
    {
      extension: string;
      category: FileCategory;
      fileCount: number;
      totalBytes: number;
      largestFile: DiskNode;
    }
  >();

  for (const file of files) {
    if (file.isDir || file.id.startsWith('agg-')) continue;
    const rawExt = (file.extension || '').trim().toLowerCase().replace(/^\./, '');
    const key = rawExt || '(无后缀)';
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        extension: rawExt,
        category: file.category,
        fileCount: 1,
        totalBytes: file.size,
        largestFile: file,
      });
    } else {
      existing.fileCount += 1;
      existing.totalBytes += file.size;
      if (file.size > existing.largestFile.size) {
        existing.largestFile = file;
        existing.category = file.category;
      }
    }
  }

  const denom = totalViewBytes > 0 ? totalViewBytes : 1;
  return Array.from(groups.entries())
    .map(([key, g]) => ({
      extension: g.extension,
      label: g.extension ? `.${g.extension}` : key,
      category: g.category,
      fileCount: g.fileCount,
      totalBytes: g.totalBytes,
      percentOfView: Math.min(100, (g.totalBytes / denom) * 100),
      largestFile: g.largestFile,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes);
}

/**
 * Extracts platform space blackholes (dev caches + OS/app caches + VM/chat media caches)
 * from a DiskNode tree for Web preview mode or browser directory imports.
 */
export function extractSpaceCleanupItemsFromTree(
  root: DiskNode | null,
  customSkipNames?: string[]
): DevCacheItem[] {
  if (!root) return [];

  const seenPaths = new Set<string>();
  const results: DevCacheItem[] = [];

  // 1. Standard dev & build caches (Safe to rebuild)
  for (const item of extractDevCachesFromTree(root, customSkipNames)) {
    seenPaths.add(item.path);
    results.push({
      ...item,
      safetyTier: 'safe',
      groupKind: 'dev-cache',
      description: '可由包管理器或构建工具自动重建',
    });
  }

  // 2. Platform space blackholes & app caches
  const rootPath = root.path;
  function walkBlackholes(node: DiskNode, parentName: string) {
    if (node.path !== rootPath && !seenPaths.has(node.path) && node.size > 0) {
      const lowerName = node.name.toLowerCase();
      const lowerPath = node.path.toLowerCase().replace(/\\/g, '/');

      if (
        node.isDir &&
        (lowerName === 'ios devicesupport' ||
          lowerName === 'coresimulator' ||
          lowerName === 'softwaredistribution' ||
          lowerName === 'temp' ||
          lowerName === 'dxCache'.toLowerCase() ||
          lowerName === 'glcache' ||
          lowerName === 'caches')
      ) {
        seenPaths.add(node.path);
        results.push({
          id: `blackhole-${node.id}`,
          name: node.name,
          path: node.path,
          parentProject: parentName,
          size: node.size,
          fileCount: node.fileCount,
          cacheKind: lowerPath.includes('xcode')
            ? 'Xcode 调试符号'
            : lowerName === 'softwaredistribution'
              ? '系统更新残留'
              : '系统/应用缓存',
          safetyTier: 'safe',
          groupKind: 'system-junk',
          description: '历史缓存或调试符号文件，清理后按需自动再生',
        });
        return;
      }

      if (
        (node.isDir &&
          (lowerPath.includes('com.tencent.xinwechat') ||
            lowerPath.includes('wechat files') ||
            lowerPath.includes('com.docker.docker'))) ||
        (!node.isDir && (lowerName === 'docker.raw' || lowerName.endsWith('.vhdx')))
      ) {
        seenPaths.add(node.path);
        const isDockerOrVm =
          lowerPath.includes('docker') || lowerName.endsWith('.vhdx');
        results.push({
          id: `blackhole-${node.id}`,
          name: node.name,
          path: node.path,
          parentProject: parentName,
          size: node.size,
          fileCount: node.fileCount,
          cacheKind: isDockerOrVm ? '容器 / 虚拟磁盘' : '聊天媒体缓存',
          safetyTier: 'caution',
          groupKind: 'app-cache',
          description: isDockerOrVm
            ? '虚拟磁盘镜像体积膨胀，建议确认无重要未备份容器后清理或压缩'
            : '包含聊天视频与图片缓存，清理前请确认无需本地保留',
        });
        return;
      }
    }

    if (node.isDir && node.children) {
      for (const child of node.children) {
        walkBlackholes(child, node.name);
      }
    }
  }

  walkBlackholes(root, '');

  // Ensure every item has an informative label & sort by reclaimable bytes descending
  return results
    .map((item) => ({
      ...item,
      cacheKind: item.cacheKind || classifyDevCacheLabel(item.name),
      safetyTier: item.safetyTier ?? 'safe',
      groupKind: item.groupKind ?? 'dev-cache',
    }))
    .sort((a, b) => b.size - a.size);
}

/**
 * Extracts empty directories from a DiskNode tree.
 */
export function extractEmptyDirsFromTree(root: DiskNode | null): EmptyDirItem[] {
  if (!root) return [];
  const out: EmptyDirItem[] = [];
  const rootPath = root.path;

  function walk(node: DiskNode, parentPath: string) {
    if (!node.isDir || node.id.startsWith('agg-')) return;
    const isEmpty =
      node.path !== rootPath &&
      node.size === 0 &&
      node.fileCount === 0 &&
      !node.hasMoreChildren &&
      (!node.children || node.children.length === 0);

    if (isEmpty) {
      out.push({
        id: `empty-${node.id}`,
        name: node.name,
        path: node.path,
        parentPath,
      });
      return;
    }

    for (const child of node.children ?? []) {
      walk(child, node.path);
    }
  }

  walk(root, '');
  return out;
}

/**
 * Finds duplicate file groups in a client DiskNode tree (used in Web preview / browser folder mode).
 * Groups files that share exact byte size + extension (or identical normalized filename stem & size).
 */
export function findDuplicateGroupsInTree(
  root: DiskNode | null,
  minSizeBytes = 1024 * 1024
): DuplicateGroup[] {
  if (!root) return [];

  const buckets = new Map<string, DuplicateFileEntry[]>();

  function walk(node: DiskNode) {
    if (node.id.startsWith('agg-')) return;
    if (!node.isDir) {
      if (node.size >= minSizeBytes) {
        const ext = (node.extension || '').toLowerCase();
        const key = `${node.size}:${ext}`;
        const list = buckets.get(key) ?? [];
        list.push({
          id: node.id,
          name: node.name,
          path: node.path,
          size: node.size,
          modifiedDaysAgo: node.modifiedDaysAgo,
          extension: node.extension,
          category: node.category,
        });
        buckets.set(key, list);
      }
      return;
    }
    for (const child of node.children ?? []) {
      walk(child);
    }
  }

  walk(root);

  const groups: DuplicateGroup[] = [];
  let idx = 0;
  for (const [key, entries] of buckets.entries()) {
    if (entries.length < 2) continue;
    // Sort so the newest / shortest-path copy is index 0 (recommended to keep)
    entries.sort((a, b) => {
      if (a.modifiedDaysAgo !== b.modifiedDaysAgo) {
        return a.modifiedDaysAgo - b.modifiedDaysAgo;
      }
      return a.path.length - b.path.length;
    });
    const fileSize = entries[0].size;
    groups.push({
      id: `dup-group-${++idx}`,
      hash: `preview-${key}`,
      fileSize,
      reclaimableBytes: fileSize * (entries.length - 1),
      files: entries,
    });
  }

  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
  return groups;
}

/**
 * Selects all redundant duplicate paths across groups, preserving index 0 (newest/shortest copy) in each group.
 */
export function selectRedundantDuplicatePaths(groups: DuplicateGroup[]): string[] {
  const redundant: string[] = [];
  for (const group of groups) {
    for (let i = 1; i < group.files.length; i++) {
      redundant.push(group.files[i].path);
    }
  }
  return redundant;
}
