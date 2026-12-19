import type {
  AppSortField,
  InstalledApp,
  LeftoverGroup,
  LeftoverGroupKey,
  LeftoverItem,
  RegistryHive,
} from '../types/uninstaller';

export const LARGE_APP_THRESHOLD_BYTES = 200 * 1024 * 1024; // 200 MB

export interface FilterInstalledAppsOptions {
  query: string;
  sortField: AppSortField;
  onlyLarge: boolean;
  includeSystem: boolean;
}

/**
 * Filter and sort installed applications for the uninstaller list view.
 */
export function filterAndSortInstalledApps(
  apps: InstalledApp[],
  options: FilterInstalledAppsOptions
): InstalledApp[] {
  const normalizedQuery = options.query.trim().toLowerCase();

  const filtered = apps.filter((app) => {
    if (!options.includeSystem && app.isSystemComponent) {
      return false;
    }
    if (options.onlyLarge && app.estimatedSizeBytes < LARGE_APP_THRESHOLD_BYTES) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const haystack = [
        app.name,
        app.publisher,
        app.version,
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
    if (options.sortField === 'size') {
      if (b.estimatedSizeBytes !== a.estimatedSizeBytes) {
        return b.estimatedSizeBytes - a.estimatedSizeBytes;
      }
      return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' });
    }
    if (options.sortField === 'installDate') {
      const dateA = normalizeDateKey(a.installDate);
      const dateB = normalizeDateKey(b.installDate);
      if (dateB !== dateA) {
        return dateB.localeCompare(dateA);
      }
      return b.estimatedSizeBytes - a.estimatedSizeBytes;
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
