#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDER_MARKER = '<!-- RELEASE_NOTES_PLACEHOLDER -->';
export const DEFAULT_REPO = 'a8655099449/TinyDisk';

export function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`Invalid semver version: "${raw}" (expected X.Y.Z or vX.Y.Z)`);
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
  };
}

export function formatVersion({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

/**
 * Base-10 carry version increment:
 * 0.1.0 -> 0.1.1, 0.1.9 -> 0.2.0, 0.9.9 -> 1.0.0, 1.9.9 -> 2.0.0
 */
export function bumpBase10Version(rawVersion) {
  let { major, minor, patch } = parseSemver(rawVersion);
  patch += 1;
  if (patch >= 10) {
    patch = 0;
    minor += 1;
  }
  if (minor >= 10) {
    minor = 0;
    major += 1;
  }
  return formatVersion({ major, minor, patch });
}

export function getHighestGitTag(tags) {
  const valid = [];
  for (const t of tags) {
    const trimmed = String(t || '').trim();
    if (!/^v\d+\.\d+\.\d+$/.test(trimmed)) continue;
    valid.push(trimmed);
  }
  if (valid.length === 0) return null;
  valid.sort(compareSemver);
  return valid[valid.length - 1];
}

export function listGitTags(cwd) {
  try {
    const out = execFileSync('git', ['tag', '--list', 'v*'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function readPackageVersion(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  parseSemver(pkg.version);
  return pkg.version;
}

export function resolveReleaseVersion({ rootDir, override, tags }) {
  const allTags = tags ?? listGitTags(rootDir);
  const highestTag = getHighestGitTag(allTags);

  if (override && override !== 'auto') {
    const normalized = formatVersion(parseSemver(override));
    return {
      version: normalized,
      tag: `v${normalized}`,
      prevTag: highestTag ?? '',
    };
  }

  if (!highestTag) {
    const initial = formatVersion(parseSemver(readPackageVersion(rootDir)));
    return {
      version: initial,
      tag: `v${initial}`,
      prevTag: '',
    };
  }

  const next = bumpBase10Version(highestTag);
  return {
    version: next,
    tag: `v${next}`,
    prevTag: highestTag,
  };
}

/**
 * Replaces `version = "..."` strictly inside the `[package]` section of Cargo.toml
 * without ever modifying `[dependencies]` or `[build-dependencies]`.
 */
export function updateCargoTomlPackageVersion(tomlContent, newVersion) {
  const lines = tomlContent.split(/\r?\n/);
  let inPackageSection = false;
  let replaced = false;

  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (/^\[.*\]$/.test(trimmed)) {
      inPackageSection = trimmed === '[package]';
      return line;
    }
    if (inPackageSection && !replaced && /^version\s*=\s*"[^"]*"/.test(trimmed)) {
      replaced = true;
      return line.replace(/^(\s*version\s*=\s*)"[^"]*"/, `$1"${newVersion}"`);
    }
    return line;
  });

  if (!replaced) {
    throw new Error('Could not locate version field inside [package] section of Cargo.toml');
  }

  return updated.join('\n');
}

export function syncVersionFiles(rootDir, rawVersion) {
  const version = formatVersion(parseSemver(rawVersion));
  const updatedFiles = [];

  // 1. package.json
  const pkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkgText = fs.readFileSync(pkgPath, 'utf8');
    const nextPkgText = pkgText.replace(
      /("version"\s*:\s*)"[^"]*"/,
      `$1"${version}"`
    );
    fs.writeFileSync(pkgPath, nextPkgText, 'utf8');
    updatedFiles.push('package.json');
  }

  // 2. src-tauri/tauri.conf.json
  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  if (fs.existsSync(tauriConfPath)) {
    const confText = fs.readFileSync(tauriConfPath, 'utf8');
    const nextConfText = confText.replace(
      /("version"\s*:\s*)"[^"]*"/,
      `$1"${version}"`
    );
    fs.writeFileSync(tauriConfPath, nextConfText, 'utf8');
    updatedFiles.push('src-tauri/tauri.conf.json');
  }

  // 3. src-tauri/Cargo.toml (strictly [package] section)
  const cargoPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');
  if (fs.existsSync(cargoPath)) {
    const cargoText = fs.readFileSync(cargoPath, 'utf8');
    const nextCargoText = updateCargoTomlPackageVersion(cargoText, version);
    fs.writeFileSync(cargoPath, nextCargoText, 'utf8');
    updatedFiles.push('src-tauri/Cargo.toml');
  }

  // 4. src/constants/version.ts
  const versionTsPath = path.join(rootDir, 'src', 'constants', 'version.ts');
  if (fs.existsSync(versionTsPath)) {
    const tsText = fs.readFileSync(versionTsPath, 'utf8');
    const nextTsText = tsText.replace(
      /(export\s+const\s+APP_VERSION\s*=\s*)['"][^'"]*['"]/,
      `$1'${version}'`
    );
    fs.writeFileSync(versionTsPath, nextTsText, 'utf8');
    updatedFiles.push('src/constants/version.ts');
  }

  return { version, updatedFiles };
}

