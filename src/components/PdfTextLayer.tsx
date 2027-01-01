import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Quotes } from '@phosphor-icons/react';
import type {
  PdfLogicalRect,
  PdfPageLayerData,
} from '../engine/pdfImport';
import { useT } from '../i18n';
import { openExternalUrl } from '../utils/openExternalUrl';
import { useAppStore } from '../store/useAppStore';

const HIGHLIGHT_OPTIONS = [
  { hex: '#fde047', key: 'swatch.hlYellow' as const },
  { hex: '#86efac', key: 'swatch.hlMint' as const },
  { hex: '#7dd3fc', key: 'swatch.hlSky' as const },
  { hex: '#f9a8d4', key: 'swatch.hlPink' as const },
];

interface SelectionOverlayState {
  text: string;
  rects: PdfLogicalRect[];
  anchorX: number;
  anchorY: number;
}

interface PdfTextLayerProps {
  assetId: string;
  pdfPageIndex: number;
  pageId: string;
  pageWidth: number;
  pageHeight: number;
  zoom: number;
  interactive: boolean;
  onNavigateToPdfPage: (targetPdfPageIndex: number) => void;
}

export function PdfTextLayer({
  assetId,
  pdfPageIndex,
  pageId,
  pageWidth,
  pageHeight,
  zoom,
  interactive,
  onNavigateToPdfPage,
}: PdfTextLayerProps) {
  const { t } = useT();
  const addStrokes = useAppStore((s) => s.addStrokes);
  const addTextBlock = useAppStore((s) => s.addTextBlock);
  const showToast = useAppStore((s) => s.showToast);

  const layerRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<PdfPageLayerData | null>(null);
  const [selState, setSelState] = useState<SelectionOverlayState | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('../engine/pdfImport')
      .then((m) => m.getPdfPageLayerData(assetId, pdfPageIndex, pageWidth))
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, pdfPageIndex, pageWidth]);

  const readSelection = useCallback(() => {
    if (!interactive) {
      setSelState(null);
      return;
    }
    const container = layerRef.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelState(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (
      !container.contains(range.commonAncestorContainer) &&
      !container.contains(range.startContainer)
    ) {
      setSelState(null);
      return;
    }
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) {
      setSelState(null);
      return;
    }
    const baseRect = container.getBoundingClientRect();
    const safeZoom = Math.max(0.1, zoom);
    const clientRects = Array.from(range.getClientRects());
    const rects: PdfLogicalRect[] = clientRects
      .map((r) => ({
        x: (r.left - baseRect.left) / safeZoom,
        y: (r.top - baseRect.top) / safeZoom,
        width: r.width / safeZoom,
        height: r.height / safeZoom,
      }))
      .filter((r) => r.width >= 2 && r.height >= 2);

    if (rects.length === 0) {
      setSelState(null);
      return;
    }
    const first = rects[0];
    setSelState({
      text,
      rects,
      anchorX: Math.max(64, Math.min(pageWidth - 64, first.x + first.width / 2)),
      anchorY: Math.max(12, first.y),
    });
  }, [interactive, pageWidth, zoom]);

  useEffect(() => {
    if (!interactive) {
      return;
    }
    const onSelectionChange = () => readSelection();
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [interactive, readSelection]);

  const clearSelection = () => {
    setSelState(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear errors
    }
  };

  const handleHighlight = async (color: string) => {
    if (!selState) return;
    const rects = selState.rects;
    clearSelection();
    const { buildPdfHighlightStrokes } = await import('../engine/pdfImport');
    const strokes = buildPdfHighlightStrokes(rects, color);
    if (strokes.length > 0) {
      addStrokes(pageId, strokes);
      showToast(t('pdf.highlightedToast'));
    }
  };

  const handleCopy = async () => {
    if (!selState) return;
    try {
      await navigator.clipboard?.writeText(selState.text);
      showToast(t('pdf.copiedTextToast'));
    } catch {
      // Ignore clipboard restrictions
    }
    clearSelection();
  };

  const handleQuoteToNote = () => {
    if (!selState) return;
    const last = selState.rects[selState.rects.length - 1];
    const x = Math.max(24, Math.min(pageWidth - 280, last.x));
    const y = Math.max(24, Math.min(pageHeight - 120, last.y + last.height + 16));
    const width = Math.min(440, Math.max(220, pageWidth - x - 24));
    addTextBlock(pageId, {
      x,
      y,
      width,
      height: 84,
      content: `> ${selState.text}`,
      fontSize: 14,
      fontFamily: 'sans',
      color: '#18181b',
      bgColor: 'rgba(250, 204, 21, 0.14)',
    });
    showToast(t('pdf.quotedNoteToast'));
    clearSelection();
  };

  if (!data) return null;

  return (
    <div
      ref={layerRef}
      data-inkfolio-pdf-layer="true"
      onPointerUp={readSelection}
      onKeyUp={readSelection}
      className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
    >
      {/* Selectable PDF text spans */}
      {data.textRuns.map((run, idx) => (
        <span
          key={idx}
          onPointerDown={(e) => {
            if (interactive) e.stopPropagation();
          }}
          style={{
            position: 'absolute',
            left: `${run.x * zoom}px`,
            top: `${run.y * zoom}px`,
            width: `${run.width * zoom}px`,
            height: `${run.height * zoom}px`,
            fontSize: `${run.fontSize * zoom}px`,
            lineHeight: 1,
            transform: run.angle ? `rotate(${run.angle}rad)` : undefined,
            transformOrigin: '0 0',
          }}
          className={`whitespace-pre text-transparent selection:bg-blue-500/30 ${
            interactive ? 'pointer-events-auto cursor-text select-text' : 'pointer-events-none select-none'
          }`}
        >
          {run.str}
        </span>
      ))}

      {/* Safe internal / external PDF link annotations */}
      {data.links.map((link, idx) => (
        <button
          key={`lnk-${idx}`}
          type="button"
          onPointerDown={(e) => {
            if (interactive) e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (link.destPageIndex !== null) {
              onNavigateToPdfPage(link.destPageIndex);
            } else if (link.url) {
              void openExternalUrl(link.url);
            }
          }}
          title={
            link.destPageIndex !== null
              ? t('pdf.jumpToPage', { page: link.destPageIndex })
              : t('pdf.openExternalLink', { url: link.url ?? '' })
          }
          aria-label={
            link.destPageIndex !== null
              ? t('pdf.jumpToPage', { page: link.destPageIndex })
              : t('pdf.openExternalLink', { url: link.url ?? '' })
          }
          style={{
            left: `${link.x * zoom}px`,
            top: `${link.y * zoom}px`,
            width: `${link.width * zoom}px`,
            height: `${link.height * zoom}px`,
          }}
          className={`absolute z-[4] rounded-xs transition-colors ${
            interactive
              ? 'pointer-events-auto cursor-pointer hover:bg-blue-500/15 hover:ring-1 hover:ring-blue-500/45'
              : 'pointer-events-none'
          }`}
        />
      ))}

      {/* Floating selection action popover */}
      {interactive && selState && (
        <div
          data-inkfolio-pdf-popover="true"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: `${selState.anchorX * zoom}px`,
            top: `${Math.max(44, selState.anchorY * zoom - 10)}px`,
          }}
          className="pointer-events-auto absolute z-30 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-xl border border-zinc-200 bg-white/95 px-2 py-1 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 whitespace-nowrap"
        >
          {HIGHLIGHT_OPTIONS.map((opt) => (
            <button
              key={opt.hex}
              type="button"
              onClick={() => void handleHighlight(opt.hex)}
              title={`${t('pdf.highlightText')} (${t(opt.key)})`}
              className="h-4.5 w-4.5 rounded-full border border-black/15 hover:scale-110 transition-transform"
              style={{ backgroundColor: opt.hex }}
            />
          ))}
          <div className="mx-0.5 h-4 w-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={t('pdf.copySelection')}
            className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            onClick={handleQuoteToNote}
            title={t('pdf.quoteToNote')}
            className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Quotes size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
