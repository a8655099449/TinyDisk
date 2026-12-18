export type FileCategory =
  | 'media'
  | 'archive'
  | 'code'
  | 'system'
  | 'document'
  | 'other';

export type ColorMode = 'classic' | 'category';

export type ViewMode = 'treemap' | 'list';

export interface VolumeInfo {
  name: string;
  mountPoint: string;
  totalBytes: number;
  freeBytes: number;
}

export interface ScanProgressPayload {
  filesScanned: number;
  bytesScanned: number;
  currentPath: string;
  skippedDirs?: number;
  estimatedTotalBytes?: number;
  progressPercent?: number;
}

export interface DiskNode {
  id: string;
  name: string;
  path: string;
  size: number;
  isDir: boolean;
  modifiedDaysAgo: number;
  extension: string;
  category: FileCategory;
  fileCount: number;
  children?: DiskNode[];
  hasMoreChildren?: boolean;
}

export interface TreemapRect {
  node: DiskNode;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
  percentOfView: number;
  childrenRects: TreemapRect[];
}

export interface DrivePreset {
  id: 'macos' | 'windows';
  label: string;
  osName: string;
  totalCapacityBytes: number;
  freeBytes: number;
  root: DiskNode;
}
