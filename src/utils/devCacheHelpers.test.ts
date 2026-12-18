import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDevCachesFromTree,
  isProtectedSystemPathClient,
  normalizeSkipNamesList,
} from './devCacheHelpers.ts';
import { DRIVE_PRESETS } from '../data/presetDrives.ts';

describe('devCacheHelpers', () => {
  it('normalizes and deduplicates custom skip cache names case-insensitively', () => {
    const list = normalizeSkipNamesList([' node_modules ', 'NODE_MODULES', '', '.cache', '.pnpm-store']);
    assert.deepEqual(list, ['node_modules', '.cache', '.pnpm-store']);
  });

  it('extracts cleanable dev caches sorted by size descending from preset drive trees', () => {
    const caches = extractDevCachesFromTree(DRIVE_PRESETS.macos.root);
    assert.ok(caches.length >= 2, 'Should detect node_modules / target / Caches in macOS preset');
    for (let i = 1; i < caches.length; i++) {
      assert.ok(caches[i - 1].size >= caches[i].size);
    }
    assert.ok(caches.some((c) => c.name === 'target' || c.name === 'node_modules'));
  });

  it('blocks deletion of volume roots and core OS system directories', () => {
    assert.equal(isProtectedSystemPathClient('/'), true);
    assert.equal(isProtectedSystemPathClient('C:\\'), true);
    assert.equal(isProtectedSystemPathClient('C:\\Windows'), true);
    assert.equal(isProtectedSystemPathClient('/System'), true);
    assert.equal(isProtectedSystemPathClient('/Users/alex/Movies/clip.mp4'), false);
    assert.equal(isProtectedSystemPathClient('C:\\Users\\Dev\\project\\node_modules'), false);
  });
});
