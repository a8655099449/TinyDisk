import { FileCategory } from '../types/disk';

export type FileIconKind =
  | 'video'
  | 'audio'
  | 'image'
  | 'archive'
  | 'diskImage'
  | 'code'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'database'
  | 'executable'
  | 'system'
  | 'other';

const VIDEO_EXTS = new Set([
  'mp4', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', 'ts', 'prores', 'braw',
]);

const AUDIO_EXTS = new Set([
  'mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'aiff', 'opus', 'mid',
]);

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico', 'heic', 'heif', 'tiff', 'tif', 'psd', 'ai', 'fig', 'sketch', 'blend',
]);

const ARCHIVE_EXTS = new Set([
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'cab', 'lz4',
]);

const DISK_IMAGE_EXTS = new Set([
  'dmg', 'iso', 'img', 'raw', 'vhdx', 'vhd', 'vmdk', 'qcow2', 'vdi', 'pkg', 'sparseimage', 'sparsebundle',
]);

const CODE_EXTS = new Set([
  'tsx', 'jsx', 'js', 'mjs', 'cjs', 'rs', 'py', 'go', 'c', 'cpp', 'cc', 'h', 'hpp',
  'java', 'kt', 'swift', 'rb', 'php', 'cs', 'json', 'yaml', 'yml', 'toml', 'xml',
  'html', 'css', 'scss', 'less', 'sh', 'bash', 'zsh', 'ps1', 'lock', 'wasm',
  'rlib', 'rmeta', 'pack', 'vue', 'svelte',
]);

const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'tsv', 'numbers', 'ods']);
const PRESENTATION_EXTS = new Set(['pptx', 'ppt', 'key', 'odp']);
const DOCUMENT_EXTS = new Set(['doc', 'docx', 'rtf', 'txt', 'md', 'markdown', 'pages', 'odt', 'epub']);
const DATABASE_EXTS = new Set(['db', 'sqlite', 'sqlite3', 'sql', 'mdb', 'accdb', 'parquet', 'duckdb', 'ldb', 'sst']);
const EXECUTABLE_EXTS = new Set(['exe', 'msi', 'app', 'apk', 'ipa', 'bat', 'cmd', 'com', 'appimage', 'deb', 'rpm']);
const SYSTEM_EXTS = new Set(['sys', 'dll', 'dylib', 'so', 'ini', 'cfg', 'conf', 'log', 'cache', 'dat', 'tmp', 'dmp', 'plist', 'bin', 'pak', 'asar']);

export function normalizeExtension(extension: string, fileName?: string): string {
  const cleaned = (extension || '').trim().replace(/^\.+/, '').toLowerCase();
  if (cleaned) return cleaned;
  if (fileName) {
    const trimmed = fileName.trim();
    const dot = trimmed.lastIndexOf('.');
    if (dot > 0 && dot < trimmed.length - 1) {
      return trimmed.slice(dot + 1).toLowerCase();
    }
  }
  return '';
}

export function resolveFileIconKind(
  extension: string,
  category: FileCategory,
  fileName?: string
): FileIconKind {
  const ext = normalizeExtension(extension, fileName);

  // Disambiguate .ts (TypeScript vs MPEG-TS) using category hint
  if (ext === 'ts') {
    return category === 'media' ? 'video' : 'code';
  }
  if (ext === 'pdf') return 'pdf';
  if (DISK_IMAGE_EXTS.has(ext)) return 'diskImage';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (SPREADSHEET_EXTS.has(ext)) return 'spreadsheet';
  if (PRESENTATION_EXTS.has(ext)) return 'presentation';
  if (DOCUMENT_EXTS.has(ext)) return 'document';
  if (DATABASE_EXTS.has(ext)) return 'database';
  if (EXECUTABLE_EXTS.has(ext)) return 'executable';
  if (CODE_EXTS.has(ext)) return 'code';
  if (SYSTEM_EXTS.has(ext)) return 'system';

  switch (category) {
    case 'media':
      return 'video';
    case 'archive':
      return 'archive';
    case 'code':
      return 'code';
    case 'document':
      return 'document';
    case 'system':
      return 'system';
    default:
      return 'other';
  }
}

export function getFileBadgeText(
  extension: string,
  kind: FileIconKind,
  fileName?: string
): string {
  const ext = normalizeExtension(extension, fileName);
  if (ext) {
    return ext.slice(0, 4).toUpperCase();
  }
  const fallback: Record<FileIconKind, string> = {
    video: 'VID',
    audio: 'AUD',
    image: 'IMG',
    archive: 'ZIP',
    diskImage: 'IMG',
    code: 'DEV',
    pdf: 'PDF',
    document: 'DOC',
    spreadsheet: 'XLS',
    presentation: 'PPT',
    database: 'DB',
    executable: 'APP',
    system: 'SYS',
    other: 'FILE',
  };
  return fallback[kind];
}
