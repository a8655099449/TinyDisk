import { isTauriDesktop } from '../services/scannerAdapter';
import { isWebCompatibilityMode } from '../utils/safeStorage';

export const APP_NAME = 'TinyDisk';
export const APP_VERSION = '0.1.1';

const envRepo =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env !== 'undefined' &&
  typeof import.meta.env.VITE_GITHUB_REPO === 'string'
    ? import.meta.env.VITE_GITHUB_REPO.trim()
    : '';

export const DEFAULT_GITHUB_REPO = envRepo || 'a8655099449/TinyDisk';

export type RuntimeCarrier = 'lite-tauri' | 'web-compat' | 'web';

export function detectRuntimeCarrier(): RuntimeCarrier {
  if (isTauriDesktop()) return 'lite-tauri';
  if (isWebCompatibilityMode()) return 'web-compat';
  return 'web';
}

export function getRuntimeCarrierLabel(carrier: RuntimeCarrier): string {
  switch (carrier) {
    case 'lite-tauri':
      return 'Tauri 原生桌面版';
    case 'web-compat':
      return 'Web 兼容模式 (iframe / 沙箱)';
    case 'web':
      return 'Web 浏览器模式';
  }
}
