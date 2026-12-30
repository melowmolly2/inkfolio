import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Function as FunctionIcon, MagicWand, Plus, TextAa, X } from '@phosphor-icons/react';
import {
  OCR_PROVIDER_PRESETS,
  computeStrokesFingerprint,
  getHandwritingStrokesForOcr,
  isOcrConfigReady,
  isTauriWindowsDesktop,
  loadOcrConfig,
  renderStrokesToPngDataUrl,
  runHandwritingOcr,
  saveOcrConfig,
  type OcrConfig,
  type OcrMode,
  type OcrProvider,
} from '../engine/handwritingOcr';
import {
  clearOfflineMathModelCache,
  DEFAULT_OFFLINE_MATH_MODEL,
  OFFLINE_MATH_MODEL_OPTIONS,
  preloadOfflineMathModel,
  type MathOcrProgress,
} from '../engine/offlineMathOcr';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { Stroke } from '../types/note';

const strokesFingerprintCache = new WeakMap<Stroke[], string>();

function getCachedStrokesFingerprint(strokes: Stroke[]): string {
  const cached = strokesFingerprintCache.get(strokes);
  if (cached !== undefined) return cached;
  const fp = computeStrokesFingerprint(strokes);
  strokesFingerprintCache.set(strokes, fp);
  return fp;
}

export function OcrModal() {
  const open = useAppStore((s) => s.ocrModalOpen);
  if (!open) return null;
  return <OcrModalContent />;
}

