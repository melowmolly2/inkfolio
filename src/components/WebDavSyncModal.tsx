import { useState } from 'react';
import { ArrowsClockwise, CheckCircle, CloudArrowUp, WarningCircle, X } from '@phosphor-icons/react';
import { useT } from '../i18n';
import {
  loadWebDavConfig,
  saveWebDavConfig,
  syncAllWithWebDav,
  testWebDavConnection,
  type WebDavConfig,
} from '../storage/webdavSync';
import { useAppStore } from '../store/useAppStore';

export function WebDavSyncModal() {
  const open = useAppStore((s) => s.webdavModalOpen);
  if (!open) return null;
  return <WebDavSyncModalContent />;
}

function WebDavSyncModalContent() {
  const { t } = useT();
  const { setWebdavModalOpen, notebooks, mergeSyncedNotebooks, showToast } = useAppStore();
  const [config, setConfig] = useState<WebDavConfig>(() => loadWebDavConfig());
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const update = (patch: Partial<WebDavConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveWebDavConfig(next);
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      saveWebDavConfig(config);
      const res = await testWebDavConnection(config);
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setStatusMsg(null);
    try {
      saveWebDavConfig(config);
      const result = await syncAllWithWebDav(config, notebooks);
      if (result.importedNotebooks.length > 0) {
        mergeSyncedNotebooks(result.importedNotebooks);
      }
      const summary = t('webdav.summary', {
        up: result.uploaded,
        down: result.downloaded,
        skip: result.skipped,
      });
      setStatusMsg({ ok: true, text: summary });
      showToast(summary);
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      onClick={() => setWebdavModalOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <CloudArrowUp size={18} className="text-blue-600" />
            {t('webdav.title')}
          </div>
          <button
            type="button"
            onClick={() => setWebdavModalOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('webdav.corsHint')}</p>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t('webdav.serverUrl')}
            </label>
            <input
              type="url"
              value={config.serverUrl}
              onChange={(e) => update({ serverUrl: e.target.value })}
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
              value={config.remotePath}
              onChange={(e) => update({ remotePath: e.target.value })}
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
                value={config.username}
                onChange={(e) => update({ username: e.target.value })}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                {t('webdav.password')}
              </label>
              <input
                type="password"
                value={config.password}
                onChange={(e) => update({ password: e.target.value })}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={config.rememberPassword}
              onChange={(e) => update({ rememberPassword: e.target.checked })}
              className="rounded border-zinc-300 text-blue-600"
            />
            <span>{t('webdav.rememberPassword')}</span>
          </label>

          {statusMsg && (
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
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={testing || syncing || !config.serverUrl.trim()}
              onClick={() => void handleTest()}
              className="rounded-xl border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {testing ? t('webdav.testing') : t('webdav.test')}
            </button>
            <button
              type="button"
              disabled={testing || syncing || !config.serverUrl.trim()}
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
