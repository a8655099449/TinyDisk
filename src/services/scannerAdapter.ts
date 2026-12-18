import { DiskNode, ScanProgressPayload, VolumeInfo } from '../types/disk';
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
  skipDevCaches = true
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
