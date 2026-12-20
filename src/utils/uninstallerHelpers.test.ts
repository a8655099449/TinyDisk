import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstalledApp, LeftoverItem } from '../types/uninstaller';
import {
  LARGE_APP_THRESHOLD_BYTES,
  filterAndSortInstalledApps,
  formatInstallDate,
  formatLastUsedRelative,
  getAppCategoryLabel,
  getAppSizeBreakdown,
  getDefaultSelectedLeftoverIds,
  getRegistryHiveLabel,
  groupLeftoversByCategory,
  isLongUnusedApp,
  mergeAppEnrichmentPatches,
  pickNextEnrichmentBatch,
  summarizeSelectedLeftovers,
} from './uninstallerHelpers';

const NOW_MS = Date.UTC(2026, 11, 19, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

const SAMPLE_APPS: InstalledApp[] = [
  {
    id: 'app-1',
    name: 'Notion',
    publisher: 'Notion Labs, Inc.',
    version: '3.14.0',
    installDate: '20250112',
    estimatedSizeBytes: 360 * 1024 * 1024,
    appSizeBytes: 200 * 1024 * 1024,
    cacheSizeBytes: 160 * 1024 * 1024,
    lastUsedAt: NOW_MS - 3 * DAY_MS,
    iconDataUrl: '',
    appCategory: 'user',
    installLocation: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\Notion',
    uninstallCommand: '"C:\\Users\\Demo\\AppData\\Local\\Programs\\Notion\\Uninstall Notion.exe"',
    quietUninstallCommand: '',
    registryKeyPath: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Notion',
    registryHive: 'HKCU',
    bundleId: '',
    isSystemComponent: false,
    isProtected: false,
    protectReason: '',
  },
  {
    id: 'app-2',
    name: 'Adobe Creative Cloud',
    publisher: 'Adobe Inc.',
    version: '6.4.0',
    installDate: '20250318',
    estimatedSizeBytes: 2340 * 1024 * 1024,
    appSizeBytes: 1840 * 1024 * 1024,
    cacheSizeBytes: 500 * 1024 * 1024,
    lastUsedAt: NOW_MS - 195 * DAY_MS,
    iconDataUrl: '',
    appCategory: 'user',
    installLocation: 'C:\\Program Files\\Adobe\\Adobe Creative Cloud',
    uninstallCommand: '"C:\\Program Files\\Adobe\\Uninstall.exe"',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AdobeCC',
    registryHive: 'HKLM64',
    bundleId: '',
    isSystemComponent: false,
    isProtected: false,
    protectReason: '',
  },
  {
    id: 'app-3',
    name: 'Tiny Helper',
    publisher: 'Small Dev',
    version: '1.2.0',
    installDate: '20240501',
    estimatedSizeBytes: 42 * 1024 * 1024,
    appSizeBytes: 30 * 1024 * 1024,
    cacheSizeBytes: 12 * 1024 * 1024,
    lastUsedAt: NOW_MS - 410 * DAY_MS,
    iconDataUrl: '',
    appCategory: 'user',
    installLocation: 'C:\\Program Files (x86)\\TinyHelper',
    uninstallCommand: '',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TinyHelper',
    registryHive: 'HKLM32',
    bundleId: '',
    isSystemComponent: false,
    isProtected: false,
    protectReason: '',
  },
  {
    id: 'app-sys',
    name: 'Microsoft Visual C++ 2015-2022 Redistributable (x64)',
    publisher: 'Microsoft Corporation',
    version: '14.40.33810',
    installDate: '20241120',
    estimatedSizeBytes: 25 * 1024 * 1024,
    appSizeBytes: 25 * 1024 * 1024,
    cacheSizeBytes: 0,
    lastUsedAt: null,
    iconDataUrl: '',
    appCategory: 'system_core',
    installLocation: '',
    uninstallCommand: 'MsiExec.exe /X{GUID}',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VCpp',
    registryHive: 'HKLM64',
    bundleId: '',
    isSystemComponent: true,
    isProtected: true,
    protectReason: '系统核心运行库',
  },
];

const SAMPLE_LEFTOVERS: LeftoverItem[] = [
  {
    id: 'lo-1',
    kind: 'dir',
    path: 'C:\\Users\\Demo\\AppData\\Roaming\\Notion',
    sizeBytes: 120 * 1024 * 1024,
    confidence: 'high',
    reason: '用户配置目录残留',
    requiresAdmin: false,
  },
  {
    id: 'lo-2',
    kind: 'file',
    path: 'C:\\Users\\Demo\\AppData\\Local\\NotionLabs\\cache.db',
    sizeBytes: 18 * 1024 * 1024,
    confidence: 'medium',
    reason: '按发行商关键词匹配，请核对',
    requiresAdmin: false,
  },
  {
    id: 'lo-3',
    kind: 'registry_key',
    path: 'HKLM\\SOFTWARE\\Notion',
    sizeBytes: 0,
    confidence: 'high',
    reason: '系统软件注册表残留键',
    requiresAdmin: true,
  },
  {
    id: 'lo-4',
    kind: 'startup_item',
    path: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run::Notion',
    sizeBytes: 0,
    confidence: 'high',
    reason: '开机自启动项残留',
    requiresAdmin: false,
  },
  {
    id: 'lo-5',
    kind: 'shortcut',
    path: 'C:\\Users\\Demo\\Desktop\\Notion.lnk',
    sizeBytes: 2048,
    confidence: 'high',
    reason: '桌面残留快捷方式',
    requiresAdmin: false,
  },
];

test('filterAndSortInstalledApps hides system components by default and sorts by size desc', () => {
  const result = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'size',
    onlyLarge: false,
    includeSystem: false,
    nowMs: NOW_MS,
  });

  assert.deepEqual(
    result.map((item) => item.id),
    ['app-2', 'app-1', 'app-3']
  );
});

