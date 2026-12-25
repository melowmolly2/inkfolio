import { describe, expect, it, vi } from 'vitest';
import { checkForAppUpdate, compareSemver } from '../updater';

describe('updater', () => {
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
});
