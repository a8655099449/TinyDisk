import { DiskNode } from '../types/disk';

export const MAX_VIEWPORT_DEPTH = 5;

/**
 * Computes a determinate scan progress percentage (0..100), or null when total bytes are unknown
 * so the UI can display a smooth indeterminate progress bar.
 */
export function computeScanProgressPercent(
  bytesScanned: number,
  estimatedTotalBytes?: number,
  isComplete = false
): number | null {
  if (isComplete) return 100;
  if (!estimatedTotalBytes || estimatedTotalBytes <= 0) return null;
  if (bytesScanned <= 0) return 1;
  const raw = (bytesScanned / estimatedTotalBytes) * 100;
  return Math.min(99, Math.max(1, Math.round(raw)));
}

/**
 * Checks whether any directory within `requiredRelativeDepth` levels below `node`
 * was truncated during initial export and needs on-demand expansion so drilling in
 * can always reveal a full N-layer perspective.
 */
export function needsDeeperSubtree(
  node: DiskNode,
  requiredRelativeDepth: number
): boolean {
  if (!node.isDir || requiredRelativeDepth <= 0) return false;

  function inspect(cur: DiskNode, relDepth: number): boolean {
    if (!cur.isDir) return false;
    if (relDepth >= requiredRelativeDepth) return false;

    if (cur.hasMoreChildren) {
      return true;
    }
    if (cur.children === undefined && cur.size > 0) {
      return true;
    }
    if (!cur.children || cur.children.length === 0) {
      return false;
    }

    for (const child of cur.children) {
      if (child.isDir && inspect(child, relDepth + 1)) {
        return true;
      }
    }
    return false;
  }

  return inspect(node, 0);
}

/**
 * Immutably splices a freshly fetched deeper subtree into `root` at `targetPath`,
 * preserving all ancestor nodes and breadcrumbs.
 */
export function mergeSubtreeByPath(
  root: DiskNode,
  targetPath: string,
  freshSubtree: DiskNode
): DiskNode {
  if (root.path === targetPath) {
    return freshSubtree;
  }
  if (!root.children || root.children.length === 0) {
    return root;
  }

  let changed = false;
  const nextChildren = root.children.map((child) => {
    const trimmed = child.path.replace(/[/\\]+$/, '');
    const isMatchOrAncestor =
      targetPath === child.path ||
      (trimmed.length > 0 &&
        (targetPath.startsWith(trimmed + '/') ||
          targetPath.startsWith(trimmed + '\\')));
    if (!isMatchOrAncestor) return child;
    const updated = mergeSubtreeByPath(child, targetPath, freshSubtree);
    if (updated !== child) changed = true;
    return updated;
  });

  if (!changed) return root;

  // Recompute directory size & fileCount accurately when a child subtree was rescanned
  // while preserving any truncated/aggregated size beyond direct children if none changed size.
  const prevChildrenSum = root.children.reduce((acc, c) => acc + c.size, 0);
  const nextChildrenSum = nextChildren.reduce((acc, c) => acc + c.size, 0);
  const sizeDelta = nextChildrenSum - prevChildrenSum;

  const prevFilesSum = root.children.reduce((acc, c) => acc + (c.fileCount || (c.isDir ? 0 : 1)), 0);
  const nextFilesSum = nextChildren.reduce((acc, c) => acc + (c.fileCount || (c.isDir ? 0 : 1)), 0);
  const filesDelta = nextFilesSum - prevFilesSum;

  const sortedNext = [...nextChildren].sort((a, b) => b.size - a.size);

  return {
    ...root,
    size: Math.max(0, root.size + sizeDelta),
    fileCount: Math.max(0, root.fileCount + filesDelta),
    children: sortedNext,
  };
}

/**
 * Immutably inserts or replaces a file node inside its parent directory and propagates
 * size & fileCount upward (e.g. immediately displaying a newly created .tar.gz archive).
 */
