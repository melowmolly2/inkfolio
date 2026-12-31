import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsOutCardinal,
  ArrowsOutSimple,
  Check,
  PencilSimple,
  Trash,
} from '@phosphor-icons/react';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { hasMermaidCodeBlock, renderMermaidBlocksInContainer } from '../engine/mermaidRender';
import { adaptInkColor } from '../engine/smartColor';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { TextBlock } from '../types/note';
import {
  findCrossPageDropTarget,
  setCrossPageDropHighlight,
} from './canvas/crossPageDrop';
import {
  BG_OPTIONS,
  FONT_SIZE_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  TEXT_COLOR_OPTIONS,
} from './textBlockConstants';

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
}: Props) {
  const { t } = useT();
  const { updateTextBlock, moveTextBlockToPage, deleteTextBlock, snapshotHistory } = useAppStore();
  const [draft, setDraft] = useState<string | null>(null);
  const currentDraft = isEditing ? (draft ?? block.content) : block.content;
  const boxRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wasEditingRef = useRef(isEditing);
  const draftRef = useRef(block.content);
  const committedRef = useRef(false);

  const startEditing = () => {
    if (isEditing) return;
    draftRef.current = block.content;
    committedRef.current = false;
    setDraft(block.content);
    onRequestEdit();
  };

  useEffect(() => {
    if (isEditing) {
      if (!wasEditingRef.current) {
        draftRef.current = block.content;
      }
      committedRef.current = false;
      textareaRef.current?.focus();
    } else if (wasEditingRef.current && !committedRef.current) {
      // Save or prune draft if editing switched externally (e.g. clicking elsewhere in Text mode)
      committedRef.current = true;
      const finalDraft = draftRef.current;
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
  useEffect(() => {
    if (isEditing || !hasMermaidCodeBlock(renderedHtml)) return;
    const el = previewRef.current;
    if (!el) return;
    let cancelled = false;
    void renderMermaidBlocksInContainer(el, darkMode, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [isEditing, renderedHtml, darkMode]);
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

  useLayoutEffect(() => {
    if (!isEditing) return;
    const el = textareaRef.current;
    if (!el) return;
    const minPx = Math.max(72, Math.round(block.height * zoom));
    const maxPx = Math.max(260, Math.round(window.innerHeight * 0.6));
    el.style.height = 'auto';
    const nextHeight = Math.max(minPx, Math.min(maxPx, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxPx ? 'auto' : 'hidden';
  }, [isEditing, currentDraft, block.fontSize, block.width, block.height, zoom]);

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
    const finalDraft = draftRef.current;
    setDraft(null);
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
      const finalDraft = draftRef.current;
      if (finalDraft !== block.content) {
        updateTextBlock(pageId, block.id, { content: finalDraft }, false);
      }
      setDraft(null);
      onFinishEdit();
    }
    onRequestExpand();
  };

  const handleDragPointerDown = (e: React.PointerEvent) => {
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

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - startX) / safeZoom;
      const dy = (mv.clientY - startY) / safeZoom;
      if (!snapshotted && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      const dropTarget = findCrossPageDropTarget(
        mv.clientX,
        mv.clientY,
        pageId,
        safeZoom,
        grabOffsetX,
        grabOffsetY
      );
      highlightedSurface = setCrossPageDropHighlight(
        highlightedSurface,
        dropTarget?.element ?? null
      );
      updateTextBlock(
        pageId,
        block.id,
        { x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) },
        false
      );
    };
    const cleanup = () => {
      highlightedSurface = setCrossPageDropHighlight(highlightedSurface, null);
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
        const dropTarget = findCrossPageDropTarget(
          up.clientX,
          up.clientY,
          pageId,
          safeZoom,
          grabOffsetX,
          grabOffsetY
        );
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
        const dx = (up.clientX - startX) / safeZoom;
        const dy = (up.clientY - startY) / safeZoom;
        updateTextBlock(
          pageId,
          block.id,
          { x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) },
          false
        );
      }
    };
    cleanupPointerRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent) => {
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
    const el = textareaRef.current;
    if (!el) {
      const next = draftRef.current + snippet;
      draftRef.current = next;
      setDraft(next);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = currentDraft.slice(0, start) + snippet + currentDraft.slice(end);
    draftRef.current = next;
    setDraft(next);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    }, 0);
  };

  const wrapSelection = (before: string, after: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = currentDraft.slice(start, end);
    const next =
      currentDraft.slice(0, start) + before + selected + after + currentDraft.slice(end);
    draftRef.current = next;
    setDraft(next);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + before.length, end + before.length);
    }, 0);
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
          isEditing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        } transition-opacity`}
      >
        <button
          type="button"
          onMouseDown={keepTextareaFocus}
          onPointerDown={handleDragPointerDown}
          title={t('text.drag')}
          className="cursor-grab active:cursor-grabbing p-0.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-300"
        >
          <ArrowsOutCardinal size={13} />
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
                textareaRef.current?.focus();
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

        <button
          type="button"
          onMouseDown={keepTextareaFocus}
          onClick={() => deleteTextBlock(pageId, block.id)}
          title={t('text.delete')}
          className="p-0.5 text-zinc-400 hover:text-red-500"
        >
          <Trash size={13} />
        </button>
      </div>

      {/* Content */}
      {isEditing ? (
        <textarea
          ref={textareaRef}
          value={currentDraft}
          onChange={(e) => {
            draftRef.current = e.target.value;
            setDraft(e.target.value);
          }}
          onBlur={(e) => {
            const related = e.relatedTarget as HTMLElement | null;
            if (related && boxRef.current?.contains(related)) return;
            commitEdit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              commitEdit();
              return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              commitEdit();
              return;
            }
            if (e.key === 'Tab') {
              e.preventDefault();
              insertSnippet('  ');
              return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
              e.preventDefault();
              wrapSelection('**', '**');
              return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
              e.preventDefault();
              wrapSelection('*', '*');
            }
          }}
          style={{ fontSize: `${block.fontSize * zoom}px` }}
          placeholder={t('text.placeholder')}
          className={`block w-full min-h-[72px] resize-none rounded-xl bg-transparent p-2.5 outline-none leading-relaxed inkfolio-scroll ${
            block.fontFamily === 'mono'
              ? 'font-mono text-[0.92em]'
              : block.fontFamily === 'serif'
                ? 'font-serif'
                : 'font-sans'
          }`}
        />
      ) : (
        <div
          ref={previewRef}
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
    </div>
  );
}
