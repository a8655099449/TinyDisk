import { DiskNode, FileCategory, SerializedFilterRule } from '../types/disk';

const UNIT_MULTIPLIERS: Record<string, number> = {
  b: 1,
  kb: 1024,
  k: 1024,
  mb: 1024 ** 2,
  m: 1024 ** 2,
  gb: 1024 ** 3,
  g: 1024 ** 3,
  tb: 1024 ** 4,
  t: 1024 ** 4,
};

const AGE_MULTIPLIERS: Record<string, number> = {
  d: 1,
  day: 1,
  days: 1,
  w: 7,
  week: 7,
  weeks: 7,
  m: 30,
  month: 30,
  months: 30,
  y: 365,
  year: 365,
  years: 365,
};

export interface ParsedFilterRule {
  negate: boolean;
  kind: 'size' | 'age' | 'glob' | 'text';
  op?: '>' | '>=' | '<' | '<=';
  threshold?: number;
  pattern?: RegExp;
  globRaw?: string;
  text?: string;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const val = bytes / Math.pow(k, i);
  const fixed = i === 0 ? Math.round(val).toString() : val.toFixed(val >= 100 ? 0 : decimals);
  return `${fixed} ${units[i]}`;
}

export function classifyExtension(extRaw: string): FileCategory {
  const ext = extRaw.toLowerCase().replace(/^\./, '');
  if (['mp4', 'mov', 'mkv', 'avi', 'mp3', 'wav', 'flac', 'png', 'jpg', 'jpeg', 'webp', 'psd', 'prproj', 'blend'].includes(ext)) {
    return 'media';
  }
  if (['zip', 'tar', 'gz', '7z', 'rar', 'dmg', 'iso', 'pkg', 'msi', 'cab', 'raw', 'vhdx', 'vmdk'].includes(ext)) {
    return 'archive';
  }
  if (['ts', 'tsx', 'js', 'rs', 'py', 'go', 'c', 'cpp', 'h', 'json', 'lock', 'wasm', 'rlib', 'o', 'rmeta', 'pack'].includes(ext)) {
    return 'code';
  }
  if (['sys', 'dll', 'exe', 'dylib', 'so', 'app', 'log', 'cache', 'db', 'sqlite', 'dat', 'hiberfil'].includes(ext)) {
    return 'system';
  }
  if (['pdf', 'docx', 'xlsx', 'pptx', 'md', 'txt', 'csv', 'key', 'pages'].includes(ext)) {
    return 'document';
  }
  return 'other';
}

