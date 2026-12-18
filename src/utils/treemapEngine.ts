import { DiskNode, TreemapRect } from '../types/disk';
import { classifyExtension } from './filterParser';

interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface WeightedChild {
  node: DiskNode;
  area: number;
}

function worstAspectRatio(row: WeightedChild[], sideLength: number): number {
  if (row.length === 0 || sideLength <= 0) return Infinity;
  let sum = 0;
  let maxArea = 0;
  let minArea = Infinity;
  for (const item of row) {
    sum += item.area;
    if (item.area > maxArea) maxArea = item.area;
    if (item.area < minArea) minArea = item.area;
  }
  if (sum <= 0 || minArea <= 0) return Infinity;
  const s2 = sum * sum;
  const w2 = sideLength * sideLength;
  return Math.max((w2 * maxArea) / s2, s2 / (w2 * minArea));
}

function squarifyChildren(
  children: DiskNode[],
  box: LayoutBox
): Array<{ node: DiskNode; rect: LayoutBox }> {
  const valid = children
    .filter((c) => c.size > 0)
    .sort((a, b) => b.size - a.size);

  if (valid.length === 0 || box.w <= 1 || box.h <= 1) {
    return [];
  }

  const totalSize = valid.reduce((acc, n) => acc + n.size, 0);
  if (totalSize <= 0) return [];

  const totalArea = box.w * box.h;
  const items: WeightedChild[] = valid.map((node) => ({
    node,
    area: (node.size / totalSize) * totalArea,
  }));

  const results: Array<{ node: DiskNode; rect: LayoutBox }> = [];
  let remaining: LayoutBox = { ...box };
  let currentRow: WeightedChild[] = [];

  function layoutRow(row: WeightedChild[]) {
    if (row.length === 0) return;
    const rowArea = row.reduce((acc, r) => acc + r.area, 0);
    const horizontalSplit = remaining.w >= remaining.h;

    if (horizontalSplit) {
      const stripWidth = remaining.h > 0 ? rowArea / remaining.h : 0;
      let cursorY = remaining.y;
      for (let i = 0; i < row.length; i++) {
        const item = row[i];
        const h =
          i === row.length - 1
            ? Math.max(0, remaining.y + remaining.h - cursorY)
            : stripWidth > 0
              ? item.area / stripWidth
              : 0;
        results.push({
          node: item.node,
          rect: {
            x: remaining.x,
            y: cursorY,
            w: Math.max(0, stripWidth),
            h: Math.max(0, h),
          },
        });
        cursorY += h;
      }
      remaining = {
        x: remaining.x + stripWidth,
        y: remaining.y,
        w: Math.max(0, remaining.w - stripWidth),
        h: remaining.h,
      };
    } else {
      const stripHeight = remaining.w > 0 ? rowArea / remaining.w : 0;
      let cursorX = remaining.x;
      for (let i = 0; i < row.length; i++) {
        const item = row[i];
        const w =
          i === row.length - 1
            ? Math.max(0, remaining.x + remaining.w - cursorX)
            : stripHeight > 0
              ? item.area / stripHeight
              : 0;
        results.push({
          node: item.node,
          rect: {
            x: cursorX,
            y: remaining.y,
            w: Math.max(0, w),
            h: Math.max(0, stripHeight),
          },
        });
        cursorX += w;
      }
      remaining = {
        x: remaining.x,
        y: remaining.y + stripHeight,
        w: remaining.w,
        h: Math.max(0, remaining.h - stripHeight),
      };
    }
  }

  for (const item of items) {
    if (currentRow.length === 0) {
      currentRow.push(item);
      continue;
    }
    const shortSide = Math.min(remaining.w, remaining.h);
    const currentWorst = worstAspectRatio(currentRow, shortSide);
    const candidateWorst = worstAspectRatio([...currentRow, item], shortSide);
    if (candidateWorst <= currentWorst) {
      currentRow.push(item);
    } else {
      layoutRow(currentRow);
      currentRow = [item];
    }
  }

  if (currentRow.length > 0) {
    layoutRow(currentRow);
  }

  return results;
}

export interface TreemapOptions {
  maxDepth: number;
  minRectSizePx?: number;
}

export function computeSquarifiedTreemap(
  rootNode: DiskNode,
  width: number,
  height: number,
  options: TreemapOptions
): TreemapRect[] {
  const minPx = options.minRectSizePx ?? 6;
  const viewTotalSize = rootNode.size;
  if (viewTotalSize <= 0 || width <= 0 || height <= 0) return [];

  const topChildren = rootNode.children ?? [];
  if (topChildren.length === 0) {
    return [
      {
        node: rootNode,
        x: 0,
        y: 0,
        w: width,
        h: height,
        depth: 1,
        percentOfView: 100,
        childrenRects: [],
      },
    ];
  }

  function buildLevel(
    children: DiskNode[],
    box: LayoutBox,
    depth: number
  ): TreemapRect[] {
    const sliced = children.slice(0, 75);
    const laidOut = squarifyChildren(sliced, box);
    const rects: TreemapRect[] = [];

    for (const { node, rect } of laidOut) {
      if (rect.w < minPx || rect.h < minPx) continue;

      let childrenRects: TreemapRect[] = [];
      const hasChildren = node.isDir && node.children && node.children.length > 0;
      const headerH = depth === 1 ? 22 : depth === 2 ? 20 : 18;
      const pad = depth <= 2 ? 3 : 2;

      if (
        hasChildren &&
        depth < options.maxDepth &&
        rect.w >= 46 &&
        rect.h >= headerH + pad * 2 + 18
      ) {
        const innerBox: LayoutBox = {
          x: rect.x + pad,
          y: rect.y + headerH + pad,
          w: rect.w - pad * 2,
          h: rect.h - headerH - pad * 2,
        };
        childrenRects = buildLevel(node.children!, innerBox, depth + 1);
      }

      rects.push({
        node,
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        depth,
        percentOfView: (node.size / viewTotalSize) * 100,
        childrenRects,
      });
    }

    return rects;
  }

  return buildLevel(topChildren, { x: 0, y: 0, w: width, h: height }, 1);
}

