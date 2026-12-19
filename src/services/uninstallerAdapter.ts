import type {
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
// Web Preview Mock State (non-Tauri / AI Studio browser preview only)
// ============================================================================

const INITIAL_MOCK_APPS: InstalledApp[] = [
  {
    id: 'mock-adobe-cc',
    name: 'Adobe Creative Cloud',
    publisher: 'Adobe Inc.',
    version: '6.4.0.361',
    installDate: '2025-02-14',
    estimatedSizeBytes: 1_842_000_000,
    installLocation: 'C:\\Program Files\\Adobe\\Adobe Creative Cloud',
    uninstallCommand: '"C:\\Program Files\\Adobe\\Adobe Creative Cloud\\Utils\\Creative Cloud Uninstaller.exe"',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Adobe Creative Cloud',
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
    estimatedSizeBytes: 682_400_000,
    installLocation: 'C:\\Program Files\\Tencent\\WeChat',
    uninstallCommand: '"C:\\Program Files\\Tencent\\WeChat\\Uninstall.exe"',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WeChat',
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
    estimatedSizeBytes: 315_600_000,
    installLocation: 'C:\\Program Files (x86)\\FastLink\\SpeedDownloader',
    uninstallCommand: '"C:\\Program Files (x86)\\FastLink\\SpeedDownloader\\uninst.exe"',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SpeedDownloader',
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
    estimatedSizeBytes: 248_900_000,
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
    id: 'mock-nvidia-driver',
    name: 'NVIDIA Graphics Driver 560.94',
    publisher: 'NVIDIA Corporation',
    version: '560.94',
    installDate: '2025-01-05',
    estimatedSizeBytes: 1_240_000_000,
    installLocation: 'C:\\Program Files\\NVIDIA Corporation\\Display.Driver',
    uninstallCommand: 'C:\\Windows\\SysWOW64\\RunDll32.EXE "C:\\Program Files\\NVIDIA Corporation\\Installer2\\InstallerCore\\NVI2.DLL",UninstallPackage Display.Driver',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{B2FE1952-0186-46C3-BAEC-A80AA35AC5B8}_Display.Driver',
    registryHive: 'HKLM64',
    bundleId: '',
    isSystemComponent: false,
    isProtected: true,
    protectReason: '显卡/声卡/芯片组核心硬件驱动',
  },
  {
    id: 'mock-vcpp-redist',
    name: 'Microsoft Visual C++ 2015-2022 Redistributable (x64)',
    publisher: 'Microsoft Corporation',
    version: '14.40.33810',
    installDate: '2024-10-12',
    estimatedSizeBytes: 26_400_000,
    installLocation: '',
    uninstallCommand: 'MsiExec.exe /X{2E15F519-4FDA-4834-B4EE-7EFCE7D8D4EE}',
    quietUninstallCommand: '',
    registryKeyPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{2E15F519-4FDA-4834-B4EE-7EFCE7D8D4EE}',
    registryHive: 'HKLM64',
    bundleId: '',
    isSystemComponent: true,
    isProtected: true,
    protectReason: '系统核心运行库（卸载可能导致其他软件无法启动）',
  },
];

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
  };
}

let mockAppsState: InstalledApp[] = INITIAL_MOCK_APPS.map((a) => ({ ...a }));
let mockLeftoversState: Record<string, LeftoverItem[]> = buildInitialMockLeftovers();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resetWebUninstallerMockState(): void {
  mockAppsState = INITIAL_MOCK_APPS.map((a) => ({ ...a }));
  mockLeftoversState = buildInitialMockLeftovers();
}

export async function listInstalledApps(includeSystem = false): Promise<InstalledApp[]> {
  if (isTauriDesktop()) {
    return invokeUninstaller<InstalledApp[]>('list_installed_apps', {
      includeSystem,
    });
  }
  await delay(140);
  return mockAppsState
    .filter((app) => includeSystem || !app.isSystemComponent)
    .map((app) => ({ ...app }));
}

export async function runStandardUninstall(
  app: InstalledApp
): Promise<UninstallExecutionResult> {
  if (isTauriDesktop()) {
    return invokeUninstaller<UninstallExecutionResult>('run_standard_uninstall', {
      app,
    });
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
      sizeBytes: app.estimatedSizeBytes,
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
