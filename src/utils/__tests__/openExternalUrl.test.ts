import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  isAllowedExternalUrl,
  openExternalUrl,
  installExternalLinkInterceptor,
} from '../openExternalUrl';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

describe('openExternalUrl', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalElement = globalThis.Element;

  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', {
      open: vi.fn(),
      location: { href: '' },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalWindow !== undefined) globalThis.window = originalWindow;
    if (originalDocument !== undefined) globalThis.document = originalDocument;
    if (originalElement !== undefined) globalThis.Element = originalElement;
    vi.restoreAllMocks();
  });

  it('validates allowed external URL schemes and rejects unsafe ones', () => {
    expect(isAllowedExternalUrl('https://github.com/melowmolly2/inkfolio')).toBe(true);
    expect(isAllowedExternalUrl('http://example.com/a?x=1&y=2')).toBe(true);
    expect(isAllowedExternalUrl('mailto:minhchuantom@gmail.com?subject=Bug')).toBe(true);
    expect(isAllowedExternalUrl('  HTTPS://x.com/melowmolly69  ')).toBe(true);

    expect(isAllowedExternalUrl('')).toBe(false);
    expect(isAllowedExternalUrl('#section')).toBe(false);
    expect(isAllowedExternalUrl('/relative/path')).toBe(false);
    expect(isAllowedExternalUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('https://example.com\nfoo')).toBe(false);
  });

  it('uses window.open on web runtime', async () => {
    const ok = await openExternalUrl('https://melowmolly2.github.io/inkfolio/');
    expect(ok).toBe(true);
    expect(window.open).toHaveBeenCalledWith(
      'https://melowmolly2.github.io/inkfolio/',
      '_blank',
      'noopener,noreferrer'
    );
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('invokes native open_external_url command on Tauri runtime', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockResolvedValueOnce(undefined);

    const ok = await openExternalUrl('https://github.com/melowmolly2/inkfolio');
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('open_external_url', {
      url: 'https://github.com/melowmolly2/inkfolio',
    });
    expect(window.open).not.toHaveBeenCalled();
  });

  it('intercepts external anchor clicks in Tauri runtime and ignores non-external links', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockResolvedValue(undefined);

    class FakeElement {
      private href: string | null;
      private isDownload: boolean;
      constructor(href: string | null, isDownload = false) {
        this.href = href;
        this.isDownload = isDownload;
      }
      closest(selector: string) {
        return selector === 'a[href]' && this.href !== null ? this : null;
      }
      hasAttribute(attr: string) {
        return attr === 'download' && this.isDownload;
      }
      getAttribute(attr: string) {
        return attr === 'href' ? this.href : null;
      }
    }

    const listeners: Array<(e: MouseEvent) => void> = [];
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('document', {
      addEventListener: (_type: string, fn: (e: MouseEvent) => void) => listeners.push(fn),
      removeEventListener: (_type: string, fn: (e: MouseEvent) => void) => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      },
    });

    const cleanup = installExternalLinkInterceptor();
    expect(listeners).toHaveLength(1);

    let prevented = false;
    listeners[0]({
      defaultPrevented: false,
      button: 0,
      target: new FakeElement('https://apps.microsoft.com/detail/9NSXBKWG69RB'),
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as MouseEvent);

    expect(prevented).toBe(true);
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('open_external_url', {
        url: 'https://apps.microsoft.com/detail/9NSXBKWG69RB',
      });
    });

    // Hash links should not be intercepted
    let hashPrevented = false;
    listeners[0]({
      defaultPrevented: false,
      button: 0,
      target: new FakeElement('#about'),
      preventDefault: () => {
        hashPrevented = true;
      },
    } as unknown as MouseEvent);
    expect(hashPrevented).toBe(false);

    cleanup();
    expect(listeners).toHaveLength(0);
  });
});
