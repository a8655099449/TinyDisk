import {
  DevCacheItem,
  DiskNode,
  DuplicateGroup,
  EmptyDirItem,
  ExtensionSummaryItem,
  ScanProgressPayload,
  SerializedFilterRule,
  VolumeInfo,
} from '../types/disk';
import { buildTreeFromRelativeFiles, RawScannedFile } from '../utils/treemapEngine';

type TauriUnlistenFn = () => void;

interface TauriEvent<T> {
  event: string;
  id: number;
  payload: T;
}

interface TauriGlobalBridge {
  core?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen?: <T>(
      event: string,
      handler: (event: TauriEvent<T>) => void
    ) => Promise<TauriUnlistenFn>;
  };
}

interface TauriInternalsBridge {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobalBridge;
    __TAURI_INTERNALS__?: TauriInternalsBridge;
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  }
}

function getTauriInvoker():
  | (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>)
  | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.__TAURI__?.core?.invoke === 'function') {
    return window.__TAURI__.core.invoke;
  }
  if (typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
    return window.__TAURI_INTERNALS__.invoke;
  }
  return null;
}

async function tauriInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const invoker = getTauriInvoker();
  if (!invoker) {
    throw new Error(`Tauri runtime unavailable for command: ${cmd}`);
  }
  return invoker<T>(cmd, args);
}

async function tauriListen<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<TauriUnlistenFn> {
  if (typeof window === 'undefined') return () => {};
  const listenFn = window.__TAURI__?.event?.listen;
  if (typeof listenFn !== 'function') {
    return () => {};
  }
  try {
    return await listenFn<T>(eventName, (event) => {
      handler(event.payload);
    });
  } catch {
    return () => {};
  }
}

export function isTauriDesktop(): boolean {
  try {
    return getTauriInvoker() !== null;
  } catch {
    return false;
  }
}

export async function listSystemVolumes(): Promise<VolumeInfo[]> {
  if (!isTauriDesktop()) return [];
  return tauriInvoke<VolumeInfo[]>('list_volumes');
}

export async function pickNativeDirectory(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<string | null>('pick_directory');
}

export async function scanNativeDirectory(
  targetPath: string,
  onProgress?: (payload: ScanProgressPayload) => void,
  onSnapshot?: (partialTree: DiskNode) => void,
  skipDevCaches = true,
  customSkipNames?: string[]
): Promise<DiskNode> {
  let unlistenProgress: TauriUnlistenFn | undefined;
  let unlistenSnapshot: TauriUnlistenFn | undefined;

  if (onProgress) {
    unlistenProgress = await tauriListen<ScanProgressPayload>('scan-progress', (payload) => {
      onProgress(payload);
    });
  }
  if (onSnapshot) {
    unlistenSnapshot = await tauriListen<DiskNode>('scan-snapshot', (payload) => {
      onSnapshot(payload);
    });
  }

  try {
    return await tauriInvoke<DiskNode>('scan_directory', {
      targetPath,
      maxTreeDepth: 6,
      skipDevCaches,
      customSkipNames:
        customSkipNames && customSkipNames.length > 0 ? customSkipNames : undefined,
    });
  } finally {
    unlistenProgress?.();
    unlistenSnapshot?.();
  }
}

export async function getNativeSubtree(
  rootPath: string,
  targetPath: string,
  maxTreeDepth = 6
): Promise<DiskNode | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<DiskNode | null>('get_subtree_at_path', {
    rootPath,
    targetPath,
    maxTreeDepth,
  });
}

export async function getNativeLargestFiles(
  rootPath: string,
  scopePath: string,
  limit = 500
): Promise<DiskNode[] | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<DiskNode[] | null>('get_largest_files', {
    rootPath,
    scopePath,
    limit,
  });
}

export async function getNativeExtensionSummary(
  rootPath: string,
  scopePath: string,
  limit = 120
): Promise<ExtensionSummaryItem[] | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<ExtensionSummaryItem[] | null>('get_extension_summary', {
    rootPath,
    scopePath,
    limit,
  });
}

export async function queryNativeArenaFiles(
  rootPath: string,
  scopePath: string,
  rules: SerializedFilterRule[],
  limit = 500
): Promise<DiskNode[] | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<DiskNode[] | null>('query_arena_files', {
    rootPath,
    scopePath,
    rules,
    limit,
  });
}

export async function scanNativeDevCaches(
  targetPath: string,
  customSkipNames?: string[]
): Promise<DevCacheItem[]> {
  if (!isTauriDesktop()) return [];
  return tauriInvoke<DevCacheItem[]>('scan_dev_caches', {
    targetPath,
    customSkipNames:
      customSkipNames && customSkipNames.length > 0 ? customSkipNames : undefined,
  });
}

export async function cancelNativeScan(): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('cancel_scan');
}

export async function openNativeItem(targetPath: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('open_item', { targetPath });
}