export function findNodeByPath(root: DiskNode, targetPath: string): DiskNode | null {
  if (root.path === targetPath) return root;
  if (!root.children) return null;
  for (const child of root.children) {
    if (
      targetPath === child.path ||
      targetPath.startsWith(child.path + '/') ||
      targetPath.startsWith(child.path + '\\')
    ) {
      const found = findNodeByPath(child, targetPath);
      if (found) return found;
    }
  }
  for (const child of root.children) {
    const found = findNodeByPath(child, targetPath);
    if (found) return found;
  }
  return null;
}

export function removeNodeByPath(root: DiskNode, targetPath: string): DiskNode {
  if (root.path === targetPath) {
    return { ...root, size: 0, fileCount: 0, children: [] };
  }

  function prune(node: DiskNode): DiskNode | null {
    if (node.path === targetPath) return null;
    if (!node.isDir || !node.children) return node;

    const nextChildren: DiskNode[] = [];
    let totalSize = 0;
    let totalFiles = 0;

    for (const child of node.children) {
      const kept = prune(child);
      if (kept && (kept.size > 0 || !kept.isDir)) {
        nextChildren.push(kept);
        totalSize += kept.size;
        totalFiles += kept.fileCount || 1;
      }
    }

    nextChildren.sort((a, b) => b.size - a.size);
    return {
      ...node,
      size: totalSize,
      fileCount: totalFiles,
      children: nextChildren,
    };
  }

  return prune(root) ?? { ...root, size: 0, fileCount: 0, children: [] };
}

export function flattenLeafFiles(root: DiskNode): DiskNode[] {
  const files: DiskNode[] = [];
  function walk(n: DiskNode) {
    if (!n.isDir) {
      if (!n.id.startsWith('agg-')) {
        files.push(n);
      }
      return;
    }
    for (const c of n.children ?? []) {
      walk(c);
    }
  }
  walk(root);
  files.sort((a, b) => b.size - a.size);
  return files;
}

export interface RawScannedFile {
  relativePath: string;
  size: number;
  lastModifiedMs: number;
}

export function buildTreeFromRelativeFiles(
  rootName: string,
  files: RawScannedFile[],
  nowMs = Date.now()
): DiskNode {
  interface MutableDir {
    name: string;
    path: string;
    dirs: Map<string, MutableDir>;
    files: DiskNode[];
  }

  const cleanRoot = rootName.replace(/[/\\]+$/, '') || 'Selected Folder';
  const rootMutable: MutableDir = {
    name: cleanRoot,
    path: cleanRoot,
    dirs: new Map(),
    files: [],
  };

  let idCounter = 1;

  for (const file of files) {
    const normalized = file.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    const startIndex = parts[0] === cleanRoot && parts.length > 1 ? 1 : 0;
    let cursor = rootMutable;

    for (let i = startIndex; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = cursor.dirs.get(seg);
      if (!next) {
        next = {
          name: seg,
          path: `${cursor.path}/${seg}`,
          dirs: new Map(),
          files: [],
        };
        cursor.dirs.set(seg, next);
      }
      cursor = next;
    }

    const fileName = parts[parts.length - 1];
    const dotIdx = fileName.lastIndexOf('.');
    const ext = dotIdx > 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
    const daysAgo = Math.max(
      0,
      Math.round((nowMs - (file.lastModifiedMs || nowMs)) / (1000 * 60 * 60 * 24))
    );

    cursor.files.push({
      id: `local-${idCounter++}`,
      name: fileName,
      path: `${cursor.path}/${fileName}`,
      size: Math.max(1, file.size),
      isDir: false,
      modifiedDaysAgo: daysAgo,
      extension: ext,
      category: classifyExtension(ext),
      fileCount: 1,
    });
  }

  function finalize(dir: MutableDir): DiskNode {
    const children: DiskNode[] = [];
    let totalSize = 0;
    let totalFiles = 0;
    let newestDays = 9999;

    for (const subDir of dir.dirs.values()) {
      const node = finalize(subDir);
      if (node.size > 0) {
        children.push(node);
        totalSize += node.size;
        totalFiles += node.fileCount;
        newestDays = Math.min(newestDays, node.modifiedDaysAgo);
      }
    }

    for (const f of dir.files) {
      children.push(f);
      totalSize += f.size;
      totalFiles += 1;
      newestDays = Math.min(newestDays, f.modifiedDaysAgo);
    }

    children.sort((a, b) => b.size - a.size);
    const dominantCategory = children[0]?.category ?? 'other';

    return {
      id: `dir-${idCounter++}`,
      name: dir.name,
      path: dir.path,
      size: totalSize,
      isDir: true,
      modifiedDaysAgo: newestDays === 9999 ? 0 : newestDays,
      extension: '',
      category: dominantCategory,
      fileCount: totalFiles,
      children,
    };
  }

  return finalize(rootMutable);
}
