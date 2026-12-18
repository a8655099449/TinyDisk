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
import {
  buildProgressivePreviewSnapshot,
  computeScanProgressPercent,
  mergeSubtreeByPath,
  needsDeeperSubtree,
} from './scanProgress';
import { MACOS_PRESET, WINDOWS_PRESET } from '../data/presetDrives';
import { DiskNode } from '../types/disk';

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

test('computeScanProgressPercent handles determinate clamping, completion, and indeterminate states', () => {
  assert.equal(computeScanProgressPercent(500, 0), null);
  assert.equal(computeScanProgressPercent(500, undefined), null);
  assert.equal(computeScanProgressPercent(0, 1000), 1);
  assert.equal(computeScanProgressPercent(500, 1000), 50);
  assert.equal(computeScanProgressPercent(1200, 1000), 99);
  assert.equal(computeScanProgressPercent(800, 1000, true), 100);
});

test('rolling 5-level perspective: root renders max 5 layers, drilling into layer-5 folder reveals 5 more layers', () => {
  function maxRenderedDepth(list: ReturnType<typeof computeSquarifiedTreemap>): number {
    let deepest = 0;
    for (const r of list) {
      if (r.depth > deepest) deepest = r.depth;
      const sub = maxRenderedDepth(r.childrenRects);
      if (sub > deepest) deepest = sub;
    }
    return deepest;
  }

  // At Macintosh HD root with maxDepth = 5, perspective is strictly capped at 5 levels
  const rootRects = computeSquarifiedTreemap(MACOS_PRESET.root, 1200, 760, { maxDepth: 5 });
  assert.equal(maxRenderedDepth(rootRects), 5);

  // Drill into layer-5 directory com.docker.docker -> should expand 5 MORE levels (Data > vms > 0 > data > Docker.raw)
  const dockerDir = findNodeByPath(
    MACOS_PRESET.root,
    'Macintosh HD/Users/alex/Library/Containers/com.docker.docker'
  );
  assert.ok(dockerDir !== null && dockerDir.isDir);
  const drilledRects = computeSquarifiedTreemap(dockerDir!, 1200, 760, { maxDepth: 5 });
  assert.equal(maxRenderedDepth(drilledRects), 5);

  // Also verify WINDOWS_PRESET layer-5 folder Cyberpunk 2077 drills into 5 more layers
  const cpDir = findNodeByPath(
    WINDOWS_PRESET.root,
    'Windows (C:)/Program Files (x86)/Steam/steamapps/common/Cyberpunk 2077'
  );
  assert.ok(cpDir !== null && cpDir.isDir);
  const cpDrilled = computeSquarifiedTreemap(cpDir!, 1200, 760, { maxDepth: 5 });
  assert.equal(maxRenderedDepth(cpDrilled), 5);
});

test('needsDeeperSubtree and mergeSubtreeByPath seamlessly splice deeper subtrees while preserving root', () => {
  const truncatedLeaf: DiskNode = {
    id: 'd-5',
    name: 'deep-folder',
    path: '/root/a/deep-folder',
    size: 500_000,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 2,
    hasMoreChildren: true,
  };
  const root: DiskNode = {
    id: 'd-0',
    name: 'root',
    path: '/root',
    size: 500_000,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 2,
    children: [
      {
        id: 'd-1',
        name: 'a',
        path: '/root/a',
        size: 500_000,
        isDir: true,
        modifiedDaysAgo: 0,
        extension: '',
        category: 'other',
        fileCount: 2,
        children: [truncatedLeaf],
      },
    ],
  };

  assert.equal(needsDeeperSubtree(truncatedLeaf, 5), true);

  const expandedSubtree: DiskNode = {
    ...truncatedLeaf,
    hasMoreChildren: false,
    children: [
      {
        id: 'f-99',
        name: 'payload.bin',
        path: '/root/a/deep-folder/payload.bin',
        size: 500_000,
        isDir: false,
        modifiedDaysAgo: 1,
        extension: 'bin',
        category: 'other',
        fileCount: 1,
      },
    ],
  };

  const merged = mergeSubtreeByPath(root, '/root/a/deep-folder', expandedSubtree);
  const resolved = findNodeByPath(merged, '/root/a/deep-folder');
  assert.ok(resolved !== null);
  assert.equal(needsDeeperSubtree(resolved!, 5), false);
  assert.equal(resolved!.children?.length, 1);
  assert.equal(resolved!.children?.[0].name, 'payload.bin');

  const snap = buildProgressivePreviewSnapshot(MACOS_PRESET.root, 0.5);
  assert.ok(snap.bytesScanned > 0 && snap.bytesScanned <= MACOS_PRESET.root.size);
  assert.ok(snap.filesScanned > 0);
});
