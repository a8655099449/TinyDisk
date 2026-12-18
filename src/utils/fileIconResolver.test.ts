import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getFileBadgeText,
  normalizeExtension,
  resolveFileIconKind,
} from './fileIconResolver.ts';

describe('fileIconResolver', () => {
  it('normalizes extensions with dots, whitespace, or falls back to filename', () => {
    assert.equal(normalizeExtension('.MP4 '), 'mp4');
    assert.equal(normalizeExtension('', 'Docker.raw'), 'raw');
    assert.equal(normalizeExtension('', '.gitignore'), '');
    assert.equal(normalizeExtension('', 'README'), '');
  });

  it('resolves specialized file kinds accurately across extensions', () => {
    assert.equal(resolveFileIconKind('raw', 'archive', 'Docker.raw'), 'diskImage');
    assert.equal(resolveFileIconKind('vhdx', 'archive', 'ext4.vhdx'), 'diskImage');
    assert.equal(resolveFileIconKind('dmg', 'archive'), 'diskImage');
    assert.equal(resolveFileIconKind('zip', 'archive'), 'archive');
    assert.equal(resolveFileIconKind('mp4', 'media'), 'video');
    assert.equal(resolveFileIconKind('flac', 'media'), 'audio');
    assert.equal(resolveFileIconKind('psd', 'media'), 'image');
    assert.equal(resolveFileIconKind('pdf', 'document'), 'pdf');
    assert.equal(resolveFileIconKind('xlsx', 'document'), 'spreadsheet');
    assert.equal(resolveFileIconKind('pptx', 'document'), 'presentation');
    assert.equal(resolveFileIconKind('docx', 'document'), 'document');
    assert.equal(resolveFileIconKind('sqlite', 'system'), 'database');
    assert.equal(resolveFileIconKind('exe', 'system'), 'executable');
    assert.equal(resolveFileIconKind('sys', 'system'), 'system');
    assert.equal(resolveFileIconKind('rs', 'code'), 'code');
  });

  it('disambiguates .ts between TypeScript code and MPEG-TS video using category', () => {
    assert.equal(resolveFileIconKind('ts', 'code', 'index.ts'), 'code');
    assert.equal(resolveFileIconKind('ts', 'media', 'stream.ts'), 'video');
  });

  it('falls back to FileCategory when extension is empty or unknown', () => {
    assert.equal(resolveFileIconKind('', 'media'), 'video');
    assert.equal(resolveFileIconKind('unknownext', 'archive'), 'archive');
    assert.equal(resolveFileIconKind('', 'code'), 'code');
    assert.equal(resolveFileIconKind('', 'document'), 'document');
    assert.equal(resolveFileIconKind('', 'system'), 'system');
    assert.equal(resolveFileIconKind('', 'other'), 'other');
  });

  it('returns concise uppercase badge labels up to 4 characters', () => {
    assert.equal(getFileBadgeText('raw', 'diskImage'), 'RAW');
    assert.equal(getFileBadgeText('sqlite3', 'database'), 'SQLI');
    assert.equal(getFileBadgeText('', 'pdf'), 'PDF');
    assert.equal(getFileBadgeText('', 'other'), 'FILE');
  });
});
