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
  excludeFromTotal?: boolean;
}

export interface ScanProgressPayload {
  filesScanned: number;
  bytesScanned: number;
  currentPath: string;
  skippedDirs?: number;
  permissionDeniedDirs?: number;
  estimatedTotalBytes?: number;
  progressPercent?: number;
}

export interface DiskNode {
  id: string;
  name: string;
  path: string;
  size: number;
  /** Real allocated physical bytes on disk (Unix st_blocks * 512 / Windows compressed size) */
  allocatedSize?: number;
  /** True when file is an online-only cloud placeholder (iCloud / OneDrive) */
  isCloudPlaceholder?: boolean;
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

export type CleanupSafetyTier = 'safe' | 'caution' | 'info';

export type CleanupGroupKind = 'dev-cache' | 'system-junk' | 'app-cache' | 'empty-dir';

export interface DevCacheItem {
  id: string;
  name: string;
  path: string;
  parentProject: string;
  size: number;
  fileCount: number;
  cacheKind: string;
  safetyTier?: CleanupSafetyTier;
  groupKind?: CleanupGroupKind;
  description?: string;
}

export interface DuplicateFileEntry {
  id: string;
  name: string;
  path: string;
  size: number;
  modifiedDaysAgo: number;
  extension: string;
  category: FileCategory;
}

export interface DuplicateGroup {
  id: string;
  hash: string;
  fileSize: number;
  reclaimableBytes: number;
  files: DuplicateFileEntry[];
}

export interface EmptyDirItem {
  id: string;
  name: string;
  path: string;
  parentPath: string;
  isBrokenSymlink?: boolean;
}

export interface ExtensionSummaryItem {
  extension: string;
  label: string;
  category: FileCategory;
  fileCount: number;
  totalBytes: number;
  percentOfView: number;
  largestFile: DiskNode;
}

export interface ScanSnapshot {
  rootPath: string;
  capturedAt: number;
  label: string;
  totalBytes: number;
  dirSizes: Record<string, number>;
}

export interface SnapshotGrowthItem {
  path: string;
  name: string;
  currentBytes: number;
  previousBytes: number;
  deltaBytes: number;
}

export interface SnapshotDiffResult {
  baselineLabel: string;
  baselineCapturedAt: number;
  totalDeltaBytes: number;
  deltaByPath: Record<string, number>;
  topGainers: SnapshotGrowthItem[];
}

export interface FreedSessionEntry {
  id: string;
  name: string;
  path: string;
  bytes: number;
  timestamp: number;
  action: 'trash' | 'permanent' | 'archive' | 'preview';
}

export interface SerializedFilterRule {
  negate: boolean;
  kind: 'size' | 'age' | 'glob' | 'text';
  op?: '>' | '>=' | '<' | '<=';
  threshold?: number;
  glob?: string;
  text?: string;
}
