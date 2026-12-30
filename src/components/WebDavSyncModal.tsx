import { useEffect, useRef, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  CloudArrowUp,
  GithubLogo,
  Lock,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useT } from '../i18n';
import {
  loadGitHubConfig,
  saveGitHubConfig,
  syncAllWithGitHub,
  testGitHubConnection,
  type GitHubSyncConfig,
} from '../storage/githubSync';
import { computeNotebookContentHash } from '../storage/localSync';
import { hydrateSecureSecrets, isUsingOsKeychain } from '../storage/secureSecrets';
import {
  loadWebDavConfig,
  saveWebDavConfig,
  syncAllWithWebDav,
  testWebDavConnection,
  type WebDavConfig,
} from '../storage/webdavSync';
import { useAppStore } from '../store/useAppStore';

type CloudProviderTab = 'github' | 'webdav';
type GitHubSyncConfigWithE2ee = GitHubSyncConfig & { e2eeEnabled?: boolean };
type WebDavConfigWithE2ee = WebDavConfig & { e2eeEnabled?: boolean };

const CLOUD_TAB_STORAGE_KEY = 'inkfolio:cloud:provider';
const AUTO_SYNC_INTERVAL_OPTIONS = [2, 5, 10, 15, 30] as const;

function loadInitialTab(): CloudProviderTab {
  try {
    const saved = localStorage.getItem(CLOUD_TAB_STORAGE_KEY);
    if (saved === 'github' || saved === 'webdav') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'github';
}

export function WebDavSyncModal() {
  const open = useAppStore((s) => s.webdavModalOpen);
  if (!open) return null;
  return <CloudSyncModalContent />;
}

function CloudSyncModalContent() {
  const { t, lang } = useT();
  const { setWebdavModalOpen, notebooks, mergeSyncedNotebooks, showToast } = useAppStore();
  const [tab, setTab] = useState<CloudProviderTab>(() => loadInitialTab());
  const [webdavConfig, setWebdavConfig] = useState<WebDavConfigWithE2ee>(() => loadWebDavConfig());
  const [githubConfig, setGithubConfig] = useState<GitHubSyncConfigWithE2ee>(() => loadGitHubConfig());
  const [osKeychainActive, setOsKeychainActive] = useState<boolean>(() => isUsingOsKeychain());
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void hydrateSecureSecrets().then((active) => {
      if (!mountedRef.current) return;
      setOsKeychainActive(active);
      if (active) {
        setGithubConfig(loadGitHubConfig());
        setWebdavConfig(loadWebDavConfig());
      }
    });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const switchTab = (next: CloudProviderTab) => {
    setTab(next);
    setStatusMsg(null);
    try {
      localStorage.setItem(CLOUD_TAB_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  };

  const updateWebDav = (patch: Partial<WebDavConfigWithE2ee>) => {
    const next: WebDavConfigWithE2ee = { ...webdavConfig, ...patch };
    if (next.autoSync && next.password.trim() && patch.rememberPassword !== false) {
      next.rememberPassword = true;
    }
    if ('e2eePassphrase' in patch) {
      next.e2eeEnabled = Boolean(patch.e2eePassphrase?.trim());
    }
    setWebdavConfig(next);
    saveWebDavConfig(next);
  };

  const updateGitHub = (patch: Partial<GitHubSyncConfigWithE2ee>) => {
    const next: GitHubSyncConfigWithE2ee = { ...githubConfig, ...patch };
    if (next.autoSync && next.token.trim() && patch.rememberToken !== false) {
      next.rememberToken = true;
    }
    if ('e2eePassphrase' in patch) {
      next.e2eeEnabled = Boolean(patch.e2eePassphrase?.trim());
    }
    setGithubConfig(next);
    saveGitHubConfig(next);
  };

  const handleTest = async () => {
    const activeTab = tab;
    setTesting(true);
    setStatusMsg(null);
    try {
      if (activeTab === 'github') {
        saveGitHubConfig(githubConfig);
        const res = await testGitHubConnection(githubConfig);
        if (!mountedRef.current) return;
        setStatusMsg({ ok: res.ok, text: res.message });
      } else {
        saveWebDavConfig(webdavConfig);
        const res = await testWebDavConnection(webdavConfig);
        if (!mountedRef.current) return;
        setStatusMsg({ ok: res.ok, text: res.message });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (mountedRef.current) {
        setTesting(false);
      }
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setStatusMsg(null);
    const snapshotHashes: Record<string, string> = {};
    for (const nb of notebooks) {
      snapshotHashes[nb.id] = computeNotebookContentHash(nb);
    }
    try {
      const result =
        tab === 'github'
          ? (saveGitHubConfig(githubConfig), await syncAllWithGitHub(githubConfig, notebooks))
          : (saveWebDavConfig(webdavConfig), await syncAllWithWebDav(webdavConfig, notebooks));

      if (result.importedNotebooks.length > 0 || result.deletedNotebookIds.length > 0) {
        mergeSyncedNotebooks(
          result.importedNotebooks,
          snapshotHashes,
          result.deletedNotebookIds
        );
      }
      const summary = t('webdav.summary', {
        up: result.uploaded,
        down: result.downloaded,
        skip: result.skipped,
      });
      if (mountedRef.current) {
        setStatusMsg({
          ok: true,
          text: summary,
          warnings: result.warnings.length > 0 ? result.warnings : undefined,
        });
      }
      showToast(
        result.warnings.length > 0
          ? `${summary} (${t('cloud.warningsCount', { count: result.warnings.length })})`
          : summary
      );
    } catch (err) {
      if (mountedRef.current) {
        setStatusMsg({
          ok: false,
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (mountedRef.current) setSyncing(false);
    }
  };

  const canSubmit =
    tab === 'github'
      ? Boolean(githubConfig.repo.trim() && githubConfig.token.trim())
      : Boolean(webdavConfig.serverUrl.trim());

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!syncing) setWebdavModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [syncing, setWebdavModalOpen]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('webdav.title')}
      data-testid="cloud-sync-modal"
      onClick={() => {
        if (!syncing) setWebdavModalOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <CloudArrowUp size={18} className="text-blue-600" />
            {t('webdav.title')}
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => {
              if (!syncing) setWebdavModalOpen(false);
            }}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="shrink-0 border-b border-zinc-200 px-4 pt-3 pb-2.5 dark:border-zinc-800">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800/80">
            <button
              type="button"
              disabled={syncing || testing}
              onClick={() => switchTab('github')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                tab === 'github'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <GithubLogo size={14} weight="fill" />
              <span>GitHub</span>
            </button>
            <button
              type="button"
              disabled={syncing || testing}
              onClick={() => switchTab('webdav')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                tab === 'webdav'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <CloudArrowUp size={14} />
              <span>WebDAV</span>
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {tab === 'github' ? (
            <>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('github.hint')}</p>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('github.repo')}
                </label>
                <input
                  type="text"
                  value={githubConfig.repo}
                  onChange={(e) => updateGitHub({ repo: e.target.value })}
                  placeholder={t('github.repoPlaceholder')}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t('github.branch')}
                  </label>
                  <input
                    type="text"
                    value={githubConfig.branch}
                    onChange={(e) => updateGitHub({ branch: e.target.value })}
                    placeholder="main"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t('github.basePath')}
                  </label>
                  <input
                    type="text"
                    value={githubConfig.basePath}
                    onChange={(e) => updateGitHub({ basePath: e.target.value })}
                    placeholder="inkfolio"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('github.token')}
                </label>
                <input
                  type="password"
                  value={githubConfig.token}
                  onChange={(e) => updateGitHub({ token: e.target.value })}
                  placeholder={t('github.tokenPlaceholder')}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={githubConfig.rememberToken}
                  onChange={(e) => updateGitHub({ rememberToken: e.target.checked })}
                  className="rounded border-zinc-300 text-blue-600"
                />
                <span>
                  {osKeychainActive
                    ? lang === 'vi'
                      ? 'Ghi nhớ token trong OS Keychain (Credential Manager)'
                      : 'Remember token in OS Keychain'
                    : t('github.rememberToken')}
                </span>
              </label>

              <div className="space-y-1.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={Boolean(githubConfig.autoSync)}
                      onChange={(e) =>
                        updateGitHub({
                          autoSync: e.target.checked,
                          ...(e.target.checked && githubConfig.token.trim() ? { rememberToken: true } : {}),
                        })
                      }
                      className="rounded border-zinc-300 text-blue-600"
                    />
                    <span>{t('cloud.autoSync')}</span>
                  </label>
                  {githubConfig.autoSync && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t('cloud.autoSyncInterval')}
                      </span>
                      <select
                        value={githubConfig.autoSyncIntervalMin ?? 5}
                        onChange={(e) => updateGitHub({ autoSyncIntervalMin: Number(e.target.value) })}
                        className="rounded-md border border-zinc-300 bg-white px-2 py-0.5 text-xs text-zinc-800 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      >
                        {AUTO_SYNC_INTERVAL_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {t('cloud.autoSyncMinutes', { m })}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {githubConfig.autoSync && (
                  <p className="text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                    {t('cloud.autoSyncHint')}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/25">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    <Lock size={13} />
                    <span>{t('e2ee.title')}</span>
                  </div>
                  {githubConfig.e2eeEnabled && !githubConfig.e2eePassphrase?.trim() && (
                    <button
                      type="button"
                      onClick={() => updateGitHub({ e2eeEnabled: false, e2eePassphrase: '' })}
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
                    >
                      {lang === 'vi' ? 'Tắt E2EE' : 'Disable E2EE'}
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={githubConfig.e2eePassphrase ?? ''}
                  onChange={(e) => updateGitHub({ e2eePassphrase: e.target.value })}
                  placeholder={t('e2ee.passphrasePlaceholder')}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={Boolean(githubConfig.rememberE2eePassphrase)}
                    onChange={(e) => updateGitHub({ rememberE2eePassphrase: e.target.checked })}
                    className="rounded border-zinc-300 text-emerald-600"
                  />
                  <span>{t('e2ee.remember')}</span>
                </label>
                {githubConfig.autoSync &&
                  (githubConfig.e2eeEnabled || Boolean(githubConfig.e2eePassphrase?.trim())) &&
                  !githubConfig.rememberE2eePassphrase && (
                    <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                      <WarningCircle size={13} className="mt-0.5 shrink-0" />
                      <span>
                        {lang === 'vi'
                          ? 'Đồng bộ tự động đang bật cùng E2EE nhưng chưa lưu mật khẩu trên thiết bị — đồng bộ nền sẽ bỏ qua tải lên để tránh ghi đè bản không mã hóa.'
                          : 'Auto-sync is enabled with E2EE, but the passphrase is not saved on this device — background sync will skip uploads until you remember or re-enter it.'}
                      </span>
                    </div>
                  )}
                <p className="text-[10px] leading-snug text-zinc-500 dark:text-zinc-400">
                  {t('e2ee.hint')}
                </p>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('webdav.corsHint')}</p>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('webdav.serverUrl')}
                </label>
                <input
                  type="url"
                  value={webdavConfig.serverUrl}
                  onChange={(e) => updateWebDav({ serverUrl: e.target.value })}
                  placeholder={t('webdav.serverPlaceholder')}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('webdav.remotePath')}
                </label>
                <input
                  type="text"
                  value={webdavConfig.remotePath}
                  onChange={(e) => updateWebDav({ remotePath: e.target.value })}
                  placeholder="/InkFolio"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t('webdav.username')}
                  </label>
                  <input
                    type="text"
                    value={webdavConfig.username}
                    onChange={(e) => updateWebDav({ username: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t('webdav.password')}
                  </label>
                  <input
                    type="password"
                    value={webdavConfig.password}
                    onChange={(e) => updateWebDav({ password: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={webdavConfig.rememberPassword}
                  onChange={(e) => updateWebDav({ rememberPassword: e.target.checked })}
                  className="rounded border-zinc-300 text-blue-600"
                />
                <span>
                  {osKeychainActive
                    ? lang === 'vi'
                      ? 'Ghi nhớ mật khẩu trong OS Keychain (Credential Manager)'
                      : 'Remember password in OS Keychain'
                    : t('webdav.rememberPassword')}
                </span>
              </label>

              <div className="space-y-1.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                    <input
                      type="checkbox"
                      checked={Boolean(webdavConfig.autoSync)}
                      onChange={(e) =>
                        updateWebDav({
                          autoSync: e.target.checked,
                          ...(e.target.checked && webdavConfig.password.trim()
                            ? { rememberPassword: true }
                            : {}),
                        })
                      }
                      className="rounded border-zinc-300 text-blue-600"
                    />
                    <span>{t('cloud.autoSync')}</span>
                  </label>
                  {webdavConfig.autoSync && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t('cloud.autoSyncInterval')}
                      </span>
                      <select
                        value={webdavConfig.autoSyncIntervalMin ?? 5}
                        onChange={(e) => updateWebDav({ autoSyncIntervalMin: Number(e.target.value) })}
                        className="rounded-md border border-zinc-300 bg-white px-2 py-0.5 text-xs text-zinc-800 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      >
                        {AUTO_SYNC_INTERVAL_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {t('cloud.autoSyncMinutes', { m })}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {webdavConfig.autoSync && (
                  <p className="text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                    {t('cloud.autoSyncHint')}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/25">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    <Lock size={13} />
                    <span>{t('e2ee.title')}</span>
                  </div>
                  {webdavConfig.e2eeEnabled && !webdavConfig.e2eePassphrase?.trim() && (
                    <button
                      type="button"
                      onClick={() => updateWebDav({ e2eeEnabled: false, e2eePassphrase: '' })}
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
                    >
                      {lang === 'vi' ? 'Tắt E2EE' : 'Disable E2EE'}
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={webdavConfig.e2eePassphrase ?? ''}
                  onChange={(e) => updateWebDav({ e2eePassphrase: e.target.value })}
                  placeholder={t('e2ee.passphrasePlaceholder')}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={Boolean(webdavConfig.rememberE2eePassphrase)}
                    onChange={(e) => updateWebDav({ rememberE2eePassphrase: e.target.checked })}
                    className="rounded border-zinc-300 text-emerald-600"
                  />
                  <span>{t('e2ee.remember')}</span>
                </label>
                {webdavConfig.autoSync &&
                  (webdavConfig.e2eeEnabled || Boolean(webdavConfig.e2eePassphrase?.trim())) &&
                  !webdavConfig.rememberE2eePassphrase && (
                    <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                      <WarningCircle size={13} className="mt-0.5 shrink-0" />
                      <span>
                        {lang === 'vi'
                          ? 'Đồng bộ tự động đang bật cùng E2EE nhưng chưa lưu mật khẩu trên thiết bị — đồng bộ nền sẽ bỏ qua tải lên để tránh ghi đè bản không mã hóa.'
                          : 'Auto-sync is enabled with E2EE, but the passphrase is not saved on this device — background sync will skip uploads until you remember or re-enter it.'}
                      </span>
                    </div>
                  )}
                <p className="text-[10px] leading-snug text-zinc-500 dark:text-zinc-400">
                  {t('e2ee.hint')}
                </p>
              </div>
            </>
          )}

          {statusMsg && (
            <div className="space-y-1.5">
              <div
                className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
                  statusMsg.ok
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                }`}
              >
                {statusMsg.ok ? (
                  <CheckCircle size={15} className="mt-0.5 shrink-0" />
                ) : (
                  <WarningCircle size={15} className="mt-0.5 shrink-0" />
                )}
                <span>{statusMsg.text}</span>
              </div>
              {statusMsg.warnings && statusMsg.warnings.length > 0 && (
                <div className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {statusMsg.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={testing || syncing || !canSubmit}
              onClick={() => void handleTest()}
              className="rounded-xl border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {testing ? t('webdav.testing') : t('webdav.test')}
            </button>
            <button
              type="button"
              disabled={testing || syncing || !canSubmit}
              onClick={() => void handleSync()}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
            >
              <ArrowsClockwise size={14} className={syncing ? 'animate-spin' : ''} />
              <span>{syncing ? t('webdav.syncing') : t('webdav.syncNow')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
