const GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/melowmolly2/inkfolio/releases/latest';
const GITHUB_RELEASES_PAGE_URL =
  'https://github.com/melowmolly2/inkfolio/releases/latest';

export type UpdateCheckResult =
  | { status: 'up-to-date'; currentVersion: string }
  | {
      status: 'available';
      mode: 'native' | 'github';
      currentVersion: string;
      version: string;
      notes: string;
      releaseUrl: string;
      install?: (onProgress?: (pct: number | null) => void) => Promise<void>;
    }
  | { status: 'error'; message: string };

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^[vV]/, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ?? '',
  };
}

/**
 * Returns > 0 if `a` is newer than `b`, < 0 if older, and 0 if equal (or invalid).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  return pa.prerelease.localeCompare(pb.prerelease, 'en', { numeric: true });
}

function isTauriDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

export async function checkForAppUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateCheckResult> {
  // 1. Try native Tauri v2 signed updater first when running in desktop shell
  if (isTauriDesktopRuntime()) {
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();
      if (update) {
        return {
          status: 'available',
          mode: 'native',
          currentVersion,
          version: update.version.replace(/^[vV]/, ''),
          notes: update.body ?? '',
          releaseUrl: GITHUB_RELEASES_PAGE_URL,
          install: async (onProgress) => {
            let total = 0;
            let downloaded = 0;
            await update.downloadAndInstall((event) => {
              if (event.event === 'Started') {
                total = event.data.contentLength ?? 0;
                onProgress?.(total > 0 ? 0 : null);
              } else if (event.event === 'Progress') {
                downloaded += event.data.chunkLength;
                if (total > 0) {
                  onProgress?.(Math.min(100, Math.round((downloaded / total) * 100)));
                } else {
                  onProgress?.(null);
                }
              } else if (event.event === 'Finished') {
                onProgress?.(100);
              }
            });
            const { relaunch } = await import('@tauri-apps/plugin-process');
            await relaunch();
          },
        };
      }
      return { status: 'up-to-date', currentVersion };
    } catch {
      // Unsigned local builds or missing pubkey/endpoint cleanly fall back to GitHub Releases API
    }
  }

  // 2. Fallback: GitHub Releases latest API
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(GITHUB_LATEST_RELEASE_URL, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        status: 'error',
        message: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      tag_name?: string;
      body?: string;
      html_url?: string;
    };
    const latestTag = (data.tag_name ?? '').trim();
    if (!latestTag) {
      return { status: 'up-to-date', currentVersion };
    }
    if (compareSemver(latestTag, currentVersion) > 0) {
      return {
        status: 'available',
        mode: 'github',
        currentVersion,
        version: latestTag.replace(/^[vV]/, ''),
        notes: typeof data.body === 'string' ? data.body : '',
        releaseUrl:
          typeof data.html_url === 'string' && /^https:\/\//i.test(data.html_url)
            ? data.html_url
            : GITHUB_RELEASES_PAGE_URL,
      };
    }
    return { status: 'up-to-date', currentVersion };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}
