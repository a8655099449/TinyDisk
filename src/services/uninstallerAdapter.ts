import type {
  AppEnrichmentPatch,
  CleanupExecutionResult,
  CleanupFailedItem,
  InstalledApp,
  LeftoverItem,
  UninstallExecutionResult,
} from '../types/uninstaller';
import { isTauriDesktop } from './scannerAdapter';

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

async function invokeUninstaller<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const invoker = getTauriInvoker();
  if (!invoker) {
    throw new Error(`Tauri runtime unavailable for command: ${cmd}`);
  }
  return invoker<T>(cmd, args);
}

// ============================================================================
// Crisp SVG Data-URI Icons for Web Preview Mock Apps
// ============================================================================

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const MOCK_ICONS = {
  adobe: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF3B30"/><stop offset="100%" stop-color="#C81E56"/></linearGradient></defs><rect width="36" height="36" rx="8" fill="url(#g)"/><path d="M13 11.5a6.5 6.5 0 1 0 0 13h2.2l-1.5-2.6H13a3.9 3.9 0 1 1 0-7.8c1.3 0 2.5.6 3.2 1.7l2.9 4.5c1.1 1.7 3 2.7 5 2.7a6.5 6.5 0 1 0 0-13h-2.2l1.5 2.6h.7a3.9 3.9 0 1 1 0 7.8c-1.3 0-2.5-.6-3.2-1.7L18 14.2c-1.1-1.7-3-2.7-5-2.7z" fill="#fff"/></svg>'
  ),
  wechat: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#07C160"/><ellipse cx="14.5" cy="16" rx="7.5" ry="6" fill="#fff"/><circle cx="12" cy="15.2" r="1.1" fill="#07C160"/><circle cx="17" cy="15.2" r="1.1" fill="#07C160"/><ellipse cx="22.2" cy="21" rx="6.2" ry="5" fill="#E8FFF1" stroke="#07C160" stroke-width="1"/><circle cx="20.3" cy="20.4" r="0.9" fill="#07C160"/><circle cx="24.2" cy="20.4" r="0.9" fill="#07C160"/></svg>'
  ),
  downloader: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2563EB"/><stop offset="100%" stop-color="#06B6D4"/></linearGradient></defs><rect width="36" height="36" rx="8" fill="url(#g)"/><path d="M18 9v12m0 0l-5-5m5 5l5-5M11 25h14" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>'
  ),
  notion: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#18181B"/><rect x="8" y="8" width="20" height="20" rx="3" fill="#fff"/><path d="M13 23V13h2.4l5.2 6.8V13H23v10h-2.3l-5.3-7v7H13z" fill="#18181B"/></svg>'
  ),
  photos: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#2563EB"/></linearGradient></defs><rect width="36" height="36" rx="8" fill="url(#g)"/><circle cx="13.5" cy="13.5" r="3" fill="#FDE047"/><path d="M7 26l7.2-8.2a1.6 1.6 0 0 1 2.4 0l3.8 4.4 2.8-3a1.5 1.5 0 0 1 2.2.1L29 26H7z" fill="#fff"/></svg>'
  ),
  video: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#EC4899"/></linearGradient></defs><rect width="36" height="36" rx="8" fill="url(#g)"/><polygon points="15,12 25,18 15,24" fill="#fff"/></svg>'
  ),
  nvidia: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#76B900"/><path d="M9 18c2.6-4.2 6.5-6.5 11.2-6.5 3.6 0 6.3 1.4 7.8 3.6-2.2 3.8-6.2 6.4-11.2 6.4-2.8 0-5.4-.9-7.8-3.5zm9.5-3.2a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z" fill="#fff"/></svg>'
  ),
  vcpp: svgDataUrl(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="#475569"/><rect x="8" y="8" width="9" height="9" rx="1.5" fill="#F87171"/><rect x="19" y="8" width="9" height="9" rx="1.5" fill="#4ADE80"/><rect x="8" y="19" width="9" height="9" rx="1.5" fill="#60A5FA"/><rect x="19" y="19" width="9" height="9" rx="1.5" fill="#FACC15"/></svg>'
  ),
};

