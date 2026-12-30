import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetSecureSecretsForTests,
  getCachedSecret,
  hydrateSecureSecrets,
  isUsingOsKeychain,
  persistSecret,
} from '../secureSecrets';
import { loadGitHubConfig, saveGitHubConfig } from '../githubSync';
import { loadWebDavConfig, saveWebDavConfig } from '../webdavSync';

const mockInvoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe('secureSecrets (OS Keychain integration)', () => {
  const storage = new Map<string, string>();
  const keychainStore = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    keychainStore.clear();
    mockInvoke.mockReset();
    _resetSecureSecretsForTests();

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
    });

    mockInvoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'is_keychain_available') return true;
      if (cmd === 'keychain_get_secret') {
        return keychainStore.get(String(args?.key ?? '')) ?? null;
      }
      if (cmd === 'keychain_set_secret') {
        keychainStore.set(String(args?.key ?? ''), String(args?.value ?? ''));
        return null;
      }
      if (cmd === 'keychain_delete_secret') {
        keychainStore.delete(String(args?.key ?? ''));
        return null;
      }
      throw new Error(`Unexpected invoke: ${cmd}`);
    });
  });

  afterEach(() => {
    _resetSecureSecretsForTests();
    vi.unstubAllGlobals();
  });

  it('stays disabled on non-Tauri runtimes and keeps localStorage fallback', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const active = await hydrateSecureSecrets();
    expect(active).toBe(false);
    expect(isUsingOsKeychain()).toBe(false);
  });

  it('hydrates secrets from OS Keychain, migrates legacy localStorage secrets, and strips plaintext', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, dispatchEvent });

    storage.set(
      'inkfolio:github:config',
      JSON.stringify({
        repo: 'user/notes',
        branch: 'main',
        basePath: 'inkfolio',
        token: 'ghp_legacy_secret',
        rememberToken: true,
        e2eePassphrase: 'my-e2ee-pass',
        rememberE2eePassphrase: true,
      })
    );
    keychainStore.set('webdav_password', 'wd_keychain_pass');
    storage.set(
      'inkfolio:webdav:config',
      JSON.stringify({
        serverUrl: 'https://dav.example.com',
        remotePath: '/InkFolio',
        username: 'alice',
        password: '',
        rememberPassword: true,
      })
    );

    const active = await hydrateSecureSecrets();
    expect(active).toBe(true);
    expect(isUsingOsKeychain()).toBe(true);

    // Migrated into keychain & memory cache
    expect(keychainStore.get('github_token')).toBe('ghp_legacy_secret');
    expect(keychainStore.get('github_e2ee_passphrase')).toBe('my-e2ee-pass');
    expect(getCachedSecret('webdav_password')).toBe('wd_keychain_pass');

    // Plaintext stripped from localStorage
    const rawGh = JSON.parse(storage.get('inkfolio:github:config')!);
    expect(rawGh.token).toBe('');
    expect(rawGh.e2eePassphrase).toBe('');
    expect(rawGh.rememberToken).toBe(true);

    // Synchronous config loaders read hydrated secrets seamlessly
    const ghCfg = loadGitHubConfig();
    expect(ghCfg.token).toBe('ghp_legacy_secret');
    expect(ghCfg.e2eePassphrase).toBe('my-e2ee-pass');

    const wdCfg = loadWebDavConfig();
    expect(wdCfg.password).toBe('wd_keychain_pass');

    // Saving new credentials stores in keychain and keeps localStorage empty
    saveGitHubConfig({ ...ghCfg, token: 'ghp_new_token', rememberToken: true });
    saveWebDavConfig({ ...wdCfg, password: 'wd_new_password', rememberPassword: true });
    await Promise.resolve();

    expect(keychainStore.get('github_token')).toBe('ghp_new_token');
    expect(keychainStore.get('webdav_password')).toBe('wd_new_password');
    expect(JSON.parse(storage.get('inkfolio:github:config')!).token).toBe('');
    expect(JSON.parse(storage.get('inkfolio:webdav:config')!).password).toBe('');

    // Unchecking remember clears keychain
    persistSecret('github_token', 'ghp_new_token', false);
    await Promise.resolve();
    expect(keychainStore.has('github_token')).toBe(false);
    expect(getCachedSecret('github_token')).toBeUndefined();
  });
});
