import {
  EditorState,
  Prec,
  Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  WidgetType,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { detectInitialLanguage, translate } from '../i18n/translations';
import type { MermaidOptions } from '../types/note';
import {
  addTableColumn,
  addTableRow,
  deleteTableColumn,
  deleteTableRow,
  parseGfmTable,
  serializeGfmTable,
  updateTableCell,
  type ParsedGfmTable,
} from './gfmTable';
import { renderMarkdownWithMath } from './markdownMath';
import { renderMermaidBlocksInContainer } from './mermaidRender';

export const setLivePreviewConfig = StateEffect.define<{
  enabled: boolean;
  darkMode: boolean;
  mermaidOptions?: MermaidOptions;
}>();

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    span.textContent = '• ';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  eq(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement('hr');
    hr.className = 'cm-lp-hr';
    return hr;
  }
  eq(): boolean {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  readonly markerPos: number;
  constructor(checked: boolean, markerPos: number) {
    super();
    this.checked = checked;
    this.markerPos = markerPos;
  }
  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.markerPos === this.markerPos;
  }
  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm-lp-checkbox';
    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextChar = this.checked ? ' ' : 'x';
      view.dispatch({
        changes: { from: this.markerPos, to: this.markerPos + 1, insert: nextChar },
      });
    });
    return input;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class MathWidget extends WidgetType {
  readonly expr: string;
  readonly displayMode: boolean;
  readonly clickPos: number;
  constructor(expr: string, displayMode: boolean, clickPos: number) {
    super();
    this.expr = expr;
    this.displayMode = displayMode;
    this.clickPos = clickPos;
  }
  eq(other: MathWidget): boolean {
    return (
      other.expr === this.expr &&
      other.displayMode === this.displayMode &&
      other.clickPos === this.clickPos
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.displayMode ? 'div' : 'span');
    el.className = this.displayMode ? 'cm-lp-math-block' : 'cm-lp-math-inline';
    const rendered = katex.renderToString(this.expr, {
      displayMode: this.displayMode,
      throwOnError: false,
      strict: false,
    });
    el.innerHTML =
      typeof DOMPurify?.sanitize === 'function'
        ? DOMPurify.sanitize(rendered, {
            USE_PROFILES: { html: true, mathMl: true, svg: true },
            ADD_TAGS: ['semantics', 'annotation'],
            ADD_ATTR: ['encoding', 'aria-hidden', 'xmlns'],
          })
        : rendered;
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.clickPos } });
      view.focus();
    });
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class MermaidWidget extends WidgetType {
  readonly source: string;
  readonly darkMode: boolean;
  readonly clickPos: number;
  readonly mermaidOptionsKey: string;
  readonly mermaidOptions?: MermaidOptions;
  constructor(
    source: string,
    darkMode: boolean,
    clickPos: number,
    mermaidOptions?: MermaidOptions
  ) {
    super();
    this.source = source;
    this.darkMode = darkMode;
    this.clickPos = clickPos;
    this.mermaidOptions = mermaidOptions;
    this.mermaidOptionsKey = mermaidOptions ? JSON.stringify(mermaidOptions) : '';
  }
  eq(other: MermaidWidget): boolean {
    return (
      other.source === this.source &&
      other.darkMode === this.darkMode &&
      other.clickPos === this.clickPos &&
      other.mermaidOptionsKey === this.mermaidOptionsKey
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement('div');
    host.className = 'cm-lp-mermaid';
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.className = 'language-mermaid';
    code.textContent = this.source;
    pre.appendChild(code);
    host.appendChild(pre);
    host.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.clickPos } });
      view.focus();
    });
    void renderMermaidBlocksInContainer(host, this.darkMode, undefined, this.mermaidOptions);
    return host;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class CodeFenceHeaderWidget extends WidgetType {
  readonly lang: string;
  readonly clickPos: number;
  constructor(lang: string, clickPos: number) {
    super();
    this.lang = lang;
    this.clickPos = clickPos;
  }
  eq(other: CodeFenceHeaderWidget): boolean {
    return other.lang === this.lang && other.clickPos === this.clickPos;
  }
  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('span');
    bar.className = 'cm-lp-codeblock-header';
    if (this.lang) {
      const badge = document.createElement('span');
      badge.className = 'cm-lp-codeblock-lang';
      badge.textContent = this.lang;
      bar.appendChild(badge);
    }
    bar.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.clickPos } });
      view.focus();
    });
    return bar;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

type CalloutTone = 'info' | 'tip' | 'warning' | 'danger' | 'purple';

function resolveCalloutTone(rawType: string): CalloutTone {
  const t = rawType.toLowerCase();
  if (t === 'tip' || t === 'hint' || t === 'success' || t === 'check' || t === 'done') return 'tip';
  if (t === 'warning' || t === 'caution' || t === 'attention') return 'warning';
  if (t === 'danger' || t === 'error' || t === 'bug' || t === 'failure' || t === 'fail') {
    return 'danger';
  }
  if (t === 'important' || t === 'example' || t === 'question' || t === 'faq' || t === 'quote') {
    return 'purple';
  }
  return 'info';
}

function formatCalloutLabel(rawType: string): string {
  if (!rawType) return 'Note';
  return rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase();
}

class CalloutBadgeWidget extends WidgetType {
  readonly label: string;
  readonly tone: CalloutTone;
  readonly clickPos: number;
  constructor(label: string, tone: CalloutTone, clickPos: number) {
    super();
    this.label = label;
    this.tone = tone;
    this.clickPos = clickPos;
  }
  eq(other: CalloutBadgeWidget): boolean {
    return (
      other.label === this.label &&
      other.tone === this.tone &&
      other.clickPos === this.clickPos
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const badge = document.createElement('span');
    badge.className = `cm-lp-callout-badge cm-lp-callout-badge-${this.tone}`;
    badge.textContent = this.label;
    badge.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.clickPos } });
      view.focus();
    });
    return badge;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class ImageLinkWidget extends WidgetType {
  readonly alt: string;
  readonly src: string;
  readonly clickPos: number;
  constructor(alt: string, src: string, clickPos: number) {
    super();
    this.alt = alt;
    this.src = src;
    this.clickPos = clickPos;
  }
  eq(other: ImageLinkWidget): boolean {
    return other.alt === this.alt && other.src === this.src && other.clickPos === this.clickPos;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-lp-image-wrap';
    const isSafeImg = /^(https?:\/\/|data:image\/)/i.test(this.src);
    if (isSafeImg) {
      const img = document.createElement('img');
      img.src = this.src;
      img.alt = this.alt;
      img.className = 'cm-lp-image';
      img.loading = 'lazy';
      wrap.appendChild(img);
    } else {
      const pill = document.createElement('span');
      pill.className = 'cm-lp-image-fallback';
      pill.textContent = this.alt || this.src;
      wrap.appendChild(pill);
    }
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.clickPos } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class LiveMathPreviewWidget extends WidgetType {
  readonly latex: string;
  readonly display: boolean;
  constructor(latex: string, display: boolean) {
    super();
    this.latex = latex;
    this.display = display;
  }
  eq(other: LiveMathPreviewWidget): boolean {
    return other.latex === this.latex && other.display === this.display;
  }
  toDOM(): HTMLElement {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className = this.display
      ? 'cm-lp-math-live-preview cm-lp-math-live-preview-block'
      : 'cm-lp-math-live-preview';
    el.setAttribute('aria-hidden', 'true');
    try {
      const rendered = katex.renderToString(this.latex, {
        displayMode: this.display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      el.innerHTML =
        typeof DOMPurify?.sanitize === 'function'
          ? DOMPurify.sanitize(rendered, {
              USE_PROFILES: { html: true, mathMl: true, svg: true },
              ADD_TAGS: ['semantics', 'annotation'],
              ADD_ATTR: ['encoding', 'aria-hidden', 'xmlns'],
            })
          : rendered;
    } catch {
      el.textContent = this.latex;
    }
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function wrapMiniCellSelection(v: EditorView, before: string, after: string): boolean {
  const sel = v.state.selection.main;
  const selected = v.state.sliceDoc(sel.from, sel.to);
  if (
    selected.length >= before.length + after.length &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  ) {
    const inner = selected.slice(before.length, selected.length - after.length);
    v.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: { anchor: sel.from, head: sel.from + inner.length },
    });
  } else {
    v.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `${before}${selected}${after}` },
      selection: {
        anchor: sel.from + before.length,
        head: sel.from + before.length + selected.length,
      },
    });
  }
  return true;
}