// ============================================================================
// Web Preview Mock State (non-Tauri / AI Studio browser preview only)
// ============================================================================

const DAY_MS = 24 * 60 * 60 * 1000;

function buildInitialMockApps(): InstalledApp[] {
  const now = Date.now();
  return [
    {
      id: 'mock-adobe-cc',
      name: 'Adobe Creative Cloud',
      publisher: 'Adobe Inc.',
      version: '6.4.0.361',
      installDate: '2025-02-14',
      appSizeBytes: 1_842_000_000,
      cacheSizeBytes: 525_500_000,
      estimatedSizeBytes: 2_367_500_000,
      lastUsedAt: now - 162 * DAY_MS,
      iconDataUrl: MOCK_ICONS.adobe,
      appCategory: 'user',
      installLocation: 'C:\\Program Files\\Adobe\\Adobe Creative Cloud',
      uninstallCommand:
        '"C:\\Program Files\\Adobe\\Adobe Creative Cloud\\Utils\\Creative Cloud Uninstaller.exe"',
      quietUninstallCommand: '',
      registryKeyPath:
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Adobe Creative Cloud',
      registryHive: 'HKLM64',
      bundleId: '',
      isSystemComponent: false,
      isProtected: false,
      protectReason: '',
    },
    {
      id: 'mock-wechat',
      name: '微信 (WeChat)',
      publisher: 'Tencent Technology (Shenzhen) Company Limited',
      version: '3.9.12.51',
      installDate: '2025-03-08',
      appSizeBytes: 682_400_000,
      cacheSizeBytes: 498_400_000,
      estimatedSizeBytes: 1_180_800_000,
      lastUsedAt: now - 2 * 60 * 60 * 1000,
      iconDataUrl: MOCK_ICONS.wechat,
      appCategory: 'user',
      installLocation: 'C:\\Program Files\\Tencent\\WeChat',
      uninstallCommand: '"C:\\Program Files\\Tencent\\WeChat\\Uninstall.exe"',
      quietUninstallCommand: '',
      registryKeyPath:
        'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WeChat',
      registryHive: 'HKLM32',
      bundleId: '',
      isSystemComponent: false,
      isProtected: false,
      protectReason: '',
    },
    {
      id: 'mock-speed-downloader',
      name: '极速下载助手 Pro',
      publisher: 'FastLink Network Ltd.',
      version: '4.2.8',
      installDate: '2024-11-22',
      appSizeBytes: 315_600_000,
      cacheSizeBytes: 93_500_000,
      estimatedSizeBytes: 409_100_000,
      lastUsedAt: now - 385 * DAY_MS,
      iconDataUrl: MOCK_ICONS.downloader,
      appCategory: 'user',
      installLocation: 'C:\\Program Files (x86)\\FastLink\\SpeedDownloader',
      uninstallCommand: '"C:\\Program Files (x86)\\FastLink\\SpeedDownloader\\uninst.exe"',
      quietUninstallCommand: '',
      registryKeyPath:
        'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SpeedDownloader',
      registryHive: 'HKLM32',
      bundleId: '',
      isSystemComponent: false,
      isProtected: false,
      protectReason: '',
    },
    {
      id: 'mock-notion',
      name: 'Notion',
      publisher: 'Notion Labs, Inc.',
      version: '3.16.2',
      installDate: '2025-01-19',
      appSizeBytes: 248_900_000,
      cacheSizeBytes: 158_400_000,
      estimatedSizeBytes: 407_300_000,
      lastUsedAt: now - 4 * DAY_MS,
      iconDataUrl: MOCK_ICONS.notion,
      appCategory: 'user',
      installLocation: 'C:\\Users\\Demo\\AppData\\Local\\Programs\\Notion',
      uninstallCommand:
        '"C:\\Users\\Demo\\AppData\\Local\\Programs\\Notion\\Uninstall Notion.exe"',
      quietUninstallCommand: '',
      registryKeyPath: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Notion',
      registryHive: 'HKCU',
      bundleId: '',
      isSystemComponent: false,
      isProtected: false,
      protectReason: '',
    },
    {
      id: 'mock-system-photos',
      name: '照片 (Microsoft Photos)',
      publisher: 'Microsoft Corporation',
      version: '2025.11020.11001.0',
      installDate: '2024-09-01',
      appSizeBytes: 312_000_000,
      cacheSizeBytes: 128_000_000,
      estimatedSizeBytes: 440_000_000,
      lastUsedAt: now - 6 * DAY_MS,
      iconDataUrl: MOCK_ICONS.photos,
      appCategory: 'system_app',
      installLocation: 'C:\\Program Files\\WindowsApps\\Microsoft.Windows.Photos',
      uninstallCommand: '',
      quietUninstallCommand: '',
      registryKeyPath: '',
      registryHive: 'HKLM64',
      bundleId: '',
      isSystemComponent: false,
      isProtected: true,
      protectReason: '系统自带核心应用（照片与图库预览组件，已锁定禁止卸载防止系统异常）',
    },
    {
      id: 'mock-system-video',
      name: '电影和电视 (系统视频)',
      publisher: 'Microsoft Corporation',
      version: '10.24081.10111.0',
      installDate: '2024-09-01',
      appSizeBytes: 148_000_000,
      cacheSizeBytes: 42_000_000,
      estimatedSizeBytes: 190_000_000,
      lastUsedAt: now - 118 * DAY_MS,
      iconDataUrl: MOCK_ICONS.video,
      appCategory: 'system_app',
      installLocation: 'C:\\Program Files\\WindowsApps\\Microsoft.ZuneVideo',
      uninstallCommand: '',
      quietUninstallCommand: '',
      registryKeyPath: '',
      registryHive: 'HKLM64',
      bundleId: '',
      isSystemComponent: false,
      isProtected: true,
      protectReason: '系统自带媒体播放组件（视频解码与缩略图依赖，已锁定防止误卸载）',
    },
    {
      id: 'mock-nvidia-driver',
      name: 'NVIDIA Graphics Driver 560.94',
      publisher: 'NVIDIA Corporation',
      version: '560.94',
      installDate: '2025-01-05',
      appSizeBytes: 1_240_000_000,
      cacheSizeBytes: 185_000_000,
      estimatedSizeBytes: 1_425_000_000,
      lastUsedAt: now - 1 * DAY_MS,
      iconDataUrl: MOCK_ICONS.nvidia,
      appCategory: 'system_core',
      installLocation: 'C:\\Program Files\\NVIDIA Corporation\\Display.Driver',
      uninstallCommand:
        'C:\\Windows\\SysWOW64\\RunDll32.EXE "C:\\Program Files\\NVIDIA Corporation\\Installer2\\InstallerCore\\NVI2.DLL",UninstallPackage Display.Driver',
      quietUninstallCommand: '',
      registryKeyPath:
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{B2FE1952-0186-46C3-BAEC-A80AA35AC5B8}_Display.Driver',
      registryHive: 'HKLM64',
      bundleId: '',
      isSystemComponent: false,
      isProtected: true,
      protectReason: '显卡/声卡/芯片组核心硬件驱动（卸载可能导致黑屏或显示异常）',
    },
    {
      id: 'mock-vcpp-redist',
      name: 'Microsoft Visual C++ 2015-2022 Redistributable (x64)',
      publisher: 'Microsoft Corporation',
      version: '14.40.33810',
      installDate: '2024-10-12',
      appSizeBytes: 26_400_000,
      cacheSizeBytes: 0,
      estimatedSizeBytes: 26_400_000,
      lastUsedAt: null,
      iconDataUrl: MOCK_ICONS.vcpp,
      appCategory: 'system_core',
      installLocation: '',
      uninstallCommand: 'MsiExec.exe /X{2E15F519-4FDA-4834-B4EE-7EFCE7D8D4EE}',
      quietUninstallCommand: '',
      registryKeyPath:
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{2E15F519-4FDA-4834-B4EE-7EFCE7D8D4EE}',
      registryHive: 'HKLM64',
      bundleId: '',
      isSystemComponent: true,
      isProtected: true,
      protectReason: '系统核心运行库（卸载可能导致其他软件无法启动）',
    },
  ];
}

