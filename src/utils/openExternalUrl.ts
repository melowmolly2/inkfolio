/**
 * Cross-platform external URL opener.
 * On Tauri desktop, invokes the native `open_external_url` command (ShellExecuteW / open / xdg-open)
 * so external http(s) and mailto links launch in the system default browser/mail app instead of
 * spawning an embedded WebView window. Falls back to standard browser APIs on web/mobile.
 */

const ALLOWED_EXTERNAL_URL_RE = /^(https?:\/\/|mailto:)/i;

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isAllowedExternalUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 8192) return false;
  if (/[\r\n\0]/.test(trimmed)) return false;
  return ALLOWED_EXTERNAL_URL_RE.test(trimmed);
}

export async function openExternalUrl(url: string): Promise<boolean> {
  if (!isAllowedExternalUrl(url)) return false;
  const trimmed = url.trim();

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external_url', { url: trimmed });
      return true;
    } catch {
      // Fall back to standard browser behavior (e.g., on mobile Tauri or older builds)
    }
  }

  if (typeof window === 'undefined') return false;
  if (/^mailto:/i.test(trimmed)) {
    window.location.href = trimmed;
    return true;
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
  return true;
}

/**
 * Intercepts clicks on any `<a href="http(s)://...">` or `<a href="mailto:...">`
 * in the Tauri desktop runtime and routes them to the system default browser/mail client.
 */
export function installExternalLinkInterceptor(): () => void {
  if (!isTauriRuntime() || typeof document === 'undefined') {
    return () => {};
  }

  const handleClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest('a[href]');
    if (!anchor || anchor.hasAttribute('download')) return;

    const href = anchor.getAttribute('href');
    if (!isAllowedExternalUrl(href)) return;

    event.preventDefault();
    void openExternalUrl(href!);
  };

  document.addEventListener('click', handleClick);
  return () => document.removeEventListener('click', handleClick);
}
