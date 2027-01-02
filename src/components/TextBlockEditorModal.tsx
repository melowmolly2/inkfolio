import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquare,
  Code,
  Columns,
  Eye,
  FloppyDisk,
  Graph,
  ListBullets,
  PencilSimple,
  Table,
  TextB,
  TextH,
  TextItalic,
  Trash,
  X,
} from '@phosphor-icons/react';
import { renderMarkdownWithMath } from '../engine/markdownMath';
import {
  MERMAID_SNIPPET,
  hasMermaidCodeBlock,
  renderMermaidBlocksInContainer,
} from '../engine/mermaidRender';
import { adaptInkColor } from '../engine/smartColor';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { TextBlock } from '../types/note';
import type { LiveMarkdownEditorHandle } from './LiveMarkdownEditor';

const LiveMarkdownEditor = lazy(() =>
  import('./LiveMarkdownEditor').then((m) => ({ default: m.LiveMarkdownEditor }))
);
import {
  BG_OPTIONS,
  FONT_SIZE_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  TEXT_COLOR_OPTIONS,
} from './textBlockConstants';

type ViewMode = 'edit' | 'split' | 'preview';

interface Props {
  pageId: string;
  block: TextBlock;
  darkMode: boolean;
  onClose: () => void;
}

const TABLE_SNIPPET =
  '\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value 1 | Value 2 | Value 3 |\n';

