import { useState } from 'react';
import {
  ArrowSquareOut,
  BookOpen,
  Bug,
  Check,
  CloudArrowUp,
  Compass,
  Copy,
  EnvelopeSimple,
  GithubLogo,
  Globe,
  HandPointing,
  Info,
  Keyboard,
  Lasso,
  Lightbulb,
  LockKey,
  MagicWand,
  Notebook,
  PenNib,
  Question,
  Shapes,
  Sparkle,
  Storefront,
  Trash,
  X,
  XLogo,
} from '@phosphor-icons/react';
import {
  DEVELOPER_EMAIL,
  DEVELOPER_X_HANDLE,
  DEVELOPER_X_URL,
  buildBugReportMailtoUrl,
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  clearCrashLogs,
  loadCrashLogs,
} from '../engine/crashReporter';
import { useT } from '../i18n';
import { checkForAppUpdate, type UpdateCheckResult } from '../storage/updater';
import { useAppStore } from '../store/useAppStore';

type HelpTab = 'guide' | 'shortcuts' | 'gestures' | 'about';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.0';

export function HelpModal() {
  const open = useAppStore((s) => s.helpModalOpen);
  if (!open) return null;
  return <HelpModalContent />;
}

function ShortcutRow({ keys, label }: { keys: string[]; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-xs">
      <span className="text-zinc-600 dark:text-zinc-300">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        {keys.map((k, idx) => (
          <kbd
            key={idx}
            className="rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-700 shadow-xs dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            {k}
          </kbd>
        ))}
      </span>
    </div>
  );
}