let pendingTableFocus: { tableFrom: number; row: number; col: number } | null = null;

class TableWidget extends WidgetType {
  readonly source: string;
  readonly tableFrom: number;
  readonly tableTo: number;
  constructor(source: string, tableFrom: number, tableTo: number) {
    super();
    this.source = source;
    this.tableFrom = tableFrom;
    this.tableTo = tableTo;
  }
  eq(other: TableWidget): boolean {
    return (
      other.source === this.source &&
      other.tableFrom === this.tableFrom &&
      other.tableTo === this.tableTo
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement('div');
    host.className = 'cm-lp-table inkfolio-md';

    const parsed = parseGfmTable(this.source);
    if (!parsed) {
      host.innerHTML = renderMarkdownWithMath(this.source);
      host.addEventListener('mousedown', (e) => {
        if (e.target instanceof Element && e.target.closest('a[href]')) return;
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.tableFrom } });
        view.focus();
      });
      return host;
    }

    let currentTable: ParsedGfmTable = parsed;
    let activeCell: { row: number; col: number } | null = null;
    let activeCellView: EditorView | null = null;
    const cellElements = new Map<string, HTMLTableCellElement>();
    const cellKey = (r: number, c: number) => `${r}:${c}`;

    const destroyActiveCellView = () => {
      if (activeCellView) {
        try {
          activeCellView.destroy();
        } catch {
          // Ignore teardown errors
        }
        activeCellView = null;
      }
    };

    (host as HTMLElement & { __destroyTable?: () => void }).__destroyTable = () => {
      destroyActiveCellView();
    };

    const commitTable = (
      nextTable: ParsedGfmTable,
      nextFocus: { row: number; col: number } | null
    ) => {
      const nextMd = serializeGfmTable(nextTable);
      if (nextMd === this.source) {
        if (nextFocus) {
          activateCell(nextFocus.row, nextFocus.col);
        } else {
          deactivateActiveCell(false);
        }
        return;
      }
      pendingTableFocus = nextFocus
        ? { tableFrom: this.tableFrom, row: nextFocus.row, col: nextFocus.col }
        : null;
      view.dispatch({
        changes: { from: this.tableFrom, to: this.tableTo, insert: nextMd },
      });
    };

    const renderCellContent = (td: HTMLTableCellElement, rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) {
        td.innerHTML = '<span class="cm-lp-table-empty">&nbsp;</span>';
      } else {
        td.innerHTML = renderMarkdownWithMath(trimmed);
      }
    };

    const getCellText = (row: number, col: number): string => {
      if (row === -1) return currentTable.headers[col] ?? '';
      return currentTable.rows[row]?.[col] ?? '';
    };

    const getActiveCellValue = (row: number, col: number): string => {
      if (activeCellView) return activeCellView.state.doc.toString();
      return getCellText(row, col);
    };

    const deactivateActiveCell = (commitValue: boolean, overrideValue?: string) => {
      if (!activeCell) return;
      const { row, col } = activeCell;
      const td = cellElements.get(cellKey(row, col));
      const value = overrideValue ?? getActiveCellValue(row, col);
      activeCell = null;
      destroyActiveCellView();
      host.classList.remove('cm-lp-table-editing');
      if (td) {
        td.classList.remove('cm-lp-table-cell-active');
        renderCellContent(td, value);
      }
      if (commitValue && value !== getCellText(row, col)) {
        const next = updateTableCell(currentTable, row, col, value);
        currentTable = next;
        commitTable(next, null);
      }
    };

    const activateCell = (
      row: number,
      col: number,
      clickCoords?: { x: number; y: number }
    ) => {
      const maxRow = currentTable.rows.length - 1;
      const maxCol = currentTable.headers.length - 1;
      const clampedRow = Math.max(-1, Math.min(maxRow, row));
      const clampedCol = Math.max(0, Math.min(maxCol, col));

      if (activeCell && (activeCell.row !== clampedRow || activeCell.col !== clampedCol)) {
        const prev = activeCell;
        const prevTd = cellElements.get(cellKey(prev.row, prev.col));
        const prevVal = getActiveCellValue(prev.row, prev.col);
        activeCell = null;
        destroyActiveCellView();
        host.classList.remove('cm-lp-table-editing');
        if (prevTd) {
          prevTd.classList.remove('cm-lp-table-cell-active');
          renderCellContent(prevTd, prevVal);
        }
        if (prevVal !== getCellText(prev.row, prev.col)) {
          const next = updateTableCell(currentTable, prev.row, prev.col, prevVal);
          currentTable = next;
          // Preserve focus on the clicked target cell across the TableWidget DOM remount
          commitTable(next, { row: clampedRow, col: clampedCol });
          return;
        }
      }

      const td = cellElements.get(cellKey(clampedRow, clampedCol));
      if (!td) return;

      activeCell = { row: clampedRow, col: clampedCol };
      host.classList.add('cm-lp-table-editing');
      td.classList.add('cm-lp-table-cell-active');

      const rawVal = getCellText(clampedRow, clampedCol)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/\\\|/g, '|');

      const inputHost = document.createElement('div');
      inputHost.className = 'cm-lp-table-input';
      (inputHost as HTMLElement & { __flushCell?: () => void }).__flushCell = () => {
        deactivateActiveCell(true);
      };

      let handledByKey = false;
      const parentCfg = view.state.field(livePreviewConfigField, false) ?? {
        enabled: true,
        darkMode: false,
      };

      const cellState = EditorState.create({
        doc: rawVal,
        extensions: [
          EditorView.lineWrapping,
          history(),
          createLiveMarkdownExtension({
            enabled: true,
            darkMode: parentCfg.darkMode,
            mermaidOptions: parentCfg.mermaidOptions,
          }),
          Prec.highest(
            keymap.of([
              {
                key: 'Escape',
                run: (cv) => {
                  handledByKey = true;
                  const val = cv.state.doc.toString();
                  const next = updateTableCell(currentTable, clampedRow, clampedCol, val);
                  currentTable = next;
                  const changed = serializeGfmTable(next) !== this.source;
                  activeCell = null;
                  destroyActiveCellView();
                  host.classList.remove('cm-lp-table-editing');
                  td.classList.remove('cm-lp-table-cell-active');
                  renderCellContent(td, val);
                  if (changed) {
                    commitTable(next, null);
                  }
                  return true;
                },
              },
              {
                key: 'Tab',
                run: (cv) => {
                  handledByKey = true;
                  const val = cv.state.doc.toString();
                  const updated = updateTableCell(currentTable, clampedRow, clampedCol, val);
                  currentTable = updated;
                  const colCount = updated.headers.length;
                  const rowCount = updated.rows.length;
                  let nextRow = clampedRow;
                  let nextCol = clampedCol + 1;
                  if (nextCol >= colCount) {
                    nextRow += 1;
                    nextCol = 0;
                  }
                  destroyActiveCellView();
                  activeCell = null;
                  if (nextRow >= rowCount) {
                    const withNewRow = addTableRow(updated);
                    currentTable = withNewRow;
                    commitTable(withNewRow, { row: rowCount, col: 0 });
                  } else {
                    commitTable(updated, { row: nextRow, col: nextCol });
                  }
                  return true;
                },
              },
              {
                key: 'Shift-Tab',
                run: (cv) => {
                  handledByKey = true;
                  const val = cv.state.doc.toString();
                  const updated = updateTableCell(currentTable, clampedRow, clampedCol, val);
                  currentTable = updated;
                  const colCount = updated.headers.length;
                  let prevRow = clampedRow;
                  let prevCol = clampedCol - 1;
                  if (prevCol < 0) {
                    prevRow -= 1;
                    prevCol = colCount - 1;
                  }
                  destroyActiveCellView();
                  activeCell = null;
                  if (prevRow < -1) {
                    commitTable(updated, null);
                  } else {
                    commitTable(updated, { row: prevRow, col: prevCol });
                  }
                  return true;
                },
              },
              {
                key: 'Enter',
                run: (cv) => {
                  handledByKey = true;
                  const val = cv.state.doc.toString();
                  const updated = updateTableCell(currentTable, clampedRow, clampedCol, val);
                  currentTable = updated;
                  const nextRow = clampedRow + 1;
                  destroyActiveCellView();
                  activeCell = null;
                  if (nextRow >= updated.rows.length) {
                    const withNewRow = addTableRow(updated);
                    currentTable = withNewRow;
                    commitTable(withNewRow, { row: updated.rows.length, col: clampedCol });
                  } else {
                    commitTable(updated, { row: nextRow, col: clampedCol });
                  }
                  return true;
                },
              },
              {
                key: 'Shift-Enter',
                run: (cv) => {
                  const sel = cv.state.selection.main;
                  cv.dispatch({
                    changes: { from: sel.from, to: sel.to, insert: '\n' },
                    selection: { anchor: sel.from + 1 },
                  });
                  return true;
                },
              },
              { key: 'Mod-b', run: (cv) => wrapMiniCellSelection(cv, '**', '**') },
              { key: 'Mod-i', run: (cv) => wrapMiniCellSelection(cv, '*', '*') },
              { key: 'Mod-e', run: (cv) => wrapMiniCellSelection(cv, '`', '`') },
              { key: 'Mod-Shift-h', run: (cv) => wrapMiniCellSelection(cv, '==', '==') },
              { key: 'Mod-m', run: (cv) => wrapMiniCellSelection(cv, '$', '$') },
            ])
          ),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.inputHandler.of((cv, from, to, text) => {
            if (from === to) return false;
            const pairs: Record<string, string> = {
              $: '$',
              '*': '*',
              '`': '`',
              '~': '~',
              '=': '=',
              '(': ')',
              '[': ']',
            };
            const closing = pairs[text];
            if (!closing) return false;
            const selected = cv.state.sliceDoc(from, to);
            cv.dispatch({
              changes: { from, to, insert: `${text}${selected}${closing}` },
              selection: { anchor: from + text.length, head: to + text.length },
            });
            return true;
          }),
          EditorView.domEventHandlers({
            mousedown: (e) => {
              e.stopPropagation();
              return false;
            },
            keydown: (e) => {
              e.stopPropagation();
              return false;
            },
            focusout: (e) => {
              if (handledByKey) return false;
              const related = e.relatedTarget as Node | null;
              if (related && (inputHost.contains(related) || host.contains(related))) {
                return false;
              }
              deactivateActiveCell(true);
              return false;
            },
          }),
        ],
      });

      td.innerHTML = '';
      td.appendChild(inputHost);

      const cellView = new EditorView({ state: cellState, parent: inputHost });
      activeCellView = cellView;

      // Place caret at clicked position (keeps untouched LaTeX rendered like Obsidian!)
      let initialPos = rawVal.trimEnd().endsWith('$') ? 0 : rawVal.length;
      if (clickCoords) {
        const hitPos = cellView.posAtCoords(clickCoords);
        if (typeof hitPos === 'number') {
          initialPos = Math.max(0, Math.min(rawVal.length, hitPos));
        }
      }
      cellView.dispatch({ selection: { anchor: initialPos } });
      cellView.focus();
    };

    // Compact Obsidian-style table toolbar (shown on hover / active edit)
    const toolbar = document.createElement('div');
    toolbar.className = 'cm-lp-table-toolbar';

    const makeBtn = (label: string, title: string, onClick: () => void, disabled = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cm-lp-table-btn';
      btn.textContent = label;
      btn.title = title;
      btn.disabled = disabled;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        // Flush any active cell edit before mutating table structure
        if (activeCell) {
          const val = getActiveCellValue(activeCell.row, activeCell.col);
          currentTable = updateTableCell(currentTable, activeCell.row, activeCell.col, val);
          destroyActiveCellView();
        }
        onClick();
      });
      return btn;
    };

    const uiLang = detectInitialLanguage();

    toolbar.appendChild(
      makeBtn(translate(uiLang, 'table.addRow'), translate(uiLang, 'table.addRowTitle'), () => {
        const insertIdx =
          activeCell && activeCell.row >= 0 ? activeCell.row + 1 : currentTable.rows.length;
        const next = addTableRow(currentTable, insertIdx);
        commitTable(next, { row: insertIdx, col: activeCell?.col ?? 0 });
      })
    );

    toolbar.appendChild(
      makeBtn(translate(uiLang, 'table.addCol'), translate(uiLang, 'table.addColTitle'), () => {
        const insertIdx = activeCell ? activeCell.col + 1 : currentTable.headers.length;
        const next = addTableColumn(
          currentTable,
          insertIdx,
          translate(uiLang, 'table.newColName', { n: insertIdx + 1 })
        );
        commitTable(next, { row: -1, col: insertIdx });
      })
    );

    toolbar.appendChild(
      makeBtn(
        translate(uiLang, 'table.delRow'),
        translate(uiLang, 'table.delRowTitle'),
        () => {
          const delIdx =
            activeCell && activeCell.row >= 0 ? activeCell.row : currentTable.rows.length - 1;
          const next = deleteTableRow(currentTable, delIdx);
          const nextRow = next.rows.length > 0 ? Math.min(delIdx, next.rows.length - 1) : -1;
          commitTable(next, { row: nextRow, col: activeCell?.col ?? 0 });
        },
        currentTable.rows.length === 0
      )
    );

    toolbar.appendChild(
      makeBtn(
        translate(uiLang, 'table.delCol'),
        translate(uiLang, 'table.delColTitle'),
        () => {
          const delIdx = activeCell ? activeCell.col : currentTable.headers.length - 1;
          const next = deleteTableColumn(currentTable, delIdx);
          const nextCol = Math.min(delIdx, next.headers.length - 1);
          commitTable(next, { row: activeCell?.row ?? -1, col: nextCol });
        },
        currentTable.headers.length <= 1
      )
    );

    toolbar.appendChild(
      makeBtn('</>', translate(uiLang, 'table.editRawTitle'), () => {
        pendingTableFocus = null;
        view.dispatch({
          effects: setRawTableRange.of({ from: this.tableFrom, to: this.tableTo }),
          selection: { anchor: this.tableFrom },
        });
        view.focus();
      })
    );

    host.appendChild(toolbar);

    // Build interactive HTML table
    const tableEl = document.createElement('table');
    tableEl.className = 'cm-lp-table-grid';

    const thead = document.createElement('thead');
    const headerTr = document.createElement('tr');
    currentTable.headers.forEach((hText, colIdx) => {
      const th = document.createElement('th');
      th.className = 'cm-lp-table-cell';
      const align = currentTable.alignments[colIdx];
      if (align && align !== 'none') th.style.textAlign = align;
      renderCellContent(th, hText);
      th.addEventListener('mousedown', (e) => {
        if (e.target instanceof Element && e.target.closest('a[href]')) return;
        if (activeCell?.row === -1 && activeCell?.col === colIdx) return;
        e.preventDefault();
        e.stopPropagation();
        activateCell(-1, colIdx, { x: e.clientX, y: e.clientY });
      });
      cellElements.set(cellKey(-1, colIdx), th);
      headerTr.appendChild(th);
    });
    thead.appendChild(headerTr);
    tableEl.appendChild(thead);

    const tbody = document.createElement('tbody');
    currentTable.rows.forEach((rowCells, rowIdx) => {
      const tr = document.createElement('tr');
      rowCells.forEach((cText, colIdx) => {
        const td = document.createElement('td');
        td.className = 'cm-lp-table-cell';
        const align = currentTable.alignments[colIdx];
        if (align && align !== 'none') td.style.textAlign = align;
        renderCellContent(td, cText);
        td.addEventListener('mousedown', (e) => {
          if (e.target instanceof Element && e.target.closest('a[href]')) return;
          if (activeCell?.row === rowIdx && activeCell?.col === colIdx) return;
          e.preventDefault();
          e.stopPropagation();
          activateCell(rowIdx, colIdx, { x: e.clientX, y: e.clientY });
        });
        cellElements.set(cellKey(rowIdx, colIdx), td);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);

    const scrollWrap = document.createElement('div');
    scrollWrap.className = 'cm-lp-table-scroll';
    scrollWrap.appendChild(tableEl);
    host.appendChild(scrollWrap);

    if (pendingTableFocus && pendingTableFocus.tableFrom === this.tableFrom) {
      const target = pendingTableFocus;
      pendingTableFocus = null;
      queueMicrotask(() => activateCell(target.row, target.col));
    }

    return host;
  }
  destroy(dom: HTMLElement): void {
    (dom as HTMLElement & { __destroyTable?: () => void }).__destroyTable?.();
  }
  ignoreEvent(event: Event): boolean {
    return event.type !== 'click';
  }
}

const GFM_TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const GFM_SINGLE_COL_SEP_RE = /^\s*\|\s*:?-{2,}:?\s*\|\s*$/;

function isGfmTableSeparatorLine(line: string): boolean {
  return GFM_TABLE_SEP_RE.test(line) || GFM_SINGLE_COL_SEP_RE.test(line);
}

function isGfmTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length > 0 && trimmed.includes('|');
}

