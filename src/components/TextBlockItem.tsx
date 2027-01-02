import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsOutCardinal,
  ArrowsOutSimple,
  Check,
  Graph,
  Lock,
  LockOpen,
  PencilSimple,
  Trash,
} from '@phosphor-icons/react';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { parseWikilinkInner, resolveWikilinkTarget } from '../engine/wikilinks';
import {
  hasMermaidCodeBlock,
  renderMermaidBlocksInContainer,
  resolveMermaidOptions,
} from '../engine/mermaidRender';
import { adaptInkColor } from '../engine/smartColor';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type {
  MermaidCurveOption,
  MermaidOptions,
  MermaidThemeOption,
  TextBlock,
} from '../types/note';
import {
  createDragEdgeAutoScroller,
  findCrossPageDropTarget,
  setCrossPageDropHighlight,
} from './canvas/crossPageDrop';
import type { LiveMarkdownEditorHandle } from './LiveMarkdownEditor';
import {
  BG_OPTIONS,
  FONT_SIZE_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  TEXT_COLOR_OPTIONS,
} from './textBlockConstants';

const LiveMarkdownEditor = lazy(() =>
  import('./LiveMarkdownEditor').then((m) => ({ default: m.LiveMarkdownEditor }))
);

interface Props {
  pageId: string;
  pageWidth: number;
  block: TextBlock;
  zoom: number;
  darkMode: boolean;
  isSelected: boolean;
  isEditing: boolean;
  interactive?: boolean;
  onRequestEdit: () => void;
  onRequestExpand: () => void;
  onFinishEdit: () => void;
  onSnapPosition?: (moving: {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }) => { x: number; y: number };
  onDragEnd?: () => void;
}