function HelpModalContent() {
  const { t, lang } = useT();
  const isVi = lang === 'vi';
  const setHelpModalOpen = useAppStore((s) => s.setHelpModalOpen);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const createWelcomeNotebook = useAppStore((s) => s.createWelcomeNotebook);
  const [tab, setTab] = useState<HelpTab>('guide');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updatePct, setUpdatePct] = useState<number | null>(null);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [crashCount, setCrashCount] = useState(() => loadCrashLogs().length);
  const [diagCopied, setDiagCopied] = useState(false);

  const handleCopyDiagnostics = async () => {
    const report = buildDiagnosticsReport({ appVersion: APP_VERSION });
    try {
      await navigator.clipboard.writeText(report);
      setDiagCopied(true);
      window.setTimeout(() => setDiagCopied(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleClearCrashLogs = () => {
    clearCrashLogs();
    setCrashCount(0);
  };

  const handleCheckUpdates = async () => {
    setUpdateChecking(true);
    setUpdateResult(null);
    const res = await checkForAppUpdate(APP_VERSION);
    setUpdateResult(res);
    setUpdateChecking(false);
  };

  const handleInstallUpdate = async () => {
    if (updateResult?.status !== 'available' || !updateResult.install) return;
    setUpdateInstalling(true);
    setUpdatePct(0);
    try {
      await updateResult.install((pct) => setUpdatePct(pct));
    } catch (err) {
      setUpdateResult({
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setUpdateInstalling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={() => setHelpModalOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label={t('help.title')}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Question size={20} weight="duotone" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {t('help.title')}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('help.subtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setHelpModalOpen(false)}
            aria-label={t('tour.done')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-zinc-200 px-5 pt-2.5 dark:border-zinc-800">
          {(
            [
              { id: 'guide', label: t('help.tabGuide'), icon: <Lightbulb size={15} /> },
              { id: 'shortcuts', label: t('help.tabShortcuts'), icon: <Keyboard size={15} /> },
              { id: 'gestures', label: t('help.tabGestures'), icon: <HandPointing size={15} /> },
              { id: 'about', label: t('help.tabAbout'), icon: <Info size={15} /> },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                    : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'guide' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <PenNib size={16} className="text-blue-600 dark:text-blue-400" />
                  <span>{t('help.cardWriteTitle')}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t('help.cardWriteDesc')}
                </p>
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <MagicWand size={16} className="text-violet-600 dark:text-violet-400" />
                  <span>{t('help.cardStudyTitle')}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t('help.cardStudyDesc')}
                </p>
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <BookOpen size={16} className="text-amber-600 dark:text-amber-400" />
                  <span>{t('help.cardCanvasTitle')}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t('help.cardCanvasDesc')}
                </p>
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <CloudArrowUp size={16} className="text-emerald-600 dark:text-emerald-400" />
                  <span>{t('help.cardSyncTitle')}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t('help.cardSyncDesc')}
                </p>
              </div>
            </div>
          )}

          {tab === 'shortcuts' && (
            <div className="space-y-4">
              <div>
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  {t('help.sectionTools')}
                </h3>
                <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200/80 px-3.5 py-1 dark:divide-zinc-800 dark:border-zinc-800">
                  <ShortcutRow keys={['P']} label={t('tool.ballpoint')} />
                  <ShortcutRow keys={['H']} label={t('tool.highlighter')} />
                  <ShortcutRow keys={['E']} label={t('tool.eraser')} />
                  <ShortcutRow keys={['X']} label={t('zen.quickPenEraser')} />
                  <ShortcutRow keys={['G']} label={t('tool.shape')} />
                  <ShortcutRow keys={['L']} label={t('tool.lasso')} />
                  <ShortcutRow keys={['S']} label={t('help.shortcutSnip')} />
                  <ShortcutRow keys={['T']} label={t('tool.text')} />
                  <ShortcutRow keys={['K']} label={t('tool.laser')} />
                  <ShortcutRow keys={['R']} label={t('help.shortcutRuler')} />
                  <ShortcutRow keys={['Space']} label={t('help.shortcutPan')} />
                </div>
              </div>

              <div>
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  {t('help.sectionNavigation')}
                </h3>
                <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200/80 px-3.5 py-1 dark:divide-zinc-800 dark:border-zinc-800">
                  <ShortcutRow keys={['Ctrl', 'K']} label={t('help.shortcutSearch')} />
                  <ShortcutRow keys={['Ctrl', 'G']} label={t('help.shortcutOverview')} />
                  <ShortcutRow keys={['Ctrl', '\\']} label={t('help.shortcutSidebar')} />
                  <ShortcutRow keys={['Ctrl', '+', '-', '0']} label={t('help.shortcutFitWidth')} />
                  <ShortcutRow keys={['F11']} label={t('help.shortcutFocus')} />
                  <ShortcutRow keys={['Alt', 'Z']} label={t('topbar.zenMode')} />
                  <ShortcutRow keys={['Alt', 'T']} label={t('toolbar.hideToolbar')} />
                  <ShortcutRow keys={['Ctrl', 'P']} label={t('help.shortcutPrint')} />
                  <ShortcutRow keys={['?']} label={t('help.shortcutHelp')} />
                </div>
              </div>

              <div>
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  {t('help.sectionEditing')}
                </h3>
                <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200/80 px-3.5 py-1 dark:divide-zinc-800 dark:border-zinc-800">
                  <ShortcutRow keys={['Ctrl', 'Z / Y']} label={t('help.shortcutUndoRedo')} />
                  <ShortcutRow keys={['Ctrl', 'C / D / Del']} label={t('help.shortcutSelection')} />
                </div>
              </div>
            </div>
          )}

          {tab === 'gestures' && (
            <div className="space-y-2.5">
              <div className="flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <Sparkle size={18} className="mt-0.5 shrink-0 text-rose-500" />
                <div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t('help.gestureScratchTitle')}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {t('help.gestureScratchDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <Shapes size={18} className="mt-0.5 shrink-0 text-blue-500" />
                <div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t('help.gestureShapeTitle')}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {t('help.gestureShapeDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <HandPointing size={18} className="mt-0.5 shrink-0 text-amber-500" />
                <div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t('help.gesturePalmTitle')}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {t('help.gesturePalmDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <Lasso size={18} className="mt-0.5 shrink-0 text-emerald-500" />
                <div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t('help.gestureLassoTitle')}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {t('help.gestureLassoDesc')}
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'about' && (
            <div className="space-y-4">
              <div className="flex items-center gap-3.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
                  <PenNib size={24} weight="fill" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                      InkFolio
                    </h3>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">
                      v{APP_VERSION}
                    </span>
                    <span className="rounded-full bg-zinc-200/80 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-700/80 dark:text-zinc-200">
                      MIT License
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {t('help.aboutTagline')}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-zinc-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <div className="text-[11px] font-medium text-zinc-400">
                    {t('help.aboutDeveloper')}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    melowmolly2
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <div className="text-[11px] font-medium text-zinc-400">
                    {t('help.aboutStack')}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Tauri v2 · React 19 · TypeScript
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/70 bg-emerald-50/70 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                <LockKey size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <p className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
                  {t('help.aboutPrivacy')}
                </p>
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {t('updater.title')}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      v{APP_VERSION}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="check-updates-btn"
                    disabled={updateChecking || updateInstalling}
                    onClick={() => void handleCheckUpdates()}
                    className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    {updateChecking ? t('updater.checking') : t('updater.checkBtn')}
                  </button>
                </div>

                {updateResult?.status === 'up-to-date' && (
                  <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
                    {t('updater.upToDate', { version: updateResult.currentVersion })}
                  </p>
                )}

                {updateResult?.status === 'error' && (
                  <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                    {t('updater.error', { error: updateResult.message })}
                  </p>
                )}

                {updateResult?.status === 'available' && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-blue-200/80 bg-blue-50/70 p-2.5 dark:border-blue-900/60 dark:bg-blue-950/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-blue-900 dark:text-blue-200">
                        {t('updater.available', { version: updateResult.version })}
                      </span>
                      {updateResult.mode === 'native' && updateResult.install ? (
                        <button
                          type="button"
                          disabled={updateInstalling}
                          onClick={() => void handleInstallUpdate()}
                          className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                          {updateInstalling
                            ? t('updater.downloading', { pct: updatePct ?? 0 })
                            : t('updater.installRestart')}
                        </button>
                      ) : (
                        <a
                          href={updateResult.releaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
                        >
                          <span>{t('updater.openRelease')}</span>
                          <ArrowSquareOut size={12} />
                        </a>
                      )}
                    </div>
                    {updateInstalling && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200/80 dark:bg-blue-900">
                        <div
                          className="h-full bg-blue-600 transition-all"
                          style={{ width: `${updatePct ?? 15}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {isVi ? 'Chẩn đoán & Báo lỗi' : 'Diagnostics & Bug Report'}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {crashCount > 0
                        ? isVi
                          ? `Đã ghi nhận ${crashCount} lỗi gần đây (đã ẩn dữ liệu cá nhân)`
                          : `${crashCount} recent error log(s) captured (sanitized)`
                        : isVi
                          ? 'Chưa ghi nhận lỗi nào · Không gửi dữ liệu nền'
                          : 'No errors recorded · Zero background telemetry'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="copy-diagnostics-btn"
                      onClick={() => void handleCopyDiagnostics()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      {diagCopied ? (
                        <Check size={13} className="text-emerald-600" />
                      ) : (
                        <Copy size={13} />
                      )}
                      <span>
                        {diagCopied
                          ? isVi
                            ? 'Đã copy'
                            : 'Copied'
                          : isVi
                            ? 'Copy chẩn đoán'
                            : 'Copy diagnostics'}
                      </span>
                    </button>
                    {crashCount > 0 && (
                      <button
                        type="button"
                        onClick={handleClearCrashLogs}
                        title={isVi ? 'Xóa log lỗi' : 'Clear error logs'}
                        className="rounded-lg border border-zinc-300 bg-white p-1.5 text-zinc-500 hover:text-red-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                      >
                        <Trash size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <a
                  href="https://github.com/melowmolly2/inkfolio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2">
                    <GithubLogo size={16} />
                    <span>{t('help.aboutGithub')}</span>
                  </span>
                  <ArrowSquareOut size={13} className="text-zinc-400" />
                </a>

                <a
                  href={buildGitHubIssueUrl({ appVersion: APP_VERSION })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2">
                    <Bug size={16} />
                    <span>{t('help.aboutIssues')}</span>
                  </span>
                  <ArrowSquareOut size={13} className="text-zinc-400" />
                </a>

                <a
                  href={buildBugReportMailtoUrl({ appVersion: APP_VERSION })}
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <EnvelopeSimple size={16} className="shrink-0" />
                    <span className="truncate">{DEVELOPER_EMAIL}</span>
                  </span>
                  <ArrowSquareOut size={13} className="shrink-0 text-zinc-400" />
                </a>

                <a
                  href={DEVELOPER_X_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2">
                    <XLogo size={16} />
                    <span>{DEVELOPER_X_HANDLE}</span>
                  </span>
                  <ArrowSquareOut size={13} className="text-zinc-400" />
                </a>

                <a
                  href="https://apps.microsoft.com/detail/9NSXBKWG69RB"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2">
                    <Storefront size={16} />
                    <span>Microsoft Store</span>
                  </span>
                  <ArrowSquareOut size={13} className="text-zinc-400" />
                </a>

                <a
                  href="https://melowmolly2.github.io/inkfolio/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <span className="flex items-center gap-2">
                    <Globe size={16} />
                    <span>{t('help.aboutWebsite')}</span>
                  </span>
                  <ArrowSquareOut size={13} className="text-zinc-400" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50/80 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-900/90">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={createWelcomeNotebook}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <Notebook size={14} />
              <span>{t('help.recreateWelcome')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setHelpModalOpen(false);
                setOnboardingOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <Compass size={14} />
              <span>{t('help.replayTour')}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setHelpModalOpen(false)}
            className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            {t('tour.done')}
          </button>
        </div>
      </div>
    </div>
  );
}
