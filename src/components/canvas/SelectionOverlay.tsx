import { Copy, MagicWand, Plus, Trash } from '@phosphor-icons/react';
import { getInkSwatches } from '../../engine/smartColor';
import { useT, type TranslationKey } from '../../i18n';
import type { SelectionState } from '../../types/note';

interface SelectionOverlayProps {
  selection: SelectionState;
  zoom: number;
  colorblindSafePalette: boolean;
  onMovePointerDown: (e: React.PointerEvent) => void;
  onScalePointerDown: (e: React.PointerEvent) => void;
  recolorSelection: (color: string) => void;
  resizeSelectionStrokes: (delta: number) => void;
  openOcrModal: () => void;
  copySelection: () => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
}

export function SelectionOverlay({
  selection,
  zoom,
  colorblindSafePalette,
  onMovePointerDown,
  onScalePointerDown,
  recolorSelection,
  resizeSelectionStrokes,
  openOcrModal,
  copySelection,
  duplicateSelection,
  deleteSelection,
}: SelectionOverlayProps) {
  const { t } = useT();

  return (
    <div
      onPointerDown={onMovePointerDown}
      style={{
        left: selection.bbox.minX * zoom,
        top: selection.bbox.minY * zoom,
        width: Math.max(24, (selection.bbox.maxX - selection.bbox.minX) * zoom),
        height: Math.max(24, (selection.bbox.maxY - selection.bbox.minY) * zoom),
        touchAction: 'none',
      }}
      className="absolute z-20 cursor-move rounded border-2 border-dashed border-blue-600 bg-blue-500/5"
    >
      {/* Floating action bar */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute -top-11 left-0 flex items-center gap-1 rounded-xl border border-zinc-200 bg-white/95 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 whitespace-nowrap"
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