test('filterAndSortInstalledApps supports onlyLarge (>200MB), onlyUnused (>90d), cacheSize & lastUsed sorting', () => {
  const largeOnly = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'size',
    onlyLarge: true,
    includeSystem: true,
    nowMs: NOW_MS,
  });
  assert.ok(largeOnly.every((item) => item.estimatedSizeBytes >= LARGE_APP_THRESHOLD_BYTES));
  assert.deepEqual(
    largeOnly.map((item) => item.id),
    ['app-2', 'app-1']
  );

  const unusedOnly = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'lastUsed',
    onlyLarge: false,
    onlyUnused: true,
    includeSystem: true,
    nowMs: NOW_MS,
  });
  // Oldest lastUsed first: app-3 (410d) -> app-2 (195d)
  assert.deepEqual(
    unusedOnly.map((item) => item.id),
    ['app-3', 'app-2']
  );

  const byCache = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'cacheSize',
    onlyLarge: false,
    includeSystem: false,
    nowMs: NOW_MS,
  });
  assert.deepEqual(
    byCache.map((item) => item.id),
    ['app-2', 'app-1', 'app-3']
  );

  const byPublisher = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: 'microsoft',
    sortField: 'name',
    onlyLarge: false,
    includeSystem: true,
    nowMs: NOW_MS,
  });
  assert.deepEqual(
    byPublisher.map((item) => item.id),
    ['app-sys']
  );
});

test('formatLastUsedRelative, isLongUnusedApp, getAppSizeBreakdown, and getAppCategoryLabel work accurately', () => {
  const recent = formatLastUsedRelative(NOW_MS - 3 * DAY_MS, NOW_MS);
  assert.equal(recent.label, '3 天前使用');
  assert.equal(recent.isStale, false);

  const staleMonths = formatLastUsedRelative(NOW_MS - 195 * DAY_MS, NOW_MS);
  assert.equal(staleMonths.label, '6 个月未用');
  assert.equal(staleMonths.isStale, true);

  const staleYears = formatLastUsedRelative(NOW_MS - 410 * DAY_MS, NOW_MS);
  assert.equal(staleYears.label, '超 1 年未用');
  assert.equal(staleYears.isStale, true);

  const unknown = formatLastUsedRelative(null, NOW_MS);
  assert.equal(unknown.label, '未记录使用时间');
  assert.equal(unknown.isStale, false);

  assert.equal(isLongUnusedApp(SAMPLE_APPS[0], NOW_MS), false);
  assert.equal(isLongUnusedApp(SAMPLE_APPS[1], NOW_MS), true);
  assert.equal(isLongUnusedApp(SAMPLE_APPS[3], NOW_MS), false);

  const breakdown = getAppSizeBreakdown(SAMPLE_APPS[0]);
  assert.equal(breakdown.appBytes, 200 * 1024 * 1024);
  assert.equal(breakdown.cacheBytes, 160 * 1024 * 1024);
  assert.equal(breakdown.totalBytes, 360 * 1024 * 1024);

  assert.equal(getAppCategoryLabel('system_app', true), '系统自带应用');
  assert.equal(getAppCategoryLabel('system_core', true), '系统核心组件');
  assert.equal(getAppCategoryLabel('user', false), '');
});

test('groupLeftoversByCategory splits leftovers into disk, registry, and startup buckets', () => {
  const groups = groupLeftoversByCategory(SAMPLE_LEFTOVERS);
  assert.deepEqual(
    groups.map((g) => g.key),
    ['disk', 'registry', 'startup']
  );
  assert.deepEqual(
    groups[0].items.map((item) => item.id),
    ['lo-1', 'lo-2']
  );
  assert.deepEqual(
    groups[1].items.map((item) => item.id),
    ['lo-3']
  );
  assert.deepEqual(
    groups[2].items.map((item) => item.id),
    ['lo-5', 'lo-4']
  );
});