interface DetectedTableBlock {
  start: number;
  end: number;
  raw: string;
}

function findGfmTableBlocks(
  lines: Array<{ text: string; from: number; to: number }>,
  isBlocked: (from: number, to: number) => boolean
): DetectedTableBlock[] {
  const tables: DetectedTableBlock[] = [];
  let i = 0;
  while (i + 1 < lines.length) {
    const header = lines[i];
    const sep = lines[i + 1];
    if (
      !isBlocked(header.from, header.to) &&
      !isBlocked(sep.from, sep.to) &&
      isGfmTableRowLine(header.text) &&
      isGfmTableSeparatorLine(sep.text)
    ) {
      let endIdx = i + 1;
      while (
        endIdx + 1 < lines.length &&
        !isBlocked(lines[endIdx + 1].from, lines[endIdx + 1].to) &&
        isGfmTableRowLine(lines[endIdx + 1].text)
      ) {
        endIdx++;
      }
      const start = header.from;
      const end = lines[endIdx].to;
      const raw = lines
        .slice(i, endIdx + 1)
        .map((l) => l.text)
        .join('\n');
      tables.push({ start, end, raw });
      i = endIdx + 1;
    } else {
      i++;
    }
  }
  return tables;
}

export interface LivePreviewConfig {
  enabled: boolean;
  darkMode: boolean;
  mermaidOptions?: MermaidOptions;
}

