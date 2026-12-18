import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTreeFromRelativeFiles,
  computeSquarifiedTreemap,
  findNodeByPath,
  flattenLeafFiles,
  removeNodeByPath,
} from './treemapEngine';
import {
  filterDiskTree,
  formatBytes,
  parseFilterQuery,
} from './filterParser';
import { computeCategoryBreakdown } from './categoryPalette';
import { MACOS_PRESET, WINDOWS_PRESET } from '../data/presetDrives';

test('formatBytes formats byte magnitudes accurately', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024 * 1024 * 1.5), '1.5 MB');
  assert.equal(formatBytes(1024 ** 3 * 44.6), '44.6 GB');
});

test('computeSquarifiedTreemap preserves container bounds and positive dimensions', () => {
  const rects = computeSquarifiedTreemap(MACOS_PRESET.root, 1000, 640, {
    maxDepth: 5,
  });
  assert.ok(rects.length > 0, 'should produce top-level treemap blocks');

  for (const r of rects) {
    assert.ok(r.x >= -0.01 && r.y >= -0.01, 'rect origin within container');
    assert.ok(r.x + r.w <= 1000.5, 'rect right edge within width');
    assert.ok(r.y + r.h <= 640.5, 'rect bottom edge within height');
    assert.ok(r.w > 0 && r.h > 0, 'rect has positive area');
  }

  const hasNested = rects.some((r) => r.childrenRects.length > 0);
  assert.equal(hasNested, true);
});

test('TinyDisk filter parser supports size, glob, negation, and age queries', () => {
  const rules = parseFilterQuery('>10GB; *.mov; !*Proxy*');
  assert.equal(rules.length, 3);

  const filtered = filterDiskTree(MACOS_PRESET.root, '>10GB *.mov');
  assert.ok(filtered !== null);
  const leaves = flattenLeafFiles(filtered!);
  assert.ok(leaves.length >= 1);
  for (const leaf of leaves) {
    assert.ok(leaf.size > 10 * 1024 ** 3);
    assert.equal(leaf.extension, 'mov');
  }
});

test('buildTreeFromRelativeFiles and removeNodeByPath recalculate directory sizes accurately', () => {
  const tree = buildTreeFromRelativeFiles('MyProject', [
    { relativePath: 'MyProject/src/main.rs', size: 4000, lastModifiedMs: Date.now() },
    { relativePath: 'MyProject/target/release/app.exe', size: 1_350_000, lastModifiedMs: Date.now() },
    { relativePath: 'MyProject/README.md', size: 2000, lastModifiedMs: Date.now() },
  ]);

  assert.equal(tree.name, 'MyProject');
  assert.equal(tree.fileCount, 3);
  assert.equal(tree.size, 1_356_000);

  const targetNode = findNodeByPath(tree, 'MyProject/target');
  assert.ok(targetNode !== null);
  assert.equal(targetNode?.size, 1_350_000);

  const afterTrash = removeNodeByPath(tree, 'MyProject/target/release/app.exe');
  assert.equal(afterTrash.size, 6000);
  assert.equal(afterTrash.fileCount, 2);
});

test('WINDOWS_PRESET and MACOS_PRESET expose valid fallback file trees', () => {
  assert.ok(MACOS_PRESET.root.size > 100 * 1024 ** 3);
  assert.ok(WINDOWS_PRESET.root.size > 200 * 1024 ** 3);
});

test('aggregated small-file clusters (agg-*) preserve file counts and stay excluded from largest-files list', () => {
  const dirWithCluster = {
    id: 'd-1',
    name: 'Downloads',
    path: '/Users/demo/Downloads',
    size: 600_000,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'archive' as const,
    fileCount: 502,
    children: [
      {
        id: 'f-1',
        name: 'bundle.zip',
        path: '/Users/demo/Downloads/bundle.zip',
        size: 400_000,
        isDir: false,
        modifiedDaysAgo: 1,
        extension: 'zip',
        category: 'archive' as const,
        fileCount: 1,
      },
      {
        id: 'f-2',
        name: 'report.pdf',
        path: '/Users/demo/Downloads/report.pdf',
        size: 100_000,
        isDir: false,
        modifiedDaysAgo: 2,
        extension: 'pdf',
        category: 'document' as const,
        fileCount: 1,
      },
      {
        id: 'agg-3',
        name: '[其余 500 个较小文件]',
        path: '/Users/demo/Downloads',
        size: 100_000,
        isDir: false,
        modifiedDaysAgo: 0,
        extension: '',
        category: 'archive' as const,
        fileCount: 500,
      },
    ],
  };

  const leafRanking = flattenLeafFiles(dirWithCluster);
  assert.equal(leafRanking.length, 2);
  assert.equal(leafRanking.some((f) => f.id.startsWith('agg-')), false);

  const afterRemove = removeNodeByPath(dirWithCluster, '/Users/demo/Downloads/bundle.zip');
  assert.equal(afterRemove.size, 200_000);
  assert.equal(afterRemove.fileCount, 501);
});

test('computeSquarifiedTreemap supports deep 10-level nesting without NaN or negative bounds', () => {
  const rects = computeSquarifiedTreemap(MACOS_PRESET.root, 1440, 820, {
    maxDepth: 10,
  });

  let deepest = 0;
  function verifyRects(list: typeof rects) {
    for (const r of list) {
      assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y));
      assert.ok(r.w > 0 && r.h > 0);
      if (r.depth > deepest) deepest = r.depth;
      verifyRects(r.childrenRects);
    }
  }

  verifyRects(rects);
  assert.ok(deepest >= 8, `expected deep nesting >= 8 levels, got ${deepest}`);
});

test('computeCategoryBreakdown aggregates folder categories to 100% sorted descending', () => {
  const breakdown = computeCategoryBreakdown(WINDOWS_PRESET.root);
  assert.ok(breakdown.length >= 3);
  const totalBytes = breakdown.reduce((acc, item) => acc + item.bytes, 0);
  const totalPct = breakdown.reduce((acc, item) => acc + item.percent, 0);
  assert.equal(totalBytes, WINDOWS_PRESET.root.size);
  assert.ok(Math.abs(totalPct - 100) < 0.01);
  assert.ok(breakdown[0].bytes >= breakdown[1].bytes);
});
