import { isTauriDesktop } from '../services/scannerAdapter';

export interface SafeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  isUsingFallback(): boolean;
}

export function createSafeStorage(
  storageProvider: () => Storage | null | undefined
): SafeStorageLike {
  const memoryFallback = new Map<string, string>();
  let fallbackActive = false;

  const probe = (): Storage | null => {
    try {
      const target = storageProvider();
      if (!target) {
        fallbackActive = true;
        return null;
      }
      const probeKey = '__tinydisk_storage_probe__';
      target.setItem(probeKey, '1');
      target.removeItem(probeKey);
      fallbackActive = false;
      return target;
    } catch {
      fallbackActive = true;
      return null;
    }
  };

  return {
    getItem(key: string): string | null {
      try {
        const storage = storageProvider();
        if (storage) {
          const val = storage.getItem(key);
          if (val !== null) return val;
        }
      } catch {
        fallbackActive = true;
      }
      return memoryFallback.has(key) ? (memoryFallback.get(key) ?? null) : null;
    },

    setItem(key: string, value: string): void {
      memoryFallback.set(key, value);
      try {
        const storage = storageProvider();
        if (storage) {
          storage.setItem(key, value);
          return;
        }
      } catch {
        fallbackActive = true;
      }
    },

    removeItem(key: string): void {
      memoryFallback.delete(key);
      try {
        const storage = storageProvider();
        if (storage) {
          storage.removeItem(key);
        }
      } catch {
        fallbackActive = true;
      }
    },

    clear(): void {
      memoryFallback.clear();
      try {
        const storage = storageProvider();
        if (storage) {
          storage.clear();
        }
      } catch {
        fallbackActive = true;
      }
    },

    isUsingFallback(): boolean {
      if (fallbackActive) return true;
      return probe() === null;
    },
  };
}

export const safeLocalStorage: SafeStorageLike = createSafeStorage(() =>
  typeof window !== 'undefined' ? window.localStorage : null
);

export function isEmbeddedIframe(win?: Window | null): boolean {
  const target = win !== undefined ? win : typeof window !== 'undefined' ? window : null;
  if (!target) return false;
  try {
    return target.self !== target.top;
  } catch {
    // Cross-origin frame access throws SecurityError when embedded in an iframe
    return true;
  }
}

export function isWebCompatibilityMode(win?: Window | null): boolean {
  if (isTauriDesktop()) return false;
  const target = win !== undefined ? win : typeof window !== 'undefined' ? window : null;
  if (!target) return false;
  return isEmbeddedIframe(target) || typeof target.showDirectoryPicker !== 'function';
}

/**
 * Distinguishes an intentional user cancel (`AbortError`) from browser / cross-origin iframe
 * sandbox restrictions (`SecurityError`, `NotAllowedError`, cross-origin frame picker errors)
 * so the app silently falls back to `<input type="file" webkitdirectory>` instead of showing an error.
 */
export function shouldFallbackFromBrowserPickerError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const maybeErr = err as { name?: unknown; message?: unknown };
  const name = typeof maybeErr.name === 'string' ? maybeErr.name : '';
  const message = typeof maybeErr.message === 'string' ? maybeErr.message.toLowerCase() : '';

  if (name === 'AbortError' || message.includes('user aborted')) {
    return false;
  }

  if (
    name === 'SecurityError' ||
    name === 'NotAllowedError' ||
    name === 'TypeError' ||
    message.includes('cross origin') ||
    message.includes('cross-origin') ||
    message.includes('iframe') ||
    message.includes('sub frame') ||
    message.includes('security') ||
    message.includes('not allowed')
  ) {
    return true;
  }

  return true;
}
