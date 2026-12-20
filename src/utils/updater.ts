import { APP_VERSION, DEFAULT_GITHUB_REPO } from '../constants/version';

export type TargetPlatform = 'windows' | 'macos' | 'linux' | 'unknown';

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
  digest?: string | null;
}

export interface GitHubReleaseResponse {
  tag_name: string;
  name?: string;
  body?: string;
  html_url: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export interface MatchedReleaseAsset {
  name: string;
  downloadUrl: string;
  size: number;
  sha256: string | null;
}

export interface ReleaseCheckResult {
  status: 'update-available' | 'up-to-date' | 'no-release';
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  releaseName: string;
  releaseUrl: string;
  publishedAt: string | null;
  releaseNotes: string;
  platform: TargetPlatform;
  asset: MatchedReleaseAsset | null;
  checkedAt: number;
}

export interface CheckReleaseOptions {
  repo?: string;
  currentVersion?: string;
  platform?: TargetPlatform;
  force?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 6500;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const SELF_HOSTED_MANIFEST_URL = 'https://releases.kkjss.top/tinydisk/latest.json';

const ALLOWED_GITHUB_HOSTS = new Set([
  'releases.kkjss.top',
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'raw.githubusercontent.com',
]);

interface CacheEntry {
  expiresAt: number;
  result: ReleaseCheckResult;
}

const resultCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<ReleaseCheckResult>>();

export function clearUpdaterCache(): void {
  resultCache.clear();
  inFlightRequests.clear();
}

export function isAllowedGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function detectClientPlatform(
  nav?: Pick<Navigator, 'userAgent' | 'platform'> | null
): TargetPlatform {
  const source =
    nav !== undefined ? nav : typeof navigator !== 'undefined' ? navigator : null;
  if (!source) return 'unknown';

  const ua = `${source.userAgent || ''} ${source.platform || ''}`.toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('mac') || ua.includes('darwin')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'unknown';
}

export function normalizeSemver(version: string): string {
  return version.trim().replace(/^v/i, '');
}

/**
 * Compares two semantic version strings (`v0.1.0`, `0.2.0`, `1.0.0-rc.1`).
 * Returns `1` if `a > b`, `-1` if `a < b`, `0` if equal.
 */
export function compareSemver(a: string, b: string): number {
  const cleanA = normalizeSemver(a);
  const cleanB = normalizeSemver(b);

  const [coreA, preA = ''] = cleanA.split('-', 2);
  const [coreB, preB = ''] = cleanB.split('-', 2);

  const partsA = coreA.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
  const partsB = coreB.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });

  const maxLen = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < maxLen; i++) {
    const va = partsA[i] ?? 0;
    const vb = partsB[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }

  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  if (preA !== preB) return preA > preB ? 1 : -1;
  return 0;
}

export function selectMatchingReleaseAsset(
  assets: GitHubReleaseAsset[],
  platform: TargetPlatform
): GitHubReleaseAsset | null {
  const safeAssets = assets.filter(
    (a) =>
      a &&
      typeof a.name === 'string' &&
      typeof a.browser_download_url === 'string' &&
      isAllowedGitHubUrl(a.browser_download_url)
  );

  if (platform === 'windows') {
    const setupExe = safeAssets.find((a) => /-setup\.exe$/i.test(a.name));
    if (setupExe) return setupExe;

    const msi = safeAssets.find((a) => /\.msi$/i.test(a.name));
    if (msi) return msi;

    const portableExe = safeAssets.find((a) => /_portable\.exe$/i.test(a.name));
    if (portableExe) return portableExe;

    const anyExe = safeAssets.find((a) => /\.exe$/i.test(a.name));
    return anyExe ?? null;
  }

  if (platform === 'macos') {
    const armDmg = safeAssets.find(
      (a) => /\.dmg$/i.test(a.name) && /(aarch64|arm64)/i.test(a.name)
    );
    if (armDmg) return armDmg;

    const anyDmg = safeAssets.find((a) => /\.dmg$/i.test(a.name));
    return anyDmg ?? null;
  }

  if (platform === 'linux') {
    const appImage = safeAssets.find((a) => /\.appimage$/i.test(a.name));
    if (appImage) return appImage;
    const deb = safeAssets.find((a) => /\.deb$/i.test(a.name));
    return deb ?? null;
  }

  return null;
}

