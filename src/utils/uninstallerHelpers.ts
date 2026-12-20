import type {
  AppCategory,
  AppEnrichmentPatch,
  AppSortField,
  InstalledApp,
  LeftoverGroup,
  LeftoverGroupKey,
  LeftoverItem,
  RegistryHive,
} from '../types/uninstaller';

export const LARGE_APP_THRESHOLD_BYTES = 200 * 1024 * 1024; // 200 MB
export const STALE_UNUSED_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FilterInstalledAppsOptions {
  query: string;
  sortField: AppSortField;
  onlyLarge: boolean;
  onlyUnused?: boolean;
  includeSystem: boolean;
  nowMs?: number;
}

export interface AppSizeBreakdown {
  appBytes: number;
  cacheBytes: number;
  totalBytes: number;
  cacheRatio: number;
}

/**
 * Returns a consistent body/cache/total byte breakdown for an app.
 */
export function getAppSizeBreakdown(app: InstalledApp): AppSizeBreakdown {
  const cacheBytes = Math.max(0, app.cacheSizeBytes || 0);
  const appBytes =
    app.appSizeBytes > 0
      ? app.appSizeBytes
      : Math.max(0, (app.estimatedSizeBytes || 0) - cacheBytes);
  const totalBytes = Math.max(app.estimatedSizeBytes || 0, appBytes + cacheBytes);
  const cacheRatio = totalBytes > 0 ? Math.min(1, cacheBytes / totalBytes) : 0;
  return { appBytes, cacheBytes, totalBytes, cacheRatio };
}

/**
 * Returns true if the app has a recorded last-used timestamp older than `staleDays` (default 90 days).
 */
export function isLongUnusedApp(
  app: InstalledApp,
  nowMs: number = Date.now(),
  staleDays: number = STALE_UNUSED_DAYS
): boolean {
  if (app.lastUsedAt === null || app.lastUsedAt === undefined || app.lastUsedAt <= 0) {
    return false;
  }
  return nowMs - app.lastUsedAt >= staleDays * DAY_MS;
}

export interface LastUsedSummary {
  label: string;
  isStale: boolean;
  daysAgo: number | null;
  exactDate: string;
}

/**
 * Formats an app's last-used Unix timestamp (ms) into a scannable Chinese relative string.
 */
export function formatLastUsedRelative(
  lastUsedAt: number | null | undefined,
  nowMs: number = Date.now()
): LastUsedSummary {
  if (lastUsedAt === null || lastUsedAt === undefined || lastUsedAt <= 0) {
    return {
      label: '未记录使用时间',
      isStale: false,
      daysAgo: null,
      exactDate: '',
    };
  }

  const d = new Date(lastUsedAt);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const exactDate = `${yyyy}-${mm}-${dd}`;

  const diffMs = Math.max(0, nowMs - lastUsedAt);
  const days = Math.floor(diffMs / DAY_MS);

  if (days === 0) {
    return { label: '今天使用', isStale: false, daysAgo: 0, exactDate };
  }
  if (days === 1) {
    return { label: '昨天使用', isStale: false, daysAgo: 1, exactDate };
  }
  if (days < 7) {
    return { label: `${days} 天前使用`, isStale: false, daysAgo: days, exactDate };
  }
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return { label: `${weeks} 周前使用`, isStale: false, daysAgo: days, exactDate };
  }
  if (days < STALE_UNUSED_DAYS) {
    const months = Math.floor(days / 30);
    return { label: `${months} 个月前使用`, isStale: false, daysAgo: days, exactDate };
  }
  if (days < 365) {
    const months = Math.floor(days / 30);
    return { label: `${months} 个月未用`, isStale: true, daysAgo: days, exactDate };
  }
  const years = Math.floor(days / 365);
  return { label: `超 ${years} 年未用`, isStale: true, daysAgo: days, exactDate };
}

export function getAppCategoryLabel(category: AppCategory, isProtected: boolean): string {
  if (category === 'system_app') return '系统自带应用';
  if (category === 'system_core') return '系统核心组件';
  return isProtected ? '系统受保护' : '';
}

/**
 * Filter and sort installed applications for the uninstaller list view.
 */
