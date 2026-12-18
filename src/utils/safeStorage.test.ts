import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSafeStorage,
  isEmbeddedIframe,
  isWebCompatibilityMode,
  shouldFallbackFromBrowserPickerError,
} from './safeStorage';

test('createSafeStorage uses underlying Storage when available', () => {
  const backing = new Map<string, string>();
  const mockStorage = {
    get length() {
      return backing.size;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    getItem(k: string) {
      return backing.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      backing.set(k, v);
    },
    removeItem(k: string) {
      backing.delete(k);
    },
    clear() {
      backing.clear();
    },
  } as Storage;

  const store = createSafeStorage(() => mockStorage);
  assert.equal(store.isUsingFallback(), false);

  store.setItem('tinydisk.isDark', 'true');
  assert.equal(store.getItem('tinydisk.isDark'), 'true');
  assert.equal(backing.get('tinydisk.isDark'), 'true');

  store.removeItem('tinydisk.isDark');
  assert.equal(store.getItem('tinydisk.isDark'), null);
});

test('createSafeStorage falls back cleanly to memory Map on SecurityError', () => {
  const store = createSafeStorage(() => {
    const err = new Error('The operation is insecure.');
    err.name = 'SecurityError';
    throw err;
  });

  assert.equal(store.isUsingFallback(), true);
  store.setItem('tinydisk.colorMode', 'classic');
  assert.equal(store.getItem('tinydisk.colorMode'), 'classic');
  store.removeItem('tinydisk.colorMode');
  assert.equal(store.getItem('tinydisk.colorMode'), null);
  store.setItem('k1', 'v1');
  store.clear();
  assert.equal(store.getItem('k1'), null);
});

test('isEmbeddedIframe detects cross-origin SecurityError and iframe self !== top', () => {
  const topWin = {} as Window;
  (topWin as { self: Window; top: Window }).self = topWin;
  (topWin as { self: Window; top: Window }).top = topWin;
  assert.equal(isEmbeddedIframe(topWin), false);

  const childWin = {
    self: {},
    top: {},
  } as unknown as Window;
  assert.equal(isEmbeddedIframe(childWin), true);

  const crossOriginWin = {
    get self() {
      return this;
    },
    get top() {
      const err = new Error('Blocked a frame with origin');
      err.name = 'SecurityError';
      throw err;
    },
  } as unknown as Window;
  assert.equal(isEmbeddedIframe(crossOriginWin), true);
  assert.equal(isWebCompatibilityMode(crossOriginWin), true);
});

test('shouldFallbackFromBrowserPickerError distinguishes AbortError from sandbox SecurityError', () => {
  const abortErr = new Error('The user aborted a request.');
  abortErr.name = 'AbortError';
  assert.equal(shouldFallbackFromBrowserPickerError(abortErr), false);

  const secErr = new Error("Cross origin sub frames aren't allowed to show a file picker.");
  secErr.name = 'SecurityError';
  assert.equal(shouldFallbackFromBrowserPickerError(secErr), true);

  const notAllowedErr = new Error('Not allowed in sandboxed iframe');
  notAllowedErr.name = 'NotAllowedError';
  assert.equal(shouldFallbackFromBrowserPickerError(notAllowedErr), true);
});