export async function revealInNativeFolder(targetPath: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('reveal_in_folder', { targetPath });
}

export async function moveItemToNativeTrash(targetPath: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('move_to_trash', { targetPath });
}

export async function moveItemsToNativeTrash(targetPaths: string[]): Promise<string[]> {
  if (!isTauriDesktop()) return targetPaths;
  return tauriInvoke<string[]>('move_items_to_trash', { targetPaths });
}

export async function findNativeDuplicateFiles(
  targetPath: string,
  minSizeBytes = 1024 * 1024,
  maxGroups = 80
): Promise<DuplicateGroup[]> {
  if (!isTauriDesktop()) return [];
  return tauriInvoke<DuplicateGroup[]>('find_duplicate_files', {
    targetPath,
    minSizeBytes,
    maxGroups,
  });
}

export async function cancelNativeDuplicateScan(): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('cancel_duplicate_scan');
}

export async function openFullDiskAccessSettings(): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('open_full_disk_access_settings');
}

export async function listNativeEmptyDirs(
  rootPath: string,
  limit = 200
): Promise<EmptyDirItem[]> {
  if (!isTauriDesktop()) return [];
  return tauriInvoke<EmptyDirItem[]>('list_empty_dirs', {
    rootPath,
    limit,
  });
}

export async function permanentlyDeleteNativeItems(
  targetPaths: string[]
): Promise<string[]> {
  if (!isTauriDesktop()) return targetPaths;
  return tauriInvoke<string[]>('permanently_delete_items', { targetPaths });
}

export interface NativeArchiveResult {
  archivePath: string;
  archiveBytes: number;
  originalBytes: number;
  savedBytes: number;
  archiveNode?: DiskNode;
}

export async function archiveAndCleanNativePath(
  targetPath: string
): Promise<NativeArchiveResult> {
  return tauriInvoke<NativeArchiveResult>('archive_and_clean_path', { targetPath });
}

export async function rescanNativeSubtree(
  targetPath: string,
  skipDevCaches = true,
  customSkipNames?: string[],
  rootPath?: string
): Promise<DiskNode | null> {
  if (!isTauriDesktop()) return null;
  return tauriInvoke<DiskNode>('rescan_subtree', {
    rootPath: rootPath || undefined,
    targetPath,
    skipDevCaches,
    customSkipNames:
      customSkipNames && customSkipNames.length > 0 ? customSkipNames : undefined,
  });
}

export async function listenNativeFileDrop(
  onDropPaths: (paths: string[]) => void
): Promise<TauriUnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return tauriListen<{ paths?: string[] } | string[]>('tauri://drag-drop', (payload) => {
    const paths = Array.isArray(payload) ? payload : payload?.paths;
    if (paths && paths.length > 0) {
      onDropPaths(paths);
    }
  });
}

export async function scanBrowserDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  onProgress?: (payload: ScanProgressPayload) => void
): Promise<DiskNode> {
  const collected: RawScannedFile[] = [];
  let bytesTotal = 0;
  const maxFilesSafetyCap = 40000;

  async function walkHandle(handle: FileSystemDirectoryHandle, prefix: string) {
    if (collected.length >= maxFilesSafetyCap) return;
    const entries = (
      handle as unknown as {
        values: () => AsyncIterable<FileSystemHandle>;
      }
    ).values();

    for await (const entry of entries) {
      if (collected.length >= maxFilesSafetyCap) break;
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'file') {
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          bytesTotal += file.size;
          collected.push({
            relativePath: relPath,
            size: file.size,
            lastModifiedMs: file.lastModified,
          });
          if (onProgress && collected.length % 200 === 0) {
            onProgress({
              filesScanned: collected.length,
              bytesScanned: bytesTotal,
              currentPath: relPath,
            });
          }
        } catch {
          // Skip locked files
        }
      } else if (entry.kind === 'directory') {
        try {
          await walkHandle(entry as FileSystemDirectoryHandle, relPath);
        } catch {
          // Skip inaccessible folders
        }
      }
    }
  }

  await walkHandle(dirHandle, '');
  onProgress?.({
    filesScanned: collected.length,
    bytesScanned: bytesTotal,
    currentPath: dirHandle.name,
  });
  return buildTreeFromRelativeFiles(dirHandle.name, collected);
}

export function scanBrowserFileList(fileList: FileList): DiskNode {
  const rawFiles: RawScannedFile[] = [];
  let rootFolder = '已选目录';

  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    const rel = f.webkitRelativePath || f.name;
    if (i === 0 && rel.includes('/')) {
      rootFolder = rel.split('/')[0] || rootFolder;
    }
    rawFiles.push({
      relativePath: rel,
      size: f.size,
      lastModifiedMs: f.lastModified,
    });
  }

  return buildTreeFromRelativeFiles(rootFolder, rawFiles);
}
