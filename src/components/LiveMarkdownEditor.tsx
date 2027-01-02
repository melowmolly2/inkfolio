import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownKeymap } from '@codemirror/lang-markdown';
import { Annotation, EditorState, Prec, Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import {
  createLiveMarkdownExtension,
  setLivePreviewConfig,
} from '../engine/liveMarkdownPlugin';
import {
  detectSlashTrigger,
  filterSlashCommands,
  type SlashCommandItem,
  type SlashTriggerMatch,
} from '../engine/slashCommands';
import {
  buildWikilinkSuggestions,
  detectWikilinkTrigger,
  type WikilinkSuggestion,
  type WikilinkTriggerMatch,
} from '../engine/wikilinks';
import {
  computeVirtualKeyboardInset,
  scrollElementAboveVirtualKeyboard,
} from '../engine/touchUx';
import { useT } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { MermaidOptions } from '../types/note';

const externalSyncAnnotation = Annotation.define<boolean>();

export interface LiveMarkdownEditorHandle {
  focus: () => void;
  insertSnippet: (snippet: string) => void;
  wrapSelection: (before: string, after: string) => void;
  prefixLines: (prefix: string) => void;
  flush: () => string;
  getRootElement: () => HTMLDivElement | null;
}

interface Props {
  value: string;
  onChange: (next: string) => void;
  darkMode: boolean;
  fontSizePx: number;
  fontFamily?: 'sans' | 'mono' | 'serif';
  placeholder?: string;
  livePreview?: boolean;
  mermaidOptions?: MermaidOptions;
  minHeightPx?: number;
  maxHeightPx?: number;
  autoFocus?: boolean;
  className?: string;
  onCommit?: () => void;
  onEscape?: () => void;
  onBlur?: (e: FocusEvent) => void;
}

function wrapEditorSelection(view: EditorView, before: string, after: string): boolean {
  const sel = view.state.selection.main;
  const selected = view.state.sliceDoc(sel.from, sel.to);
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: `${before}${selected}${after}` },
    selection: {
      anchor: sel.from + before.length,
      head: sel.to + before.length,
    },
  });
  view.focus();
  return true;
}

interface SlashMenuState {
  match: SlashTriggerMatch;
  items: SlashCommandItem[];
  selectedIndex: number;
  top: number;
  left: number;
}

interface WikilinkMenuState {
  match: WikilinkTriggerMatch;
  items: WikilinkSuggestion[];
  selectedIndex: number;
  top: number;
  left: number;
}

