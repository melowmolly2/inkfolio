import { useEffect, useRef, useState } from 'react';
import {
  Cards,
  FileCode,
  FileImage,
  FilePdf,
  FloppyDisk,
  Graph,
  PenNib,
  X,
} from '@phosphor-icons/react';
import { countNotebookTapes } from '../engine/activeRecall';
import { useT } from '../i18n';
import { exportNotebookBackupJSON } from '../storage/localSync';
import { useAppStore } from '../store/useAppStore';

export function ExportModal() {
  const exportOpen = useAppStore((s) => s.exportOpen);
  if (!exportOpen) return null;
  return <ExportModalContent />;
}

function ExportModalContent() {
  const { t, lang } = useT();
  const isVi = lang === 'vi';
  const {
    setExportOpen,
    notebooks,
    activeNotebookId,
    activePageId,
    themeId,
    showToast,
  } = useAppStore();

  const [useLightPaper, setUseLightPaper] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId);

  useEffect(() => {
    if (!activeNb) {
      setExportOpen(false);
      return;
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!busyRef.current) setExportOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [activeNb, setExportOpen]);

  if (!activeNb) return null;

  const activePageIdx = activeNb.pages.findIndex((p) => p.id === activePageId);
  const resolvedPageIdx = activePageIdx >= 0 ? activePageIdx : 0;
  const activePage = activeNb.pages[resolvedPageIdx] ?? null;
  const activePageNum = resolvedPageIdx + 1;
  const exportTheme = useLightPaper ? 'light' : themeId;

  const runExport = async (
    kind: 'pdf' | 'png' | 'svg' | 'json' | 'xopp' | 'excalidraw' | 'inkml' | 'apkg'
  ) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    try {
      let res: { saved: boolean; path?: string } | null = null;
      let fallbackToast = t('export.toastDefault');
      if (kind === 'pdf') {
        const { exportNotebookToPDF } = await import('../engine/export');
        res = await exportNotebookToPDF(activeNb, exportTheme);
        fallbackToast = t('export.toastPdf');
      } else if (kind === 'png' && activePage) {
        const { exportPageToPNG } = await import('../engine/export');
        res = await exportPageToPNG(activePage, `${activeNb.title}-page-${activePageNum}`, exportTheme);
        fallbackToast = t('export.toastPng');
      } else if (kind === 'svg' && activePage) {
        const { exportPageToSVG } = await import('../engine/export');
        res = await exportPageToSVG(activePage, `${activeNb.title}-page-${activePageNum}`, exportTheme);
        fallbackToast = t('export.toastSvg');
      } else if (kind === 'json') {
        res = await exportNotebookBackupJSON(activeNb);
        fallbackToast = t('export.toastJson');
      } else if (kind === 'xopp') {
        const { exportNotebookToXopp } = await import('../engine/formats/xournalpp');
        res = await exportNotebookToXopp(activeNb);
        fallbackToast = t('export.toastXopp');
      } else if (kind === 'excalidraw') {
        const { exportNotebookToExcalidraw } = await import('../engine/formats/excalidraw');
        res = await exportNotebookToExcalidraw(activeNb);
        fallbackToast = t('export.toastExcalidraw');
      } else if (kind === 'inkml') {
        const { exportNotebookToInkML } = await import('../engine/formats/inkml');
        res = await exportNotebookToInkML(activeNb);
        fallbackToast = t('export.toastInkml');
      } else if (kind === 'apkg') {
        const { exportNotebookToAnkiApkg } = await import('../engine/formats/ankiApkg');
        const apkgRes = await exportNotebookToAnkiApkg(activeNb, exportTheme);
        res = apkgRes;
        fallbackToast = isVi
          ? `Đã xuất ${apkgRes.cardCount} thẻ Anki (.apkg).`
          : `Exported ${apkgRes.cardCount} Anki cards (.apkg).`;
      }
      if (!res?.saved) return;
      showToast(res.path ? t('export.savedAt', { path: res.path }) : fallbackToast);
      if (mountedRef.current) {
        setExportOpen(false);
      }
    } catch (err) {
      showToast(t('export.error', { message: (err as Error).message }));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!busy) setExportOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[90vh] max-w-md overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {t('export.title')}
            </h2>
            <p className="text-xs text-zinc-500 truncate max-w-[300px]">{activeNb.title}</p>
          </div>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setExportOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <label className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800/60 cursor-pointer">
          <div>
            <div className="font-medium text-zinc-800 dark:text-zinc-200">
              {t('export.lightPaper')}
            </div>
            <div className="text-[11px] text-zinc-500">
              {t('export.lightPaperDesc')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={useLightPaper}
            onChange={(e) => setUseLightPaper(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
        </label>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runExport('pdf')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FilePdf size={22} className="text-red-500 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {t('export.pdfTitle', { count: activeNb.pages.length })}
              </div>
              <div className="text-[11px] text-zinc-500">{t('export.pdfDesc')}</div>
            </div>
            {busy === 'pdf' && <span className="text-[11px] text-blue-600">{t('export.creating')}</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null || !activePage}
            onClick={() => void runExport('png')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FileImage size={22} className="text-blue-600 shrink-0" />
            <div className="flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <span>{t('export.pngTitle')}</span>
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                  #{activePageNum}/{activeNb.pages.length}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">{t('export.pngDesc')}</div>
            </div>
            {busy === 'png' && <span className="text-[11px] text-blue-600">{t('export.creating')}</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null || !activePage}
            onClick={() => void runExport('svg')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FileCode size={22} className="text-emerald-600 shrink-0" />
            <div className="flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <span>{t('export.svgTitle')}</span>
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                  #{activePageNum}/{activeNb.pages.length}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">{t('export.svgDesc')}</div>
            </div>
            {busy === 'svg' && <span className="text-[11px] text-blue-600">{t('export.creating')}</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runExport('json')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FloppyDisk size={22} className="text-amber-600 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {t('export.jsonTitle')}
              </div>
              <div className="text-[11px] text-zinc-500">{t('export.jsonDesc')}</div>
            </div>
            {busy === 'json' && <span className="text-[11px] text-blue-600">{t('export.saving')}</span>}
          </button>
        </div>

        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            {t('export.otherFormats')}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('xopp')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <PenNib size={18} className="text-emerald-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                Xournal++
              </span>
              <span className="text-[10px] text-zinc-500">.xopp</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('excalidraw')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <Graph size={18} className="text-purple-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                Excalidraw
              </span>
              <span className="text-[10px] text-zinc-500">.excalidraw</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('inkml')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <FileCode size={18} className="text-amber-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                W3C InkML
              </span>
              <span className="text-[10px] text-zinc-500">.inkml</span>
            </button>

            <button
              type="button"
              disabled={busy !== null || countNotebookTapes(activeNb) === 0}
              title={
                countNotebookTapes(activeNb) === 0
                  ? isVi
                    ? 'Thêm miếng che Tape để xuất thẻ Anki'
                    : 'Add Study Tape blocks to export Anki cards'
                  : isVi
                    ? `Xuất ${countNotebookTapes(activeNb)} thẻ từ Tape`
                    : `Export ${countNotebookTapes(activeNb)} Tape flashcards`
              }
              onClick={() => void runExport('apkg')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <Cards size={18} className="text-sky-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                Anki Deck
              </span>
              <span className="text-[10px] text-zinc-500">
                .apkg ({countNotebookTapes(activeNb)})
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
