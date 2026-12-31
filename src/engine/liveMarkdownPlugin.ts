import {
  EditorState,
  Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { renderMermaidBlocksInContainer } from './mermaidRender';

export const setLivePreviewConfig = StateEffect.define<{
  enabled: boolean;
  darkMode: boolean;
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
  constructor(source: string, darkMode: boolean, clickPos: number) {
    super();
    this.source = source;
    this.darkMode = darkMode;
    this.clickPos = clickPos;
  }
  eq(other: MermaidWidget): boolean {
    return (
      other.source === this.source &&
      other.darkMode === this.darkMode &&
      other.clickPos === this.clickPos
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
    void renderMermaidBlocksInContainer(host, this.darkMode);
    return host;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

export interface LivePreviewConfig {
  enabled: boolean;
  darkMode: boolean;
}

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
}

/**
 * Pure inspection helper used for unit testing Live Preview range calculation.
 */
export function inspectLivePreviewRanges(
  text: string,
  selFrom: number,
  selTo: number
): LivePreviewTokenSummary {
  const hiddenHeadingPrefixes: LivePreviewTokenSummary['hiddenHeadingPrefixes'] = [];
  const hiddenInlineDelimiters: LivePreviewTokenSummary['hiddenInlineDelimiters'] = [];
  const mathWidgets: LivePreviewTokenSummary['mathWidgets'] = [];
  const mermaidBlocks: LivePreviewTokenSummary['mermaidBlocks'] = [];

  const normalized = text.replace(/\r\n?/g, '\n');
  const blocked: Array<[number, number]> = [];

  // 1. Fenced code blocks (including ```mermaid)
  const fenceRe = /(^|\n)(```|~~~)([^\n]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(normalized)) !== null) {
    const start = m.index + m[1].length;
    const end = m.index + m[0].length;
    blocked.push([start, end]);
    const lang = m[3].trim().toLowerCase();
    if (lang === 'mermaid' && !selectionTouches(selFrom, selTo, start, end)) {
      mermaidBlocks.push({ from: start, to: end });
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

  // 3. Per-line block syntax & inline syntax
  let offset = 0;
  for (const line of normalized.split('\n')) {
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;

    if (isBlocked(lineStart, lineEnd)) continue;

    // Heading: # .. ###### + space
    const hMatch = /^(#{1,6})(\s+)/.exec(line);
    if (hMatch) {
      const prefixEnd = lineStart + hMatch[0].length;
      if (!(selFrom >= lineStart && selTo < prefixEnd)) {
        hiddenHeadingPrefixes.push({
          from: lineStart,
          to: prefixEnd,
          level: hMatch[1].length,
        });
      }
    }

    // Inline patterns
    const inlinePatterns: Array<{ re: RegExp; delimLen: number; kind: string }> = [
      { re: /\*\*\*([^\n*]+?)\*\*\*/g, delimLen: 3, kind: 'bold-italic' },
      { re: /\*\*([^\n*]+?)\*\*/g, delimLen: 2, kind: 'bold' },
      { re: /(?<!\*)\*([^\n*]+?)\*(?!\*)/g, delimLen: 1, kind: 'italic' },
      { re: /~~([^\n~]+?)~~/g, delimLen: 2, kind: 'strike' },
      { re: /==([^\n=]+?)==/g, delimLen: 2, kind: 'highlight' },
      { re: /`([^\n`]+?)`/g, delimLen: 1, kind: 'code' },
    ];

    const lineReplaced: Array<[number, number]> = [];
    const overlapsReplaced = (a: number, b: number) =>
      lineReplaced.some(([x, y]) => a < y && b > x);

    // Inline math $...$
    const inlineMathRe = /(?<!\\)\$([^\n$]+?)(?<!\\)\$/g;
    while ((m = inlineMathRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsReplaced(from, to)) continue;
      lineReplaced.push([from, to]);
      if (!selectionTouches(selFrom, selTo, from, to)) {
        mathWidgets.push({ from, to, display: false });
      }
    }

    for (const pat of inlinePatterns) {
      pat.re.lastIndex = 0;
      while ((m = pat.re.exec(line)) !== null) {
        const from = lineStart + m.index;
        const to = from + m[0].length;
        if (overlapsReplaced(from, to)) continue;
        lineReplaced.push([from, to]);
        if (!selectionTouches(selFrom, selTo, from, to)) {
          hiddenInlineDelimiters.push({ from, to: from + pat.delimLen, kind: pat.kind });
          hiddenInlineDelimiters.push({ from: to - pat.delimLen, to, kind: pat.kind });
        }
      }
    }
  }

  return { hiddenHeadingPrefixes, hiddenInlineDelimiters, mathWidgets, mermaidBlocks };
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

  // 1. Fenced code blocks (highlight code block lines, render ```mermaid as SVG widget when cursor outside)
  const fenceRe = /(^|\n)(```|~~~)([^\n]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(text)) !== null) {
    const start = m.index + m[1].length;
    const end = m.index + m[0].length;
    blocked.push([start, end]);
    const lang = m[3].trim().toLowerCase();
    const body = m[4].trim();

    if (lang === 'mermaid' && body && !selectionTouches(selFrom, selTo, start, end)) {
      decos.push(
        Decoration.replace({
          widget: new MermaidWidget(body, cfg.darkMode, start + 3),
          block: true,
        }).range(start, end)
      );
    } else {
      const startLine = doc.lineAt(start).number;
      const endLine = doc.lineAt(end).number;
      for (let ln = startLine; ln <= endLine; ln++) {
        decos.push(Decoration.line({ class: 'cm-lp-codeblock-line' }).range(doc.line(ln).from));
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

    if (!selectionTouches(selFrom, selTo, start, end)) {
      const isMultiLine = text.slice(start, end).includes('\n');
      decos.push(
        Decoration.replace({
          widget: new MathWidget(expr, true, start + 2),
          block: isMultiLine,
        }).range(start, end)
      );
    } else {
      decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(start, start + 2));
      decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(end - 2, end));
    }
  }

  // 3. Line-by-line block & inline formatting
  for (let ln = 1; ln <= doc.lines; ln++) {
    const lineObj = doc.line(ln);
    const line = lineObj.text;
    const lineStart = lineObj.from;
    const lineEnd = lineObj.to;

    if (isBlocked(lineStart, lineEnd)) continue;

    const lineReplaced: Array<[number, number]> = [];
    const overlapsReplaced = (a: number, b: number) =>
      lineReplaced.some(([x, y]) => a < y && b > x);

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
      lineReplaced.push([lineStart, prefixEnd]);
      if (selFrom >= lineStart && selTo < prefixEnd) {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
      } else {
        decos.push(Decoration.replace({}).range(lineStart, prefixEnd));
      }
    }

    // Blockquote > text
    const qMatch = /^(\s*>\s?)/.exec(line);
    if (qMatch) {
      const prefixEnd = lineStart + qMatch[0].length;
      decos.push(Decoration.line({ class: 'cm-lp-quote' }).range(lineStart));
      lineReplaced.push([lineStart, prefixEnd]);
      if (selFrom >= lineStart && selTo < prefixEnd) {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(lineStart, prefixEnd));
      } else {
        decos.push(Decoration.replace({}).range(lineStart, prefixEnd));
      }
    }

    // Task list - [ ] / - [x]
    const taskMatch = /^(\s*)([-*+]\s+\[([ xX])\]\s+)/.exec(line);
    if (taskMatch) {
      const prefixStart = lineStart + taskMatch[1].length;
      const prefixEnd = lineStart + taskMatch[0].length;
      const checked = taskMatch[3].toLowerCase() === 'x';
      const markerPos = lineStart + taskMatch[0].indexOf('[') + 1;
      lineReplaced.push([prefixStart, prefixEnd]);
      if (checked) {
        decos.push(Decoration.line({ class: 'cm-lp-task-done' }).range(lineStart));
      }
      if (!selectionTouches(selFrom, selTo, prefixStart, prefixEnd - 1)) {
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
        lineReplaced.push([prefixStart, prefixEnd]);
        if (!selectionTouches(selFrom, selTo, prefixStart, prefixEnd - 1)) {
          decos.push(
            Decoration.replace({ widget: new BulletWidget() }).range(prefixStart, prefixEnd)
          );
        }
      }
    }

    // Inline math $...$
    const inlineMathRe = /(?<!\\)\$([^\n$]+?)(?<!\\)\$/g;
    while ((m = inlineMathRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsReplaced(from, to)) continue;
      lineReplaced.push([from, to]);
      const expr = m[1].trim();
      if (!expr) continue;
      if (!selectionTouches(selFrom, selTo, from, to)) {
        decos.push(
          Decoration.replace({
            widget: new MathWidget(expr, false, from + 1),
          }).range(from, to)
        );
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, from + 1));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(to - 1, to));
      }
    }

    // Inline code `code` (check before bold/italic so * inside code isn't formatted)
    const codeRe = /`([^\n`]+?)`/g;
    while ((m = codeRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsReplaced(from, to)) continue;
      lineReplaced.push([from, to]);
      decos.push(Decoration.mark({ class: 'cm-lp-code' }).range(from + 1, to - 1));
      if (!selectionTouches(selFrom, selTo, from, to)) {
        decos.push(Decoration.replace({}).range(from, from + 1));
        decos.push(Decoration.replace({}).range(to - 1, to));
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, from + 1));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(to - 1, to));
      }
    }

    // Links [label](url)
    const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    while ((m = linkRe.exec(line)) !== null) {
      const from = lineStart + m.index;
      const to = from + m[0].length;
      if (overlapsReplaced(from, to)) continue;
      const labelStart = from + 1;
      const labelEnd = labelStart + m[1].length;
      lineReplaced.push([from, to]);
      decos.push(Decoration.mark({ class: 'cm-lp-link' }).range(labelStart, labelEnd));
      if (!selectionTouches(selFrom, selTo, from, to)) {
        decos.push(Decoration.replace({}).range(from, labelStart));
        decos.push(Decoration.replace({}).range(labelEnd, to));
      } else {
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(from, labelStart));
        decos.push(Decoration.mark({ class: 'cm-lp-syntax' }).range(labelEnd, to));
      }
    }

    // Inline formatting pairs
    const inlineStyles: Array<{ re: RegExp; delimLen: number; cls: string }> = [
      { re: /\*\*\*([^\n*]+?)\*\*\*/g, delimLen: 3, cls: 'cm-lp-bold cm-lp-italic' },
      { re: /\*\*([^\n*]+?)\*\*/g, delimLen: 2, cls: 'cm-lp-bold' },
      { re: /(?<!\*)\*([^\n*]+?)\*(?!\*)/g, delimLen: 1, cls: 'cm-lp-italic' },
      { re: /~~([^\n~]+?)~~/g, delimLen: 2, cls: 'cm-lp-strike' },
      { re: /==([^\n=]+?)==/g, delimLen: 2, cls: 'cm-lp-highlight' },
    ];

    for (const st of inlineStyles) {
      st.re.lastIndex = 0;
      while ((m = st.re.exec(line)) !== null) {
        const from = lineStart + m.index;
        const to = from + m[0].length;
        if (overlapsReplaced(from, to)) continue;
        const innerFrom = from + st.delimLen;
        const innerTo = to - st.delimLen;
        if (innerFrom >= innerTo) continue;
        lineReplaced.push([from, to]);
        decos.push(Decoration.mark({ class: st.cls }).range(innerFrom, innerTo));
        if (!selectionTouches(selFrom, selTo, from, to)) {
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
    const configChanged = tr.effects.some((e) => e.is(setLivePreviewConfig));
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
    livePreviewDecorationsField,
  ];
}
