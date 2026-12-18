import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGitHubLatestRelease,
  clearUpdaterCache,
  compareSemver,
  GitHubReleaseAsset,
  isAllowedGitHubUrl,
  parseSha256Sums,
  selectMatchingReleaseAsset,
} from './updater';

test('compareSemver accurately orders versions with or without v prefix', () => {
  assert.equal(compareSemver('0.1.0', 'v0.1.0'), 0);
  assert.equal(compareSemver('v0.1.1', '0.1.0'), 1);
  assert.equal(compareSemver('0.2.0', '0.1.9'), 1);
  assert.equal(compareSemver('1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('0.1.0', '0.2.0'), -1);
  assert.equal(compareSemver('1.0.0', '1.0.0-rc.1'), 1);
});

test('isAllowedGitHubUrl enforces strict HTTPS GitHub host allowlist against SSRF', () => {
  assert.equal(
    isAllowedGitHubUrl('https://api.github.com/repos/a8655099449/TinyDisk/releases/latest'),
    true
  );
  assert.equal(
    isAllowedGitHubUrl('https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk.dmg'),
    true
  );
  assert.equal(
    isAllowedGitHubUrl('https://objects.githubusercontent.com/some/asset.exe'),
    true
  );
  assert.equal(
    isAllowedGitHubUrl('http://github.com/a8655099449/TinyDisk/releases/latest'),
    false
  );
  assert.equal(
    isAllowedGitHubUrl('https://evil.example.com/github.com/TinyDisk.exe'),
    false
  );
  assert.equal(isAllowedGitHubUrl('javascript:alert(1)'), false);
});

test('selectMatchingReleaseAsset honors Windows priority (*-setup.exe > .msi > *_portable.exe) and macOS .dmg', () => {
  const portable: GitHubReleaseAsset = {
    name: 'TinyDisk_v0.2.0_x64_portable.exe',
    browser_download_url:
      'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk_v0.2.0_x64_portable.exe',
    size: 1_500_000,
  };
  const msi: GitHubReleaseAsset = {
    name: 'TinyDisk_v0.2.0_x64.msi',
    browser_download_url:
      'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk_v0.2.0_x64.msi',
    size: 1_800_000,
  };
  const setup: GitHubReleaseAsset = {
    name: 'TinyDisk_v0.2.0_x64-setup.exe',
    browser_download_url:
      'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk_v0.2.0_x64-setup.exe',
    size: 1_650_000,
  };
  const dmg: GitHubReleaseAsset = {
    name: 'TinyDisk_v0.2.0_aarch64.dmg',
    browser_download_url:
      'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk_v0.2.0_aarch64.dmg',
    size: 1_900_000,
  };
  const untrusted: GitHubReleaseAsset = {
    name: 'TinyDisk_v0.2.0_x64-setup.exe',
    browser_download_url: 'https://malicious.invalid/TinyDisk_v0.2.0_x64-setup.exe',
    size: 100,
  };

  assert.equal(selectMatchingReleaseAsset([portable, msi, setup], 'windows')?.name, setup.name);
  assert.equal(selectMatchingReleaseAsset([portable, msi], 'windows')?.name, msi.name);
  assert.equal(selectMatchingReleaseAsset([portable], 'windows')?.name, portable.name);
  assert.equal(selectMatchingReleaseAsset([portable, dmg], 'macos')?.name, dmg.name);
  assert.equal(selectMatchingReleaseAsset([untrusted], 'windows'), null);
});

test('parseSha256Sums extracts matching hash from SHA256SUMS.txt', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const content = `${hashA}  TinyDisk_v0.2.0_x64-setup.exe\n${hashB} *TinyDisk_v0.2.0_aarch64.dmg\n`;
  assert.equal(parseSha256Sums(content, 'TinyDisk_v0.2.0_x64-setup.exe'), hashA);
  assert.equal(parseSha256Sums(content, 'TinyDisk_v0.2.0_aarch64.dmg'), hashB);
  assert.equal(parseSha256Sums(content, 'missing.exe'), null);
});

test('checkGitHubLatestRelease parses updates, falls back to SHA256SUMS.txt, caches, deduplicates, and skips prereleases', async () => {
  clearUpdaterCache();
  const sha = '0123456789abcdef'.repeat(4);
  let apiCalls = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/releases/latest')) {
      apiCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify({
          tag_name: 'v0.2.0',
          name: 'TinyDisk v0.2.0',
          body: '## 新增功能\n- 极速扫描引擎升级',
          html_url: 'https://github.com/a8655099449/TinyDisk/releases/tag/v0.2.0',
          published_at: '2026-12-18T10:00:00Z',
          draft: false,
          prerelease: false,
          assets: [
            {
              name: 'TinyDisk_v0.2.0_x64-setup.exe',
              browser_download_url:
                'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/TinyDisk_v0.2.0_x64-setup.exe',
              size: 1_620_000,
            },
            {
              name: 'SHA256SUMS.txt',
              browser_download_url:
                'https://github.com/a8655099449/TinyDisk/releases/download/v0.2.0/SHA256SUMS.txt',
              size: 256,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('SHA256SUMS.txt')) {
      return new Response(`${sha}  TinyDisk_v0.2.0_x64-setup.exe\n`, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  // Concurrent calls deduplicate into a single API fetch
  const [res1, res2] = await Promise.all([
    checkGitHubLatestRelease({
      repo: 'a8655099449/TinyDisk',
      currentVersion: '0.1.0',
      platform: 'windows',
      fetchImpl: mockFetch,
    }),
    checkGitHubLatestRelease({
      repo: 'a8655099449/TinyDisk',
      currentVersion: '0.1.0',
      platform: 'windows',
      fetchImpl: mockFetch,
    }),
  ]);

  assert.equal(apiCalls, 1);
  assert.equal(res1.status, 'update-available');
  assert.equal(res2.latestVersion, '0.2.0');
  assert.equal(res1.asset?.name, 'TinyDisk_v0.2.0_x64-setup.exe');
  assert.equal(res1.asset?.sha256, sha);

  // Subsequent call hits 5-min cache without calling API again
  const cached = await checkGitHubLatestRelease({
    repo: 'a8655099449/TinyDisk',
    currentVersion: '0.1.0',
    platform: 'windows',
    fetchImpl: mockFetch,
  });
  assert.equal(apiCalls, 1);
  assert.equal(cached.tagName, 'v0.2.0');

  // Prerelease / draft responses are safely skipped as no-release
  clearUpdaterCache();
  const draftFetch = (async () =>
    new Response(
      JSON.stringify({
        tag_name: 'v0.3.0-beta.1',
        html_url: 'https://github.com/a8655099449/TinyDisk/releases/tag/v0.3.0-beta.1',
        draft: false,
        prerelease: true,
        assets: [],
      }),
      { status: 200 }
    )) as typeof fetch;

  const preRes = await checkGitHubLatestRelease({
    repo: 'a8655099449/TinyDisk',
    currentVersion: '0.1.0',
    platform: 'macos',
    fetchImpl: draftFetch,
  });
  assert.equal(preRes.status, 'no-release');
});