export function upsertChildNodeByParentPath(
  root: DiskNode,
  parentPath: string,
  childNode: DiskNode
): DiskNode {
  const normRoot = root.path.replace(/[/\\]+$/, '');
  const normParent = parentPath.replace(/[/\\]+$/, '');

  if (normRoot === normParent) {
    const existing = root.children ?? [];
    const prevMatch = existing.find((c) => c.path === childNode.path);
    const filtered = existing.filter((c) => c.path !== childNode.path);
    const nextChildren = [...filtered, childNode].sort((a, b) => b.size - a.size);
    const sizeDelta = childNode.size - (prevMatch?.size ?? 0);
    const fileDelta =
      (childNode.fileCount || 1) - (prevMatch ? prevMatch.fileCount || 1 : 0);
    return {
      ...root,
      size: Math.max(0, root.size + sizeDelta),
      fileCount: Math.max(0, root.fileCount + fileDelta),
      children: nextChildren,
    };
  }

  if (!root.children || root.children.length === 0) return root;

  let changed = false;
  const nextChildren = root.children.map((child) => {
    if (!child.isDir) return child;
    const normChild = child.path.replace(/[/\\]+$/, '');
    const isMatchOrAncestor =
      normParent === normChild ||
      (normChild.length > 0 &&
        (normParent.startsWith(normChild + '/') ||
          normParent.startsWith(normChild + '\\')));
    if (!isMatchOrAncestor) return child;
    const updated = upsertChildNodeByParentPath(child, parentPath, childNode);
    if (updated !== child) changed = true;
    return updated;
  });

  if (!changed) return root;
  const prevChildrenSum = root.children.reduce((acc, c) => acc + c.size, 0);
  const nextChildrenSum = nextChildren.reduce((acc, c) => acc + c.size, 0);
  const prevFilesSum = root.children.reduce((acc, c) => acc + (c.fileCount || (c.isDir ? 0 : 1)), 0);
  const nextFilesSum = nextChildren.reduce((acc, c) => acc + (c.fileCount || (c.isDir ? 0 : 1)), 0);

  return {
    ...root,
    size: Math.max(0, root.size + (nextChildrenSum - prevChildrenSum)),
    fileCount: Math.max(0, root.fileCount + (nextFilesSum - prevFilesSum)),
    children: [...nextChildren].sort((a, b) => b.size - a.size),
  };
}

/**
 * Builds a partial prefix snapshot of a DiskNode tree up to `fraction` (0..1) of its leaf files
 * for smooth progressive streaming scans in browser preview mode.
 */
export function buildProgressivePreviewSnapshot(
  root: DiskNode,
  fraction: number
): { tree: DiskNode; filesScanned: number; bytesScanned: number; lastPath: string } {
  const clamped = Math.min(1, Math.max(0.05, fraction));
  let totalLeafCount = 0;
  function countLeaves(n: DiskNode) {
    if (!n.isDir) {
      totalLeafCount += 1;
      return;
    }
    for (const c of n.children ?? []) countLeaves(c);
  }
  countLeaves(root);

  const targetLeaves = Math.max(1, Math.ceil(totalLeafCount * clamped));
  let visitedLeaves = 0;
  let bytesScanned = 0;
  let lastPath = root.path;

  function prune(n: DiskNode): DiskNode | null {
    if (!n.isDir) {
      if (visitedLeaves >= targetLeaves) return null;
      visitedLeaves += 1;
      bytesScanned += n.size;
      lastPath = n.path;
      return n;
    }

    const kept: DiskNode[] = [];
    let dirSize = 0;
    let dirFiles = 0;
    for (const c of n.children ?? []) {
      if (visitedLeaves >= targetLeaves) break;
      const sub = prune(c);
      if (sub) {
        kept.push(sub);
        dirSize += sub.size;
        dirFiles += sub.fileCount || 1;
      }
    }

    if (kept.length === 0 && n !== root) return null;
    kept.sort((a, b) => b.size - a.size);
    return {
      ...n,
      size: dirSize,
      fileCount: dirFiles,
      children: kept,
    };
  }

  const tree = prune(root) ?? { ...root, size: 0, fileCount: 0, children: [] };
  return {
    tree,
    filesScanned: Math.round(root.fileCount * clamped),
    bytesScanned,
    lastPath,
  };
}