export const LiveMarkdownEditor = forwardRef<LiveMarkdownEditorHandle, Props>(
  function LiveMarkdownEditor(
    {
      value,
      onChange,
      darkMode,
      fontSizePx,
      fontFamily = 'sans',
      placeholder = '',
      livePreview = true,
      mermaidOptions,
      minHeightPx = 72,
      maxHeightPx,
      autoFocus = false,
      className = '',
      onCommit,
      onEscape,
      onBlur,
    },
    ref
  ) {
    const { t } = useT();
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onCommitRef = useRef(onCommit);
    const onEscapeRef = useRef(onEscape);
    const onBlurRef = useRef(onBlur);

    const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
    const slashMenuRef = useRef<SlashMenuState | null>(null);
    const [wikilinkMenu, setWikilinkMenu] = useState<WikilinkMenuState | null>(null);
    const wikilinkMenuRef = useRef<WikilinkMenuState | null>(null);

    useEffect(() => {
      onChangeRef.current = onChange;
      onCommitRef.current = onCommit;
      onEscapeRef.current = onEscape;
      onBlurRef.current = onBlur;
      slashMenuRef.current = slashMenu;
      wikilinkMenuRef.current = wikilinkMenu;
    });

    const applySlashCommand = useCallback((item: SlashCommandItem) => {
      const view = viewRef.current;
      const menu = slashMenuRef.current;
      if (!view || !menu) return;
      const built = item.build();
      view.dispatch({
        changes: { from: menu.match.from, to: menu.match.to, insert: built.text },
        selection: { anchor: menu.match.from + built.cursorOffset },
      });
      setSlashMenu(null);
      view.focus();
    }, []);

    const applyWikilinkSuggestion = useCallback((item: WikilinkSuggestion) => {
      const view = viewRef.current;
      const menu = wikilinkMenuRef.current;
      if (!view || !menu) return;
      // Consume auto-closed `]]` right after cursor if present
      const afterTwo = view.state.sliceDoc(menu.match.to, menu.match.to + 2);
      const replaceTo = afterTwo === ']]' ? menu.match.to + 2 : menu.match.to;
      view.dispatch({
        changes: { from: menu.match.from, to: replaceTo, insert: item.insertText },
        selection: { anchor: menu.match.from + item.insertText.length },
      });
      setWikilinkMenu(null);
      view.focus();
    }, []);

    const applySlashCommandRef = useRef(applySlashCommand);
    const applyWikilinkSuggestionRef = useRef(applyWikilinkSuggestion);
    useEffect(() => {
      applySlashCommandRef.current = applySlashCommand;
      applyWikilinkSuggestionRef.current = applyWikilinkSuggestion;
    });

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          viewRef.current?.focus();
        },
        insertSnippet: (snippet: string) => {
          const view = viewRef.current;
          if (!view) return;
          const sel = view.state.selection.main;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: snippet },
            selection: { anchor: sel.from + snippet.length },
          });
          view.focus();
        },
        wrapSelection: (before: string, after: string) => {
          const view = viewRef.current;
          if (!view) return;
          wrapEditorSelection(view, before, after);
        },
        prefixLines: (prefix: string) => {
          const view = viewRef.current;
          if (!view) return;
          const sel = view.state.selection.main;
          const startLine = view.state.doc.lineAt(sel.from);
          const endLine = view.state.doc.lineAt(sel.to);
          const changes: Array<{ from: number; to: number; insert: string }> = [];
          for (let ln = startLine.number; ln <= endLine.number; ln++) {
            const lineObj = view.state.doc.line(ln);
            changes.push({ from: lineObj.from, to: lineObj.from, insert: prefix });
          }
          view.dispatch({ changes });
          view.focus();
        },
        flush: () => {
          const view = viewRef.current;
          if (!view) return '';
          const cellInput = view.dom.querySelector('.cm-lp-table-input') as
            | (HTMLElement & { __flushCell?: () => void })
            | null;
          if (cellInput?.__flushCell) {
            cellInput.__flushCell();
          } else {
            const active = document.activeElement;
            if (
              active instanceof HTMLTextAreaElement &&
              active.classList.contains('cm-lp-table-input') &&
              view.dom.contains(active)
            ) {
              active.blur();
            }
          }
          return view.state.doc.toString();
        },
        getRootElement: () => hostRef.current,
      }),
      []
    );

    // Mount CodeMirror 6 once per editor instance
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const updateMenus = (view: EditorView) => {
        const sel = view.state.selection.main;
        if (!sel.empty) {
          setSlashMenu(null);
          setWikilinkMenu(null);
          return;
        }
        const line = view.state.doc.lineAt(sel.head);

        // Check [[Wikilink]] trigger first
        const wikiMatch = detectWikilinkTrigger(line.text, line.from, sel.head);
        if (wikiMatch) {
          const st = useAppStore.getState();
          const pageWord = st.language === 'vi' ? 'Trang' : 'Page';
          const items = buildWikilinkSuggestions(
            wikiMatch,
            st.notebooks,
            st.activeNotebookId,
            pageWord
          );
          if (items.length > 0) {
            const coords = view.coordsAtPos(sel.head);
            const hostRect = host.getBoundingClientRect();
            const top = coords ? coords.bottom - hostRect.top + 4 : 28;
            const left = coords ? Math.max(0, Math.min(coords.left - hostRect.left, 180)) : 0;
            setSlashMenu(null);
            setWikilinkMenu((prev) => ({
              match: wikiMatch,
              items,
              selectedIndex: prev ? Math.min(prev.selectedIndex, items.length - 1) : 0,
              top,
              left,
            }));
            return;
          }
        }
        setWikilinkMenu(null);

        const match = detectSlashTrigger(line.text, line.from, sel.head);
        if (!match) {
          setSlashMenu(null);
          return;
        }
        const items = filterSlashCommands(match.query);
        if (items.length === 0) {
          setSlashMenu(null);
          return;
        }
        const coords = view.coordsAtPos(sel.head);
        const hostRect = host.getBoundingClientRect();
        const top = coords ? coords.bottom - hostRect.top + 4 : 28;
        const left = coords ? Math.max(0, Math.min(coords.left - hostRect.left, 180)) : 0;
        setSlashMenu((prev) => ({
          match,
          items,
          selectedIndex: prev ? Math.min(prev.selectedIndex, items.length - 1) : 0,
          top,
          left,
        }));
      };

      const state = EditorState.create({
        doc: value,
        extensions: [
          history(),
          markdown(),
          EditorView.lineWrapping,
          cmPlaceholder(placeholder),
          createLiveMarkdownExtension({ enabled: livePreview, darkMode, mermaidOptions }),
          Prec.high(
            keymap.of([
              {
                key: 'ArrowDown',
                run: () => {
                  const wMenu = wikilinkMenuRef.current;
                  if (wMenu && wMenu.items.length > 0) {
                    setWikilinkMenu((prev) =>
                      prev
                        ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % prev.items.length }
                        : null
                    );
                    return true;
                  }
                  const menu = slashMenuRef.current;
                  if (!menu || menu.items.length === 0) return false;
                  setSlashMenu((prev) =>
                    prev
                      ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % prev.items.length }
                      : null
                  );
                  return true;
                },
              },
              {
                key: 'ArrowUp',
                run: () => {
                  const wMenu = wikilinkMenuRef.current;
                  if (wMenu && wMenu.items.length > 0) {
                    setWikilinkMenu((prev) =>
                      prev
                        ? {
                            ...prev,
                            selectedIndex:
                              (prev.selectedIndex - 1 + prev.items.length) % prev.items.length,
                          }
                        : null
                    );
                    return true;
                  }
                  const menu = slashMenuRef.current;
                  if (!menu || menu.items.length === 0) return false;
                  setSlashMenu((prev) =>
                    prev
                      ? {
                          ...prev,
                          selectedIndex:
                            (prev.selectedIndex - 1 + prev.items.length) % prev.items.length,
                        }
                      : null
                  );
                  return true;
                },
              },
              {
                key: 'Enter',
                run: () => {
                  const wMenu = wikilinkMenuRef.current;
                  if (wMenu && wMenu.items.length > 0) {
                    applyWikilinkSuggestionRef.current(wMenu.items[wMenu.selectedIndex]);
                    return true;
                  }
                  const menu = slashMenuRef.current;
                  if (!menu || menu.items.length === 0) return false;
                  applySlashCommandRef.current(menu.items[menu.selectedIndex]);
                  return true;
                },
              },
              {
                key: 'Tab',
                run: () => {
                  const wMenu = wikilinkMenuRef.current;
                  if (wMenu && wMenu.items.length > 0) {
                    applyWikilinkSuggestionRef.current(wMenu.items[wMenu.selectedIndex]);
                    return true;
                  }
                  const menu = slashMenuRef.current;
                  if (!menu || menu.items.length === 0) return false;
                  applySlashCommandRef.current(menu.items[menu.selectedIndex]);
                  return true;
                },
              },
              {
                key: 'Escape',
                run: () => {
                  if (wikilinkMenuRef.current) {
                    setWikilinkMenu(null);
                    return true;
                  }
                  if (slashMenuRef.current) {
                    setSlashMenu(null);
                    return true;
                  }
                  if (onEscapeRef.current) {
                    onEscapeRef.current();
                    return true;
                  }
                  return false;
                },
              },
            ])
          ),
          keymap.of([
            {
              key: 'Mod-b',
              run: (v) => wrapEditorSelection(v, '**', '**'),
            },
            {
              key: 'Mod-i',
              run: (v) => wrapEditorSelection(v, '*', '*'),
            },
            {
              key: 'Mod-e',
              run: (v) => wrapEditorSelection(v, '`', '`'),
            },
            {
              key: 'Mod-Shift-h',
              run: (v) => wrapEditorSelection(v, '==', '=='),
            },
            {
              key: 'Mod-Shift-s',
              run: (v) => wrapEditorSelection(v, '~~', '~~'),
            },
            {
              key: 'Mod-m',
              run: (v) => wrapEditorSelection(v, '$', '$'),
            },
            {
              key: 'Mod-k',
              run: (v) => {
                const sel = v.state.selection.main;
                const selected = v.state.sliceDoc(sel.from, sel.to);
                const label = selected || 'link';
                const insert = `[${label}](https://)`;
                const urlStart = sel.from + label.length + 3;
                v.dispatch({
                  changes: { from: sel.from, to: sel.to, insert },
                  selection: { anchor: urlStart, head: urlStart + 'https://'.length },
                });
                v.focus();
                return true;
              },
            },
            {
              key: 'Mod-Enter',
              run: () => {
                if (onCommitRef.current) {
                  onCommitRef.current();
                  return true;
                }
                return false;
              },
            },
            ...markdownKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const isExternal = update.transactions.every((tr) =>
                tr.annotation(externalSyncAnnotation)
              );
              if (!isExternal) {
                onChangeRef.current(update.state.doc.toString());
              }
            }
            if (update.docChanged || update.selectionSet) {
              updateMenus(update.view);
              const vv = typeof window !== 'undefined' ? window.visualViewport : null;
              if (
                vv &&
                update.view.hasFocus &&
                computeVirtualKeyboardInset(window.innerHeight, vv.height, vv.offsetTop) > 0
              ) {
                const coords = update.view.coordsAtPos(update.state.selection.main.head);
                scrollElementAboveVirtualKeyboard(host, coords);
              }
            }
          }),
          EditorView.inputHandler.of((v, from, to, text) => {
            if (from === to) return false;
            const pairMap: Record<string, string> = {
              $: '$',
              '*': '*',
              '`': '`',
              '~': '~',
              '=': '=',
              '(': ')',
              '[': ']',
            };
            const closing = pairMap[text];
            if (!closing) return false;
            const selected = v.state.sliceDoc(from, to);
            v.dispatch({
              changes: { from, to, insert: `${text}${selected}${closing}` },
              selection: { anchor: from + text.length, head: to + text.length },
            });
            return true;
          }),
          EditorView.domEventHandlers({
            focus: () => {
              // Ensure editor caret scrolls above mobile/tablet virtual keyboard after keyboard opens
              window.setTimeout(() => {
                const v = viewRef.current;
                if (!v || !v.hasFocus) return;
                const coords = v.coordsAtPos(v.state.selection.main.head);
                scrollElementAboveVirtualKeyboard(host, coords);
              }, 240);
              return false;
            },
            blur: (e) => {
              // Defer closing menus slightly so clicks on menu items register first
              window.setTimeout(() => {
                setSlashMenu(null);
                setWikilinkMenu(null);
              }, 120);
              onBlurRef.current?.(e);
              return false;
            },
          }),
        ],
      });

      const view = new EditorView({ state, parent: host });
      viewRef.current = view;
      if (autoFocus) {
        view.focus();
        const len = view.state.doc.length;
        view.dispatch({ selection: { anchor: len } });
      }

      const onVisualViewportResize = () => {
        if (!view.hasFocus) return;
        const coords = view.coordsAtPos(view.state.selection.main.head);
        scrollElementAboveVirtualKeyboard(host, coords);
      };
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      vv?.addEventListener('resize', onVisualViewportResize);

      return () => {
        vv?.removeEventListener('resize', onVisualViewportResize);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync external value updates without jumping cursor to 0, polluting undo history, or echoing onChange
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const cur = view.state.doc.toString();
      if (cur !== value) {
        const prevSel = view.state.selection.main;
        const maxPos = value.length;
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: value },
          selection: {
            anchor: Math.min(prevSel.anchor, maxPos),
            head: Math.min(prevSel.head, maxPos),
          },
          annotations: [
            Transaction.addToHistory.of(false),
            externalSyncAnnotation.of(true),
          ],
        });
      }
    }, [value]);

    // Sync Live Preview toggle, darkMode & mermaidOptions dynamically
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setLivePreviewConfig.of({ enabled: livePreview, darkMode, mermaidOptions }),
      });
    }, [livePreview, darkMode, mermaidOptions]);

    const fontClass =
      fontFamily === 'mono'
        ? 'font-mono text-[0.92em]'
        : fontFamily === 'serif'
          ? 'font-serif'
          : 'font-sans';

    const isFlexFill = className.includes('flex-1');

    return (
      <div className={`relative flex w-full flex-col ${isFlexFill ? 'flex-1 min-h-0' : ''}`}>
        <div
          ref={hostRef}
          data-testid="live-markdown-editor"
          style={{
            fontSize: `${fontSizePx}px`,
            minHeight: `${minHeightPx}px`,
            maxHeight: maxHeightPx ? `${maxHeightPx}px` : undefined,
          }}
          className={`inkfolio-live-md inkfolio-scroll w-full overflow-y-auto ${isFlexFill ? 'min-h-0' : ''} ${fontClass} ${className}`}
        />
        {wikilinkMenu && wikilinkMenu.items.length > 0 && (
          <div
            data-testid="wikilink-menu"
            role="listbox"
            style={{ top: `${wikilinkMenu.top}px`, left: `${wikilinkMenu.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
            className="absolute z-50 w-64 max-h-56 overflow-y-auto rounded-xl border border-indigo-200 bg-white p-1 shadow-xl dark:border-indigo-800 dark:bg-zinc-900 inkfolio-scroll"
          >
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-indigo-500 dark:text-indigo-400">
              {wikilinkMenu.match.hasHash
                ? t('wikilink.suggestPages')
                : t('wikilink.suggestNotebooks')}
            </div>
            {wikilinkMenu.items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === wikilinkMenu.selectedIndex}
                onMouseEnter={() =>
                  setWikilinkMenu((prev) => (prev ? { ...prev, selectedIndex: idx } : null))
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyWikilinkSuggestion(item);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                  idx === wikilinkMenu.selectedIndex
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="truncate font-medium">{item.label}</span>
                {item.sublabel && (
                  <span className="shrink-0 text-[10px] opacity-65">{item.sublabel}</span>
                )}
              </button>
            ))}
          </div>
        )}
        {slashMenu && slashMenu.items.length > 0 && (
          <div
            data-testid="slash-command-menu"
            role="listbox"
            style={{ top: `${slashMenu.top}px`, left: `${slashMenu.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
            className="absolute z-50 w-60 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900 inkfolio-scroll"
          >
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              {t('slash.heading')}
            </div>
            {slashMenu.items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === slashMenu.selectedIndex}
                onMouseEnter={() =>
                  setSlashMenu((prev) => (prev ? { ...prev, selectedIndex: idx } : null))
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySlashCommand(item);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                  idx === slashMenu.selectedIndex
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="truncate font-medium">
                  /{item.trigger}{' '}
                  <span className="font-normal opacity-80">
                    · {t(`slash.${item.id}` as Parameters<typeof t>[0])}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
);
