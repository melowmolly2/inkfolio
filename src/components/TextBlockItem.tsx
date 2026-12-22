import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowsOutCardinal, Check, PencilSimple, Trash } from '@phosphor-icons/react';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import { adaptInkColor } from '../engine/smartColor';
import { useT, type TranslationKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { TextBlock } from '../types/note';

interface Props {
  pageId: string;
  block: TextBlock;
  zoom: number;
  darkMode: boolean;
  isSelected: boolean;
  initialEditing?: boolean;
  interactive?: boolean;
}

const BG_OPTIONS: { labelKey: TranslationKey; value: string }[] = [
  { labelKey: 'text.bgTransparent', value: 'transparent' },
  { labelKey: 'text.bgBlue', value: 'rgba(37, 99, 235, 0.06)' },
  { labelKey: 'text.bgYellow', value: 'rgba(250, 204, 21, 0.16)' },
  { labelKey: 'text.bgGreen', value: 'rgba(34, 197, 94, 0.12)' },
];

export function TextBlockItem({
  pageId,
  block,
  zoom,
  darkMode,
  isSelected,
  initialEditing = false,
  interactive = true,
}: Props) {
  const { t } = useT();
  const { updateTextBlock, deleteTextBlock, snapshotHistory } = useAppStore();
  const [editing, setEditing] = useState(initialEditing);
  const [draft, setDraft] = useState(block.content);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const startEditing = () => {
    setDraft(block.content);
    setEditing(true);
  };

  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
    }
  }, [editing]);

  const cleanupPointerRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupPointerRef.current?.(), []);

  const renderedHtml = useMemo(() => renderMarkdownWithMath(block.content), [block.content]);
  const textColor = adaptInkColor(block.color, darkMode);
  const canInteract = editing || interactive;

  const commitEdit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      deleteTextBlock(pageId, block.id);
      return;
    }
    if (draft !== block.content) {
      updateTextBlock(pageId, block.id, { content: draft }, true);
    }
  };

  const handleDragPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    cleanupPointerRef.current?.();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = block.x;
    const origY = block.y;
    let snapshotted = false;

    const onMove = (mv: PointerEvent) => {
      if (mv.pointerId !== pointerId) return;
      const dx = (mv.clientX - startX) / zoom;
      const dy = (mv.clientY - startY) / zoom;
      if (!snapshotted && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        snapshotHistory();
        snapshotted = true;
      }
      updateTextBlock(pageId, block.id, { x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) }, false);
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
        const dx = (up.clientX - startX) / zoom;
        const dy = (up.clientY - startY) / zoom;
        updateTextBlock(pageId, block.id, { x: Math.max(8, origX + dx), y: Math.max(8, origY + dy) }, false);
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
      setDraft((d) => d + snippet);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = draft.slice(0, start) + snippet + draft.slice(end);
    setDraft(next);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    }, 0);
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        startEditing();
      }}
      style={{
        left: block.x * zoom,
        top: block.y * zoom,
        width: block.width * zoom,
        minHeight: block.height * zoom,
        backgroundColor: block.bgColor,
        color: textColor,
      }}
      className={`group absolute z-10 rounded-xl transition-shadow ${
        !canInteract ? 'pointer-events-none' : 'pointer-events-auto'
      } ${
        editing
          ? 'ring-2 ring-blue-500 shadow-lg bg-white/95 dark:bg-zinc-900/95'
          : isSelected
            ? 'ring-2 ring-blue-500/80'
            : canInteract
              ? 'hover:ring-1 hover:ring-zinc-400/60'
              : ''
      }`}
    >
      {/* Top hover/edit controls */}
      <div
        className={`absolute -top-7 left-0 flex items-center gap-1 rounded-lg border border-zinc-200 bg-white/95 px-1.5 py-0.5 text-[11px] shadow-sm backdrop-blur-sm dark:border-zinc-700 dark:bg-zinc-800/95 ${
          editing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        } transition-opacity`}
      >
        <button
          type="button"
          onPointerDown={handleDragPointerDown}
          title={t('text.drag')}
          className="cursor-grab active:cursor-grabbing p-0.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-300"
        >
          <ArrowsOutCardinal size={13} />
        </button>

        {editing ? (
          <>
            <button
              type="button"
              onClick={() => insertSnippet('$x^2$')}
              className="rounded px-1 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-700"
              title={t('text.inlineMath')}
            >
              $...$
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('\n$$\n\\frac{a}{b}\n$$\n')}
              className="rounded px-1 py-0.5 font-mono text-[10px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-700"
              title={t('text.blockMath')}
            >
              $$...$$
            </button>
            <button
              type="button"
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
            <button
              type="button"
              onClick={() =>
                updateTextBlock(pageId, block.id, {
                  fontSize: Math.max(11, block.fontSize - 1),
                })
              }
              className="rounded px-1 font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300"
            >
              A-
            </button>
            <button
              type="button"
              onClick={() =>
                updateTextBlock(pageId, block.id, {
                  fontSize: Math.min(28, block.fontSize + 1),
                })
              }
              className="rounded px-1 font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300"
            >
              A+
            </button>
            {BG_OPTIONS.map((bg) => (
              <button
                key={bg.value}
                type="button"
                title={t(bg.labelKey)}
                onClick={() => updateTextBlock(pageId, block.id, { bgColor: bg.value })}
                className="h-3.5 w-3.5 rounded-full border border-zinc-300 dark:border-zinc-600"
                style={{
                  backgroundColor: bg.value === 'transparent' ? '#ffffff' : bg.value,
                }}
              />
            ))}
            <button
              type="button"
              onClick={commitEdit}
              title={t('text.done')}
              className="rounded bg-blue-600 p-0.5 text-white hover:bg-blue-700"
            >
              <Check size={12} />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={startEditing}
            title={t('text.edit')}
            className="p-0.5 text-zinc-500 hover:text-blue-600 dark:text-zinc-300"
          >
            <PencilSimple size={13} />
          </button>
        )}

        <button
          type="button"
          onClick={() => deleteTextBlock(pageId, block.id)}
          title={t('text.delete')}
          className="p-0.5 text-zinc-400 hover:text-red-500"
        >
          <Trash size={13} />
        </button>
      </div>

      {/* Content */}
      {editing ? (
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => {
            // Delay slightly so toolbar clicks work without losing edit state prematurely
            const related = e.relatedTarget as HTMLElement | null;
            if (related && e.currentTarget.parentElement?.contains(related)) return;
            commitEdit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') commitEdit();
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') commitEdit();
          }}
          style={{ fontSize: `${block.fontSize * zoom}px` }}
          placeholder={t('text.placeholder')}
          className={`w-full h-full min-h-[70px] resize-none rounded-xl bg-transparent p-2.5 outline-none leading-relaxed ${
            block.fontFamily === 'mono'
              ? 'font-mono text-[0.92em]'
              : block.fontFamily === 'serif'
                ? 'font-serif'
                : 'font-sans'
          }`}
        />
      ) : (
        <div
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
        onPointerDown={handleResizePointerDown}
        title={t('text.resize')}
        className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize opacity-0 group-hover:opacity-100 flex items-end justify-end p-0.5"
      >
        <span className="h-2 w-2 rounded-br border-r-2 border-b-2 border-blue-500" />
      </div>
    </div>
  );
}