export function filterAndSortInstalledApps(
  apps: InstalledApp[],
  options: FilterInstalledAppsOptions
): InstalledApp[] {
  const normalizedQuery = options.query.trim().toLowerCase();
  const nowMs = options.nowMs ?? Date.now();

  const filtered = apps.filter((app) => {
    if (!options.includeSystem && app.isSystemComponent) {
      return false;
    }
    const { totalBytes } = getAppSizeBreakdown(app);
    if (options.onlyLarge && totalBytes < LARGE_APP_THRESHOLD_BYTES) {
      return false;
    }
    if (options.onlyUnused && !isLongUnusedApp(app, nowMs)) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const categoryLabel = getAppCategoryLabel(app.appCategory, app.isProtected);
      const haystack = [
        app.name,
        app.publisher,
        app.version,
        categoryLabel,
        app.bundleId ?? '',
        app.installLocation ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const sizeA = getAppSizeBreakdown(a);
    const sizeB = getAppSizeBreakdown(b);

    if (options.sortField === 'size') {
      if (sizeB.totalBytes !== sizeA.totalBytes) {
        return sizeB.totalBytes - sizeA.totalBytes;
      }
      return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' });
    }
    if (options.sortField === 'cacheSize') {
      if (sizeB.cacheBytes !== sizeA.cacheBytes) {
        return sizeB.cacheBytes - sizeA.cacheBytes;
      }
      if (sizeB.totalBytes !== sizeA.totalBytes) {
        return sizeB.totalBytes - sizeA.totalBytes;
      }
      return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' });
    }
    if (options.sortField === 'lastUsed') {
      // Longest unused (oldest timestamp) first; unknown timestamps placed at bottom
      const tsA = a.lastUsedAt && a.lastUsedAt > 0 ? a.lastUsedAt : Number.MAX_SAFE_INTEGER;
      const tsB = b.lastUsedAt && b.lastUsedAt > 0 ? b.lastUsedAt : Number.MAX_SAFE_INTEGER;
      if (tsA !== tsB) {
        return tsA - tsB;
      }
      return sizeB.totalBytes - sizeA.totalBytes;
    }
    if (options.sortField === 'installDate') {
      const dateA = normalizeDateKey(a.installDate);
      const dateB = normalizeDateKey(b.installDate);
      if (dateB !== dateA) {
        return dateB.localeCompare(dateA);
      }
      return sizeB.totalBytes - sizeA.totalBytes;
    }
    return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' });
  });
}

function normalizeDateKey(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length >= 8) {
    return digits.slice(0, 8);
  }
  return digits.padEnd(8, '0');
}

export function formatInstallDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '未知日期';
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
  }
  return trimmed;
}

export function getLeftoverGroupKey(item: LeftoverItem): LeftoverGroupKey {
  switch (item.kind) {
    case 'dir':
    case 'file':
      return 'disk';
    case 'registry_key':
    case 'registry_value':
      return 'registry';
    case 'startup_item':
    case 'shortcut':
      return 'startup';
  }
}

/**
 * Group discovered leftovers into 3 structured categories matching Geek Uninstaller UX:
 * 1. 安装目录与磁盘残留
 * 2. 注册表项
 * 3. 开机自启与快捷方式
 */
export function groupLeftoversByCategory(items: LeftoverItem[]): LeftoverGroup[] {
  const buckets: Record<LeftoverGroupKey, LeftoverItem[]> = {
    disk: [],
    registry: [],
    startup: [],
  };

  for (const item of items) {
    buckets[getLeftoverGroupKey(item)].push(item);
  }

  const sortBucket = (list: LeftoverItem[]) =>
    list.sort((a, b) => {
      if (a.confidence !== b.confidence) {
        return a.confidence === 'high' ? -1 : 1;
      }
      if (b.sizeBytes !== a.sizeBytes) {
        return b.sizeBytes - a.sizeBytes;
      }
      return a.path.localeCompare(b.path);
    });

  const definitions: Array<{ key: LeftoverGroupKey; title: string; subtitle: string }> = [
    {
      key: 'disk',
      title: '安装目录与磁盘残留',
      subtitle: '应用目录、缓存与本地配置数据',
    },
    {
      key: 'registry',
      title: '注册表项',
      subtitle: '卸载登记键与软件配置键',
    },
    {
      key: 'startup',
      title: '开机自启与快捷方式',
      subtitle: '自启动项、桌面与开始菜单快捷方式',
    },
  ];

  return definitions
    .map((def) => {
      const groupedItems = sortBucket(buckets[def.key]);
      const totalBytes = groupedItems.reduce((sum, item) => sum + Math.max(0, item.sizeBytes), 0);
      return {
        key: def.key,
        title: def.title,
        subtitle: def.subtitle,
        items: groupedItems,
        totalBytes,
      };
    })
    .filter((group) => group.items.length > 0);
}