function OcrModalContent() {
  const { t, lang } = useT();
  const {
    notebooks,
    activeNotebookId,
    activePageId,
    selection,
    setOcrModalOpen,
    addTextBlock,
    setPageOcrText,
    setPageOcrIndex,
    showToast,
  } = useAppStore();

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;
  const activePage =
    activeNb?.pages.find((p) => p.id === activePageId) ?? activeNb?.pages[0] ?? null;
  const activePageKeyId = activePage?.id ?? null;
  const activePageStrokes = activePage?.strokes ?? null;

  const targetStrokes = useMemo(() => {
    if (!activePageKeyId || !activePageStrokes) return [];
    if (selection && selection.pageId === activePageKeyId && selection.strokeIds.length > 0) {
      const idSet = new Set(selection.strokeIds);
      return getHandwritingStrokesForOcr(activePageStrokes.filter((s) => idSet.has(s.id)));
    }
    return getHandwritingStrokesForOcr(activePageStrokes);
  }, [activePageKeyId, activePageStrokes, selection]);

  const isSelectionScope = Boolean(
    activePageKeyId &&
      selection &&
      selection.pageId === activePageKeyId &&
      selection.strokeIds.length > 0
  );

  const rendered = useMemo(() => renderStrokesToPngDataUrl(targetStrokes), [targetStrokes]);

  const [mode, setMode] = useState<OcrMode>('text');
  const [config, setConfig] = useState<OcrConfig>(() => loadOcrConfig());
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultText, setResultText] = useState(activePage?.ocrText ?? '');
  const [mathProgress, setMathProgress] = useState<MathOcrProgress | null>(null);
  const [preloadingMath, setPreloadingMath] = useState(false);
  const [batchState, setBatchState] = useState<{ running: boolean; done: number; total: number }>({
    running: false,
    done: 0,
    total: 0,
  });
  const batchAbortRef = useRef(false);
  const mountedRef = useRef(true);
  const isBusy = running || batchState.running || preloadingMath;
  const resultHtml = useMemo(
    () => (resultText.trim() ? renderMarkdownWithMath(resultText) : ''),
    [resultText]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      batchAbortRef.current = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!isBusy) setOcrModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isBusy, setOcrModalOpen]);

  const indexStats = useMemo(() => {
    if (!activeNb) return { total: 0, indexed: 0, pending: [] as Array<{ id: string; fp: string }> };
    let total = 0;
    let indexed = 0;
    const pending: Array<{ id: string; fp: string }> = [];
    for (const p of activeNb.pages) {
      const fp = getCachedStrokesFingerprint(p.strokes);
      if (!fp) continue;
      total++;
      if (p.ocrFingerprint === fp) {
        indexed++;
      } else {
        pending.push({ id: p.id, fp });
      }
    }
    return { total, indexed, pending };
  }, [activeNb]);

  const handleBatchIndex = async () => {
    if (!activeNb || isBusy) return;
    if (!isOcrConfigReady(config)) {
      setError(t('ocr.configIncomplete'));
      return;
    }
    const queue = indexStats.pending;
    if (queue.length === 0) return;

    batchAbortRef.current = false;
    setError(null);
    setBatchState({ running: true, done: 0, total: queue.length });
    saveOcrConfig(config);

    let done = 0;
    let succeeded = 0;
    let failed = 0;
    let lastError: string | null = null;
    try {
      for (const item of queue) {
        if (batchAbortRef.current || !mountedRef.current) break;
        const latestNb = useAppStore.getState().notebooks.find((n) => n.id === activeNb.id);
        const latestPage = latestNb?.pages.find((p) => p.id === item.id);
        if (!latestPage) {
          done++;
          if (mountedRef.current) setBatchState({ running: true, done, total: queue.length });
          continue;
        }
        const hw = getHandwritingStrokesForOcr(latestPage.strokes);
        const crop = renderStrokesToPngDataUrl(hw);
        if (!crop) {
          done++;
          if (mountedRef.current) setBatchState({ running: true, done, total: queue.length });
          continue;
        }
        const fpAtStart = getCachedStrokesFingerprint(latestPage.strokes);
        try {
          const output = await runHandwritingOcr(crop.base64, config, mode, lang);
          if (batchAbortRef.current || !mountedRef.current) break;
          if (output.trim()) {
            setPageOcrIndex(activeNb.id, latestPage.id, output.trim(), fpAtStart);
            succeeded++;
          } else {
            setPageOcrIndex(activeNb.id, latestPage.id, latestPage.ocrText ?? '', fpAtStart);
          }
        } catch (pageErr) {
          failed++;
          lastError = pageErr instanceof Error ? pageErr.message : String(pageErr);
        }
        done++;
        if (mountedRef.current) setBatchState({ running: true, done, total: queue.length });
      }
      if (mountedRef.current) {
        if (succeeded > 0) {
          showToast(t('ocr.batchDoneToast', { count: succeeded }));
        }
        if (failed > 0 && lastError) {
          setError(`${lastError} (${failed}/${queue.length})`);
        }
      }
    } finally {
      if (mountedRef.current) {
        setBatchState({ running: false, done: 0, total: 0 });
      }
    }
  };

  const updateConfig = (patch: Partial<OcrConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveOcrConfig(next);
  };

  const handleProviderChange = (provider: OcrProvider) => {
    const preset = OCR_PROVIDER_PRESETS[provider];
    updateConfig({
      provider,
      endpoint: preset.endpoint,
      model: preset.model,
    });
  };

  const handleRecognize = async () => {
    if (!rendered || isBusy) return;
    setRunning(true);
    setError(null);
    setMathProgress(null);
    try {
      saveOcrConfig(config);
      const output = await runHandwritingOcr(
        rendered.base64,
        config,
        mode,
        lang,
        fetch,
        config.provider === 'local-math'
          ? (p) => {
              if (mountedRef.current) setMathProgress(p);
            }
          : undefined
      );
      if (!mountedRef.current) return;
      setResultText(output);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) {
        setRunning(false);
        setMathProgress(null);
      }
    }
  };

  const handlePreloadMathModel = async () => {
    if (isBusy) return;
    setPreloadingMath(true);
    setError(null);
    setMathProgress({ status: 'initiate', file: config.model || DEFAULT_OFFLINE_MATH_MODEL, progress: 0 });
    try {
      await preloadOfflineMathModel({
        modelId: config.model || DEFAULT_OFFLINE_MATH_MODEL,
        onProgress: (p) => {
          if (mountedRef.current) setMathProgress(p);
        },
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setPreloadingMath(false);
        setMathProgress(null);
      }
    }
  };

  const handleClearMathCache = async () => {
    if (isBusy) return;
    await clearOfflineMathModelCache();
    showToast(t('ocr.localMathCleared'));
  };

  const handleInsertBlock = () => {
    if (!activePage || !resultText.trim()) return;
    const trimmed = resultText.trim();
    const x = rendered ? Math.max(24, Math.min(activePage.width - 260, rendered.bbox.minX)) : 48;
    const y = rendered ? Math.max(24, Math.min(activePage.height - 120, rendered.bbox.maxY + 16)) : 48;
    addTextBlock(activePage.id, {
      x,
      y,
      width: Math.min(460, Math.max(240, activePage.width - x - 32)),
      height: 80,
      content: trimmed,
      fontSize: 16,
      fontFamily: 'sans',
      color: '#18181b',
      bgColor: 'transparent',
    });
    const existingOcr = activePage.ocrText?.trim() ?? '';
    const combinedOcr = !existingOcr
      ? trimmed
      : trimmed.startsWith(existingOcr)
        ? trimmed
        : existingOcr.includes(trimmed)
          ? existingOcr
          : `${existingOcr}\n${trimmed}`;
    const wholePageFp =
      !isSelectionScope && activePage ? computeStrokesFingerprint(activePage.strokes) : undefined;
    setPageOcrText(activePage.id, combinedOcr, wholePageFp);
    showToast(t('ocr.insertedToast'));
    setOcrModalOpen(false);
  };

  const handleSaveIndexOnly = () => {
    if (!activePage || !resultText.trim()) return;
    const wholePageFp = !isSelectionScope
      ? computeStrokesFingerprint(activePage.strokes)
      : undefined;
    setPageOcrText(activePage.id, resultText.trim(), wholePageFp);
    showToast(t('ocr.indexedToast'));
    setOcrModalOpen(false);
  };

  const handleCopy = async () => {
    if (!resultText.trim()) return;
    try {
      await navigator.clipboard.writeText(resultText.trim());
      showToast(t('ocr.copiedToast'));
    } catch {
      // Ignore clipboard restrictions
    }
  };

  return (
    <div
      onClick={() => {
        if (!isBusy) setOcrModalOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <MagicWand size={18} className="text-blue-600" />
            {t('ocr.title')}
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              if (!isBusy) setOcrModalOpen(false);
            }}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 inkfolio-scroll">
          {!rendered ? (
            <div className="rounded-xl border border-dashed border-zinc-300 py-6 text-center text-xs text-zinc-500 dark:border-zinc-700">
              {t('ocr.noStrokes')}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {isSelectionScope
                    ? t('ocr.scopeSelection', { count: targetStrokes.length })
                    : t('ocr.scopePage', { count: targetStrokes.length })}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setMode('text')}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-45 ${
                      mode === 'text'
                        ? 'bg-blue-600 text-white'
                        : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                    }`}
                  >
                    <TextAa size={13} />
                    <span>{t('ocr.modeText')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setMode('math')}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-45 ${
                      mode === 'math'
                        ? 'bg-blue-600 text-white'
                        : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                    }`}
                  >
                    <FunctionIcon size={13} />
                    <span>{t('ocr.modeMath')}</span>
                  </button>
                </div>
              </div>

              <div className="flex max-h-40 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-white p-2 dark:border-zinc-700">
                <img
                  src={rendered.dataUrl}
                  alt="Handwriting crop"
                  className="max-h-36 max-w-full object-contain"
                />
              </div>
            </>
          )}

          <div className={`grid grid-cols-1 gap-2.5 ${config.provider === 'windows' || config.provider === 'local-math' ? '' : 'sm:grid-cols-3'}`}>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                {t('ocr.provider')}
              </label>
              <select
                value={config.provider}
                disabled={isBusy}
                onChange={(e) => handleProviderChange(e.target.value as OcrProvider)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              >
                {isTauriWindowsDesktop() && (
                  <option value="windows">{t('ocr.providerWindows')}</option>
                )}
                <option value="local-math">{t('ocr.providerLocalMath')}</option>
                <option value="ollama">{t('ocr.providerOllama')}</option>
                <option value="gemini">{t('ocr.providerGemini')}</option>
                <option value="openai">{t('ocr.providerOpenai')}</option>
              </select>
            </div>

            {config.provider !== 'windows' && config.provider !== 'local-math' && (
              <>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('ocr.model')}
                  </label>
                  <input
                    type="text"
                    value={config.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('ocr.apiKey')}
                  </label>
                  <input
                    type="password"
                    value={config.apiKey}
                    onChange={(e) => updateConfig({ apiKey: e.target.value })}
                    placeholder={config.provider === 'ollama' ? '(optional)' : 'AIza... / sk-...'}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </>
            )}
          </div>

          {config.provider === 'windows' ? (
            <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              {t('ocr.windowsOfflineHint')}
            </div>
          ) : config.provider === 'local-math' ? (
            <div className="space-y-2 rounded-lg border border-blue-200/80 bg-blue-50/70 p-3 text-[11px] text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
              <p>{t('ocr.localMathHint')}</p>
              <div>
                <label className="mb-1 block font-medium">{t('ocr.localMathModel')}</label>
                <select
                  value={config.model || DEFAULT_OFFLINE_MATH_MODEL}
                  disabled={isBusy}
                  onChange={(e) => updateConfig({ model: e.target.value })}
                  className="w-full rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none disabled:opacity-50 dark:border-blue-800 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  {OFFLINE_MATH_MODEL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handlePreloadMathModel()}
                  className="rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-45"
                >
                  {preloadingMath
                    ? t('ocr.localMathDownloading', { pct: Math.round(mathProgress?.progress ?? 0) })
                    : t('ocr.localMathPreload')}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleClearMathCache()}
                  className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-45 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300"
                >
                  {t('ocr.localMathClearCache')}
                </button>
              </div>
              {mathProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] opacity-80">
                    <span className="truncate">{mathProgress.file || mathProgress.status}</span>
                    <span>{Math.round(mathProgress.progress ?? 0)}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
                    <div
                      className="h-full bg-blue-600 transition-all"
                      style={{ width: `${Math.min(100, Math.round(mathProgress.progress ?? 0))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                {t('ocr.endpoint')}
              </label>
              <input
                type="url"
                value={config.endpoint}
                onChange={(e) => updateConfig({ endpoint: e.target.value })}
                className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>
          )}

          {/* Background Auto-Indexing & Batch Notebook Indexer */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 space-y-2.5 dark:border-zinc-700 dark:bg-zinc-800/40">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                  {t('ocr.autoIndexTitle')}
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  {t('ocr.autoIndexDesc')}
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.autoIndex)}
                onChange={(e) => updateConfig({ autoIndex: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600"
              />
            </label>

            {config.autoIndex && !isOcrConfigReady(config) && (
              <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                {t('ocr.configIncomplete')}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t('ocr.indexStatus', {
                  indexed: indexStats.indexed,
                  total: indexStats.total,
                })}
              </span>
              {batchState.running ? (
                <button
                  type="button"
                  onClick={() => {
                    batchAbortRef.current = true;
                  }}
                  className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
                >
                  {t('ocr.indexingProgress', {
                    done: batchState.done,
                    total: batchState.total,
                  })}{' '}
                  · {t('ocr.stopIndexing')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy || indexStats.pending.length === 0}
                  onClick={() => void handleBatchIndex()}
                  className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {t('ocr.indexAllNow')} ({indexStats.pending.length})
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}

          {rendered && (
            <>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRecognize()}
                  className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-45"
                >
                  <MagicWand size={14} />
                  <span>{running ? t('ocr.running') : t('ocr.run')}</span>
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('ocr.resultLabel')}
                </label>
                <textarea
                  rows={4}
                  value={resultText}
                  onChange={(e) => setResultText(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-2.5 font-mono text-xs text-zinc-900 outline-none focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>

              {resultHtml && (
                <div
                  className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-100"
                  dangerouslySetInnerHTML={{ __html: resultHtml }}
                />
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={!resultText.trim()}
                  onClick={() => void handleCopy()}
                  className="flex items-center gap-1 rounded-xl border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Copy size={13} />
                  <span>{t('ocr.copyText')}</span>
                </button>
                <button
                  type="button"
                  disabled={!resultText.trim()}
                  onClick={handleSaveIndexOnly}
                  className="rounded-xl border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {t('ocr.saveIndex')}
                </button>
                <button
                  type="button"
                  disabled={!resultText.trim()}
                  onClick={handleInsertBlock}
                  className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Plus size={13} />
                  <span>{t('ocr.insertBlock')}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