function buildInitialMockLeftovers(): Record<string, LeftoverItem[]> {
  return {
    'mock-adobe-cc': [
      {
        id: 'lo-adobe-1',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Local\\Adobe\\CreativeCloud',
        sizeBytes: 318_500_000,
        confidence: 'high',
        reason: '精确匹配应用本地缓存目录',
        requiresAdmin: false,
      },
      {
        id: 'lo-adobe-2',
        kind: 'dir',
        path: 'C:\\ProgramData\\Adobe\\CoreSync',
        sizeBytes: 142_800_000,
        confidence: 'high',
        reason: '系统级应用残留数据（ProgramData）',
        requiresAdmin: true,
      },
      {
        id: 'lo-adobe-3',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Roaming\\Adobe\\Common',
        sizeBytes: 64_200_000,
        confidence: 'medium',
        reason: '发布商共享目录匹配（可能含同厂商其他软件，请核对）',
        requiresAdmin: false,
      },
      {
        id: 'lo-adobe-4',
        kind: 'registry_key',
        path: 'HKLM\\SOFTWARE\\Adobe\\CreativeCloud',
        sizeBytes: 0,
        confidence: 'high',
        reason: '系统软件注册表配置残留键',
        requiresAdmin: true,
      },
      {
        id: 'lo-adobe-5',
        kind: 'startup_item',
        path: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run::AdobeCCXProcess',
        sizeBytes: 0,
        confidence: 'high',
        reason: '注册表开机自启项（指向应用安装目录）',
        requiresAdmin: false,
      },
    ],
    'mock-wechat': [
      {
        id: 'lo-wechat-1',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Roaming\\Tencent\\WeChat',
        sizeBytes: 412_000_000,
        confidence: 'high',
        reason: '精确匹配应用配置与缓存目录',
        requiresAdmin: false,
      },
      {
        id: 'lo-wechat-2',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Local\\Tencent\\WeChatUpdate',
        sizeBytes: 86_400_000,
        confidence: 'medium',
        reason: '应用名称关键词匹配（请核对后清理）',
        requiresAdmin: false,
      },
      {
        id: 'lo-wechat-3',
        kind: 'registry_key',
        path: 'HKCU\\Software\\Tencent\\WeChat',
        sizeBytes: 0,
        confidence: 'high',
        reason: '用户软件注册表残留键',
        requiresAdmin: false,
      },
      {
        id: 'lo-wechat-4',
        kind: 'shortcut',
        path: 'C:\\Users\\Demo\\Desktop\\微信.lnk',
        sizeBytes: 2048,
        confidence: 'high',
        reason: '桌面残留快捷方式',
        requiresAdmin: false,
      },
    ],
    'mock-speed-downloader': [
      {
        id: 'lo-speed-1',
        kind: 'dir',
        path: 'C:\\Program Files (x86)\\FastLink\\SpeedDownloader',
        sizeBytes: 315_600_000,
        confidence: 'high',
        reason: '应用主安装目录',
        requiresAdmin: true,
      },
      {
        id: 'lo-speed-2',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Roaming\\FastLink\\SpeedDownloader',
        sizeBytes: 74_300_000,
        confidence: 'high',
        reason: '用户配置与下载日志缓存',
        requiresAdmin: false,
      },
      {
        id: 'lo-speed-3',
        kind: 'registry_key',
        path: 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SpeedDownloader',
        sizeBytes: 0,
        confidence: 'high',
        reason: 'Windows 卸载注册表主项',
        requiresAdmin: true,
      },
      {
        id: 'lo-speed-4',
        kind: 'startup_item',
        path: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run::FastLinkDaemon',
        sizeBytes: 0,
        confidence: 'high',
        reason: '注册表开机自启驻留项',
        requiresAdmin: true,
      },
      {
        id: 'lo-speed-5',
        kind: 'shortcut',
        path: 'C:\\Users\\Demo\\Desktop\\极速下载助手 Pro.lnk',
        sizeBytes: 2450,
        confidence: 'high',
        reason: '桌面残留快捷方式',
        requiresAdmin: false,
      },
      {
        id: 'lo-speed-6',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Local\\FastLink',
        sizeBytes: 19_200_000,
        confidence: 'medium',
        reason: '发布商目录匹配（可能含同厂商其他软件，请核对）',
        requiresAdmin: false,
      },
    ],
    'mock-notion': [
      {
        id: 'lo-notion-1',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Roaming\\Notion',
        sizeBytes: 158_400_000,
        confidence: 'high',
        reason: '精确匹配应用离线缓存与数据库目录',
        requiresAdmin: false,
      },
      {
        id: 'lo-notion-2',
        kind: 'registry_key',
        path: 'HKCU\\Software\\Notion',
        sizeBytes: 0,
        confidence: 'high',
        reason: '用户软件注册表残留键',
        requiresAdmin: false,
      },
      {
        id: 'lo-notion-3',
        kind: 'shortcut',
        path: 'C:\\Users\\Demo\\Desktop\\Notion.lnk',
        sizeBytes: 1840,
        confidence: 'high',
        reason: '桌面残留快捷方式',
        requiresAdmin: false,
      },
    ],
    'mock-system-photos': [
      {
        id: 'lo-photos-1',
        kind: 'dir',
        path: 'C:\\Users\\Demo\\AppData\\Local\\Packages\\Microsoft.Windows.Photos\\LocalCache',
        sizeBytes: 128_000_000,
        confidence: 'high',
        reason: '照片应用缩略图与渲染缓存（可安全清理，不影响原图与系统）',
        requiresAdmin: false,
      },
    ],
  };
}