export function TextBlockItem({
  pageId,
  pageWidth,
  block,
  zoom,
  darkMode,
  isSelected,
  isEditing,
  interactive = true,
  onRequestEdit,
  onRequestExpand,
  onFinishEdit,
  onSnapPosition,
  onDragEnd,
}: Props) {
  const { t } = useT();
  const { updateTextBlock, moveTextBlockToPage, deleteTextBlock, snapshotHistory } = useAppStore();
  const [draftState, setDraftState] = useState<{ baseContent: string; value: string } | null>(null);
  const [mermaidMenuOpen, setMermaidMenuOpen] = useState(false);
  const currentDraft = isEditing
    ? draftState && draftState.baseContent === block.content
      ? draftState.value
      : block.content
    : block.content;
  const boxRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const mermaidMenuRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<LiveMarkdownEditorHandle>(null);
  const wasEditingRef = useRef(isEditing);
  const draftRef = useRef(block.content);
  const committedRef = useRef(false);

  const startEditing = () => {
    if (isEditing) return;
    draftRef.current = block.content;
    committedRef.current = false;
    setDraftState({ baseContent: block.content, value: block.content });
    onRequestEdit();
  };

  useEffect(() => {
    if (isEditing) {
      if (!wasEditingRef.current) {
        draftRef.current = block.content;
      }
      committedRef.current = false;
      editorRef.current?.focus();
    } else if (wasEditingRef.current && !committedRef.current) {
      // Save or prune draft if editing switched externally (e.g. clicking elsewhere in Text mode)
      committedRef.current = true;
      const finalDraft = editorRef.current?.flush() ?? draftRef.current;
      if (!finalDraft.trim()) {
        deleteTextBlock(pageId, block.id);
      } else if (finalDraft !== block.content) {
        updateTextBlock(pageId, block.id, { content: finalDraft }, true);
      }
    } else {
      draftRef.current = block.content;
    }
    wasEditingRef.current = isEditing;
  }, [isEditing, pageId, block.id, block.content, deleteTextBlock, updateTextBlock]);

  const cleanupPointerRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupPointerRef.current?.(), []);

  const renderedHtml = useMemo(() => renderMarkdownWithMath(block.content), [block.content]);
  const hasMermaid = useMemo(() => hasMermaidCodeBlock(renderedHtml), [renderedHtml]);
  const resolvedMermaid = useMemo(
    () => resolveMermaidOptions(block.mermaidOptions),
    [block.mermaidOptions]
  );

  useEffect(() => {
    if (!mermaidMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mermaidMenuRef.current?.contains(e.target as Node)) return;
      setMermaidMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setMermaidMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [mermaidMenuOpen]);

  useEffect(() => {
    if (isEditing || !hasMermaid) return;
    const el = previewRef.current;
    if (!el) return;
    let cancelled = false;
    void renderMermaidBlocksInContainer(el, darkMode, () => cancelled, block.mermaidOptions);
    return () => {
      cancelled = true;
    };
  }, [isEditing, renderedHtml, hasMermaid, darkMode, block.mermaidOptions]);

  const updateMermaidOpt = (patch: Partial<MermaidOptions>) => {
    updateTextBlock(
      pageId,
      block.id,
      { mermaidOptions: { ...(block.mermaidOptions ?? {}), ...patch } },
      true
    );
  };

  const resetMermaidOpts = () => {
    updateTextBlock(pageId, block.id, { mermaidOptions: undefined }, true);
  };
  const fontSizeOptions = useMemo(() => {
    if (FONT_SIZE_PRESETS.includes(block.fontSize)) return FONT_SIZE_PRESETS;
    return [...FONT_SIZE_PRESETS, block.fontSize].sort((a, b) => a - b);
  }, [block.fontSize]);

  const textColor = adaptInkColor(block.color, darkMode);
  const canInteract = isEditing || interactive;
  const alignToolbarRight = block.x * zoom > pageWidth * zoom * 0.55;
  const solidSurface = darkMode ? '#18181b' : '#ffffff';
  const editingBackground = isEditing
    ? block.bgColor === 'transparent'
      ? { backgroundColor: solidSurface }
      : { background: `linear-gradient(${block.bgColor}, ${block.bgColor}), ${solidSurface}` }
    : { backgroundColor: block.bgColor };

  // LiveMarkdownEditor handles its own min/max height & auto-growth via CSS

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const box = boxRef.current;
    if (!toolbar || !box) return;
    const rect = box.getBoundingClientRect();
    toolbar.dataset.placement = block.y * zoom < 96 || rect.top < 110 ? 'below' : 'above';
  }, [isEditing, block.y, zoom]);

  const commitEdit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    const finalDraft = editorRef.current?.flush() ?? draftRef.current;
    draftRef.current = finalDraft;
    setDraftState(null);
    onFinishEdit();
    const trimmed = finalDraft.trim();
    if (!trimmed) {
      deleteTextBlock(pageId, block.id);
      return;
    }
    if (finalDraft !== block.content) {
      updateTextBlock(pageId, block.id, { content: finalDraft }, true);
    }
  };

  const expandToModal = () => {
    if (isEditing) {
      committedRef.current = true;
      const finalDraft = editorRef.current?.flush() ?? draftRef.current;
      draftRef.current = finalDraft;
      if (finalDraft !== block.content) {
        updateTextBlock(pageId, block.id, { content: finalDraft }, false);
      }
      setDraftState(null);
      onFinishEdit();
    }
    onRequestExpand();
  };

  const handleDragPointerDown = (e: React.PointerEvent) => {
    if (block.locked) return;
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = block.x;
    const origY = block.y;
    const safeZoom = Math.max(0.1, zoom);
    const boxRect = boxRef.current?.getBoundingClientRect();
    const grabOffsetX = boxRect ? Math.max(0, (startX - boxRect.left) / safeZoom) : 24;
    const grabOffsetY = boxRect ? Math.max(0, (startY - boxRect.top) / safeZoom) : 12;
    let snapshotted = false;
    let highlightedSurface: HTMLElement | null = null;
    let scrollOffsetX = 0;
    let scrollOffsetY = 0;

    const applyDragPos = (clientX: number, clientY: number) => {
      const dx = (clientX - startX + scrollOffsetX) / safeZoom;
      const dy = (clientY - startY + scrollOffsetY) / safeZoom;
      const dropTarget = findCrossPageDropTarget(
        clientX,
        clientY,
        pageId,
        safeZoom,
        grabOffsetX,
        grabOffsetY
      );
      highlightedSurface = setCrossPageDropHighlight(
        highlightedSurface,
        dropTarget?.element ?? null
      );
      const rawX = Math.max(8, origX + dx);
      const rawY = Math.max(8, origY + dy);
      const snapped =
        !dropTarget && onSnapPosition
          ? onSnapPosition({
              id: block.id,
              x: rawX,
              y: rawY,
              width: block.width,
              height: block.height,
            })
          : { x: rawX, y: rawY };
      if (dropTarget) onDragEnd?.();
      updateTextBlock(pageId, block.id, { x: snapped.x, y: snapped.y }, false);
    };

    const autoScroller = createDragEdgeAutoScroller((dScrollX, dScrollY, cx, cy) => {
      if (!snapshotted) return;
      scrollOffsetX += dScrollX;
      scrollOffsetY += dScrollY;
      applyDragPos(cx, cy);
    });

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - startX + scrollOffsetX) / safeZoom;
      const dy = (mv.clientY - startY + scrollOffsetY) / safeZoom;
      if (!snapshotted && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      if (snapshotted) {
        applyDragPos(mv.clientX, mv.clientY);
        autoScroller.update(mv.clientX, mv.clientY);
      }
    };
    const cleanup = () => {
      autoScroller.stop();
      highlightedSurface = setCrossPageDropHighlight(highlightedSurface, null);
      onDragEnd?.();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      const dx = (up.clientX - startX + scrollOffsetX) / safeZoom;
      const dy = (up.clientY - startY + scrollOffsetY) / safeZoom;
      const dropTarget = snapshotted
        ? findCrossPageDropTarget(
            up.clientX,
            up.clientY,
            pageId,
            safeZoom,
            grabOffsetX,
            grabOffsetY
          )
        : null;
      const finalPos =
        snapshotted && !dropTarget && onSnapPosition
          ? onSnapPosition({
              id: block.id,
              x: Math.max(8, origX + dx),
              y: Math.max(8, origY + dy),
              width: block.width,
              height: block.height,
            })
          : { x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) };
      cleanup();
      if (snapshotted) {
        if (dropTarget) {
          moveTextBlockToPage(
            pageId,
            dropTarget.pageId,
            block.id,
            dropTarget.x,
            dropTarget.y,
            false
          );
          return;
        }
        updateTextBlock(pageId, block.id, { x: finalPos.x, y: finalPos.y }, false);
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent) => {
    if (block.locked) return;
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const origW = block.width;
    const origH = block.height;
    let snapshotted = false;

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dw = (mv.clientX - startX) / zoom;
      const dh = (mv.clientY - startY) / zoom;
      if (!snapshotted && (Math.abs(dw) > 0.5 || Math.abs(dh) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateTextBlock(
        pageId,
        block.id,
        {
          width: Math.max(150, origW + dw),
          height: Math.max(54, origH + dh),
        },
        false
      );
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (cleanupPointerRef.current === cleanup) {
        cleanupPointerRef.current = null;
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      cleanup();
      if (snapshotted) {
        const dw = (up.clientX - startX) / zoom;
        const dh = (up.clientY - startY) / zoom;
        updateTextBlock(
          pageId,
          block.id,
          {
            width: Math.max(150, origW + dw),
            height: Math.max(54, origH + dh),
          },
          false
        );
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const insertSnippet = (snippet: string) => {
    if (editorRef.current) {
      editorRef.current.insertSnippet(snippet);
      return;
    }
    const next = draftRef.current + snippet;
    draftRef.current = next;
    setDraftState({ baseContent: block.content, value: next });
  };

  const keepTextareaFocus = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  return (
    <div
      ref={boxRef}
      data-text-block-id={block.id}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (isEditing) return;
        startEditing();
      }}
      style={{
        left: block.x * zoom,
        top: block.y * zoom,
        width: block.width * zoom,
        minHeight: block.height * zoom,
        ...editingBackground,
        color: textColor,
      }}
      className={`group absolute z-10 rounded-xl transition-shadow ${
        !canInteract ? 'pointer-events-none' : 'pointer-events-auto'
      } ${
        isEditing
          ? 'z-30 ring-2 ring-blue-500 shadow-lg'
          : isSelected
            ? 'ring-2 ring-blue-500/80'
            : canInteract
              ? 'hover:ring-1 hover:ring-zinc-400/60'
              : ''
      }`}
    >
      {/* Top hover/edit controls */}
      <div
        ref={toolbarRef}
        data-placement="above"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) e.preventDefault();
        }}
        className={`absolute z-30 flex items-center gap-1 rounded-lg border border-zinc-200 bg-white/95 px-1.5 py-1 text-[11px] shadow-sm backdrop-blur-sm dark:border-zinc-700 dark:bg-zinc-800/95 bottom-full mb-1.5 data-[placement=below]:top-full data-[placement=below]:bottom-auto data-[placement=below]:mt-1.5 data-[placement=below]:mb-0 ${
          isEditing ? 'w-max max-w-[440px] flex-wrap' : 'whitespace-nowrap'
        } ${alignToolbarRight ? 'right-0' : 'left-0'} ${
          isEditing || mermaidMenuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        } transition-opacity`}
      >
        <button
          type="button"
          disabled={Boolean(block.locked)}
          onMouseDown={keepTextareaFocus}
          onPointerDown={handleDragPointerDown}
          title={
            block.locked
              ? t('text.positionLocked')
              : t('text.drag')
          }
          className="cursor-grab active:cursor-grabbing p-0.5 text-zinc-500 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300"
        >
          <ArrowsOutCardinal size={13} />
        </button>

        <button
          type="button"
          data-testid="text-lock-btn"
          onMouseDown={keepTextareaFocus}
          onClick={() => updateTextBlock(pageId, block.id, { locked: !block.locked })}
          title={
            block.locked
              ? t('text.unlockBox')
              : t('text.lockBox')
          }
          className={`p-0.5 transition-colors ${
            block.locked
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
          }`}
        >
          {block.locked ? <Lock size={13} weight="fill" /> : <LockOpen size={13} />}
        </button>

        {isEditing ? (
          <>
            <button
              type="button"
              onMouseDown={keepTextareaFocus}
              onClick={() => insertSnippet('$x^2$')}
              className="rounded px-1 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-700"
              title={t('text.inlineMath')}
            >
              $...$
            </button>
            <button
              type="button"
              onMouseDown={keepTextareaFocus}
              onClick={() => insertSnippet('\n$$\n\\frac{a}{b}\n$$\n')}
              className="rounded px-1 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-700"
              title={t('text.blockMath')}
            >
              $$...$$
            </button>
            <button
              type="button"
              onMouseDown={keepTextareaFocus}
              onClick={() => insertSnippet('```ts\n\n```')}
              className="rounded px-1 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-700"
              title={t('text.codeBlock')}
            >
              ```
            </button>
            <span className="h-3 w-px bg-zinc-200 dark:bg-zinc-700" />
            {(['sans', 'mono', 'serif'] as const).map((ff) => (
              <button
                key={ff}
                type="button"
                onMouseDown={keepTextareaFocus}
                onClick={() => updateTextBlock(pageId, block.id, { fontFamily: ff })}
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  (block.fontFamily ?? 'sans') === ff
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700'
                }`}
                title={t('text.fontFamily', {
                  font: ff === 'mono' ? 'Monospace (Code)' : ff === 'serif' ? 'Serif' : 'Sans',
                })}
              >
                {ff === 'sans' ? 'Sans' : ff === 'mono' ? 'Mono' : 'Serif'}
              </button>
            ))}
            <span className="h-3 w-px bg-zinc-200 dark:bg-zinc-700" />
            <button
              type="button"
              data-testid="text-font-dec"
              title={t('text.fontSizeDecrease')}
              onMouseDown={keepTextareaFocus}
              onClick={() =>
                updateTextBlock(pageId, block.id, {
                  fontSize: Math.max(MIN_FONT_SIZE, block.fontSize - 1),
                })
              }
              className="rounded px-1 font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              A-
            </button>
            <select
              data-testid="text-font-size-select"
              aria-label={t('text.fontSize')}
              title={t('text.fontSize')}
              value={block.fontSize}
              onChange={(e) => {
                updateTextBlock(pageId, block.id, {
                  fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Number(e.target.value))),
                });
                editorRef.current?.focus();
              }}
              onBlur={(e) => {
                const related = e.relatedTarget as HTMLElement | null;
                if (related && boxRef.current?.contains(related)) return;
                commitEdit();
              }}
              className="h-5 rounded border border-zinc-200 bg-zinc-50 px-0.5 text-[10px] font-medium tabular-nums text-zinc-700 outline-none focus:border-blue-500 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200"
            >
              {fontSizeOptions.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}px
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="text-font-inc"
              title={t('text.fontSizeIncrease')}
              onMouseDown={keepTextareaFocus}
              onClick={() =>
                updateTextBlock(pageId, block.id, {
                  fontSize: Math.min(MAX_FONT_SIZE, block.fontSize + 1),
                })
              }
              className="rounded px-1 font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              A+
            </button>
            <span className="h-3 w-px bg-zinc-200 dark:bg-zinc-700" />
            {TEXT_COLOR_OPTIONS.map((color) => (
              <button
                key={color}
                type="button"
                data-testid="text-color-swatch"
                title={t('text.textColor')}
                onMouseDown={keepTextareaFocus}
                onClick={() => updateTextBlock(pageId, block.id, { color })}
                className={`h-3 w-3 rounded-full border border-white/80 shadow-xs dark:border-zinc-900 ${
                  block.color === color ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-800' : ''
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
            <span className="h-3 w-px bg-zinc-200 dark:bg-zinc-700" />
            {BG_OPTIONS.map((bg) => (
              <button
                key={bg.value}
                type="button"
                title={t(bg.labelKey)}
                onMouseDown={keepTextareaFocus}
                onClick={() => updateTextBlock(pageId, block.id, { bgColor: bg.value })}
                className={`h-3.5 w-3.5 rounded-full border border-zinc-300 dark:border-zinc-600 ${
                  block.bgColor === bg.value ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-800' : ''
                }`}
                style={{
                  backgroundColor: bg.value === 'transparent' ? '#ffffff' : bg.value,
                }}
              />
            ))}
            <button
              type="button"
              data-testid="text-expand-editor-btn"
              onMouseDown={keepTextareaFocus}
              onClick={expandToModal}
              title={t('text.expandEditor')}
              className="rounded p-0.5 text-zinc-600 hover:bg-zinc-100 hover:text-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <ArrowsOutSimple size={13} />
            </button>
            <button
              type="button"
              onMouseDown={keepTextareaFocus}
              onClick={commitEdit}
              title={t('text.done')}
              className="rounded bg-blue-600 p-0.5 text-white hover:bg-blue-700"
            >
              <Check size={12} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={startEditing}
              title={t('text.edit')}
              className="p-0.5 text-zinc-500 hover:text-blue-600 dark:text-zinc-300"
            >
              <PencilSimple size={13} />
            </button>
            <button
              type="button"
              data-testid="text-expand-editor-btn"
              onClick={expandToModal}
              title={t('text.expandEditor')}
              className="p-0.5 text-zinc-500 hover:text-blue-600 dark:text-zinc-300"
            >
              <ArrowsOutSimple size={13} />
            </button>
          </>
        )}

        {hasMermaid && (
          <div ref={mermaidMenuRef} className="relative">
            <button
              type="button"
              data-testid="text-mermaid-style-btn"
              onMouseDown={keepTextareaFocus}
              onClick={() => setMermaidMenuOpen((v) => !v)}
              title={t('mermaid.customizeTitle')}
              className={`flex items-center gap-0.5 rounded px-1 py-0.5 transition-colors ${
                mermaidMenuOpen || block.mermaidOptions
                  ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                  : 'text-zinc-500 hover:bg-zinc-100 hover:text-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-700'
              }`}
            >
              <Graph size={13} />
            </button>

            {mermaidMenuOpen && (
              <div
                data-testid="text-mermaid-style-popover"
                onPointerDown={(e) => e.stopPropagation()}
                className={`absolute top-full mt-1.5 z-50 w-64 rounded-xl border border-zinc-200 bg-white/95 p-2.5 text-[11px] text-zinc-700 shadow-xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200 space-y-2.5 ${
                  alignToolbarRight ? 'right-0' : 'left-0'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                    {t('mermaid.styleHeading')}
                  </span>
                  {block.mermaidOptions && (
                    <button
                      type="button"
                      onMouseDown={keepTextareaFocus}
                      onClick={resetMermaidOpts}
                      title={t('mermaid.resetTitle')}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    >
                      <ArrowCounterClockwise size={11} />
                      <span>{t('mermaid.reset')}</span>
                    </button>
                  )}
                </div>

                {/* Font size */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-500 dark:text-zinc-400">
                    <span>{t('mermaid.fontSize')}</span>
                    <span className="font-medium tabular-nums text-zinc-700 dark:text-zinc-200">
                      {resolvedMermaid.fontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={11}
                    max={24}
                    step={1}
                    value={resolvedMermaid.fontSize}
                    onChange={(e) => updateMermaidOpt({ fontSize: Number(e.target.value) })}
                    className="w-full accent-blue-600 h-1.5 cursor-pointer"
                  />
                </div>

                {/* Box padding */}
                <div className="space-y-1">
                  <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('mermaid.boxPadding')}
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { v: 12, labelKey: 'mermaid.compact' as const },
                        { v: 18, labelKey: 'mermaid.medium' as const },
                        { v: 26, labelKey: 'mermaid.spacious' as const },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onMouseDown={keepTextareaFocus}
                        onClick={() => updateMermaidOpt({ padding: opt.v })}
                        className={`rounded-md py-1 text-[10px] font-medium transition-colors ${
                          resolvedMermaid.padding === opt.v
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {t(opt.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scale */}
                <div className="space-y-1">
                  <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('mermaid.scale')}
                  </span>
                  <div className="grid grid-cols-4 gap-1">
                    {([0.75, 1, 1.25, 1.5] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onMouseDown={keepTextareaFocus}
                        onClick={() => updateMermaidOpt({ scale: sc })}
                        className={`rounded-md py-1 text-[10px] font-medium tabular-nums transition-colors ${
                          Math.abs(resolvedMermaid.scale - sc) < 0.01
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {Math.round(sc * 100)}%
                      </button>
                    ))}
                  </div>
                </div>

                {/* Wrapping width */}
                <div className="space-y-1">
                  <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('mermaid.wrapWidth')}
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { v: 200, label: '200px' },
                        { v: 260, label: '260px' },
                        { v: 360, label: '360px' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onMouseDown={keepTextareaFocus}
                        onClick={() => updateMermaidOpt({ wrappingWidth: opt.v })}
                        className={`rounded-md py-1 text-[10px] font-medium tabular-nums transition-colors ${
                          resolvedMermaid.wrappingWidth === opt.v
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Edge curve */}
                <div className="space-y-1">
                  <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('mermaid.edgeStyle')}
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { v: 'basis', labelKey: 'mermaid.curved' as const },
                        { v: 'linear', labelKey: 'mermaid.straight' as const },
                        { v: 'stepAfter', labelKey: 'mermaid.step' as const },
                      ] as const satisfies ReadonlyArray<{
                        v: MermaidCurveOption;
                        labelKey: 'mermaid.curved' | 'mermaid.straight' | 'mermaid.step';
                      }>
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onMouseDown={keepTextareaFocus}
                        onClick={() => updateMermaidOpt({ curve: opt.v })}
                        className={`rounded-md py-1 text-[10px] font-medium transition-colors ${
                          resolvedMermaid.curve === opt.v
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {t(opt.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Theme */}
                <div className="space-y-1">
                  <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                    {t('mermaid.diagramTheme')}
                  </span>
                  <div className="grid grid-cols-5 gap-1">
                    {(
                      [
                        { v: 'auto', label: 'Auto' },
                        { v: 'dark', label: 'Dark' },
                        { v: 'default', label: 'Light' },
                        { v: 'forest', label: 'Forest' },
                        { v: 'neutral', label: 'Mono' },
                      ] as const satisfies ReadonlyArray<{
                        v: MermaidThemeOption;
                        label: string;
                      }>
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onMouseDown={keepTextareaFocus}
                        onClick={() => updateMermaidOpt({ theme: opt.v })}
                        className={`rounded-md py-1 text-[10px] font-medium transition-colors ${
                          resolvedMermaid.theme === opt.v
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={Boolean(block.locked)}
          onMouseDown={keepTextareaFocus}
          onClick={() => {
            if (!block.locked) deleteTextBlock(pageId, block.id);
          }}
          title={t('text.delete')}
          className="p-0.5 text-zinc-400 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Trash size={13} />
        </button>
      </div>

      {/* Content */}
      {isEditing ? (
        <Suspense
          fallback={
            <div
              style={{
                fontSize: `${block.fontSize * zoom}px`,
                minHeight: `${Math.max(72, Math.round(block.height * zoom))}px`,
              }}
              className="p-2.5 text-zinc-400"
            >
              {currentDraft || t('text.placeholder')}
            </div>
          }
        >
          <LiveMarkdownEditor
            ref={editorRef}
            value={currentDraft}
            onChange={(next) => {
              draftRef.current = next;
              setDraftState({ baseContent: block.content, value: next });
            }}
            darkMode={darkMode}
            fontSizePx={block.fontSize * zoom}
            fontFamily={block.fontFamily ?? 'sans'}
            placeholder={t('text.placeholder')}
            livePreview={true}
            mermaidOptions={block.mermaidOptions}
            autoFocus={true}
            minHeightPx={Math.max(72, Math.round(block.height * zoom))}
            maxHeightPx={Math.max(260, Math.round(window.innerHeight * 0.6))}
            className="rounded-xl p-2.5"
            onCommit={commitEdit}
            onEscape={commitEdit}
            onBlur={(e) => {
              const related = e.relatedTarget as HTMLElement | null;
              if (related && boxRef.current?.contains(related)) return;
              commitEdit();
            }}
          />
        </Suspense>
      ) : (
        <div
          ref={previewRef}
          onClick={(e) => {
            const targetEl = (e.target as HTMLElement | null)?.closest?.(
              'a.inkfolio-wikilink'
            ) as HTMLElement | null;
            if (!targetEl) return;
            e.preventDefault();
            e.stopPropagation();
            const rawTarget = targetEl.getAttribute('data-wikilink') ?? '';
            const parsed = parseWikilinkInner(rawTarget);
            if (!parsed) return;
            const st = useAppStore.getState();
            const resolved = resolveWikilinkTarget(parsed, st.notebooks, st.activeNotebookId);
            if (!resolved) {
              st.showToast(t('wikilink.notFound', { target: rawTarget }));
              return;
            }
            if (resolved.notebook.id !== st.activeNotebookId) {
              st.selectNotebook(resolved.notebook.id);
            }
            st.setActivePage(resolved.page.id);
            window.setTimeout(() => {
              document
                .getElementById(`page-${resolved.page.id}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 60);
          }}
          style={{ fontSize: `${block.fontSize * zoom}px` }}
          className={`markdown-body p-2.5 cursor-text ${
            block.fontFamily === 'mono'
              ? 'font-mono text-[0.92em]'
              : block.fontFamily === 'serif'
                ? 'font-serif'
                : 'font-sans'
          }`}
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />
      )}

      {/* Resize corner handle */}
      {!block.locked && (
        <div
          onMouseDown={keepTextareaFocus}
          onPointerDown={(e) => {
            e.preventDefault();
            handleResizePointerDown(e);
          }}
          title={t('text.resize')}
          className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize opacity-0 group-hover:opacity-100 flex items-end justify-end p-0.5"
        >
          <span className="h-2 w-2 rounded-br border-r-2 border-b-2 border-blue-500" />
        </div>
      )}
    </div>
  );
}