test('getDefaultSelectedLeftoverIds selects only high-confidence items and summarizes bytes', () => {
  const selected = getDefaultSelectedLeftoverIds(SAMPLE_LEFTOVERS);
  assert.equal(selected.has('lo-1'), true);
  assert.equal(selected.has('lo-2'), false);
  assert.equal(selected.has('lo-3'), true);
  assert.equal(selected.has('lo-4'), true);
  assert.equal(selected.has('lo-5'), true);

  const summary = summarizeSelectedLeftovers(SAMPLE_LEFTOVERS, selected);
  assert.equal(summary.count, 4);
  assert.equal(summary.totalBytes, 120 * 1024 * 1024 + 2048);
});

test('formatInstallDate and getRegistryHiveLabel format metadata cleanly', () => {
  assert.equal(formatInstallDate('20250318'), '2025-03-18');
  assert.equal(formatInstallDate(''), '未知日期');
  assert.equal(getRegistryHiveLabel('HKLM64'), '64位');
  assert.equal(getRegistryHiveLabel('HKLM32'), '32位');
  assert.equal(getRegistryHiveLabel('HKCU'), '当前用户');
  assert.equal(getRegistryHiveLabel('macOS'), 'macOS');
});

test('pickNextEnrichmentBatch prioritizes filtered apps first, skips enriched, and respects batchSize', () => {
  // User searches for Tiny Helper (app-3) while app-1 is already enriched
  const filtered = [SAMPLE_APPS[2]];
  const enriched = new Set<string>(['app-1']);

  const batch = pickNextEnrichmentBatch(filtered, SAMPLE_APPS, enriched, 2);
  assert.deepEqual(
    batch.map((item) => item.id),
    ['app-3', 'app-2']
  );

  // Deduplicates when filtered overlaps allApps and respects zero batchSize
  const fullBatch = pickNextEnrichmentBatch(
    [SAMPLE_APPS[2], SAMPLE_APPS[2]],
    SAMPLE_APPS,
    enriched,
    10
  );
  assert.deepEqual(
    fullBatch.map((item) => item.id),
    ['app-3', 'app-2', 'app-sys']
  );
  assert.deepEqual(pickNextEnrichmentBatch(filtered, SAMPLE_APPS, enriched, 0), []);
});

test('mergeAppEnrichmentPatches merges icons, cache/body sizes, and latest lastUsedAt cleanly', () => {
  const newerTs = NOW_MS - DAY_MS;
  const olderTs = NOW_MS - 30 * DAY_MS;
  const merged = mergeAppEnrichmentPatches(SAMPLE_APPS, [
    {
      id: 'app-1',
      appSizeBytes: 250 * 1024 * 1024,
      cacheSizeBytes: 180 * 1024 * 1024,
      estimatedSizeBytes: 430 * 1024 * 1024,
      lastUsedAt: olderTs, // older than existing NOW_MS - 3d; should keep newer existing timestamp
      iconDataUrl: 'data:image/png;base64,AAA',
    },
    {
      id: 'app-sys',
      appSizeBytes: 25 * 1024 * 1024,
      cacheSizeBytes: 5 * 1024 * 1024,
      estimatedSizeBytes: 30 * 1024 * 1024,
      lastUsedAt: newerTs, // replaces null
      iconDataUrl: 'data:image/png;base64,BBB',
    },
  ]);

  const app1 = merged.find((a) => a.id === 'app-1')!;
  assert.equal(app1.appSizeBytes, 250 * 1024 * 1024);
  assert.equal(app1.cacheSizeBytes, 180 * 1024 * 1024);
  assert.equal(app1.estimatedSizeBytes, 430 * 1024 * 1024);
  assert.equal(app1.lastUsedAt, NOW_MS - 3 * DAY_MS);
  assert.equal(app1.iconDataUrl, 'data:image/png;base64,AAA');

  const appSys = merged.find((a) => a.id === 'app-sys')!;
  assert.equal(appSys.cacheSizeBytes, 5 * 1024 * 1024);
  assert.equal(appSys.estimatedSizeBytes, 30 * 1024 * 1024);
  assert.equal(appSys.lastUsedAt, newerTs);
  assert.equal(appSys.iconDataUrl, 'data:image/png;base64,BBB');

  // Untouched app reference is preserved
  assert.strictEqual(merged[1], SAMPLE_APPS[1]);
  // Empty patches returns original array reference
  assert.strictEqual(mergeAppEnrichmentPatches(SAMPLE_APPS, []), SAMPLE_APPS);
});

