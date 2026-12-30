import { invoke } from '@tauri-apps/api/core';

export type SecretKey =
  | 'github_token'
  | 'github_e2ee_passphrase'
  | 'webdav_password'
  | 'webdav_e2ee_passphrase';

const ALL_SECRET_KEYS: readonly SecretKey[] = [
  'github_token',
  'github_e2ee_passphrase',
  'webdav_password',
  'webdav_e2ee_passphrase',
];

const GITHUB_CONFIG_KEY = 'inkfolio:github:config';
const WEBDAV_CONFIG_KEY = 'inkfolio:webdav:config';

let keychainAvailable: boolean | null = null;
let hydratePromise: Promise<boolean> | null = null;
const memoryCache = new Map<SecretKey, string>();

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isUsingOsKeychain(): boolean {
  return keychainAvailable === true;
}

export function getCachedSecret(key: SecretKey): string | undefined {
  return memoryCache.get(key);
}

export function persistSecret(key: SecretKey, value: string, remember: boolean): void {
  const clean = remember ? value : '';
  if (clean) {
    memoryCache.set(key, clean);
  } else {
    memoryCache.delete(key);
  }

  if (keychainAvailable !== true) return;

  if (clean) {
    void invoke('keychain_set_secret', { key, value: clean }).catch((err) => {
      console.warn(`[InkFolio keychain] Failed to save ${key}:`, err);
    });
  } else {
    void invoke('keychain_delete_secret', { key }).catch((err) => {
      console.warn(`[InkFolio keychain] Failed to delete ${key}:`, err);
    });
  }
}

async function migrateLegacyLocalStorageConfig(
  storageKey: string,
  mappings: Array<{
    secretField: string;
    rememberField: string;
    keychainKey: SecretKey;
  }>
): Promise<boolean> {
  if (typeof localStorage === 'undefined') return false;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    return false;
  }
  if (!raw) return false;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return false;
  }

  let modified = false;
  let hydratedAny = false;

  for (const { secretField, rememberField, keychainKey } of mappings) {
    const legacyValue = typeof parsed[secretField] === 'string' ? parsed[secretField] : '';
    if (!legacyValue) continue;

    const shouldRemember = Boolean(parsed[rememberField]);
    if (shouldRemember && !memoryCache.has(keychainKey)) {
      try {
        await invoke('keychain_set_secret', { key: keychainKey, value: legacyValue });
        memoryCache.set(keychainKey, legacyValue);
        hydratedAny = true;
      } catch (err) {
        console.warn(`[InkFolio keychain] Migration failed for ${keychainKey}:`, err);
        continue;
      }
    }
    parsed[secretField] = '';
    modified = true;
  }

  if (modified) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(parsed));
    } catch {
      // Ignore storage write errors
    }
  }
  return hydratedAny;
}

/**
 * Hydrates in-memory cloud credentials from OS Keychain on Tauri desktop,
 * and transparently migrates any legacy plaintext secrets out of localStorage.
 */
export async function hydrateSecureSecrets(): Promise<boolean> {
  if (keychainAvailable === false) return false;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    if (!isTauriRuntime()) {
      keychainAvailable = false;
      return false;
    }

    try {
      const available = await invoke<boolean>('is_keychain_available');
      if (!available) {
        keychainAvailable = false;
        return false;
      }
      keychainAvailable = true;
    } catch {
      keychainAvailable = false;
      return false;
    }

    let hydratedAny = false;
    await Promise.all(
      ALL_SECRET_KEYS.map(async (key) => {
        try {
          const val = await invoke<string | null>('keychain_get_secret', { key });
          if (typeof val === 'string' && val.length > 0) {
            memoryCache.set(key, val);
            hydratedAny = true;
          }
        } catch (err) {
          console.warn(`[InkFolio keychain] Failed to read ${key}:`, err);
        }
      })
    );

    const migratedGh = await migrateLegacyLocalStorageConfig(GITHUB_CONFIG_KEY, [
      { secretField: 'token', rememberField: 'rememberToken', keychainKey: 'github_token' },
      {
        secretField: 'e2eePassphrase',
        rememberField: 'rememberE2eePassphrase',
        keychainKey: 'github_e2ee_passphrase',
      },
    ]);
    const migratedWd = await migrateLegacyLocalStorageConfig(WEBDAV_CONFIG_KEY, [
      { secretField: 'password', rememberField: 'rememberPassword', keychainKey: 'webdav_password' },
      {
        secretField: 'e2eePassphrase',
        rememberField: 'rememberE2eePassphrase',
        keychainKey: 'webdav_e2ee_passphrase',
      },
    ]);

    if ((hydratedAny || migratedGh || migratedWd) && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('inkfolio:cloud:config-changed'));
    }

    return true;
  })();

  return hydratePromise;
}

export function _resetSecureSecretsForTests(): void {
  keychainAvailable = null;
  hydratePromise = null;
  memoryCache.clear();
}
