/**
 * Cross-platform external URL opener.
 * On Tauri desktop, invokes the native `open_external_url` command (ShellExecuteW / open / xdg-open)
 * so external http(s) and mailto links launch in the system default browser/mail app instead of
 * spawning an embedded WebView window. Falls back to standard browser APIs on web/mobile.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function hasUnsafeExternalUrlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
    if (value[i] === '"' || value[i] === '\\' || value[i] === '<' || value[i] === '>') {
      return true;
    }
  }
  return false;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function normalizeAllowedExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 8192) return null;
  if (hasUnsafeExternalUrlChars(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    if (!parsed.hostname) return null;
  } else if (parsed.protocol === 'mailto:') {
    const target = parsed.pathname.trim();
    if (!target && !parsed.search) return null;
  }

  const normalized = parsed.href;
  if (normalized.length > 8192 || hasUnsafeExternalUrlChars(normalized)) return null;
  return normalized;
}

export function isAllowedExternalUrl(url: string | null | undefined): boolean {
  return normalizeAllowedExternalUrl(url) !== null;
}

export async function openExternalUrl(url: string): Promise<boolean> {
  const normalized = normalizeAllowedExternalUrl(url);
  if (!normalized) return false;

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external_url', { url: normalized });
      return true;
    } catch {
      // Fall back to standard browser behavior (e.g., on mobile Tauri or older builds)
    }
  }

  if (typeof window === 'undefined') return false;
  if (/^mailto:/i.test(normalized)) {
    window.location.href = normalized;
    return true;
  }
  window.open(normalized, '_blank', 'noopener,noreferrer');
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