let mockAppsState: InstalledApp[] = buildInitialMockApps();
let mockLeftoversState: Record<string, LeftoverItem[]> = buildInitialMockLeftovers();

interface SessionAppsCacheEntry {
  apps: InstalledApp[];
  enrichedIds: Set<string>;
}

const sessionAppsCache = new Map<boolean, SessionAppsCacheEntry>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getCachedInstalledApps(includeSystem = false): SessionAppsCacheEntry | null {
  const entry = sessionAppsCache.get(includeSystem);
  if (!entry) return null;
  return {
    apps: entry.apps.map((app) => ({ ...app })),
    enrichedIds: new Set(entry.enrichedIds),
  };
}

export function updateCachedInstalledApps(
  includeSystem: boolean,
  apps: InstalledApp[],
  enrichedIds: ReadonlySet<string>
): void {
  sessionAppsCache.set(includeSystem, {
    apps: apps.map((app) => ({ ...app })),
    enrichedIds: new Set(enrichedIds),
  });
}

export function invalidateUninstallerCache(): void {
  sessionAppsCache.clear();
}

export function resetWebUninstallerMockState(): void {
  mockAppsState = buildInitialMockApps();
  mockLeftoversState = buildInitialMockLeftovers();
  sessionAppsCache.clear();
}

