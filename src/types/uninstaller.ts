export type RegistryHive = 'HKLM64' | 'HKLM32' | 'HKCU' | 'macOS';

export type AppCategory = 'user' | 'system_app' | 'system_core';

export interface InstalledApp {
  id: string;
  name: string;
  publisher: string;
  version: string;
  installDate: string;
  estimatedSizeBytes: number;
  appSizeBytes: number;
  cacheSizeBytes: number;
  lastUsedAt: number | null;
  iconDataUrl: string;
  iconSourcePath?: string;
  appCategory: AppCategory;
  installLocation: string;
  uninstallCommand: string;
  quietUninstallCommand: string;
  registryKeyPath: string;
  registryHive: RegistryHive;
  bundleId: string;
  isSystemComponent: boolean;
  isProtected: boolean;
  protectReason: string;
}

export interface AppEnrichmentPatch {
  id: string;
  appSizeBytes: number;
  cacheSizeBytes: number;
  estimatedSizeBytes: number;
  lastUsedAt: number | null;
  iconDataUrl: string;
}

export type LeftoverKind =
  | 'file'
  | 'dir'
  | 'registry_key'
  | 'registry_value'
  | 'startup_item'
  | 'shortcut';

export type LeftoverConfidence = 'high' | 'medium';

export interface LeftoverItem {
  id: string;
  kind: LeftoverKind;
  path: string;
  sizeBytes: number;
  confidence: LeftoverConfidence;
  reason: string;
  requiresAdmin: boolean;
}

export interface UninstallExecutionResult {
  launched: boolean;
  exitedCleanly: boolean;
  exitCode: number | null;
  message: string;
}

export interface CleanupFailedItem {
  id: string;
  path: string;
  error: string;
  needsAdmin: boolean;
}

export interface CleanupExecutionResult {
  succeededIds: string[];
  failedItems: CleanupFailedItem[];
  freedBytes: number;
}

export type AppSortField = 'size' | 'cacheSize' | 'lastUsed' | 'name' | 'installDate';

export type LeftoverGroupKey = 'disk' | 'registry' | 'startup';

export interface LeftoverGroup {
  key: LeftoverGroupKey;
  title: string;
  subtitle: string;
  items: LeftoverItem[];
  totalBytes: number;
}
