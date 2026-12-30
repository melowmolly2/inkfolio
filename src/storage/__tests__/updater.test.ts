import { afterEach, describe, expect, it, vi } from 'vitest';

const mockNativeCheck = vi.hoisted(() => vi.fn());
const mockRelaunch = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/plugin-updater', () => ({
  check: mockNativeCheck,
}));

vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: mockRelaunch,
}));

import { checkForAppUpdate, compareSemver } from '../updater';

describe('updater', () => {
  afterEach(() => {
    mockNativeCheck.mockReset();
    mockRelaunch.mockReset();
    vi.unstubAllGlobals();
  });
  it('compares semver versions accurately including v-prefix and prereleases', () => {
    expect(compareSemver('v1.2.1', '1.2.0')).toBeGreaterThan(0);
    expect(compareSemver('1.10.0', '1.2.0')).toBeGreaterThan(0);
    expect(compareSemver('1.2.0', 'v1.2.0')).toBe(0);
    expect(compareSemver('1.1.9', '1.2.0')).toBeLessThan(0);
    expect(compareSemver('1.3.0-beta.1', '1.3.0')).toBeLessThan(0);
    expect(compareSemver('1.3.0', '1.3.0-rc.1')).toBeGreaterThan(0);
    expect(compareSemver('1.3.0-alpha.2', '1.3.0-alpha.10')).toBeLessThan(0);
    expect(compareSemver('invalid', '1.2.0')).toBe(0);
  });

  it('reports up-to-date when GitHub release matches or is older than current version', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v1.2.0',
        body: 'Current release',
        html_url: 'https://github.com/melowmolly2/inkfolio/releases/tag/v1.2.0',
      }),
    }) as unknown as typeof fetch;

    const result = await checkForAppUpdate('1.2.0', fetchMock);
    expect(result).toEqual({ status: 'up-to-date', currentVersion: '1.2.0' });
  });

  it('reports available update when GitHub release is newer', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v1.3.0',
        body: 'New features',
        html_url: 'https://github.com/melowmolly2/inkfolio/releases/tag/v1.3.0',
      }),
    }) as unknown as typeof fetch;

    const result = await checkForAppUpdate('1.2.0', fetchMock);
    expect(result).toEqual({
      status: 'available',
      mode: 'github',
      currentVersion: '1.2.0',
      version: '1.3.0',
      notes: 'New features',
      releaseUrl: 'https://github.com/melowmolly2/inkfolio/releases/tag/v1.3.0',
    });
  });

  it('handles HTTP and network failures gracefully', async () => {
    const httpErrMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
    }) as unknown as typeof fetch;
    expect(await checkForAppUpdate('1.2.0', httpErrMock)).toEqual({
      status: 'error',
      message: 'HTTP 403',
    });

    const netErrMock = vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    expect(await checkForAppUpdate('1.2.0', netErrMock)).toEqual({
      status: 'error',
      message: 'offline',
    });
  });

  it('sanitizes non-HTTPS release html_url values to the canonical GitHub Releases URL', async () => {
    for (const badUrl of ['javascript:alert(1)', 'http://evil.example/release', '']) {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          tag_name: 'v1.4.0',
          body: 'Release notes',
          html_url: badUrl,
        }),
      }) as unknown as typeof fetch;

      const result = await checkForAppUpdate('1.3.0', fetchMock);
      expect(result).toEqual({
        status: 'available',
        mode: 'github',
        currentVersion: '1.3.0',
        version: '1.4.0',
        notes: 'Release notes',
        releaseUrl: 'https://github.com/melowmolly2/inkfolio/releases/latest',
      });
    }
  });

  it('returns up-to-date without calling GitHub API when native Tauri updater returns null', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    mockNativeCheck.mockResolvedValue(null);
    const fetchMock = vi.fn() as unknown as typeof fetch;

    const result = await checkForAppUpdate('1.4.0', fetchMock);
    expect(result).toEqual({ status: 'up-to-date', currentVersion: '1.4.0' });
    expect(mockNativeCheck).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns native Tauri update with progress reporting and relaunch, and falls back to GitHub on error', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    mockRelaunch.mockResolvedValue(undefined);
    const downloadAndInstall = vi.fn(
      async (
        cb: (ev: { event: 'Started'; data: { contentLength?: number } } | { event: 'Progress'; data: { chunkLength: number } } | { event: 'Finished' }) => void
      ) => {
        cb({ event: 'Started', data: { contentLength: 200 } });
        cb({ event: 'Progress', data: { chunkLength: 100 } });
        cb({ event: 'Finished' });
      }
    );
    mockNativeCheck.mockResolvedValue({
      version: 'v1.5.0',
      body: 'Signed native update',
      downloadAndInstall,
    });

    const fetchMock = vi.fn() as unknown as typeof fetch;
    const result = await checkForAppUpdate('1.4.0', fetchMock);
    expect(result.status).toBe('available');
    if (result.status === 'available') {
      expect(result.mode).toBe('native');
      expect(result.version).toBe('1.5.0');
      expect(result.notes).toBe('Signed native update');
      const progressValues: Array<number | null> = [];
      await result.install?.((pct) => progressValues.push(pct));
      expect(progressValues).toEqual([0, 50, 100]);
      expect(mockRelaunch).toHaveBeenCalledTimes(1);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // When native check() throws (unsigned local build), fallback to GitHub Releases API
    mockNativeCheck.mockRejectedValue(new Error('no signing key'));
    const ghFallbackFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v1.5.0',
        body: 'GitHub fallback',
        html_url: 'https://github.com/melowmolly2/inkfolio/releases/tag/v1.5.0',
      }),
    }) as unknown as typeof fetch;
    const fallbackRes = await checkForAppUpdate('1.4.0', ghFallbackFetch);
    expect(fallbackRes).toEqual({
      status: 'available',
      mode: 'github',
      currentVersion: '1.4.0',
      version: '1.5.0',
      notes: 'GitHub fallback',
      releaseUrl: 'https://github.com/melowmolly2/inkfolio/releases/tag/v1.5.0',
    });
  });
});
