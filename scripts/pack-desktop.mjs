#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TAURI_CLI_VERSION = '2.13.1';
const DEFAULT_REPO = process.env.VITE_GITHUB_REPO || 'a8655099449/TinyDisk';

function parseArgs(argv) {
  const result = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq === -1) {
      result[arg.slice(2)] = true;
    } else {
      result[arg.slice(2, eq)] = arg.slice(eq + 1);
    }
  }
  return result;
}

function runCommand(cmd, args, options = {}) {
  const display = `${cmd} ${args.join(' ')}`;
  console.log(`[pack-desktop] > ${display}`);
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && (cmd === 'npx' || cmd === 'npm'),
    ...options,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed with exit code ${res.status}: ${display}`);
  }
}

function findFirstFile(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir);
  for (const entry of entries) {
    if (predicate(entry)) {
      return path.join(dir, entry);
    }
  }
  return null;
}

function packWindows({ rootDir, tag, outputDir }) {
  const target = 'x86_64-pc-windows-msvc';
  runCommand(
    'npx',
    ['--yes', `@tauri-apps/cli@${TAURI_CLI_VERSION}`, 'build', '--ci', '--target', target, '--bundles', 'nsis'],
    { cwd: rootDir }
  );

  const releaseBase = path.join(rootDir, 'src-tauri', 'target', target, 'release');
  const nsisDir = path.join(releaseBase, 'bundle', 'nsis');
  const setupExe = findFirstFile(nsisDir, (f) => f.toLowerCase().endsWith('.exe'));
  if (!setupExe) {
    throw new Error(`NSIS installer .exe not found in ${nsisDir}`);
  }

  const setupOut = path.join(outputDir, `TinyDisk_${tag}_x64-setup.exe`);
  fs.copyFileSync(setupExe, setupOut);
  console.log(`[pack-desktop] Windows NSIS Setup -> ${setupOut}`);

  // Also export standalone single-file portable executable
  const portableSrc =
    findFirstFile(releaseBase, (f) => /^tinydisk\.exe$/i.test(f)) ||
    findFirstFile(releaseBase, (f) => f.toLowerCase().endsWith('.exe'));

  if (!portableSrc) {
    throw new Error(`Standalone portable .exe not found in ${releaseBase}`);
  }

  const portableOut = path.join(outputDir, `TinyDisk_${tag}_x64_portable.exe`);
  fs.copyFileSync(portableSrc, portableOut);
  console.log(`[pack-desktop] Windows Portable EXE -> ${portableOut}`);
}

function generateRetinaDmgBackground(tempDir) {
  const pythonBin = process.env.DMGBUILD_PYTHON || 'python3';
  const bg1x = path.join(tempDir, 'bg_1x.png');
  const bg2x = path.join(tempDir, 'bg_2x.png');
  const bgTiff = path.join(tempDir, 'background.tiff');

  const pyScript = `
from PIL import Image, ImageDraw
import sys

def render(w, h, out_path):
    scale = w / 640.0
    img = Image.new("RGB", (w, h), (245, 247, 251))
    draw = ImageDraw.Draw(img)
    # Subtle top accent border
    draw.rectangle([0, 0, w, int(4 * scale)], fill=(99, 102, 241))
    # Subtle center arrow guiding TinyDisk.app -> Applications
    cy = int(195 * scale)
    x1 = int(265 * scale)
    x2 = int(375 * scale)
    line_w = max(2, int(4 * scale))
    arrow_color = (148, 163, 184)
    draw.line([(x1, cy), (x2 - int(10 * scale), cy)], fill=arrow_color, width=line_w)
    head = [
        (x2, cy),
        (x2 - int(16 * scale), cy - int(11 * scale)),
        (x2 - int(16 * scale), cy + int(11 * scale)),
    ]
    draw.polygon(head, fill=arrow_color)
    # Soft divider line above readme icon
    div_y = int(286 * scale)
    draw.line([(int(64 * scale), div_y), (w - int(64 * scale), div_y)], fill=(226, 232, 240), width=max(1, int(1 * scale)))
    img.save(out_path, "PNG")

render(640, 400, sys.argv[1])
render(1280, 800, sys.argv[2])
`;

  try {
    execFileSync(pythonBin, ['-c', pyScript, bg1x, bg2x], { stdio: 'inherit' });
    execFileSync('tiffutil', ['-cathidpicheck', bg1x, bg2x, '-out', bgTiff], { stdio: 'inherit' });
    return bgTiff;
  } catch (err) {
    console.warn(`[pack-desktop] Warning: Retina TIFF background generation skipped (${err.message})`);
    return null;
  }
}

function packMacOS({ rootDir, tag, outputDir, target = 'aarch64-apple-darwin' }) {
  const archLabel = target.startsWith('x86_64') ? 'x64' : 'aarch64';
  runCommand(
    'npx',
    ['--yes', `@tauri-apps/cli@${TAURI_CLI_VERSION}`, 'build', '--ci', '--target', target, '--bundles', 'app'],
    { cwd: rootDir }
  );

  const macBundleDir = path.join(rootDir, 'src-tauri', 'target', target, 'release', 'bundle', 'macos');
  const appPath = findFirstFile(macBundleDir, (f) => f.endsWith('.app'));
  if (!appPath) {
    throw new Error(`Built .app bundle not found in ${macBundleDir}`);
  }

  // Ad-hoc sign and verify strictly so Apple Silicon Gatekeeper accepts the binary after quarantine removal
  runCommand('codesign', ['--force', '--deep', '--sign', '-', appPath]);
  runCommand('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath]);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinydisk-dmg-'));
  try {
    const readmePath = path.join(tempDir, '首次打开必看.txt');
    const readmeText = [
      `TinyDisk ${tag} — macOS 免公证首次打开指引`,
      '================================================',
      '',
      '由于本开源软件未购买付费 Apple 开发者公证证书，',
      '直接双击打开时 macOS 可能会提示“已损坏，无法打开”。',
      '',
      '【方法一：推荐，把 TinyDisk 拖入 Applications 后在终端执行一次】',
      '  xattr -cr /Applications/TinyDisk.app && open /Applications/TinyDisk.app',
      '',
      '【方法二：终端全自动一键安装最新版本】',
      `  curl -fsSL https://raw.githubusercontent.com/${DEFAULT_REPO}/main/scripts/install-mac.sh | bash`,
      '',
    ].join('\n');
    fs.writeFileSync(readmePath, readmeText, 'utf8');

    const bgTiff = generateRetinaDmgBackground(tempDir);
    const dmgOut = path.join(outputDir, `TinyDisk_${tag}_${archLabel}.dmg`);
    const dmgbuildBin = process.env.DMGBUILD_BIN || 'dmgbuild';
    const settingsPath = path.join(rootDir, 'scripts', 'dmgsettings.py');

    const dmgArgs = [
      '-s',
      settingsPath,
      '-D',
      `app=${appPath}`,
      '-D',
      `readme=${readmePath}`,
    ];
    if (bgTiff && fs.existsSync(bgTiff)) {
      dmgArgs.push('-D', `background=${bgTiff}`);
    }
    dmgArgs.push('TinyDisk', dmgOut);

    runCommand(dmgbuildBin, dmgArgs, { cwd: rootDir });
    console.log(`[pack-desktop] macOS DMG -> ${dmgOut}`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();
  const platform = args.platform || (process.platform === 'win32' ? 'windows' : 'macos');
  const tag = args.tag || 'v0.1.0';
  const outputDir = path.resolve(rootDir, args['output-dir'] || 'release-out');

  const target = args.target || (platform === 'windows' ? 'x86_64-pc-windows-msvc' : 'aarch64-apple-darwin');

  fs.mkdirSync(outputDir, { recursive: true });

  if (platform === 'windows') {
    packWindows({ rootDir, tag, outputDir });
  } else if (platform === 'macos') {
    packMacOS({ rootDir, tag, outputDir, target });
  } else {
    throw new Error(`Unsupported platform "${platform}" (expected windows or macos)`);
  }
}

main();
