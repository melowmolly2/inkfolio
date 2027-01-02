import { useState } from 'react';
import { Check, Copy, MagicWand, Plus, Stamp, TextT, Trash, X } from '@phosphor-icons/react';
import { getInkSwatches } from '../../engine/smartColor';
import { useT, type TranslationKey } from '../../i18n';
import type { SelectionState } from '../../types/note';

interface SelectionOverlayProps {
  selection: SelectionState;
  pageWidth?: number;
  pageHeight?: number;
  zoom: number;
  colorblindSafePalette: boolean;
  onMovePointerDown: (e: React.PointerEvent) => void;
  onScalePointerDown: (e: React.PointerEvent) => void;
  recolorSelection: (color: string) => void;
  resizeSelectionStrokes: (delta: number) => void;
  openOcrModal: () => void;
  onQuickConvertToText?: () => void;
  quickConvertBusy?: boolean;
  onSaveAsStamp?: (name?: string) => void;
  copySelection: () => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
}

export function SelectionOverlay({
  selection,
  pageWidth,
  pageHeight,
  zoom,
  colorblindSafePalette,
  onMovePointerDown,
  onScalePointerDown,
  recolorSelection,
  resizeSelectionStrokes,
  openOcrModal,
  onQuickConvertToText,
  quickConvertBusy = false,
  onSaveAsStamp,
  copySelection,
  duplicateSelection,
  deleteSelection,
}: SelectionOverlayProps) {
  const { t } = useT();
  const [stampNaming, setStampNaming] = useState(false);
  const [stampName, setStampName] = useState('');

  const handleConfirmStamp = () => {
    if (!onSaveAsStamp) return;
    onSaveAsStamp(stampName.trim() || undefined);
    setStampName('');
    setStampNaming(false);
  };

  const boxLeft = selection.bbox.minX * zoom;
  const boxTop = selection.bbox.minY * zoom;
  const boxWidth = Math.max(24, (selection.bbox.maxX - selection.bbox.minX) * zoom);
  const boxHeight = Math.max(24, (selection.bbox.maxY - selection.bbox.minY) * zoom);

  const actionBarHeight = 46;
  const estimatedBarWidth = selection.strokeIds.length > 0 ? 290 : 120;
  const fitsAbove = boxTop >= actionBarHeight;
  const fitsBelow =
    typeof pageHeight !== 'number' || boxTop + boxHeight + actionBarHeight <= pageHeight * zoom;
  const placeInside = !fitsAbove && !fitsBelow;
  const alignRight =
    typeof pageWidth === 'number' && boxLeft + estimatedBarWidth > pageWidth * zoom;

  const actionBarVClass = fitsAbove ? '-top-11' : fitsBelow ? 'top-full mt-2' : 'top-2';
  const actionBarHClass = alignRight
    ? placeInside
      ? 'right-2'
      : 'right-0'
    : placeInside
      ? 'left-2'
      : 'left-0';

  return (
    <div
      onPointerDown={onMovePointerDown}
      style={{
        left: boxLeft,
        top: boxTop,
        width: boxWidth,
        height: boxHeight,
        touchAction: 'none',
      }}
      className="absolute z-20 cursor-move rounded border-2 border-dashed border-blue-600 bg-blue-500/5"
    >
      {/* Floating action bar */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`absolute ${actionBarVClass} ${actionBarHClass} flex items-center gap-1 rounded-xl border border-zinc-200 bg-white/95 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 whitespace-nowrap`}
      >
        {selection.strokeIds.length > 0 && (
          <>
            {getInkSwatches(colorblindSafePalette).slice(0, 5).map((sw) => (
              <button
                key={sw.hex}
                type="button"
                title={t('page.recolorTo', {
                  color: sw.labelKey ? t(sw.labelKey as TranslationKey) : sw.name,
                })}
                onClick={() => recolorSelection(sw.hex)}
                className="h-4 w-4 rounded-full border border-zinc-300 hover:scale-110 transition-transform"
                style={{ backgroundColor: sw.hex }}
              />
            ))}
            <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-700 mx-0.5" />
            <button
              type="button"
              onClick={() => resizeSelectionStrokes(-1)}
              title={t('page.thinner')}
              className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              -
            </button>
            <button
              type="button"
              onClick={() => resizeSelectionStrokes(1)}
              title={t('page.thicker')}
              className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              +
            </button>
            <button
              type="button"
              data-testid="lasso-ocr-btn"
              onClick={openOcrModal}
              title={t('lasso.ocr')}
              aria-label={t('lasso.ocr')}
              className="rounded p-1 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/60"
            >
              <MagicWand size={13} />
            </button>
            {onQuickConvertToText && (
              <button
                type="button"
                data-testid="lasso-quick-convert-btn"
                disabled={quickConvertBusy}
                onClick={onQuickConvertToText}
                title={t('ocr.quickConvertTitle')}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-violet-600 hover:bg-violet-50 disabled:opacity-50 dark:text-violet-400 dark:hover:bg-violet-950/60"
              >
                <TextT size={12} />
                {quickConvertBusy ? '…' : t('ocr.quickConvertBtn')}
              </button>
            )}
            {onSaveAsStamp && !stampNaming && (
              <button
                type="button"
                data-testid="lasso-save-stamp-btn"
                onClick={() => {
                  setStampName('');
                  setStampNaming(true);
                }}
                title={t('lasso.saveAsStamp')}
                aria-label={t('lasso.saveAsStamp')}
                className="rounded p-1 text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/60"
              >
                <Stamp size={13} />
              </button>
            )}
            {onSaveAsStamp && stampNaming && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleConfirmStamp();
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  data-testid="lasso-stamp-name-input"
                  value={stampName}
                  onChange={(e) => setStampName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setStampNaming(false);
                    }
                  }}
                  placeholder={t('stamp.namePlaceholder')}
                  autoFocus
                  className="w-36 rounded-md border border-zinc-300 bg-white px-1.5 py-0.5 text-[11px] text-zinc-800 outline-none focus:border-blue-500 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <button
                  type="submit"
                  data-testid="lasso-stamp-confirm-btn"
                  title={t('lasso.saveAsStamp')}
                  className="rounded bg-blue-600 p-1 text-white hover:bg-blue-700"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => setStampNaming(false)}
                  className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <X size={12} />
                </button>
              </form>
            )}
          </>
        )}
        <button
          type="button"
          onClick={copySelection}
          title={t('page.copy')}
          className="rounded p-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <Copy size={13} />
        </button>
        <button
          type="button"
          onClick={duplicateSelection}
          title={t('page.duplicateSelection')}
          className="rounded p-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <Plus size={13} />
        </button>
        <button
          type="button"
          onClick={deleteSelection}
          title={t('page.deleteSelection')}
          className="rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50"
        >
          <Trash size={13} />
        </button>
      </div>

      {/* Bottom-right scale handle */}
      <div
        onPointerDown={onScalePointerDown}
        style={{ touchAction: 'none' }}
        title={t('page.resizeProportional')}
        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
      />
    </div>
  );
}
