import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  advanceAfterRelease,
  bumpBase10Version,
  createReleaseDocTemplate,
  finalizeReleaseDoc,
  resolveReleaseVersion,
  syncVersionFiles,
  updateCargoTomlPackageVersion,
} from './bump-version.mjs';

function makeTempProject(initialVersion = '0.1.0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinydisk-bump-test-'));
  fs.mkdirSync(path.join(dir, 'src-tauri'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'constants'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs', 'releases'), { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'tinydisk', version: initialVersion }, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src-tauri', 'tauri.conf.json'),
    JSON.stringify({ productName: 'TinyDisk', version: initialVersion }, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src-tauri', 'Cargo.toml'),
    [
      '[package]',
      'name = "tinydisk"',
      `version = "${initialVersion}"`,
      'edition = "2021"',
      '',
      '[build-dependencies]',
      'tauri-build = { version = "2", features = [] }',
      '',
      '[dependencies]',
      'tauri = { version = "2", features = [] }',
      'serde = { version = "1", features = ["derive"] }',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'constants', 'version.ts'),
    `export const APP_NAME = 'TinyDisk';\nexport const APP_VERSION = '${initialVersion}';\n`,
    'utf8'
  );

  return dir;
}

test('bumpBase10Version follows strict base-10 carry rules', () => {
  assert.equal(bumpBase10Version('0.1.0'), '0.1.1');
  assert.equal(bumpBase10Version('0.1.9'), '0.2.0');
  assert.equal(bumpBase10Version('0.9.9'), '1.0.0');
  assert.equal(bumpBase10Version('1.9.9'), '2.0.0');
  assert.equal(bumpBase10Version('v0.1.9'), '0.2.0');
});

test('resolveReleaseVersion uses package.json when no tags exist, bumps highest tag, and honors --override', () => {
  const dir = makeTempProject('0.1.0');
  try {
    const first = resolveReleaseVersion({ rootDir: dir, tags: [] });
    assert.deepEqual(first, { version: '0.1.0', tag: 'v0.1.0', prevTag: '' });

    const next = resolveReleaseVersion({
      rootDir: dir,
      tags: ['v0.1.0', 'v0.1.9', 'v0.1.2'],
    });
    assert.deepEqual(next, { version: '0.2.0', tag: 'v0.2.0', prevTag: 'v0.1.9' });

    const overridden = resolveReleaseVersion({
      rootDir: dir,
      tags: ['v0.1.0'],
      override: 'v1.0.0',
    });
    assert.deepEqual(overridden, { version: '1.0.0', tag: 'v1.0.0', prevTag: 'v0.1.0' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('syncVersionFiles updates all 4 targets while leaving Cargo.toml dependency versions untouched', () => {
  const dir = makeTempProject('0.1.0');
  try {
    const res = syncVersionFiles(dir, '0.2.0');
    assert.equal(res.version, '0.2.0');
    assert.equal(res.updatedFiles.length, 4);

    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '0.2.0');
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dir, 'src-tauri', 'tauri.conf.json'), 'utf8')).version,
      '0.2.0'
    );

    const cargo = fs.readFileSync(path.join(dir, 'src-tauri', 'Cargo.toml'), 'utf8');
    assert.ok(cargo.includes('version = "0.2.0"'));
    assert.ok(cargo.includes('tauri-build = { version = "2", features = [] }'));
    assert.ok(cargo.includes('serde = { version = "1", features = ["derive"] }'));

    const versionTs = fs.readFileSync(path.join(dir, 'src', 'constants', 'version.ts'), 'utf8');
    assert.ok(versionTs.includes("export const APP_VERSION = '0.2.0';"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('updateCargoTomlPackageVersion never alters dependency versions even if [package] is after another table', () => {
  const sample = `[dependencies]\nfoo = { version = "1.2.3" }\n\n[package]\nname = "demo"\nversion = "0.1.0"\n`;
  const out = updateCargoTomlPackageVersion(sample, '0.1.1');
  assert.ok(out.includes('foo = { version = "1.2.3" }'));
  assert.ok(out.includes('name = "demo"\nversion = "0.1.1"'));
});

test('finalizeReleaseDoc uses authored notes, backfills placeholder templates, and appends macOS install guide', () => {
  const dir = makeTempProject('0.1.0');
  try {
    const authoredPath = path.join(dir, 'docs', 'releases', 'v0.1.0.md');
    fs.writeFileSync(
      authoredPath,
      '# TinyDisk v0.1.0 更新说明\n\n## 新增功能\n- 极速扫描进度条上线\n',
      'utf8'
    );
    const bodyOut = path.join(dir, 'release-body.md');
    const finalized = finalizeReleaseDoc({
      rootDir: dir,
      tag: 'v0.1.0',
      outputBodyPath: bodyOut,
    });
    assert.ok(finalized.releaseBody.includes('极速扫描进度条上线'));
    assert.ok(finalized.releaseBody.includes('install-mac.sh'));
    assert.ok(fs.existsSync(bodyOut));

    // Placeholder template should be backfilled automatically
    const blankPath = path.join(dir, 'docs', 'releases', 'v0.1.1.md');
    fs.writeFileSync(blankPath, createReleaseDocTemplate('v0.1.1'), 'utf8');
    const backfilled = finalizeReleaseDoc({
      rootDir: dir,
      tag: 'v0.1.1',
    });
    assert.equal(backfilled.releaseBody.includes('待补充'), false);
    assert.ok(backfilled.releaseBody.includes('变更记录'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('advanceAfterRelease archives release doc, prepends CHANGELOG idempotently, bumps 4 files, and pre-creates next template', () => {
  const dir = makeTempProject('0.1.9');
  try {
    fs.writeFileSync(
      path.join(dir, 'docs', 'releases', 'v0.1.9.md'),
      '# TinyDisk v0.1.9 更新说明\n\n## 优化\n- 修复深层树图定位\n',
      'utf8'
    );

    const firstRun = advanceAfterRelease({
      rootDir: dir,
      tag: 'v0.1.9',
      dateStr: '2026-12-18',
    });

    assert.equal(firstRun.nextVersion, '0.2.0');
    assert.equal(firstRun.nextTag, 'v0.2.0');
    assert.equal(firstRun.changelogAdded, true);

    const archived = fs.readFileSync(path.join(dir, 'docs', 'releases', 'v0.1.9.md'), 'utf8');
    assert.ok(archived.includes('正式发布日期：2026-12-18'));

    const changelog = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.ok(changelog.includes('## [v0.1.9] - 2026-12-18'));
    assert.ok(changelog.includes('修复深层树图定位'));

    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version,
      '0.2.0'
    );
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'releases', 'v0.2.0.md')));

    // Running advanceAfterRelease a second time for the same tag is idempotent on CHANGELOG.md
    const secondRun = advanceAfterRelease({
      rootDir: dir,
      tag: 'v0.1.9',
      dateStr: '2026-12-18',
    });
    assert.equal(secondRun.changelogAdded, false);
    const changelogAfter = fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8');
    assert.equal(changelogAfter.split('## [v0.1.9]').length - 1, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