export function extractDigestSha256(digest?: string | null): string | null {
  if (!digest || typeof digest !== 'string') return null;
  const match = digest.trim().match(/^(?:sha256:)?([a-fA-F0-9]{64})$/);
  return match ? match[1].toLowerCase() : null;
}

export function parseSha256Sums(sumsContent: string, targetAssetName: string): string | null {
  const lines = sumsContent.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const filePath = match[2].trim();
    const baseName = filePath.split('/').pop() ?? filePath;
    if (baseName === targetAssetName) {
      return hash;
    }
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  headers: Record<string, string>
): Promise<Response> {
  if (!isAllowedGitHubUrl(url)) {
    throw new Error('Blocked request to non-GitHub URL');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function checkGitHubLatestRelease(
  options: CheckReleaseOptions = {}
): Promise<ReleaseCheckResult> {
  const repo = (options.repo ?? DEFAULT_GITHUB_REPO).trim();
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid GitHub repository format: ${repo}`);
  }

  const currentVersion = normalizeSemver(options.currentVersion ?? APP_VERSION);
  const platform = options.platform ?? detectClientPlatform();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheKey = `${repo}|${currentVersion}|${platform}`;

  const now = Date.now();
  if (!options.force) {
    const cached = resultCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
    const pending = inFlightRequests.get(cacheKey);
    if (pending) {
      return pending;
    }
  }

  const requestPromise = (async (): Promise<ReleaseCheckResult> => {
    const fallbackReleaseUrl = `https://github.com/${repo}/releases`;

    // 1. Primary: self-hosted manifest on releases.kkjss.top (no GitHub API rate limit)
    if (!options.fetchImpl && repo.toLowerCase() === 'a8655099449/tinydisk') {
      try {
        const mResp = await fetchWithTimeout(
          SELF_HOSTED_MANIFEST_URL,
          fetchImpl,
          Math.min(timeoutMs, 5000),
          { Accept: 'application/json' }
        );
        if (mResp.ok) {
          const m = (await mResp.json()) as {
            tag_name?: string;
            version?: string;
            name?: string;
            notes?: string;
            release_url?: string;
            published_at?: string;
            assets?: Array<{
              name?: string;
              download_url?: string;
              size?: number;
              sha256?: string;
            }>;
          };
          const rawTag = m.tag_name ?? m.version;
          if (typeof rawTag === 'string' && rawTag.trim()) {
            const latestVersion = normalizeSemver(rawTag);
            const normalizedAssets: GitHubReleaseAsset[] = (Array.isArray(m.assets) ? m.assets : [])
              .filter(
                (a): a is { name: string; download_url: string; size?: number; sha256?: string } =>
                  Boolean(a && typeof a.name === 'string' && typeof a.download_url === 'string')
              )
              .map((a) => ({
                name: a.name,
                browser_download_url: a.download_url,
                size: typeof a.size === 'number' ? a.size : 0,
                digest: a.sha256 ? `sha256:${a.sha256}` : null,
              }));
            const matchedRaw = selectMatchingReleaseAsset(normalizedAssets, platform);
            const matchedAsset: MatchedReleaseAsset | null = matchedRaw
              ? {
                  name: matchedRaw.name,
                  downloadUrl: matchedRaw.browser_download_url,
                  size: matchedRaw.size,
                  sha256: extractDigestSha256(matchedRaw.digest),
                }
              : null;
            const releaseUrl =
              typeof m.release_url === 'string' && isAllowedGitHubUrl(m.release_url)
                ? m.release_url
                : fallbackReleaseUrl;
            const cmp = compareSemver(latestVersion, currentVersion);
            const result: ReleaseCheckResult = {
              status: cmp > 0 ? 'update-available' : 'up-to-date',
              currentVersion,
              latestVersion,
              tagName: rawTag.startsWith('v') ? rawTag : `v${latestVersion}`,
              releaseName: m.name || `TinyDisk v${latestVersion}`,
              releaseUrl,
              publishedAt: m.published_at ?? null,
              releaseNotes: typeof m.notes === 'string' ? m.notes.trim() : '',
              platform,
              asset: matchedAsset,
              checkedAt: Date.now(),
            };
            resultCache.set(cacheKey, {
              expiresAt: Date.now() + CACHE_TTL_MS,
              result,
            });
            return result;
          }
        }
      } catch {
        // Fall through silently to GitHub Releases API fallback
      }
    }

    // 2. Fallback: GitHub public Releases API
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;

    const response = await fetchWithTimeout(apiUrl, fetchImpl, timeoutMs, {
      Accept: 'application/vnd.github+json',
    });

    if (response.status === 404) {
      const noRel: ReleaseCheckResult = {
        status: 'no-release',
        currentVersion,
        latestVersion: currentVersion,
        tagName: `v${currentVersion}`,
        releaseName: `TinyDisk v${currentVersion}`,
        releaseUrl: fallbackReleaseUrl,
        publishedAt: null,
        releaseNotes: '',
        platform,
        asset: null,
        checkedAt: Date.now(),
      };
      resultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: noRel });
      return noRel;
    }

    if (!response.ok) {
      throw new Error(`GitHub API 请求失败 (HTTP ${response.status})`);
    }

    const data = (await response.json()) as GitHubReleaseResponse;

    if (data.draft || data.prerelease || !data.tag_name) {
      const noStable: ReleaseCheckResult = {
        status: 'no-release',
        currentVersion,
        latestVersion: currentVersion,
        tagName: `v${currentVersion}`,
        releaseName: `TinyDisk v${currentVersion}`,
        releaseUrl: fallbackReleaseUrl,
        publishedAt: null,
        releaseNotes: '',
        platform,
        asset: null,
        checkedAt: Date.now(),
      };
      resultCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        result: noStable,
      });
      return noStable;
    }

    const latestVersion = normalizeSemver(data.tag_name);
    const releaseUrl =
      typeof data.html_url === 'string' && isAllowedGitHubUrl(data.html_url)
        ? data.html_url
        : fallbackReleaseUrl;

    const assets = Array.isArray(data.assets) ? data.assets : [];
    const matchedRaw = selectMatchingReleaseAsset(assets, platform);

    let matchedAsset: MatchedReleaseAsset | null = null;
    if (matchedRaw) {
      let sha256 = extractDigestSha256(matchedRaw.digest);

      if (!sha256) {
        const sumsAsset = assets.find(
          (a) =>
            a &&
            /^SHA256SUMS\.txt$/i.test(a.name) &&
            isAllowedGitHubUrl(a.browser_download_url)
        );
        if (sumsAsset) {
          try {
            const sumsResp = await fetchWithTimeout(
              sumsAsset.browser_download_url,
              fetchImpl,
              Math.min(timeoutMs, 3500),
              { Accept: 'text/plain' }
            );
            if (sumsResp.ok) {
              const sumsText = await sumsResp.text();
              sha256 = parseSha256Sums(sumsText, matchedRaw.name);
            }
          } catch {
            // Optional checksum fallback; ignore network/CORS errors gracefully
          }
        }
      }

      matchedAsset = {
        name: matchedRaw.name,
        downloadUrl: matchedRaw.browser_download_url,
        size: matchedRaw.size,
        sha256,
      };
    }

    const cmp = compareSemver(latestVersion, currentVersion);
    const result: ReleaseCheckResult = {
      status: cmp > 0 ? 'update-available' : 'up-to-date',
      currentVersion,
      latestVersion,
      tagName: data.tag_name,
      releaseName: data.name || `TinyDisk ${data.tag_name}`,
      releaseUrl,
      publishedAt: data.published_at ?? null,
      releaseNotes: typeof data.body === 'string' ? data.body.trim() : '',
      platform,
      asset: matchedAsset,
      checkedAt: Date.now(),
    };

    resultCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      result,
    });
    return result;
  })();

  inFlightRequests.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}
