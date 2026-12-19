import assert from 'node:assert/strict';
import test from 'node:test';
import { DiskNode } from '../types/disk';
import {
  buildCleanupItemsCsv,
  buildDiskSummaryMarkdown,
  buildExtensionSummaryCsv,
  buildLargestFilesCsv,
  escapeCsvCell,
} from './reportExporter';
import { mergeSubtreeByPath, upsertChildNodeByParentPath } from './scanProgress';
import { summarizeByExtension } from './spaceInsights';

const SAMPLE_FILE: DiskNode = {
  id: 'f-1',
  name: 'Promo, "Final".mov',
  path: '/Users/alex/Movies/Promo, "Final".mov',
  size: 2_000_000_000,
  isDir: false,
  modifiedDaysAgo: 12,
  extension: 'mov',
  category: 'media',
  fileCount: 1,
};

test('escapeCsvCell properly quotes commas, quotes, and newlines per RFC 4180', () => {
  assert.equal(escapeCsvCell('plain'), 'plain');
  assert.equal(escapeCsvCell('a,b'), '"a,b"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"');
});

test('CSV and Markdown report builders produce valid UTF-8 BOM and table output', () => {
  const csv = buildLargestFilesCsv([SAMPLE_FILE], '/Users/alex', 4_000_000_000);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV should include UTF-8 BOM for Excel');
  assert.ok(csv.includes('"Promo, ""Final"".mov"'));
  assert.ok(csv.includes('50.00'));

  const extSummary = summarizeByExtension([SAMPLE_FILE], 4_000_000_000);
  const extCsv = buildExtensionSummaryCsv(extSummary, '/Users/alex');
  assert.ok(extCsv.startsWith('\uFEFF'));
  assert.ok(extCsv.includes('.mov'));

  const md = buildDiskSummaryMarkdown(
    '/Users/alex',
    4_000_000_000,
    10,
    [SAMPLE_FILE],
    extSummary
  );
  assert.ok(md.includes('# TinyDisk 磁盘空间分析报告'));
  assert.ok(md.includes('`.mov`'));
  assert.ok(md.includes('Promo, "Final".mov'));

  const cleanupCsv = buildCleanupItemsCsv(
    [
      {
        id: 'c-1',
        name: 'node_modules',
        path: '/Users/alex/app/node_modules',
        parentProject: 'app',
        size: 1_500_000_000,
        fileCount: 24000,
        cacheKind: 'Node / JS',
        safetyTier: 'safe',
        groupKind: 'dev-cache',
        description: '可自动重建',
      },
    ],
    'Macintosh HD'
  );
  assert.ok(cleanupCsv.startsWith('\uFEFF'));
  assert.ok(cleanupCsv.includes('安全可重建'));
});

test('mergeSubtreeByPath propagates rescanned subtree size & fileCount deltas to ancestors', () => {
  const root: DiskNode = {
    id: 'r',
    name: 'root',
    path: '/root',
    size: 1_000,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 10,
    children: [
      {
        id: 'a',
        name: 'a',
        path: '/root/a',
        size: 600,
        isDir: true,
        modifiedDaysAgo: 0,
        extension: '',
        category: 'other',
        fileCount: 6,
        children: [
          {
            id: 'b',
            name: 'b',
            path: '/root/a/b',
            size: 600,
            isDir: true,
            modifiedDaysAgo: 0,
            extension: '',
            category: 'other',
            fileCount: 6,
            children: [],
          },
        ],
      },
      {
        id: 'c',
        name: 'c.bin',
        path: '/root/c.bin',
        size: 400,
        isDir: false,
        modifiedDaysAgo: 1,
        extension: 'bin',
        category: 'other',
        fileCount: 1,
      },
    ],
  };

  const refreshedB: DiskNode = {
    id: 'b-new',
    name: 'b',
    path: '/root/a/b',
    size: 250,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 2,
    children: [],
  };

  const updated = mergeSubtreeByPath(root, '/root/a/b', refreshedB);
  assert.equal(updated.size, 650);
  assert.equal(updated.fileCount, 6);
  // After shrinking /root/a to 250, /root/c.bin (400) should sort before /root/a (250)
  assert.equal(updated.children?.[0].path, '/root/c.bin');
  assert.equal(updated.children?.[1].size, 250);
});

test('upsertChildNodeByParentPath inserts archived .tar.gz node and updates parent totals', () => {
  const root: DiskNode = {
    id: 'r',
    name: 'root',
    path: '/root',
    size: 500,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 1,
    children: [
      {
        id: 'sub',
        name: 'projects',
        path: '/root/projects',
        size: 500,
        isDir: true,
        modifiedDaysAgo: 0,
        extension: '',
        category: 'other',
        fileCount: 1,
        children: [],
      },
    ],
  };

  const archiveFile: DiskNode = {
    id: 'arch-1',
    name: 'old.tar.gz',
    path: '/root/projects/old.tar.gz',
    size: 180,
    isDir: false,
    modifiedDaysAgo: 0,
    extension: 'gz',
    category: 'archive',
    fileCount: 1,
  };

  const next = upsertChildNodeByParentPath(root, '/root/projects', archiveFile);
  assert.equal(next.size, 680);
  assert.equal(next.fileCount, 2);
  assert.equal(next.children?.[0].size, 680);
  assert.equal(next.children?.[0].children?.[0].name, 'old.tar.gz');
});