const setRawTableRange = StateEffect.define<{ from: number; to: number } | null>();

const rawTableRangeField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRawTableRange)) {
        return effect.value;
      }
    }
    if (!value) return null;
    const from = tr.changes.mapPos(value.from, -1);
    const to = tr.changes.mapPos(value.to, 1);
    const sel = tr.state.selection.main;
    if (!selectionTouches(sel.from, sel.to, from, to)) {
      return null;
    }
    return { from, to };
  },
});

const livePreviewConfigField = StateField.define<LivePreviewConfig>({
  create: () => ({ enabled: true, darkMode: false }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setLivePreviewConfig)) {
        return effect.value;
      }
    }
    return value;
  },
});

function selectionTouches(
  selFrom: number,
  selTo: number,
  rangeFrom: number,
  rangeTo: number
): boolean {
  return selFrom <= rangeTo && selTo >= rangeFrom;
}

export interface LivePreviewTokenSummary {
  hiddenHeadingPrefixes: Array<{ from: number; to: number; level: number }>;
  hiddenInlineDelimiters: Array<{ from: number; to: number; kind: string }>;
  mathWidgets: Array<{ from: number; to: number; display: boolean }>;
  mermaidBlocks: Array<{ from: number; to: number }>;
  tableBlocks: Array<{ from: number; to: number }>;
  hiddenCodeFences: Array<{ from: number; to: number; lang: string }>;
  calloutBlocks: Array<{ from: number; to: number; type: string }>;
  imageWidgets: Array<{ from: number; to: number; alt: string }>;
}

/**
 * Pure inspection helper used for unit testing Live Preview range calculation.
 */
