import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { DiskNode, ScanProgressPayload, VolumeInfo } from '../types/disk';
import { buildTreeFromRelativeFiles, RawScannedFile } from '../utils/treemapEngine';

declare global {
  interface Window {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  }
}

export function isTauriDesktop(): boolean {
  try {
    return isTauri();
  } catch {
    return false;
  }
}

export async function listSystemVolumes(): Promise<VolumeInfo[]> {
  if (!isTauriDesktop()) return [];
  return invoke<VolumeInfo[]>('list_volumes');
}

export async function pickNativeDirectory(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  return invoke<string | null>('pick_directory');
}

export async function scanNativeDirectory(
  targetPath: string,
  onProgress?: (payload: ScanProgressPayload) => void,
  onSnapshot?: (partialTree: DiskNode) => void,
  skipDevCaches = true
): Promise<DiskNode> {
  let unlistenProgress: UnlistenFn | undefined;
  let unlistenSnapshot: UnlistenFn | undefined;

  if (onProgress) {
    unlistenProgress = await listen<ScanProgressPayload>('scan-progress', (event) => {
      onProgress(event.payload);
    });
  }
  if (onSnapshot) {
    unlistenSnapshot = await listen<DiskNode>('scan-snapshot', (event) => {
      onSnapshot(event.payload);
    });
  }

  try {
    return await invoke<DiskNode>('scan_directory', {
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
  return invoke<DiskNode | null>('get_subtree_at_path', {
    rootPath,
    targetPath,
    maxTreeDepth,
  });
}

export async function cancelNativeScan(): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke<void>('cancel_scan');
}

export async function revealInNativeFolder(targetPath: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke<void>('reveal_in_folder', { targetPath });
}

export async function moveItemToNativeTrash(targetPath: string): Promise<void> {
  if (!isTauriDesktop()) return;
  await invoke<void>('move_to_trash', { targetPath });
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