export function parseFilterQuery(rawQuery: string): ParsedFilterRule[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const tokens = trimmed
    .split(/[;,|]+|\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const rules: ParsedFilterRule[] = [];

  for (const rawToken of tokens) {
    let negate = false;
    let token = rawToken;
    if (token.startsWith('!') || token.startsWith('-')) {
      negate = true;
      token = token.slice(1).trim();
    }
    if (!token) continue;

    // Size rule e.g. >100MB, >=1.5GB, <500KB
    const sizeMatch = token.match(/^(>=|<=|>|<)\s*(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m|gb|g|tb|t)$/i);
    if (sizeMatch) {
      const op = sizeMatch[1] as '>' | '>=' | '<' | '<=';
      const num = parseFloat(sizeMatch[2]);
      const unit = sizeMatch[3].toLowerCase();
      rules.push({
        negate,
        kind: 'size',
        op,
        threshold: num * UNIT_MULTIPLIERS[unit],
      });
      continue;
    }

    // Age rule e.g. >30d, >1year, <7days
    const ageMatch = token.match(/^(>=|<=|>|<)\s*(\d+(?:\.\d+)?)\s*(d|day|days|w|week|weeks|month|months|y|year|years)$/i);
    if (ageMatch) {
      const op = ageMatch[1] as '>' | '>=' | '<' | '<=';
      const num = parseFloat(ageMatch[2]);
      const unit = ageMatch[3].toLowerCase();
      rules.push({
        negate,
        kind: 'age',
        op,
        threshold: num * AGE_MULTIPLIERS[unit],
      });
      continue;
    }

    // Wildcard glob e.g. *.mp4, *.log
    if (token.includes('*') || token.includes('?')) {
      const escaped = token
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.');
      rules.push({
        negate,
        kind: 'glob',
        pattern: new RegExp(`^${escaped}$`, 'i'),
        globRaw: token,
      });
      continue;
    }

    rules.push({
      negate,
      kind: 'text',
      text: token.toLowerCase(),
    });
  }

  return rules;
}

function compareOp(value: number, op: '>' | '>=' | '<' | '<=', threshold: number): boolean {
  switch (op) {
    case '>':
      return value > threshold;
    case '>=':
      return value >= threshold;
    case '<':
      return value < threshold;
    case '<=':
      return value <= threshold;
  }
}

function evalSingleRule(node: DiskNode, rule: ParsedFilterRule): boolean {
  let matched = false;
  if (rule.kind === 'size' && rule.op && rule.threshold !== undefined) {
    matched = compareOp(node.size, rule.op, rule.threshold);
  } else if (rule.kind === 'age' && rule.op && rule.threshold !== undefined) {
    matched = compareOp(node.modifiedDaysAgo, rule.op, rule.threshold);
  } else if (rule.kind === 'glob' && rule.pattern) {
    matched = rule.pattern.test(node.name);
  } else if (rule.kind === 'text' && rule.text) {
    matched =
      node.name.toLowerCase().includes(rule.text) ||
      node.path.toLowerCase().includes(rule.text) ||
      node.category.toLowerCase() === rule.text;
  }
  return rule.negate ? !matched : matched;
}

export function matchesFilterRules(node: DiskNode, rules: ParsedFilterRule[]): boolean {
  if (rules.length === 0) return true;

  // Positive glob/text rules act as OR among positive name patterns (like `*.mp4;*.mov`),
  // while size, age, and negated rules act as AND constraints in TinyDisk.
  const positivePatternRules = rules.filter(
    (r) => !r.negate && (r.kind === 'glob' || r.kind === 'text')
  );
  const constraintRules = rules.filter(
    (r) => r.negate || r.kind === 'size' || r.kind === 'age'
  );

  for (const rule of constraintRules) {
    if (!evalSingleRule(node, rule)) return false;
  }

  if (positivePatternRules.length > 0) {
    const anyPatternMatched = positivePatternRules.some((r) => evalSingleRule(node, r));
    if (!anyPatternMatched) return false;
  }

  return true;
}

export function filterDiskTree(node: DiskNode, rawQuery: string): DiskNode | null {
  const rules = parseFilterQuery(rawQuery);
  if (rules.length === 0) return node;

  function recurse(current: DiskNode): DiskNode | null {
    if (!current.isDir) {
      return matchesFilterRules(current, rules) ? current : null;
    }

    const nextChildren: DiskNode[] = [];
    let totalSize = 0;
    let totalFiles = 0;

    for (const child of current.children ?? []) {
      const filteredChild = recurse(child);
      if (filteredChild && filteredChild.size > 0) {
        nextChildren.push(filteredChild);
        totalSize += filteredChild.size;
        totalFiles += filteredChild.isDir ? filteredChild.fileCount : 1;
      }
    }

    if (nextChildren.length === 0) return null;

    nextChildren.sort((a, b) => b.size - a.size);
    return {
      ...current,
      size: totalSize,
      fileCount: totalFiles,
      children: nextChildren,
    };
  }

  const result = recurse(node);
  if (!result) {
    return {
      ...node,
      size: 0,
      fileCount: 0,
      children: [],
    };
  }
  return result;
}

/**
 * Serializes parsed filter rules into plain JSON objects for full-depth Rust Arena search.
 */
export function serializeFilterRules(rawQuery: string): SerializedFilterRule[] {
  return parseFilterQuery(rawQuery).map((r) => ({
    negate: r.negate,
    kind: r.kind,
    op: r.op,
    threshold: r.threshold,
    glob: r.globRaw,
    text: r.text,
  }));
}

function splitFilterTokens(query: string): string[] {
  return query
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Returns true when all whitespace-delimited tokens in `chipQuery` are present in `currentQuery`.
 */
export function isFilterTokenActive(currentQuery: string, chipQuery: string): boolean {
  const chipTokens = splitFilterTokens(chipQuery);
  if (chipTokens.length === 0) return false;
  const existing = new Set(splitFilterTokens(currentQuery).map((t) => t.toLowerCase()));
  return chipTokens.every((t) => existing.has(t.toLowerCase()));
}

/**
 * Combines or removes a quick-filter chip token without clobbering other active filter criteria.
 */
export function toggleFilterToken(currentQuery: string, chipQuery: string): string {
  const chipTokens = splitFilterTokens(chipQuery);
  if (chipTokens.length === 0) return currentQuery;

  const existing = splitFilterTokens(currentQuery);
  const chipSet = new Set(chipTokens.map((t) => t.toLowerCase()));
  const active = isFilterTokenActive(currentQuery, chipQuery);

  if (active) {
    return existing.filter((t) => !chipSet.has(t.toLowerCase())).join(' ');
  }

  const existingLower = new Set(existing.map((t) => t.toLowerCase()));
  const appended = [...existing];
  for (const ct of chipTokens) {
    if (!existingLower.has(ct.toLowerCase())) {
      appended.push(ct);
    }
  }
  return appended.join(' ');
}