export function inspectLivePreviewRanges(
  text: string,
  selFrom: number,
  selTo: number,
  options?: { rawTable?: boolean }
): LivePreviewTokenSummary {
  const hiddenHeadingPrefixes: LivePreviewTokenSummary['hiddenHeadingPrefixes'] = [];
  const hiddenInlineDelimiters: LivePreviewTokenSummary['hiddenInlineDelimiters'] = [];
  const mathWidgets: LivePreviewTokenSummary['mathWidgets'] = [];
  const mermaidBlocks: LivePreviewTokenSummary['mermaidBlocks'] = [];
  const tableBlocks: LivePreviewTokenSummary['tableBlocks'] = [];
  const hiddenCodeFences: LivePreviewTokenSummary['hiddenCodeFences'] = [];
  const calloutBlocks: LivePreviewTokenSummary['calloutBlocks'] = [];
  const imageWidgets: LivePreviewTokenSummary['imageWidgets'] = [];

  const normalized = text.replace(/\r\n?/g, '\n');
  const blocked: Array<[number, number]> = [];

  // 1. Fenced code blocks (including ```mermaid and empty code fences)
  const fenceRe = /(^|\n)(```|~~~)([^\n]*)\n(?:([\s\S]*?)\n)?\2[ \t]*(?=\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(normalized)) !== null) {
    const start = m.index + m[1].length;
    const end = m.index + m[0].length;
    blocked.push([start, end]);
    const lang = m[3].trim().toLowerCase();
    if (!selectionTouches(selFrom, selTo, start, end)) {
      if (lang === 'mermaid') {
        mermaidBlocks.push({ from: start, to: end });
      } else {
        hiddenCodeFences.push({ from: start, to: end, lang });
      }
    }
  }

  const isBlocked = (from: number, to: number) =>
    blocked.some(([a, b]) => from < b && to > a);

  // 2. Display math $$...$$
  const blockMathRe = /\$\$([\s\S]+?)\$\$/g;
  while ((m = blockMathRe.exec(normalized)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (isBlocked(start, end)) continue;
    blocked.push([start, end]);
    if (!selectionTouches(selFrom, selTo, start, end)) {
      mathWidgets.push({ from: start, to: end, display: true });
    }
  }

  // Build line descriptors
  const lineEntries: Array<{ text: string; from: number; to: number }> = [];
  let offset = 0;
  for (const line of normalized.split('\n')) {
    const from = offset;
    const to = from + line.length;
    lineEntries.push({ text: line, from, to });
    offset = to + 1;
  }

  // 2b. GFM tables: always render as visual table widget (Obsidian-style) unless raw source mode is toggled via </>
  for (const tbl of findGfmTableBlocks(lineEntries, isBlocked)) {
    const isEditingRaw =
      Boolean(options?.rawTable) && selectionTouches(selFrom, selTo, tbl.start, tbl.end);
    if (!isEditingRaw) {
      blocked.push([tbl.start, tbl.end]);
      tableBlocks.push({ from: tbl.start, to: tbl.end });
    }
  }

  // 2c. Obsidian callouts (> [!TYPE] ...)
  const calloutHeaderRe = /^(\s*>\s*\[!([a-zA-Z]+)\][+-]?\s*)/;
  for (let i = 0; i < lineEntries.length; i++) {
    const entry = lineEntries[i];
    if (isBlocked(entry.from, entry.to)) continue;
    const cm = calloutHeaderRe.exec(entry.text);
    if (cm) {
      let endIdx = i;
      while (
        endIdx + 1 < lineEntries.length &&
        !isBlocked(lineEntries[endIdx + 1].from, lineEntries[endIdx + 1].to) &&
        /^\s*>/.test(lineEntries[endIdx + 1].text)
      ) {
        endIdx++;
      }
      calloutBlocks.push({
        from: entry.from,
        to: lineEntries[endIdx].to,
        type: cm[2].toLowerCase(),
      });
      i = endIdx;
    }
  }

  // 3. Per-line block syntax & inline syntax
  for (const entry of lineEntries) {
    const line = entry.text;
    const lineStart = entry.from;
    const lineEnd = entry.to;

    if (isBlocked(lineStart, lineEnd)) continue;

    // Ranges whose interior cannot host emphasis delimiters (prefixes, math, inline code, link URLs)
    const protectedRanges: Array<[number, number]> = [];
    const replacedRanges: Array<[number, number]> = [];
    const overlapsAny = (ranges: Array<[number, number]>, a: number, b: number) =>
      ranges.some(([x, y]) => a < y && b > x);
    const delimiterBlocked = (a: number, b: number) =>
      overlapsAny(protectedRanges, a, b) || overlapsAny(replacedRanges, a, b);

    // Heading: # .. ###### + space
    const hMatch = /^(#{1,6})(\s+)/.exec(line);
    if (hMatch) {
      const prefixEnd = lineStart + hMatch[0].length;
      protectedRanges.push([lineStart, prefixEnd]);
      if (!(selFrom >= lineStart && selTo < prefixEnd)) {
        hiddenHeadingPrefixes.push({
          from: lineStart,
          to: prefixEnd,
          level: hMatch[1].length,
        });
      }
    }

    // Callout / blockquote prefix
    const cMatch = calloutHeaderRe.exec(line);
    if (cMatch) {
      protectedRanges.push([lineStart, lineStart + cMatch[0].length]);
    } else {
      const qMatch = /^(\s*(?:>\s?)+)/.exec(line);
      if (qMatch) {
        protectedRanges.push([lineStart, lineStart + qMatch[0].length]);
      }
    }

    // Bullet / task prefixes so leading `* ` is never treated as italic
    const listMatch = /^(\s*)([-*+]\s+(?:\[[ xX]\]\s+)?)/.exec(line);
    if (listMatch) {
      protectedRanges.push([lineStart + listMatch[1].length, lineStart + listMatch[0].length]);
    }

    // Inline code `code` or ``code with `tick` `` (parse BEFORE inline math so `$x$` stays code)
    const codeRe = /(?<!`)(`+)([^\n]+?)\1(?!`)/g;
    while ((m = codeRe.exec(line)) !== null) {
      const delimLen = m[1].length;
      if (m[2].startsWith('`') || m[2].endsWith('`')) continue;
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, from + delimLen], [to - delimLen, to]);
        hiddenInlineDelimiters.push({ from, to: from + delimLen, kind: 'code' });
        hiddenInlineDelimiters.push({ from: to - delimLen, to, kind: 'code' });
      }
    }

    // Inline math $...$
    const inlineMathRe = /(?<!\\)\$([^\n$]+?)(?<!\\)\$/g;
    while ((m = inlineMathRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, to]);
        mathWidgets.push({ from, to, display: false });
      }
    }

    // Markdown images ![alt](url)
    const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    while ((m = imgRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, to]);
        imageWidgets.push({ from, to, alt: m[1] });
      }
    }

    // Links [label](url) (excluding ![alt](url))
    const linkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;
    while ((m = linkRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      const labelStart = from + 1;
      const labelEnd = labelStart + m[1].length;
      if (delimiterBlocked(from, labelStart) || delimiterBlocked(labelEnd, to)) continue;
      protectedRanges.push([from, labelStart], [labelEnd, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, labelStart], [labelEnd, to]);
        hiddenInlineDelimiters.push({ from, to: labelStart, kind: 'link' });
        hiddenInlineDelimiters.push({ from: labelEnd, to, kind: 'link' });
      }
    }

    // Inline formatting pairs (allowed to wrap inline code, inline math, links, or nested marks)
    const inlinePatterns: Array<{ re: RegExp; delimLen: number; kind: string }> = [
      { re: /(?<!\*)\*\*\*([^\n*]+?)\*\*\*(?!\*)/g, delimLen: 3, kind: 'bold-italic' },
      { re: /(?<![A-Za-z0-9_])___([^\n_]+?)___(?![A-Za-z0-9_])/g, delimLen: 3, kind: 'bold-italic' },
      { re: /(?<!\*)\*\*((?:[^\n*]|\*(?!\*))+?)\*\*(?!\*)/g, delimLen: 2, kind: 'bold' },
      { re: /(?<![A-Za-z0-9_])__((?:[^\n_]|_(?!_))+?)__(?![A-Za-z0-9_])/g, delimLen: 2, kind: 'bold' },
      { re: /(?<!\*)\*(?!\s)([^\n*]+?)(?<!\s)\*(?!\*)/g, delimLen: 1, kind: 'italic' },
      { re: /(?<![A-Za-z0-9_])_(?!\s)([^\n_]+?)(?<!\s)_(?![A-Za-z0-9_])/g, delimLen: 1, kind: 'italic' },
      { re: /~~([^\n~]+?)~~/g, delimLen: 2, kind: 'strike' },
      { re: /==([^\n=]+?)==/g, delimLen: 2, kind: 'highlight' },
    ];

    for (const pat of inlinePatterns) {
      pat.re.lastIndex = 0;
      while ((m = pat.re.exec(line)) !== null) {
        const from = lineStart + m.index;
        const to = from + m[0].length;
        const openEnd = from + pat.delimLen;
        const closeStart = to - pat.delimLen;
        if (openEnd >= closeStart) continue;
        if (delimiterBlocked(from, openEnd) || delimiterBlocked(closeStart, to)) continue;
        protectedRanges.push([from, openEnd], [closeStart, to]);
        if (!selectionTouches(selFrom, selTo, from, to)) {
          replacedRanges.push([from, openEnd], [closeStart, to]);
          hiddenInlineDelimiters.push({ from, to: openEnd, kind: pat.kind });
          hiddenInlineDelimiters.push({ from: closeStart, to, kind: pat.kind });
        }
      }
    }
  }

  return {
    hiddenHeadingPrefixes,
    hiddenInlineDelimiters,
    mathWidgets,
    mermaidBlocks,
    tableBlocks,
    hiddenCodeFences,
    calloutBlocks,
    imageWidgets,
  };
}

