import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstalledApp, LeftoverItem } from '../types/uninstaller';
import {
  LARGE_APP_THRESHOLD_BYTES,
  filterAndSortInstalledApps,
  formatInstallDate,
  getDefaultSelectedLeftoverIds,
  getRegistryHiveLabel,
  groupLeftoversByCategory,
  summarizeSelectedLeftovers,
} from './uninstallerHelpers';

const SAMPLE_APPS: InstalledApp[] = [
  {
    id: 'app-1',
    name: 'Notion',
    publisher: 'Notion Labs, Inc.',
    version: '3.14.0',
    installDate: '20250112',
    estimatedSizeBytes: 260 * 1024 * 1024,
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
    estimatedSizeBytes: 1840 * 1024 * 1024,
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
  });

  assert.deepEqual(
    result.map((item) => item.id),
    ['app-2', 'app-1', 'app-3']
  );
});

test('filterAndSortInstalledApps supports onlyLarge (>200MB), search query, includeSystem, and sort modes', () => {
  const largeOnly = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'size',
    onlyLarge: true,
    includeSystem: true,
  });
  assert.ok(largeOnly.every((item) => item.estimatedSizeBytes >= LARGE_APP_THRESHOLD_BYTES));
  assert.deepEqual(
    largeOnly.map((item) => item.id),
    ['app-2', 'app-1']
  );

  const byPublisher = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: 'microsoft',
    sortField: 'name',
    onlyLarge: false,
    includeSystem: true,
  });
  assert.deepEqual(
    byPublisher.map((item) => item.id),
    ['app-sys']
  );

  const byDate = filterAndSortInstalledApps(SAMPLE_APPS, {
    query: '',
    sortField: 'installDate',
    onlyLarge: false,
    includeSystem: false,
  });
  assert.deepEqual(
    byDate.map((item) => item.id),
    ['app-2', 'app-1', 'app-3']
  );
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