export async function listInstalledApps(
  includeSystem = false,
  forceRefresh = false
): Promise<InstalledApp[]> {
  if (!forceRefresh) {
    const cached = getCachedInstalledApps(includeSystem);
    if (cached) {
      return cached.apps;
    }
  }
  if (isTauriDesktop()) {
    const fresh = await invokeUninstaller<InstalledApp[]>('list_installed_apps', {
      includeSystem,
    });
    updateCachedInstalledApps(includeSystem, fresh, new Set());
    return fresh;
  }
  await delay(60);
  const mockList = mockAppsState
    .filter((app) => includeSystem || !app.isSystemComponent)
    .map((app) => ({ ...app }));
  updateCachedInstalledApps(
    includeSystem,
    mockList,
    new Set(mockList.map((app) => app.id))
  );
  return mockList;
}

export async function enrichInstalledApps(
  apps: InstalledApp[]
): Promise<AppEnrichmentPatch[]> {
  if (apps.length === 0) return [];
  if (isTauriDesktop()) {
    return invokeUninstaller<AppEnrichmentPatch[]>('enrich_installed_apps', {
      apps,
    });
  }
  return apps.map((app) => ({
    id: app.id,
    appSizeBytes: app.appSizeBytes,
    cacheSizeBytes: app.cacheSizeBytes,
    estimatedSizeBytes: app.estimatedSizeBytes,
    lastUsedAt: app.lastUsedAt,
    iconDataUrl: app.iconDataUrl,
  }));
}