export function isPlaceholderReleaseDoc(content) {
  if (!content || !content.trim()) return true;
  if (content.includes(PLACEHOLDER_MARKER)) return true;

  const meaningfulLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !l.startsWith('#') &&
        !l.startsWith('>') &&
        !l.startsWith('<!--') &&
        !l.includes('待补充')
    );

  return meaningfulLines.length === 0;
}

export function generateGitLogFallbackBullets(rootDir, prevTag) {
  try {
    const range = prevTag ? `${prevTag}..HEAD` : '-n 20';
    const args = prevTag
      ? ['log', range, '--no-merges', '--pretty=format:- %s (%h)']
      : ['log', '-n', '20', '--no-merges', '--pretty=format:- %s (%h)'];

    const out = execFileSync('git', args, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();

    if (out) {
      const filtered = out
        .split(/\r?\n/)
        .filter((line) => !line.includes('[skip ci]') && !line.includes('[skip release]'))
        .join('\n');
      if (filtered.trim()) return filtered.trim();
    }
  } catch {
    // Fallback when git history is unavailable
  }
  return '- 常规性能优化与稳定性修复。';
}

export function createReleaseDocTemplate(tag) {
  return [
    `# TinyDisk ${tag} 更新说明`,
    '',
    PLACEHOLDER_MARKER,
    '',
    '## 新增功能',
    '- （待补充）',
    '',
    '## 体验与性能优化',
    '- （待补充）',
    '',
    '## 问题修复',
    '- （待补充）',
    '',
  ].join('\n');
}

export function buildInstallGuideAppendix(tag, repo = DEFAULT_REPO) {
  return [
    '---',
    '',
    '## 下载与安装指引',
    '',
    '### Windows',
    `- 推荐使用 \`TinyDisk_${tag}_x64-setup.exe\`（NSIS 安装包，支持中文向导）；如需免安装绿色单文件可选择 \`TinyDisk_${tag}_x64_portable.exe\`。`,
    '',
    '### macOS (Apple Silicon) 免公证快速安装',
    '由于开源项目未购买 Apple 开发者公证证书，macOS 首次下载打开时可能提示“已损坏”或“无法验证开发者”。推荐使用一键安装脚本自动完成下载、安装到 `/Applications` 并清除隔离属性：',
    '',
    '```bash',
    `curl -fsSL https://raw.githubusercontent.com/${repo}/main/scripts/install-mac.sh | bash`,
    '```',
    '',
    '如果你是手动下载 `.dmg` 并拖入「应用程序」文件夹，请在终端执行一次以下命令后再打开：',
    '',
    '```bash',
    'xattr -cr /Applications/TinyDisk.app && open /Applications/TinyDisk.app',
    '```',
    '',
    '### 完整性校验',
    '- 本次发布随附 `SHA256SUMS.txt`，可在下载后核对安装包 SHA-256 哈希值。',
    '',
  ].join('\n');
}

export function extractNotesBody(docContent) {
  return docContent
    .replace(PLACEHOLDER_MARKER, '')
    .replace(/^#\s+.*$/m, '')
    .trim();
}

export function finalizeReleaseDoc({
  rootDir,
  tag,
  prevTag = '',
  outputBodyPath,
  repo = DEFAULT_REPO,
  dateStr = new Date().toISOString().slice(0, 10),
}) {
  const normalizedTag = tag.startsWith('v') ? tag : `v${formatVersion(parseSemver(tag))}`;
  const releasesDir = path.join(rootDir, 'docs', 'releases');
  fs.mkdirSync(releasesDir, { recursive: true });
  const docPath = path.join(releasesDir, `${normalizedTag}.md`);

  let rawDoc = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
  if (isPlaceholderReleaseDoc(rawDoc)) {
    const fallbackBullets = generateGitLogFallbackBullets(rootDir, prevTag);
    rawDoc = [
      `# TinyDisk ${normalizedTag} 更新说明`,
      '',
      `> 自动归档日期：${dateStr}`,
      '',
      '## 变更记录',
      fallbackBullets,
      '',
    ].join('\n');
    fs.writeFileSync(docPath, rawDoc, 'utf8');
  }

  const cleanedNotes = extractNotesBody(rawDoc);
  const fullReleaseBody = [
    cleanedNotes,
    '',
    buildInstallGuideAppendix(normalizedTag, repo),
  ]
    .join('\n')
    .trim() + '\n';

  if (outputBodyPath) {
    const resolvedOut = path.isAbsolute(outputBodyPath)
      ? outputBodyPath
      : path.join(rootDir, outputBodyPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, fullReleaseBody, 'utf8');
  }

  return { docPath, releaseBody: fullReleaseBody, notesBody: cleanedNotes };
}

export function prependChangelogEntry(rootDir, tag, notesBody, dateStr) {
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const heading = `## [${tag}] - ${dateStr}`;
  const headerBlock = [
    '# 更新日志 (Changelog)',
    '',
    '本项目遵循「逢 10 进 1」版本号规则，每次正式发版均自动归档更新要点至本文件与 `docs/releases/`。',
    '',
  ].join('\n');

  let existing = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : headerBlock;

  // Idempotent check: skip if this release tag already exists in CHANGELOG.md
  if (existing.includes(`## [${tag}]`)) {
    return { changelogPath, added: false };
  }

  const normalizedNotes = notesBody
    .replace(/^>\s*正式发布日期：.*$/gm, '')
    .replace(/^>\s*自动归档日期：.*$/gm, '')
    .trim();

  const entrySection = `${heading}\n\n${normalizedNotes}\n\n`;

  const firstSectionIdx = existing.search(/^##\s+/m);
  let nextContent;
  if (firstSectionIdx >= 0) {
    nextContent =
      existing.slice(0, firstSectionIdx).trimEnd() +
      '\n\n' +
      entrySection +
      existing.slice(firstSectionIdx).trimStart();
  } else {
    nextContent = existing.trimEnd() + '\n\n' + entrySection;
  }

  fs.writeFileSync(changelogPath, nextContent.trimEnd() + '\n', 'utf8');
  return { changelogPath, added: true };
}

export function advanceAfterRelease({
  rootDir,
  tag,
  prevTag = '',
  dateStr = new Date().toISOString().slice(0, 10),
}) {
  const normalizedTag = tag.startsWith('v') ? tag : `v${formatVersion(parseSemver(tag))}`;
  const { docPath, notesBody } = finalizeReleaseDoc({
    rootDir,
    tag: normalizedTag,
    prevTag,
    dateStr,
  });

  // 1. Freeze / archive released doc with release date stamp
  let archivedDoc = fs.readFileSync(docPath, 'utf8').replace(PLACEHOLDER_MARKER, '').trim();
  if (!archivedDoc.includes('正式发布日期：')) {
    const lines = archivedDoc.split(/\r?\n/);
    if (lines[0]?.startsWith('# ')) {
      lines.splice(1, 0, '', `> 正式发布日期：${dateStr}（已归档，请勿修改历史版本文档）`);
      archivedDoc = lines.join('\n');
    } else {
      archivedDoc = `> 正式发布日期：${dateStr}（已归档，请勿修改历史版本文档）\n\n${archivedDoc}`;
    }
  }
  fs.writeFileSync(docPath, archivedDoc.trimEnd() + '\n', 'utf8');

  // 2. Idempotently prepend to CHANGELOG.md
  const changelogResult = prependChangelogEntry(rootDir, normalizedTag, notesBody, dateStr);

  // 3. Advance all 4 version files to next dev version
  const nextVersion = bumpBase10Version(normalizedTag);
  const nextTag = `v${nextVersion}`;
  const syncResult = syncVersionFiles(rootDir, nextVersion);

  // 4. Pre-create next release doc template if missing
  const nextDocPath = path.join(rootDir, 'docs', 'releases', `${nextTag}.md`);
  if (!fs.existsSync(nextDocPath)) {
    fs.writeFileSync(nextDocPath, createReleaseDocTemplate(nextTag), 'utf8');
  }

  return {
    releasedTag: normalizedTag,
    nextVersion,
    nextTag,
    archivedDocPath: docPath,
    nextDocPath,
    changelogAdded: changelogResult.added,
    updatedFiles: syncResult.updatedFiles,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (const token of argv) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) {
      args[token.slice(2)] = true;
    } else {
      args[token.slice(2, eq)] = token.slice(eq + 1);
    }
  }
  return args;
}

function runCli() {
  const rootDir = process.cwd();
  const args = parseCliArgs(process.argv.slice(2));
  const repo = typeof args.repo === 'string' && args.repo ? args.repo : DEFAULT_REPO;

  if (typeof args['finalize-doc'] === 'string') {
    const res = finalizeReleaseDoc({
      rootDir,
      tag: args['finalize-doc'],
      prevTag: typeof args['prev-tag'] === 'string' ? args['prev-tag'] : '',
      outputBodyPath: typeof args['output-body'] === 'string' ? args['output-body'] : undefined,
      repo,
    });
    if (!args['output-body']) {
      process.stdout.write(res.releaseBody);
    } else {
      process.stdout.write(`Finalized release body -> ${args['output-body']}\n`);
    }
    return;
  }

  if (typeof args['advance-after-release'] === 'string') {
    const res = advanceAfterRelease({
      rootDir,
      tag: args['advance-after-release'],
      prevTag: typeof args['prev-tag'] === 'string' ? args['prev-tag'] : '',
    });
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    return;
  }

  const resolved = resolveReleaseVersion({
    rootDir,
    override: typeof args.override === 'string' ? args.override : undefined,
  });

  if (args.write) {
    syncVersionFiles(rootDir, resolved.version);
  }

  if (typeof args['github-output'] === 'string' && args['github-output']) {
    const lines = [
      `version=${resolved.version}`,
      `tag=${resolved.tag}`,
      `prev_tag=${resolved.prevTag}`,
      '',
    ].join('\n');
    fs.appendFileSync(args['github-output'], lines, 'utf8');
  }

  if (args.format === 'env') {
    process.stdout.write(
      `version=${resolved.version}\ntag=${resolved.tag}\nprev_tag=${resolved.prevTag}\n`
    );
  } else {
    process.stdout.write(JSON.stringify(resolved, null, 2) + '\n');
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  runCli();
}
