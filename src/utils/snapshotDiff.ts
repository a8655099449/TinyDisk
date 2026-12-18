import {
  DiskNode,
  ScanSnapshot,
  SnapshotDiffResult,
  SnapshotGrowthItem,
} from '../types/disk';

const MAX_SNAPSHOT_DIRS = 2000;

/**
 * Captures a compact directory-size summary snapshot from a scanned DiskNode tree
 * for fast subsequent "who ate my disk?" delta comparisons.
 */
export function createScanSnapshot(
  root: DiskNode,
  label = '上次扫描快照'
): ScanSnapshot {
  const dirSizes: Record<string, number> = {};
  let count = 0;

  function walk(node: DiskNode, depth: number) {
    if (!node.isDir || node.id.startsWith('agg-') || count >= MAX_SNAPSHOT_DIRS) return;
    dirSizes[node.path] = node.size;
    count += 1;
    if (depth >= 6) return;
    for (const child of node.children ?? []) {
      if (child.isDir) {
        walk(child, depth + 1);
      }
    }
  }

  walk(root, 0);

  return {
    rootPath: root.path,
    capturedAt: Date.now(),
    label,
    totalBytes: root.size,
    dirSizes,
  };
}

/**
 * Builds a realistic synthetic baseline snapshot ("3 天前") for preset preview drives
 * when no prior user snapshot exists yet, so users can immediately inspect growth diffs.
 */
export function createDemoBaselineSnapshot(root: DiskNode): ScanSnapshot {
  const current = createScanSnapshot(root, '3 天前基准快照');
  const adjusted: Record<string, number> = {};
  let totalReduction = 0;

  // Deterministic lightweight reduction on known heavy cache/media paths
  const growthRules: Array<{ match: string; factor: number }> = [
    { match: 'com.docker.docker', factor: 0.62 },
    { match: 'final cut backups', factor: 0.78 },
    { match: 'deriveddata', factor: 0.64 },
    { match: 'com.tencent.xinwechat', factor: 0.72 },
    { match: 'ai-local-models', factor: 0.55 },
    { match: 'steam', factor: 0.8 },
    { match: 'temp', factor: 0.45 },
    { match: 'caches', factor: 0.7 },
  ];

  // First pass: compute reduced sizes for leaf-like matched directories
  const leafReductionByPath = new Map<string, number>();
  for (const [path, size] of Object.entries(current.dirSizes)) {
    const lower = path.toLowerCase();
    const rule = growthRules.find((r) => lower.endsWith('/' + r.match) || lower.endsWith('\\' + r.match));
    if (rule && size > 0) {
      const reduced = Math.round(size * rule.factor);
      const diff = size - reduced;
      leafReductionByPath.set(path, diff);
      totalReduction += diff;
    }
  }

  // Propagate reductions cleanly upward so parent folder deltas remain consistent
  for (const [path, size] of Object.entries(current.dirSizes)) {
    let subReduction = 0;
    const normPath = path.replace(/[/\\]+$/, '');
    for (const [leafPath, diff] of leafReductionByPath.entries()) {
      if (
        leafPath === path ||
        leafPath.startsWith(normPath + '/') ||
        leafPath.startsWith(normPath + '\\')
      ) {
        subReduction += diff;
      }
    }
    adjusted[path] = Math.max(0, size - subReduction);
  }

  return {
    rootPath: root.path,
    capturedAt: Date.now() - 3 * 24 * 60 * 60 * 1000,
    label: '3 天前基准快照',
    totalBytes: Math.max(0, root.size - totalReduction),
    dirSizes: adjusted,
  };
}

/**
 * Compares the current DiskNode tree against a previous ScanSnapshot to compute
 * per-directory byte deltas and top space-growing directories.
 */
export function diffScanSnapshots(
  currentRoot: DiskNode,
  baseline: ScanSnapshot
): SnapshotDiffResult {
  const deltaByPath: Record<string, number> = {};
  const gainers: SnapshotGrowthItem[] = [];

  function walk(node: DiskNode, depth: number) {
    if (!node.isDir || node.id.startsWith('agg-')) return;
    const prevBytes = baseline.dirSizes[node.path] ?? 0;
    const delta = node.size - prevBytes;
    if (delta !== 0) {
      deltaByPath[node.path] = delta;
      if (node.path !== currentRoot.path && delta > 0) {
        gainers.push({
          path: node.path,
          name: node.name,
          currentBytes: node.size,
          previousBytes: prevBytes,
          deltaBytes: delta,
        });
      }
    }
    if (depth >= 6) return;
    for (const child of node.children ?? []) {
      if (child.isDir) {
        walk(child, depth + 1);
      }
    }
  }

  walk(currentRoot, 0);

  // Prefer deepest concrete growing directories rather than repeating ancestor chains
  gainers.sort((a, b) => b.deltaBytes - a.deltaBytes);
  const concreteGainers = gainers.filter((item) => {
    const norm = item.path.replace(/[/\\]+$/, '');
    const hasMatchingChildGainer = gainers.some(
      (other) =>
        other.path !== item.path &&
        (other.path.startsWith(norm + '/') || other.path.startsWith(norm + '\\')) &&
        other.deltaBytes >= item.deltaBytes * 0.75
    );
    return !hasMatchingChildGainer;
  });

  return {
    baselineLabel: baseline.label,
    baselineCapturedAt: baseline.capturedAt,
    totalDeltaBytes: currentRoot.size - baseline.totalBytes,
    deltaByPath,
    topGainers: (concreteGainers.length > 0 ? concreteGainers : gainers).slice(0, 12),
  };
}