function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  const cfg = state.field(livePreviewConfigField, false);
  if (!cfg?.enabled) return Decoration.none;

  const doc = state.doc;
  const text = doc.toString();
  const sel = state.selection.main;
  const selFrom = Math.min(sel.from, sel.to);
  const selTo = Math.max(sel.from, sel.to);

  const decos: Range<Decoration>[] = [];
  const blocked: Array<[number, number]> = [];

  const isBlocked = (from: number, to: number) =>
    blocked.some(([a, b]) => from < b && to > a);

  // 1. Fenced code blocks (hide ```lang fences when cursor outside; render ```mermaid as SVG widget)
  const fenceRe = /(^|\n)(```|~~~)([^\n]*)\n(?:([\s\S]*?)\n)?\2[ \t]*(?=\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(text)) !== null) {
    const start = m.index + m[1].length;
    const end = m.index + m[0].length;
    blocked.push([start, end]);
    const lang = m[3].trim();
    const langLower = lang.toLowerCase();
    const body = (m[4] ?? '').trim();
    const cursorInside = selectionTouches(selFrom, selTo, start, end);

    if (langLower === 'mermaid' && body && !cursorInside) {
      decos.push(
        Decoration.replace({
          widget: new MermaidWidget(body, cfg.darkMode, start + 3, cfg.mermaidOptions),
          block: true,
        }).range(start, end)
      );
    } else {
      const startLine = doc.lineAt(start).number;
      const endLine = doc.lineAt(end).number;
      for (let ln = startLine; ln <= endLine; ln++) {
        const curLine = doc.line(ln);
        if (!cursorInside && ln === startLine) {
          decos.push(
            Decoration.line({ class: 'cm-lp-codeblock-line cm-lp-codeblock-first' }).range(
              curLine.from
            )
          );
          decos.push(
            Decoration.replace({
              widget: new CodeFenceHeaderWidget(lang, curLine.from),
            }).range(curLine.from, curLine.to)
          );
        } else if (!cursorInside && ln === endLine) {
          decos.push(
            Decoration.line({ class: 'cm-lp-codeblock-line cm-lp-codeblock-close' }).range(
              curLine.from
            )
          );
          decos.push(Decoration.replace({}).range(curLine.from, curLine.to));
        } else {
          decos.push(Decoration.line({ class: 'cm-lp-codeblock-line' }).range(curLine.from));
          if (cursorInside && (ln === startLine || ln === endLine)) {
            decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(curLine.from, curLine.to));
          }
        }
      }
    }
  }

  // 2. Display math $$...$$
  const blockMathRe = /\$\$([\s\S]+?)\$\$/g;
  while ((m = blockMathRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (isBlocked(start, end)) continue;
    blocked.push([start, end]);
    const expr = m[1].trim();
    if (!expr) continue;

    const isMultiLine = text.slice(start, end).includes('\n');
    if (!selectionTouches(selFrom, selTo, start, end)) {
      decos.push(
        Decoration.replace({
          widget: new MathWidget(expr, true, start + 2),
          block: isMultiLine,
        }).range(start, end)
      );
    } else {
      decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(start, start + 2));
      decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(end - 2, end));
      if (expr) {
        decos.push(
          Decoration.widget({
            widget: new LiveMathPreviewWidget(expr, true),
            side: 1,
            block: isMultiLine,
          }).range(end)
        );
      }
    }
  }

  // 2b. GFM tables: always render as interactive Obsidian-style TableWidget unless </> source mode was explicitly toggled
  const docLines: Array<{ text: string; from: number; to: number }> = [];
  for (let ln = 1; ln <= doc.lines; ln++) {
    const lineObj = doc.line(ln);
    docLines.push({ text: lineObj.text, from: lineObj.from, to: lineObj.to });
  }
  const rawTableRange = state.field(rawTableRangeField, false) ?? null;
  for (const tbl of findGfmTableBlocks(docLines, isBlocked)) {
    const isEditingRaw =
      rawTableRange !== null &&
      selectionTouches(selFrom, selTo, tbl.start, tbl.end) &&
      rawTableRange.from <= tbl.end &&
      rawTableRange.to >= tbl.start;
    if (!isEditingRaw) {
      blocked.push([tbl.start, tbl.end]);
      decos.push(
        Decoration.replace({
          widget: new TableWidget(tbl.raw, tbl.start, tbl.end),
          block: true,
        }).range(tbl.start, tbl.end)
      );
    }
  }

  // 2c. Pre-scan Obsidian callout blocks (> [!TYPE] ...) so body lines inherit callout styling
  const calloutHeaderRe = /^(\s*>\s*\[!([a-zA-Z]+)\][+-]?\s*)/;
  const calloutLineMap = new Map<
    number,
    { tone: CalloutTone; isHeader: boolean; isLast: boolean; rawType: string; markerLen: number }
  >();
  for (let i = 0; i < docLines.length; i++) {
    const entry = docLines[i];
    if (isBlocked(entry.from, entry.to)) continue;
    const cm = calloutHeaderRe.exec(entry.text);
    if (cm) {
      const tone = resolveCalloutTone(cm[2]);
      let endIdx = i;
      while (
        endIdx + 1 < docLines.length &&
        !isBlocked(docLines[endIdx + 1].from, docLines[endIdx + 1].to) &&
        /^\s*>/.test(docLines[endIdx + 1].text)
      ) {
        endIdx++;
      }
      for (let k = i; k <= endIdx; k++) {
        calloutLineMap.set(k + 1, {
          tone,
          isHeader: k === i,
          isLast: k === endIdx,
          rawType: cm[2],
          markerLen: k === i ? cm[0].length : 0,
        });
      }
      i = endIdx;
    }
  }

  // 3. Line-by-line block & inline formatting
  for (let ln = 1; ln <= doc.lines; ln++) {
    const lineObj = doc.line(ln);
    const line = lineObj.text;
    const lineStart = lineObj.from;
    const lineEnd = lineObj.to;

    if (isBlocked(lineStart, lineEnd)) continue;

    // `protectedRanges`: spans whose interior must not be matched as emphasis delimiters
    // (line prefixes, inline math, inline code, link URLs, and already-matched delimiters).
    // `replacedRanges`: exact ranges covered by `Decoration.replace` (must never overlap).
    const protectedRanges: Array<[number, number]> = [];
    const replacedRanges: Array<[number, number]> = [];
    const overlapsAny = (ranges: Array<[number, number]>, a: number, b: number) =>
      ranges.some(([x, y]) => a < y && b > x);
    const delimiterBlocked = (a: number, b: number) =>
      overlapsAny(protectedRanges, a, b) || overlapsAny(replacedRanges, a, b);

    // Horizontal rule --- / *** / ___
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      if (!selectionTouches(selFrom, selTo, lineStart, lineEnd)) {
        decos.push(
          Decoration.replace({ widget: new HrWidget() }).range(lineStart, lineEnd)
        );
        continue;
      }
    }

    // Headings # .. ###### + space:
    // Apply heading typography IMMEDIATELY on the active line, and hide `# ` as soon as cursor is past the prefix!
    const hMatch = /^(#{1,6})(\s+)/.exec(line);
    if (hMatch) {
      const level = hMatch[1].length;
      const prefixEnd = lineStart + hMatch[0].length;
      decos.push(Decoration.line({ class: `cm-lp-h${level}` }).range(lineStart));
      protectedRanges.push([lineStart, prefixEnd]);
      if (selFrom >= lineStart && selTo < prefixEnd) {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
      } else {
        replacedRanges.push([lineStart, prefixEnd]);
        decos.push(Decoration.replace({}).range(lineStart, prefixEnd));
      }
    }

    // Obsidian Callout (> [!NOTE] ...) or Nested Blockquote (> / > >)
    const calloutInfo = calloutLineMap.get(ln);
    if (calloutInfo) {
      const cls = [
        'cm-lp-callout',
        `cm-lp-callout-${calloutInfo.tone}`,
        calloutInfo.isHeader ? 'cm-lp-callout-header' : '',
        calloutInfo.isLast ? 'cm-lp-callout-last' : '',
      ]
        .filter(Boolean)
        .join(' ');
      decos.push(Decoration.line({ class: cls }).range(lineStart));
      if (calloutInfo.isHeader) {
        const prefixEnd = lineStart + calloutInfo.markerLen;
        protectedRanges.push([lineStart, prefixEnd]);
        if (selectionTouches(selFrom, selTo, lineStart, Math.max(lineStart, prefixEnd - 1))) {
          decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
        } else {
          replacedRanges.push([lineStart, prefixEnd]);
          decos.push(
            Decoration.replace({
              widget: new CalloutBadgeWidget(
                formatCalloutLabel(calloutInfo.rawType),
                calloutInfo.tone,
                lineStart
              ),
            }).range(lineStart, prefixEnd)
          );
        }
      } else {
        const qMatch = /^(\s*(?:>\s?)+)/.exec(line);
        if (qMatch) {
          const prefixEnd = lineStart + qMatch[0].length;
          protectedRanges.push([lineStart, prefixEnd]);
          if (selFrom >= lineStart && selTo < prefixEnd) {
            decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
          } else {
            replacedRanges.push([lineStart, prefixEnd]);
            decos.push(Decoration.replace({}).range(lineStart, prefixEnd));
          }
        }
      }
    } else {
      const qMatch = /^(\s*(?:>\s?)+)/.exec(line);
      if (qMatch) {
        const depth = Math.min(3, (qMatch[0].match(/>/g) || []).length);
        const prefixEnd = lineStart + qMatch[0].length;
        const quoteCls = depth >= 2 ? `cm-lp-quote cm-lp-quote-d${depth}` : 'cm-lp-quote';
        decos.push(Decoration.line({ class: quoteCls }).range(lineStart));
        protectedRanges.push([lineStart, prefixEnd]);
        if (selFrom >= lineStart && selTo < prefixEnd) {
          decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
        } else {
          replacedRanges.push([lineStart, prefixEnd]);
          decos.push(Decoration.replace({}).range(lineStart, prefixEnd));
        }
      }
    }

    // Task list - [ ] / - [x]
    const taskMatch = /^(\s*)([-*+]\s+\[([ xX])\]\s+)/.exec(line);
    if (taskMatch) {
      const prefixStart = lineStart + taskMatch[1].length;
      const prefixEnd = lineStart + taskMatch[0].length;
      const checked = taskMatch[3].toLowerCase() === 'x';
      const markerPos = lineStart + taskMatch[0].indexOf('[') + 1;
      protectedRanges.push([prefixStart, prefixEnd]);
      if (checked) {
        decos.push(Decoration.line({ class: 'cm-lp-task-done' }).range(lineStart));
      }
      if (!selectionTouches(selFrom, selTo, prefixStart, prefixEnd - 1)) {
        replacedRanges.push([prefixStart, prefixEnd]);
        decos.push(
          Decoration.replace({
            widget: new CheckboxWidget(checked, markerPos),
          }).range(prefixStart, prefixEnd)
        );
      }
    } else {
      // Unordered bullet - / * / +
      const bulletMatch = /^(\s*)([-*+]\s+)/.exec(line);
      if (bulletMatch) {
        const prefixStart = lineStart + bulletMatch[1].length;
        const prefixEnd = lineStart + bulletMatch[0].length;
        protectedRanges.push([prefixStart, prefixEnd]);
        if (!selectionTouches(selFrom, selTo, prefixStart, prefixEnd - 1)) {
          replacedRanges.push([prefixStart, prefixEnd]);
          decos.push(
            Decoration.replace({ widget: new BulletWidget() }).range(prefixStart, prefixEnd)
          );
        }
      }
    }

    // Inline code `code` or ``code with `tick` `` (parse BEFORE inline math so `$x$` stays code)
    const codeRe = /(?<!`)(`+)([^\n]+?)\1(?!`)/g;
    while ((m = codeRe.exec(line)) !== null) {
      const delimLen = m[1].length;
      if (m[2].startsWith('`') || m[2].endsWith('`')) continue;
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to) || overlapsAny(replacedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      decos.push(Decoration.mark({ class: 'cm-lp-code' }).range(from + delimLen, to - delimLen));
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, from + delimLen], [to - delimLen, to]);
        decos.push(Decoration.replace({}).range(from, from + delimLen));
        decos.push(Decoration.replace({}).range(to - delimLen, to));
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, from + delimLen));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(to - delimLen, to));
      }
    }

    // Inline math $...$
    const inlineMathRe = /(?<!\\)\$([^\n$]+?)(?<!\\)\$/g;
    while ((m = inlineMathRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to) || overlapsAny(replacedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      const expr = m[1].trim();
      if (!expr) continue;
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, to]);
        decos.push(
          Decoration.replace({
            widget: new MathWidget(expr, false, from + 1),
          }).range(from, to)
        );
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, from + 1));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(to - 1, to));
        decos.push(
          Decoration.widget({
            widget: new LiveMathPreviewWidget(expr, false),
            side: 1,
          }).range(to)
        );
      }
    }

    // Obsidian Wikilinks [[Target]] or [[Target|Alias]]
    const wikiRe = /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;
    while ((m = wikiRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to) || overlapsAny(replacedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      const hasAlias = typeof m[2] === 'string';
      const visibleStart = hasAlias ? from + 2 + m[1].length + 1 : from + 2;
      const visibleEnd = to - 2;
      decos.push(Decoration.mark({ class: 'cm-lp-wikilink' }).range(visibleStart, visibleEnd));
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, visibleStart], [visibleEnd, to]);
        decos.push(Decoration.replace({}).range(from, visibleStart));
        decos.push(Decoration.replace({}).range(visibleEnd, to));
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, visibleStart));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(visibleEnd, to));
      }
    }

    // Obsidian inline #tags (not headings, not inside code/math/links)
    if (!/^\s*#/.test(line)) {
      const tagRe = /(?:^|(?<=\s))(#[a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF][a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF/-]*)/g;
      while ((m = tagRe.exec(line)) !== null) {
        const from = lineStart + m.index;
        const to = from + m[1].length;
        if (overlapsAny(protectedRanges, from, to) || overlapsAny(replacedRanges, from, to)) continue;
        protectedRanges.push([from, to]);
        decos.push(Decoration.mark({ class: 'cm-lp-tag' }).range(from, to));
      }
    }

    // Markdown images ![alt](url) — handle before links so `!` isn't left dangling
    const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
    while ((m = imgRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsAny(protectedRanges, from, to) || overlapsAny(replacedRanges, from, to)) continue;
      protectedRanges.push([from, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, to]);
        decos.push(
          Decoration.replace({
            widget: new ImageLinkWidget(m[1], m[2], from + 2),
          }).range(from, to)
        );
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, from + 2));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from + 2 + m[1].length, to));
      }
    }

    // Links [label](url) (exclude ![alt](url) via negative lookbehind; allow outer bold/italic)
    const linkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;
    while ((m = linkRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      const labelStart = from + 1;
      const labelEnd = labelStart + m[1].length;
      if (delimiterBlocked(from, labelStart) || delimiterBlocked(labelEnd, to)) continue;
      protectedRanges.push([from, labelStart], [labelEnd, to]);
      decos.push(Decoration.mark({ class: 'cm-lp-link' }).range(labelStart, labelEnd));
      if (!selectionTouches(selFrom, selTo, from, to)) {
        replacedRanges.push([from, labelStart], [labelEnd, to]);
        decos.push(Decoration.replace({}).range(from, labelStart));
        decos.push(Decoration.replace({}).range(labelEnd, to));
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, labelStart));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(labelEnd, to));
      }
    }

    // Inline formatting pairs (can wrap inline code, inline math, links, or nested emphasis)
    const inlineStyles: Array<{ re: RegExp; delimLen: number; cls: string }> = [
      { re: /(?<!\*)\*\*\*([^\n*]+?)\*\*\*(?!\*)/g, delimLen: 3, cls: 'cm-lp-bold cm-lp-italic' },
      {
        re: /(?<![A-Za-z0-9_])___([^\n_]+?)___(?![A-Za-z0-9_])/g,
        delimLen: 3,
        cls: 'cm-lp-bold cm-lp-italic',
      },
      { re: /(?<!\*)\*\*((?:[^\n*]|\*(?!\*))+?)\*\*(?!\*)/g, delimLen: 2, cls: 'cm-lp-bold' },
      {
        re: /(?<![A-Za-z0-9_])__((?:[^\n_]|_(?!_))+?)__(?![A-Za-z0-9_])/g,
        delimLen: 2,
        cls: 'cm-lp-bold',
      },
      { re: /(?<!\*)\*(?!\s)([^\n*]+?)(?<!\s)\*(?!\*)/g, delimLen: 1, cls: 'cm-lp-italic' },
      {
        re: /(?<![A-Za-z0-9_])_(?!\s)([^\n_]+?)(?<!\s)_(?![A-Za-z0-9_])/g,
        delimLen: 1,
        cls: 'cm-lp-italic',
      },
      { re: /~~([^\n~]+?)~~/g, delimLen: 2, cls: 'cm-lp-strike' },
      { re: /==([^\n=]+?)==/g, delimLen: 2, cls: 'cm-lp-highlight' },
    ];

    for (const st of inlineStyles) {
      st.re.lastIndex = 0;
      while ((m = st.re.exec(line)) !== null) {
        const from = lineStart + m.index;
        const to = from + m[0].length;
        const innerFrom = from + st.delimLen;
        const innerTo = to - st.delimLen;
        if (innerFrom >= innerTo) continue;
        if (delimiterBlocked(from, innerFrom) || delimiterBlocked(innerTo, to)) continue;
        protectedRanges.push([from, innerFrom], [innerTo, to]);
        decos.push(Decoration.mark({ class: st.cls }).range(innerFrom, innerTo));
        if (!selectionTouches(selFrom, selTo, from, to)) {
          replacedRanges.push([from, innerFrom], [innerTo, to]);
          decos.push(Decoration.replace({}).range(from, innerFrom));
          decos.push(Decoration.replace({}).range(innerTo, to));
        } else {
          decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, innerFrom));
          decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(innerTo, to));
        }
      }
    }
  }

  return Decoration.set(decos, true);
}

const livePreviewDecorationsField = StateField.define<DecorationSet>({
  create(state) {
    return buildLivePreviewDecorations(state);
  },
  update(prev, tr) {
    const configChanged = tr.effects.some(
      (e) => e.is(setLivePreviewConfig) || e.is(setRawTableRange)
    );
    if (tr.docChanged || tr.selection || configChanged) {
      return buildLivePreviewDecorations(tr.state);
    }
    return prev;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function createLiveMarkdownExtension(initial: LivePreviewConfig) {
  return [
    livePreviewConfigField.init(() => initial),
    rawTableRangeField,
    livePreviewDecorationsField,
  ];
}
