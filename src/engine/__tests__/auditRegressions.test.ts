import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrashModal } from '../../components/TrashModal';
import { useAppStore } from '../../store/useAppStore';
import {
  parseGfmTable,
  serializeGfmTable,
} from '../gfmTable';
import { inspectLivePreviewRanges } from '../liveMarkdownPlugin';
import { renderMarkdownWithMath } from '../markdownMath';
import { extractNotebookHeadings } from '../markdownToc';
import {
  isAllowedExternalUrl,
  normalizeAllowedExternalUrl,
} from '../../utils/openExternalUrl';
import { computeNotebookContentHash } from '../../storage/localSync';
import {
  computeNotebookMetadataHash,
  computeNotebookPageHashes,
  mergeNotebookPagesThreeWay,
} from '../../storage/pageDelta';
import type { Notebook } from '../../types/note';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

import { invoke } from '@tauri-apps/api/core';
import {
  _resetSecureSecretsForTests,
  getCachedSecret,
  hydrateSecureSecrets,
  persistSecret,
} from '../../storage/secureSecrets';

function makeNotebook(overrides: Partial<Notebook> = {}): Notebook {
  return {
    id: 'nb-audit-1',
    title: 'Audit Notebook',
    folderId: null,
    tags: [],
    coverColor: '#2563eb',
    defaultTemplate: 'blank',
    defaultPageSize: 'a4',
    starred: false,
    createdAt: 1000,
    updatedAt: 2000,
    pages: [
      {
        id: 'p-1',
        width: 794,
        height: 1123,
        template: 'blank',
        lineSpacing: 28,
        strokes: [],
        textBlocks: [],
        imageBlocks: [],
      },
    ],
    ...overrides,
  };
}