/**
 * Only high-confidence leftovers are pre-selected by default.
 * Medium-confidence items stay unchecked so the user reviews them explicitly.
 */
export function getDefaultSelectedLeftoverIds(items: LeftoverItem[]): Set<string> {
  const selected = new Set<string>();
  for (const item of items) {
    if (item.confidence === 'high') {
      selected.add(item.id);
    }
  }
  return selected;
}

export function summarizeSelectedLeftovers(
  items: LeftoverItem[],
  selectedIds: Set<string>
): { count: number; totalBytes: number; selectedItems: LeftoverItem[] } {
  const selectedItems = items.filter((item) => selectedIds.has(item.id));
  const totalBytes = selectedItems.reduce((sum, item) => sum + Math.max(0, item.sizeBytes), 0);
  return {
    count: selectedItems.length,
    totalBytes,
    selectedItems,
  };
}

export function getRegistryHiveLabel(hive: RegistryHive): string {
  switch (hive) {
    case 'HKLM64':
      return '64位';
    case 'HKLM32':
      return '32位';
    case 'HKCU':
      return '当前用户';
    case 'macOS':
      return 'macOS';
  }
}

export function getLeftoverKindLabel(kind: LeftoverItem['kind']): string {
  switch (kind) {
    case 'dir':
      return '目录';
    case 'file':
      return '文件';
    case 'registry_key':
      return '注册表键';
    case 'registry_value':
      return '注册表值';
    case 'startup_item':
      return '自启动项';
    case 'shortcut':
      return '快捷方式';
  }
}

export function isFilesystemLeftover(kind: LeftoverItem['kind']): boolean {
  return kind === 'dir' || kind === 'file' || kind === 'shortcut';
}

/**
 * Merges Phase-2 background enrichment patches (icons, cache size, missing body size, last-used time)
 * into the live installed apps list without losing existing metadata.
 */
export function mergeAppEnrichmentPatches(
  apps: InstalledApp[],
  patches: AppEnrichmentPatch[]
): InstalledApp[] {
  if (patches.length === 0) return apps;
  const byId = new Map<string, AppEnrichmentPatch>();
  for (const patch of patches) {
    byId.set(patch.id, patch);
  }

  let changed = false;
  const next = apps.map((app) => {
    const patch = byId.get(app.id);
    if (!patch) return app;
    changed = true;
    const appSizeBytes = Math.max(app.appSizeBytes || 0, patch.appSizeBytes || 0);
    const cacheSizeBytes = Math.max(app.cacheSizeBytes || 0, patch.cacheSizeBytes || 0);
    const estimatedSizeBytes = Math.max(
      patch.estimatedSizeBytes || 0,
      appSizeBytes + cacheSizeBytes
    );
    const lastUsedAt =
      patch.lastUsedAt && app.lastUsedAt
        ? Math.max(patch.lastUsedAt, app.lastUsedAt)
        : patch.lastUsedAt ?? app.lastUsedAt;
    const iconDataUrl = patch.iconDataUrl || app.iconDataUrl;
    return {
      ...app,
      appSizeBytes,
      cacheSizeBytes,
      estimatedSizeBytes,
      lastUsedAt,
      iconDataUrl,
    };
  });

  return changed ? next : apps;
}

/**
 * Picks the next batch of unenriched apps, strictly prioritizing currently filtered/visible apps
 * (e.g., matching the user's active search query) before falling back to the rest of the list.
 */
export function pickNextEnrichmentBatch(
  filteredApps: InstalledApp[],
  allApps: InstalledApp[],
  enrichedIds: ReadonlySet<string>,
  batchSize = 20
): InstalledApp[] {
  if (batchSize <= 0) return [];
  const batch: InstalledApp[] = [];
  const seen = new Set<string>();

  for (const app of filteredApps) {
    if (batch.length >= batchSize) return batch;
    if (!enrichedIds.has(app.id) && !seen.has(app.id)) {
      seen.add(app.id);
      batch.push(app);
    }
  }

  for (const app of allApps) {
    if (batch.length >= batchSize) return batch;
    if (!enrichedIds.has(app.id) && !seen.has(app.id)) {
      seen.add(app.id);
      batch.push(app);
    }
  }

  return batch;
}