export function TextBlockEditorModal({ pageId, block, darkMode, onClose }: Props) {
  const { t } = useT();
  const { updateTextBlock, deleteTextBlock } = useAppStore();
  const [content, setContent] = useState(block.content);
  const [fontSize, setFontSize] = useState(block.fontSize);
  const [fontFamily, setFontFamily] = useState<'sans' | 'mono' | 'serif'>(
    block.fontFamily ?? 'sans'
  );
  const [color, setColor] = useState(block.color);
  const [bgColor, setBgColor] = useState(block.bgColor);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [livePreview, setLivePreview] = useState(true);
  const editorRef = useRef<LiveMarkdownEditorHandle>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (viewMode !== 'preview') {
      editorRef.current?.focus();
    }
  }, [viewMode]);

  const renderedHtml = useMemo(() => renderMarkdownWithMath(content), [content]);
  useEffect(() => {
    if (viewMode === 'edit' || !hasMermaidCodeBlock(renderedHtml)) return;
    const el = previewRef.current;
    if (!el) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderMermaidBlocksInContainer(el, darkMode, () => cancelled, block.mermaidOptions);
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [renderedHtml, darkMode, viewMode, block.mermaidOptions]);
  const fontSizeOptions = useMemo(() => {
    if (FONT_SIZE_PRESETS.includes(fontSize)) return FONT_SIZE_PRESETS;
    return [...FONT_SIZE_PRESETS, fontSize].sort((a, b) => a - b);
  }, [fontSize]);

  const previewTextColor = adaptInkColor(color, darkMode);
  const solidSurface = darkMode ? '#18181b' : '#ffffff';
  const previewBgStyle =
    bgColor === 'transparent'
      ? { backgroundColor: solidSurface }
      : { background: `linear-gradient(${bgColor}, ${bgColor}), ${solidSurface}` };

  const lineCount = content ? content.split('\n').length : 0;
  const charCount = content.length;

  const handleSave = (overrideContent?: string) => {
    const flushed = overrideContent ?? editorRef.current?.flush() ?? content;
    if (!flushed.trim()) {
      deleteTextBlock(pageId, block.id);
    } else {
      updateTextBlock(
        pageId,
        block.id,
        { content: flushed, fontSize, fontFamily, color, bgColor },
        true
      );
    }
    onClose();
  };

  const handleClose = () => {
    if (!content.trim() && !block.content.trim()) {
      deleteTextBlock(pageId, block.id);
    }
    onClose();
  };

  const handleSaveRef = useRef(handleSave);
  const handleCloseRef = useRef(handleClose);
  useEffect(() => {
    handleSaveRef.current = handleSave;
    handleCloseRef.current = handleClose;
  });

  useEffect(() => {
    const onWinKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key === 'Escape') {
        // Let SlashCommandMenu or active GFM table cell handle Escape first
        if (
          document.querySelector('[data-testid="slash-command-menu"]') ||
          Boolean(target?.closest('.cm-lp-table-input'))
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleCloseRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const flushed = editorRef.current?.flush();
        handleSaveRef.current(flushed);
        return;
      }
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!inField) {
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onWinKeyDown, true);
    return () => window.removeEventListener('keydown', onWinKeyDown, true);
  }, []);

  const handleDelete = () => {
    deleteTextBlock(pageId, block.id);
    onClose();
  };

  const insertSnippet = (snippet: string) => {
    if (editorRef.current) {
      editorRef.current.insertSnippet(snippet);
      return;
    }
    setContent((prev) => prev + snippet);
  };

  const wrapSelection = (before: string, after: string) => {
    editorRef.current?.wrapSelection(before, after);
  };

  const prefixLines = (prefix: string) => {
    editorRef.current?.prefixLines(prefix);
  };

  const keepFocus = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const fontClass =
    fontFamily === 'mono'
      ? 'font-mono text-[0.92em]'
      : fontFamily === 'serif'
        ? 'font-serif'
        : 'font-sans';

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          handleClose();
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          handleSave();
        }
      }}
    >
      <div
        data-testid="text-editor-modal"
        className="flex h-[min(86vh,780px)] w-[min(94vw,1120px)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">{t('text.editorTitle')}</h2>
            <div className="flex items-center rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-800">
              <button
                type="button"
                data-testid="text-editor-mode-edit"
                onClick={() => setViewMode('edit')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  viewMode === 'edit'
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-zinc-900 dark:text-blue-400'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <PencilSimple size={13} />
                <span>{t('text.modeWrite')}</span>
              </button>
              <button
                type="button"
                data-testid="text-editor-mode-split"
                onClick={() => setViewMode('split')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  viewMode === 'split'
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-zinc-900 dark:text-blue-400'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Columns size={13} />
                <span>{t('text.modeSplit')}</span>
              </button>
              <button
                type="button"
                data-testid="text-editor-mode-preview"
                onClick={() => setViewMode('preview')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-white text-blue-600 shadow-xs dark:bg-zinc-900 dark:text-blue-400'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Eye size={13} />
                <span>{t('text.modePreview')}</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t('snip.cancel')}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X size={16} />
          </button>
        </div>

        {/* Formatting & Typography Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200 bg-zinc-50 px-4 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
          <button
            type="button"
            title={t('text.bold')}
            onMouseDown={keepFocus}
            onClick={() => wrapSelection('**', '**')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <TextB size={14} weight="bold" />
          </button>
          <button
            type="button"
            title={t('text.italic')}
            onMouseDown={keepFocus}
            onClick={() => wrapSelection('*', '*')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <TextItalic size={14} />
          </button>
          <button
            type="button"
            title={t('text.heading')}
            onMouseDown={keepFocus}
            onClick={() => prefixLines('## ')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <TextH size={14} />
          </button>
          <button
            type="button"
            title={t('text.bulletList')}
            onMouseDown={keepFocus}
            onClick={() => prefixLines('- ')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <ListBullets size={14} />
          </button>
          <button
            type="button"
            title={t('text.checklist')}
            onMouseDown={keepFocus}
            onClick={() => prefixLines('- [ ] ')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <CheckSquare size={14} />
          </button>
          <button
            type="button"
            data-testid="text-editor-insert-table"
            title={t('text.insertTable')}
            onMouseDown={keepFocus}
            onClick={() => insertSnippet(TABLE_SNIPPET)}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Table size={14} />
          </button>
          <button
            type="button"
            data-testid="text-editor-insert-mermaid"
            title="Mermaid diagram"
            onMouseDown={keepFocus}
            onClick={() => insertSnippet(MERMAID_SNIPPET)}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Graph size={14} />
          </button>
          <button
            type="button"
            data-testid="text-editor-live-toggle"
            title="Live Preview (Obsidian mode)"
            onMouseDown={keepFocus}
            onClick={() => setLivePreview((v) => !v)}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              livePreview
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
                : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            {livePreview ? 'Live' : 'Raw'}
          </button>

          <span className="mx-0.5 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />

          <button
            type="button"
            title={t('text.inlineMath')}
            onMouseDown={keepFocus}
            onClick={() => insertSnippet('$x^2$')}
            className="rounded px-1.5 py-1 font-mono text-[11px] text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            $...$
          </button>
          <button
            type="button"
            title={t('text.blockMath')}
            onMouseDown={keepFocus}
            onClick={() => insertSnippet('\n$$\n\\frac{a}{b}\n$$\n')}
            className="rounded px-1.5 py-1 font-mono text-[11px] text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            $$...$$
          </button>
          <button
            type="button"
            title={t('text.codeBlock')}
            onMouseDown={keepFocus}
            onClick={() => insertSnippet('\n```ts\n\n```\n')}
            className="rounded p-1.5 text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Code size={14} />
          </button>

          <span className="mx-0.5 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />

          {(['sans', 'mono', 'serif'] as const).map((ff) => (
            <button
              key={ff}
              type="button"
              onMouseDown={keepFocus}
              onClick={() => setFontFamily(ff)}
              className={`rounded px-2 py-1 text-[11px] font-medium ${
                fontFamily === ff
                  ? 'bg-blue-600 text-white'
                  : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800'
              }`}
              title={t('text.fontFamily', {
                font: ff === 'mono' ? 'Monospace (Code)' : ff === 'serif' ? 'Serif' : 'Sans',
              })}
            >
              {ff === 'sans' ? 'Sans' : ff === 'mono' ? 'Mono' : 'Serif'}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />

          <button
            type="button"
            title={t('text.fontSizeDecrease')}
            onMouseDown={keepFocus}
            onClick={() => setFontSize((sz) => Math.max(MIN_FONT_SIZE, sz - 1))}
            className="rounded px-1.5 py-0.5 font-semibold text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            A-
          </button>
          <select
            data-testid="text-editor-font-size-select"
            aria-label={t('text.fontSize')}
            title={t('text.fontSize')}
            value={fontSize}
            onChange={(e) => {
              const val = Number(e.target.value);
              setFontSize(Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, val)));
            }}
            className="h-6 rounded border border-zinc-300 bg-white px-1 text-[11px] font-medium tabular-nums text-zinc-800 outline-none focus:border-blue-500 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
          >
            {fontSizeOptions.map((sz) => (
              <option key={sz} value={sz}>
                {sz}px
              </option>
            ))}
          </select>
          <button
            type="button"
            title={t('text.fontSizeIncrease')}
            onMouseDown={keepFocus}
            onClick={() => setFontSize((sz) => Math.min(MAX_FONT_SIZE, sz + 1))}
            className="rounded px-1.5 py-0.5 font-semibold text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            A+
          </button>

          <span className="mx-0.5 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />

          {TEXT_COLOR_OPTIONS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              title={t('text.textColor')}
              onMouseDown={keepFocus}
              onClick={() => setColor(swatch)}
              className={`h-4 w-4 rounded-full border border-white/80 shadow-xs dark:border-zinc-900 ${
                color === swatch
                  ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900'
                  : ''
              }`}
              style={{ backgroundColor: swatch }}
            />
          ))}

          <span className="mx-0.5 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />

          {BG_OPTIONS.map((bg) => (
            <button
              key={bg.value}
              type="button"
              title={t(bg.labelKey)}
              onMouseDown={keepFocus}
              onClick={() => setBgColor(bg.value)}
              className={`h-4 w-4 rounded-full border border-zinc-300 dark:border-zinc-600 ${
                bgColor === bg.value
                  ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900'
                  : ''
              }`}
              style={{
                backgroundColor: bg.value === 'transparent' ? '#ffffff' : bg.value,
              }}
            />
          ))}
        </div>

        {/* Body */}
        <div
          className={`grid min-h-0 flex-1 ${
            viewMode === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {viewMode !== 'preview' && (
            <div
              className={`flex min-h-0 flex-col ${
                viewMode === 'split' ? 'border-b border-zinc-200 md:border-r md:border-b-0 dark:border-zinc-800' : ''
              }`}
            >
              <div
                data-testid="text-editor-textarea"
                style={{
                  ...previewBgStyle,
                  color: previewTextColor,
                }}
                className="flex min-h-0 flex-1 flex-col p-4"
              >
                <Suspense fallback={<div className="flex-1" />}>
                  <LiveMarkdownEditor
                    ref={editorRef}
                    value={content}
                    onChange={setContent}
                    darkMode={darkMode}
                    fontSizePx={fontSize}
                    fontFamily={fontFamily}
                    placeholder={t('text.placeholder')}
                    livePreview={livePreview}
                    mermaidOptions={block.mermaidOptions}
                    autoFocus={true}
                    minHeightPx={260}
                    className="flex-1"
                    onCommit={handleSave}
                    onEscape={handleClose}
                  />
                </Suspense>
              </div>
            </div>
          )}

          {viewMode !== 'edit' && (
            <div className="flex min-h-0 flex-col bg-zinc-50/60 dark:bg-zinc-950/40">
              <div className="border-b border-zinc-200/80 px-4 py-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                {t('text.livePreview')}
              </div>
              <div className="inkfolio-scroll flex-1 overflow-y-auto p-4">
                <div
                  ref={previewRef}
                  data-testid="text-editor-preview"
                  style={{
                    ...previewBgStyle,
                    color: previewTextColor,
                    fontSize: `${fontSize}px`,
                  }}
                  className={`markdown-body min-h-full rounded-xl border border-zinc-200/80 p-4 shadow-xs dark:border-zinc-800 ${fontClass}`}
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
          <div className="flex items-center gap-3 text-zinc-500 dark:text-zinc-400">
            <span className="tabular-nums">
              {t('text.editorStats', { lines: lineCount, chars: charCount })}
            </span>
            <span className="hidden sm:inline text-zinc-400 dark:text-zinc-500">
              {t('text.editorShortcutHint')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDelete}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
            >
              <Trash size={14} />
              <span>{t('text.delete')}</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {t('snip.cancel')}
            </button>
            <button
              type="button"
              data-testid="text-editor-save-btn"
              onClick={() => handleSave()}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 font-medium text-white hover:bg-blue-700"
            >
              <FloppyDisk size={14} />
              <span>{t('text.saveChanges')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
