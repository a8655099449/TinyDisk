import { DevCacheItem, DiskNode, ExtensionSummaryItem } from '../types/disk';
import { CATEGORY_META } from './categoryPalette';
import { formatBytes } from './filterParser';

/**
 * Escapes a single cell for RFC 4180 CSV compatibility (Excel / Numbers / Sheets).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a UTF-8 BOM CSV report for largest files in the current directory.
 */
export function buildLargestFilesCsv(
  files: DiskNode[],
  scopePath: string,
  totalScopeBytes: number
): string {
  const header = ['文件名', '完整路径', '分类', '扩展名', '大小(可读)', '字节数', '占比(%)', '修改天数'];
  const denom = totalScopeBytes > 0 ? totalScopeBytes : 1;
  const rows = files.map((f) => [
    f.name,
    f.path,
    (CATEGORY_META[f.category] ?? CATEGORY_META.other).shortLabel,
    f.extension ? `.${f.extension}` : '',
    formatBytes(f.size),
    f.size,
    ((f.size / denom) * 100).toFixed(2),
    f.modifiedDaysAgo,
  ]);
  const lines = [
    `# TinyDisk 大文件分析报表 · 范围: ${scopePath}`,
    header.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Builds a UTF-8 BOM CSV report for extension distribution summary.
 */
export function buildExtensionSummaryCsv(
  items: ExtensionSummaryItem[],
  scopePath: string
): string {
  const header = ['扩展名', '分类', '文件数', '总大小(可读)', '总字节数', '占比(%)', '最大文件示例', '最大文件大小'];
  const rows = items.map((item) => [
    item.label,
    (CATEGORY_META[item.category] ?? CATEGORY_META.other).shortLabel,
    item.fileCount,
    formatBytes(item.totalBytes),
    item.totalBytes,
    item.percentOfView.toFixed(2),
    item.largestFile?.name ?? '',
    item.largestFile ? formatBytes(item.largestFile.size) : '',
  ]);
  const lines = [
    `# TinyDisk 扩展名空间汇总 · 范围: ${scopePath}`,
    header.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Builds a clean Markdown summary report combining top files & extension breakdown.
 */
export function buildDiskSummaryMarkdown(
  scopePath: string,
  totalBytes: number,
  totalFiles: number,
  topFiles: DiskNode[],
  extensions: ExtensionSummaryItem[]
): string {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const lines: string[] = [
    `# TinyDisk 磁盘空间分析报告`,
    '',
    `- **扫描范围**: \`${scopePath}\``,
    `- **统计体积**: ${formatBytes(totalBytes)}（共 ${totalFiles.toLocaleString()} 个文件）`,
    `- **导出时间**: ${now}`,
    '',
    '## 按扩展名占用排行 (Top 15)',
    '',
    '| 扩展名 | 分类 | 文件数 | 占比 | 总大小 |',
    '| :--- | :--- | ---: | ---: | ---: |',
    ...extensions.slice(0, 15).map((item) => {
      const cat = (CATEGORY_META[item.category] ?? CATEGORY_META.other).shortLabel;
      return `| \`${item.label}\` | ${cat} | ${item.fileCount.toLocaleString()} | ${item.percentOfView.toFixed(1)}% | **${formatBytes(item.totalBytes)}** |`;
    }),
    '',
    '## 最大单文件排行 (Top 30)',
    '',
    '| 文件名 | 大小 | 修改时间 | 路径 |',
    '| :--- | ---: | ---: | :--- |',
    ...topFiles.slice(0, 30).map((f) => {
      const age = f.modifiedDaysAgo === 0 ? '今日' : `${f.modifiedDaysAgo}天前`;
      const safeName = f.name.replace(/\|/g, '\\|');
      const safePath = f.path.replace(/\|/g, '\\|');
      return `| ${safeName} | **${formatBytes(f.size)}** | ${age} | \`${safePath}\` |`;
    }),
    '',
  ];
  return lines.join('\n');
}

/**
 * Builds a UTF-8 BOM CSV report for Space Cleanup Center items.
 */
export function buildCleanupItemsCsv(items: DevCacheItem[], targetLabel: string): string {
  const header = ['项目名称', '所属目录', '类别', '风险分级', '可释放大小', '字节数', '文件数', '完整路径', '说明'];
  const rows = items.map((item) => [
    item.name,
    item.parentProject,
    item.cacheKind,
    item.safetyTier === 'caution' ? '建议确认' : '安全可重建',
    formatBytes(item.size),
    item.size,
    item.fileCount,
    item.path,
    item.description ?? '',
  ]);
  const lines = [
    `# TinyDisk 空间体检清单 · 目标: ${targetLabel}`,
    header.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Triggers a clean client-side file download (works in both browser & Tauri WebView).
 */
export function downloadTextReport(
  content: string,
  filename: string,
  mimeType = 'text/csv;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}