describe('Audit Regression Suite', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    _resetSecureSecretsForTests();
    useAppStore.setState({ trashModalOpen: false, notebooks: [] });
  });

  it('TrashModal renders trashed notebooks without infinite selector loop (#185)', () => {
    const trashedNb = makeNotebook({
      id: 'nb-trashed-1',
      title: 'Deleted Calculus Notes',
      trashedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
    });
    const activeNb = makeNotebook({ id: 'nb-active-1', title: 'Active Notes' });
    const initState = useAppStore.getInitialState();
    const prevOpen = initState.trashModalOpen;
    const prevNotebooks = initState.notebooks;
    initState.trashModalOpen = true;
    initState.notebooks = [activeNb, trashedNb];
    useAppStore.setState({
      trashModalOpen: true,
      notebooks: [activeNb, trashedNb],
    });
    try {
      const html = renderToStaticMarkup(createElement(TrashModal));
      expect(html).toContain('Deleted Calculus Notes');
      expect(html).not.toContain('Active Notes');
      expect(html).toContain('role="dialog"');
    } finally {
      initState.trashModalOpen = prevOpen;
      initState.notebooks = prevNotebooks;
    }
  });

  it('GFM table escapes unescaped pipes outside inline code and preserves column count on round-trip', () => {
    const md = serializeGfmTable({
      headers: ['Col 1', 'Col 2'],
      alignments: ['none', 'none'],
      rows: [
        ['a | b', '`c | d` and e | f'],
        ['already \\| escaped', 'normal'],
      ],
    });
    expect(md).toContain('a \\| b');
    expect(md).toContain('`c | d` and e \\| f');
    expect(md).toContain('already \\| escaped');

    const parsed = parseGfmTable(md);
    expect(parsed).not.toBeNull();
    expect(parsed!.headers).toHaveLength(2);
    expect(parsed!.rows).toHaveLength(2);
    expect(parsed!.rows[0]).toHaveLength(2);
    expect(parsed!.rows[0][0]).toContain('a');
    expect(parsed!.rows[0][0]).toContain('b');
  });

  it('Live Preview handles empty code fences and skips inline math inside inline code spans', () => {
    const emptyFence = '```\n```\n$a$';
    const emptyInfo = inspectLivePreviewRanges(emptyFence, 0, 0);
    expect(emptyInfo.mathWidgets).toHaveLength(1);
    expect(
      emptyFence.slice(emptyInfo.mathWidgets[0].from, emptyInfo.mathWidgets[0].to)
    ).toBe('$a$');

    const codeWithDollar = 'Use `$x$` and `$y$` in code, plus $z^2$ math.';
    const codeInfo = inspectLivePreviewRanges(codeWithDollar, 0, 0);
    expect(codeInfo.mathWidgets).toHaveLength(1);
    expect(
      codeWithDollar.slice(codeInfo.mathWidgets[0].from, codeInfo.mathWidgets[0].to)
    ).toBe('$z^2$');
  });

  it('renderMarkdownWithMath preserves callout custom titles, nested blockquotes, and strips XSS/dangerous tags', () => {
    const calloutMd = '> [!TIP] Mẹo nhanh\n> Nội dung chính\n>> Trích dẫn lồng nhau';
    const calloutHtml = renderMarkdownWithMath(calloutMd);
    expect(calloutHtml).toContain('inkfolio-callout-title');
    expect(calloutHtml).toContain('Mẹo nhanh');
    expect(calloutHtml).toContain('Nội dung chính');
    expect(calloutHtml).toContain('Trích dẫn lồng nhau');

    const dangerousMd =
      '<style>body{display:none}</style><form action="https://evil.test"><input /></form>\n\n[safe](https://example.com) <img src=x onerror=alert(1)>';
    const safeHtml = renderMarkdownWithMath(dangerousMd);
    expect(safeHtml).not.toContain('<style');
    expect(safeHtml).not.toContain('<form');
    expect(safeHtml).not.toContain('<input');
    expect(safeHtml).not.toContain('onerror');
    expect(safeHtml).toContain('rel="noopener noreferrer"');
  });

  it('normalizeAllowedExternalUrl / isAllowedExternalUrl strictly validate schemes and characters', () => {
    expect(normalizeAllowedExternalUrl('https://example.com/a?b=1')).toBe(
      'https://example.com/a?b=1'
    );
    expect(normalizeAllowedExternalUrl('mailto:user@example.com')).toBe(
      'mailto:user@example.com'
    );
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isAllowedExternalUrl('https://example.com/"onclick=alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('https://example.com/\\evil')).toBe(false);
    expect(isAllowedExternalUrl('https://example.com/a\nb')).toBe(false);
    expect(isAllowedExternalUrl('mailto:')).toBe(false);
  });

  it('Keychain legacy migration sets e2eeEnabled=true and serializes concurrent writes in order', async () => {
    const store = new Map<string, string>();
    store.set(
      'inkfolio:github:config',
      JSON.stringify({
        repo: 'user/repo',
        token: 'ghp_legacy',
        rememberToken: true,
        e2eePassphrase: 'my-secret-passphrase',
        rememberE2eePassphrase: true,
        e2eeEnabled: false,
      })
    );
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });

    const writeLog: string[] = [];
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'is_keychain_available') return true;
      if (cmd === 'keychain_get_secret') return null;
      if (cmd === 'keychain_set_secret') {
        const { key, value } = args as { key: string; value: string };
        await new Promise((r) => setTimeout(r, key === 'github_token' && value === 'v1' ? 25 : 2));
        writeLog.push(`${key}:${value}`);
        return null;
      }
      if (cmd === 'keychain_delete_secret') {
        const { key } = args as { key: string };
        writeLog.push(`${key}:DELETE`);
        return null;
      }
      return null;
    });

    await hydrateSecureSecrets();
    const migrated = JSON.parse(store.get('inkfolio:github:config')!) as Record<string, unknown>;
    expect(migrated.e2eeEnabled).toBe(true);
    expect(migrated.e2eePassphrase).toBe('');
    expect(getCachedSecret('github_e2ee_passphrase')).toBe('my-secret-passphrase');

    writeLog.length = 0;
    persistSecret('github_token', 'v1', true);
    persistSecret('github_token', 'v2', true);
    await new Promise((r) => setTimeout(r, 60));
    expect(writeLog).toEqual(['github_token:v1', 'github_token:v2']);
  });

  it('Trash state (trashedAt) participates in sync hashes and 3-way page merge', () => {
    const base = makeNotebook({ updatedAt: 1000 });
    const trashed = makeNotebook({ updatedAt: 2000, trashedAt: 2000 });

    expect(computeNotebookContentHash(base)).not.toBe(computeNotebookContentHash(trashed));
    expect(computeNotebookMetadataHash(base)).not.toBe(computeNotebookMetadataHash(trashed));

    const baseHashes = computeNotebookPageHashes(base);
    const baseMetaHash = computeNotebookMetadataHash(base);
    const merged = mergeNotebookPagesThreeWay(base, trashed, baseHashes, baseMetaHash);
    expect(merged.merged.trashedAt).toBe(2000);
  });

  it('extractNotebookHeadings handles ~~~ fences, C# headings, and intra-word underscores', () => {
    const headings = extractNotebookHeadings([
      {
        id: 'p1',
        width: 794,
        height: 1123,
        template: 'blank',
        lineSpacing: 28,
        strokes: [],
        imageBlocks: [],
        textBlocks: [
          {
            id: 'tb1',
            x: 0,
            y: 0,
            width: 300,
            height: 200,
            fontSize: 16,
            color: '#000',
            bgColor: 'transparent',
            content: [
              '# C# Guide',
              '## my_var_name and **bold**',
              '~~~md',
              '# Heading inside tilde fence',
              '~~~',
              '### Final Section ###',
            ].join('\n'),
          },
        ],
      },
    ]);

    expect(headings.map((h) => h.text)).toEqual([
      'C# Guide',
      'my_var_name and bold',
      'Final Section',
    ]);
  });
});
