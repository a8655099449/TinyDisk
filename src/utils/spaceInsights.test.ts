import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DiskNode } from '../types/disk';
import {
  extractEmptyDirsFromTree,
  extractSpaceCleanupItemsFromTree,
  findDuplicateGroupsInTree,
  getCategoryFilterToken,
  selectRedundantDuplicatePaths,
  summarizeByExtension,
} from './spaceInsights';
import {
  createDemoBaselineSnapshot,
  createScanSnapshot,
  diffScanSnapshots,
} from './snapshotDiff';

function makeFile(
  id: string,
  name: string,
  path: string,
  size: number,
  ext: string,
  category: DiskNode['category'],
  modifiedDaysAgo = 5
): DiskNode {
  return {
    id,
    name,
    path,
    size,
    isDir: false,
    modifiedDaysAgo,
    extension: ext,
    category,
    fileCount: 1,
  };
}

function makeSampleTree(): DiskNode {
  const dupA = makeFile('f1', 'Installer_v1.dmg', '/Disk/Downloads/Installer_v1.dmg', 5_000_000_000, 'dmg', 'archive', 2);
  const dupB = makeFile('f2', 'Installer_v1_copy.dmg', '/Disk/Desktop/Backup/Installer_v1_copy.dmg', 5_000_000_000, 'dmg', 'archive', 30);
  const video = makeFile('f3', 'Clip.mp4', '/Disk/Movies/Clip.mp4', 12_000_000_000, 'mp4', 'media', 10);
  const cacheFile = makeFile('f4', 'pkg.bin', '/Disk/Work/app/node_modules/pkg.bin', 3_000_000_000, 'bin', 'code', 15);
  const dockerRaw = makeFile('f5', 'Docker.raw', '/Disk/Library/Containers/com.docker.docker/Docker.raw', 20_000_000_000, 'raw', 'system', 1);

  return {
    id: 'root',
    name: 'Disk',
    path: '/Disk',
    size: 45_000_000_000,
    isDir: true,
    modifiedDaysAgo: 0,
    extension: '',
    category: 'other',
    fileCount: 5,
    children: [
      {
        id: 'd-dl',
        name: 'Downloads',
        path: '/Disk/Downloads',
        size: 5_000_000_000,
        isDir: true,
        modifiedDaysAgo: 2,
        extension: '',
        category: 'archive',
        fileCount: 1,
        children: [dupA],
      },
      {
        id: 'd-desk',
        name: 'Desktop',
        path: '/Disk/Desktop',
        size: 5_000_000_000,
        isDir: true,
        modifiedDaysAgo: 30,
        extension: '',
        category: 'archive',
        fileCount: 1,
        children: [
          {
            id: 'd-bk',
            name: 'Backup',
            path: '/Disk/Desktop/Backup',
            size: 5_000_000_000,
            isDir: true,
            modifiedDaysAgo: 30,
            extension: '',
            category: 'archive',
            fileCount: 1,
            children: [dupB],
          },
          {
            id: 'd-empty',
            name: 'OldEmptyFolder',
            path: '/Disk/Desktop/OldEmptyFolder',
            size: 0,
            isDir: true,
            modifiedDaysAgo: 120,
            extension: '',
            category: 'other',
            fileCount: 0,
            children: [],
          },
        ],
      },
      {
        id: 'd-mov',
        name: 'Movies',
        path: '/Disk/Movies',
        size: 12_000_000_000,
        isDir: true,
        modifiedDaysAgo: 10,
        extension: '',
        category: 'media',
        fileCount: 1,
        children: [video],
      },
      {
        id: 'd-work',
        name: 'Work',
        path: '/Disk/Work',
        size: 3_000_000_000,
        isDir: true,
        modifiedDaysAgo: 15,
        extension: '',
        category: 'code',
        fileCount: 1,
        children: [
          {
            id: 'd-app',
            name: 'app',
            path: '/Disk/Work/app',
            size: 3_000_000_000,
            isDir: true,
            modifiedDaysAgo: 15,
            extension: '',
            category: 'code',
            fileCount: 1,
            children: [
              {
                id: 'd-nm',
                name: 'node_modules',
                path: '/Disk/Work/app/node_modules',
                size: 3_000_000_000,
                isDir: true,
                modifiedDaysAgo: 15,
                extension: '',
                category: 'code',
                fileCount: 1,
                children: [cacheFile],
              },
            ],
          },
        ],
      },
      {
        id: 'd-lib',
        name: 'Library',
        path: '/Disk/Library',
        size: 20_000_000_000,
        isDir: true,
        modifiedDaysAgo: 1,
        extension: '',
        category: 'system',
        fileCount: 1,
        children: [
          {
            id: 'd-cont',
            name: 'Containers',
            path: '/Disk/Library/Containers',
            size: 20_000_000_000,
            isDir: true,
            modifiedDaysAgo: 1,
            extension: '',
            category: 'system',
            fileCount: 1,
            children: [
              {
                id: 'd-docker',
                name: 'com.docker.docker',
                path: '/Disk/Library/Containers/com.docker.docker',
                size: 20_000_000_000,
                isDir: true,
                modifiedDaysAgo: 1,
                extension: '',
                category: 'system',
                fileCount: 1,
                children: [dockerRaw],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe('spaceInsights', () => {
  it('summarizes files by extension descending with accurate totals and percentages', () => {
    const files = [
      makeFile('1', 'a.mp4', '/a.mp4', 800, 'mp4', 'media'),
      makeFile('2', 'b.MP4', '/b.MP4', 200, 'MP4', 'media'),
      makeFile('3', 'c.dmg', '/c.dmg', 500, 'dmg', 'archive'),
    ];
    const summary = summarizeByExtension(files, 2000);
    assert.equal(summary.length, 2);
    assert.equal(summary[0].label, '.mp4');
    assert.equal(summary[0].fileCount, 2);
    assert.equal(summary[0].totalBytes, 1000);
    assert.equal(summary[0].percentOfView, 50);
    assert.equal(summary[1].label, '.dmg');
  });

  it('finds duplicate file groups and recommends keeping the newest copy', () => {
    const tree = makeSampleTree();
    const groups = findDuplicateGroupsInTree(tree);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].files.length, 2);
    assert.equal(groups[0].files[0].path, '/Disk/Downloads/Installer_v1.dmg');
    assert.equal(groups[0].reclaimableBytes, 5_000_000_000);

    const redundant = selectRedundantDuplicatePaths(groups);
    assert.deepEqual(redundant, ['/Disk/Desktop/Backup/Installer_v1_copy.dmg']);
  });

  it('extracts tiered space blackholes and empty directories cleanly', () => {
    const tree = makeSampleTree();
    const cleanupItems = extractSpaceCleanupItemsFromTree(tree);
    const paths = cleanupItems.map((i) => i.path);
    assert.ok(paths.includes('/Disk/Work/app/node_modules'));
    assert.ok(paths.includes('/Disk/Library/Containers/com.docker.docker'));

    const dockerItem = cleanupItems.find((i) => i.path.includes('com.docker.docker'));
    const nmItem = cleanupItems.find((i) => i.name === 'node_modules');
    assert.equal(dockerItem?.safetyTier, 'caution');
    assert.equal(nmItem?.safetyTier, 'safe');

    const emptyDirs = extractEmptyDirsFromTree(tree);
    assert.equal(emptyDirs.length, 1);
    assert.equal(emptyDirs[0].path, '/Disk/Desktop/OldEmptyFolder');
  });

  it('maps FileCategory legend items to valid combinable filter tokens', () => {
    assert.ok(getCategoryFilterToken('media').includes('*.mp4'));
    assert.ok(getCategoryFilterToken('archive').includes('*.dmg'));
    assert.ok(getCategoryFilterToken('code').includes('*.ts'));
  });
});

describe('snapshotDiff', () => {
  it('computes accurate directory growth deltas against a baseline snapshot', () => {
    const tree = makeSampleTree();
    const baseline = createScanSnapshot(tree, '昨天');
    // Simulate Movies growing by +4GB
    const updated: DiskNode = {
      ...tree,
      size: tree.size + 4_000_000_000,
      children: tree.children?.map((c) =>
        c.path === '/Disk/Movies' ? { ...c, size: c.size + 4_000_000_000 } : c
      ),
    };
    const diff = diffScanSnapshots(updated, baseline);
    assert.equal(diff.totalDeltaBytes, 4_000_000_000);
    assert.equal(diff.deltaByPath['/Disk/Movies'], 4_000_000_000);
    assert.equal(diff.topGainers[0]?.path, '/Disk/Movies');
  });

  it('creates a consistent synthetic baseline snapshot for preview drives', () => {
    const tree = makeSampleTree();
    const demoBase = createDemoBaselineSnapshot(tree);
    const diff = diffScanSnapshots(tree, demoBase);
    assert.ok(diff.totalDeltaBytes > 0);
    assert.ok(diff.topGainers.some((g) => g.path.includes('com.docker.docker')));
  });
});