export async function runStandardUninstall(
  app: InstalledApp
): Promise<UninstallExecutionResult> {
  invalidateUninstallerCache();
  if (isTauriDesktop()) {
    return invokeUninstaller<UninstallExecutionResult>('run_standard_uninstall', {
      app,
    });
  }
  if (app.isProtected) {
    throw new Error(`安全保护：禁止卸载受保护的系统应用或核心组件 (${app.protectReason})`);
  }
  await delay(320);
  mockAppsState = mockAppsState.filter((item) => item.id !== app.id);
  return {
    launched: true,
    exitedCleanly: true,
    exitCode: 0,
    message: `已模拟执行「${app.name}」原生卸载程序，正在为您深度扫描残留文件与注册表项。`,
  };
}

export async function scanAppLeftovers(
  app: InstalledApp,
  includeInstallDir = false
): Promise<LeftoverItem[]> {
  if (isTauriDesktop()) {
    return invokeUninstaller<LeftoverItem[]>('scan_app_leftovers', {
      app,
      includeInstallDir,
    });
  }
  await delay(240);
  const base = (mockLeftoversState[app.id] ?? []).map((item) => ({ ...item }));
  if (
    includeInstallDir &&
    app.installLocation &&
    !base.some((item) => item.path.toLowerCase() === app.installLocation.toLowerCase())
  ) {
    base.unshift({
      id: `lo-install-${app.id}`,
      kind: 'dir',
      path: app.installLocation,
      sizeBytes: app.appSizeBytes || app.estimatedSizeBytes,
      confidence: 'high',
      reason: '应用主安装目录',
      requiresAdmin: app.installLocation.toLowerCase().includes('program files'),
    });
  }
  return base;
}

export async function cleanAppLeftovers(
  items: LeftoverItem[],
  permanent = false,
  elevate = false
): Promise<CleanupExecutionResult> {
  invalidateUninstallerCache();
  if (isTauriDesktop()) {
    return invokeUninstaller<CleanupExecutionResult>('clean_app_leftovers', {
      items,
      permanent,
      elevate,
    });
  }
  await delay(280);
  const succeededIds: string[] = [];
  const failedItems: CleanupFailedItem[] = [];
  let freedBytes = 0;

  for (const item of items) {
    if (item.requiresAdmin && !elevate) {
      failedItems.push({
        id: item.id,
        path: item.path,
        error: '权限不足（需要管理员权限 UAC 才能清理该系统级路径或 HKLM 注册表项）',
        needsAdmin: true,
      });
    } else {
      succeededIds.push(item.id);
      freedBytes += item.sizeBytes;
    }
  }

  const succeededSet = new Set(succeededIds);
  for (const key of Object.keys(mockLeftoversState)) {
    mockLeftoversState[key] = mockLeftoversState[key].filter(
      (item) => !succeededSet.has(item.id)
    );
  }

  return {
    succeededIds,
    failedItems,
    freedBytes,
  };
}

export async function forceUninstallApp(
  app: InstalledApp,
  selectedLeftovers: LeftoverItem[],
  permanent = false,
  elevate = false
): Promise<CleanupExecutionResult> {
  invalidateUninstallerCache();
  if (isTauriDesktop()) {
    return invokeUninstaller<CleanupExecutionResult>('force_uninstall_app', {
      app,
      selectedLeftovers,
      permanent,
      elevate,
    });
  }
  if (app.isProtected) {
    throw new Error(`安全保护：禁止对受保护系统组件执行强制卸载 (${app.protectReason})`);
  }
  const result = await cleanAppLeftovers(selectedLeftovers, permanent, elevate);
  if (result.succeededIds.length > 0 || result.failedItems.length === 0) {
    mockAppsState = mockAppsState.filter((item) => item.id !== app.id);
  }
  return result;
}

export async function openAppInstallLocation(path: string): Promise<void> {
  if (isTauriDesktop()) {
    await invokeUninstaller<void>('open_app_install_location', { path });
    return;
  }
  await delay(80);
}
