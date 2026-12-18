import { DevCacheItem, DiskNode } from '../types/disk';

export const DEFAULT_SKIP_CACHE_NAMES: readonly string[] = [
  'node_modules',
  '.pnpm-store',
  'pnpm-store',
  '.npm',
  '.yarn',
  '.bun',
  '.turbo',
  '.next',
  '.nuxt',
  '.vite',
  '.git',
  '.cargo',
  '.rustup',
  '.gradle',
  '.m2',
  '.nuget',
  '__pycache__',
  '.venv',
  'Pods',
];

const CLEANABLE_DEV_CACHE_SET = new Set([
  'node_modules',
  '.pnpm-store',
  'pnpm-store',
  '.npm',
  '.yarn',
  '.bun',
  '.turbo',
  '.next',
  '.nuxt',
  '.parcel-cache',
  '.vite',
  '.cargo',
  '.gradle',
  '.m2',
  '.nuget',
  '__pycache__',
  '.venv',
  'venv',
  '.mypy_cache',
  '.pytest_cache',
  'pods',
  'deriveddata',
  'target',
  'caches',
]);

export function classifyDevCacheLabel(dirName: string): string {
  const lower = dirName.toLowerCase();
  if (['node_modules', '.pnpm-store', 'pnpm-store', '.npm', '.yarn', '.bun'].includes(lower)) {
    return 'Node / JS';
  }
  if (['.next', '.nuxt', '.turbo', '.vite', '.parcel-cache'].includes(lower)) {
    return '前端构建';
  }
  if (['.cargo', '.rustup', 'target'].includes(lower)) {
    return 'Rust / Cargo';
  }
  if (['.gradle', '.m2', '.nuget'].includes(lower)) {
    return 'JVM / .NET';
  }
  if (['__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache'].includes(lower)) {
    return 'Python';
  }
  if (['pods', 'deriveddata'].includes(lower)) {
    return 'Apple / Xcode';
  }
  return '开发缓存';
}

export function normalizeSkipNamesList(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 48) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Extracts developer & build cache directories from a DiskNode tree (used in Web preview
 * or local browser directory imports when native Rust scan_dev_caches is unavailable).
 */
export function extractDevCachesFromTree(
  root: DiskNode | null,
  customSkipNames?: string[]
): DevCacheItem[] {
  if (!root) return [];

  const rootPath = root.path;

  const targetSet =
    customSkipNames && customSkipNames.length > 0
      ? new Set([
          ...customSkipNames.map((n) => n.toLowerCase()).filter((n) => n !== '.git'),
          'target',
          'deriveddata',
        ])
      : CLEANABLE_DEV_CACHE_SET;

  const items: DevCacheItem[] = [];

  function walk(node: DiskNode, parentName: string) {
    if (!node.isDir) return;
    const lower = node.name.toLowerCase();
    if (node.path !== rootPath && targetSet.has(lower) && node.size > 0) {
      items.push({
        id: `preview-cache-${node.id}`,
        name: node.name,
        path: node.path,
        parentProject: parentName,
        size: node.size,
        fileCount: node.fileCount,
        cacheKind: classifyDevCacheLabel(node.name),
      });
      return;
    }
    for (const child of node.children ?? []) {
      walk(child, node.name);
    }
  }

  walk(root, '');
  items.sort((a, b) => b.size - a.size);
  return items;
}

/**
 * Frontend mirror of the Rust protected system path guard so UI never offers
 * dangerous deletion of volume roots or core OS directories.
 */
export function isProtectedSystemPathClient(path: string): boolean {
  const trimmed = (path || '').trim();
  if (!trimmed) return true;
  const norm = trimmed.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!norm) return true;
  if (/^[a-zA-Z]:$/.test(norm)) return true;
  const lower = norm.toLowerCase();
  const protectedUnix = new Set([
    '/system',
    '/library',
    '/applications',
    '/users',
    '/usr',
    '/bin',
    '/sbin',
    '/etc',
    '/var',
    '/private',
    '/volumes',
  ]);
  if (protectedUnix.has(lower)) return true;
  if (/^[a-z]:\/(windows|windows\/system32|program files|program files \(x86\)|programdata|users)$/i.test(lower)) {
    return true;
  }
  return false;
}
