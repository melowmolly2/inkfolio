export const DEVELOPER_NAME = 'melowmolly2';
export const DEVELOPER_EMAIL = 'minhchuantom@gmail.com';
export const DEVELOPER_X_HANDLE = '@melowmolly69';
export const DEVELOPER_X_URL = 'https://x.com/melowmolly69';
export const GITHUB_REPO_URL = 'https://github.com/melowmolly2/inkfolio';
export const GITHUB_ISSUES_NEW_URL = 'https://github.com/melowmolly2/inkfolio/issues/new';

export const CRASH_LOG_STORAGE_KEY = 'inkfolio:crash-log:v1';
export const MAX_CRASH_ENTRIES = 15;

export type CrashSource = 'error' | 'unhandledrejection' | 'react-boundary';

export interface CrashLogEntry {
  id: string;
  timestamp: string;
  source: CrashSource;
  message: string;
  stack?: string;
  componentStack?: string;
}

/**
 * Strips local OS usernames and accidental auth tokens from error messages/stacks
 * before persisting or pre-filling a bug report.
 */
export function sanitizeDiagnosticText(raw: string, maxLen = 1600): string {
  if (!raw) return '';
  let out = raw
    // Windows user profile paths (case-insensitive, including usernames with spaces)
    .replace(/([A-Za-z]:\\Users\\)[^\\/\r\n"'<>|]+/gi, '$1<user>')
    // macOS / Linux home paths (including usernames with spaces)
    .replace(/(\/(?:Users|home)\/)[^\\/\r\n"'<>|]+/g, '$1<user>')
    // URL basic auth credentials: https://user:pass@host
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@"'<>]+):([^/\s@"'<>]+)@/g, '$1<redacted>:<redacted>@')
    // Query parameter secrets (?key=, &token=, &api_key=, &secret=, &password=, etc.)
    .replace(
      /([?&](?:key|api_?key|token|access_token|secret|password|passphrase|auth|sig|signature)=)[^&\s#"']+/gi,
      '$1[REDACTED]'
    )
    // Collaborative E2EE room key fragments (#collab=...)
    .replace(/(#collab=)[^\s"'<>]+/gi, '$1[REDACTED]')
    // Common token/secret formats (GitHub, Gemini AIza, OpenAI/Anthropic sk-, Bearer/Basic)
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{10,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');

  if (out.length > maxLen) {
    out = `${out.slice(0, maxLen)}\n... [truncated]`;
  }
  return out;
}

export function loadCrashLogs(): CrashLogEntry[] {
  try {
    const raw = localStorage.getItem(CRASH_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CrashLogEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CrashLogEntry).message === 'string' &&
          typeof (item as CrashLogEntry).timestamp === 'string'
      )
      .slice(-MAX_CRASH_ENTRIES);
  } catch {
    return [];
  }
}

export function clearCrashLogs(): void {
  try {
    localStorage.removeItem(CRASH_LOG_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

export function recordCrashEntry(input: {
  source: CrashSource;
  message: string;
  stack?: string;
  componentStack?: string;
}): CrashLogEntry {
  const entry: CrashLogEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    source: input.source,
    message: sanitizeDiagnosticText(input.message || 'Unknown error', 400),
    stack: input.stack ? sanitizeDiagnosticText(input.stack, 1400) : undefined,
    componentStack: input.componentStack
      ? sanitizeDiagnosticText(input.componentStack, 800)
      : undefined,
  };

  try {
    const prev = loadCrashLogs();
    const next = [...prev, entry].slice(-MAX_CRASH_ENTRIES);
    localStorage.setItem(CRASH_LOG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota or unavailable storage errors
  }

  return entry;
}

let globalHandlersInstalled = false;

export function installGlobalCrashHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event.error as Error | undefined;
    const msg = err?.message || event.message || 'Uncaught window error';
    const stack =
      err?.stack ||
      (event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined);
    recordCrashEntry({ source: 'error', message: msg, stack });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    const stack = reason instanceof Error ? reason.stack : undefined;
    recordCrashEntry({ source: 'unhandledrejection', message: msg, stack });
  });
}

function detectRuntimeInfo(): { runtime: string; ua: string; viewport: string; lang: string } {
  if (typeof window === 'undefined') {
    return { runtime: 'Unknown', ua: 'N/A', viewport: 'N/A', lang: 'en' };
  }
  const isTauri = '__TAURI_INTERNALS__' in window;
  const runtime = isTauri ? 'Desktop (Tauri v2)' : 'Web / PWA';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A';
  const viewport = `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}x`;
  const lang = typeof navigator !== 'undefined' ? navigator.language : 'en';
  return { runtime, ua, viewport, lang };
}

export function buildDiagnosticsReport(opts?: {
  appVersion?: string;
  primaryError?: CrashLogEntry | null;
  maxRecentLogs?: number;
}): string {
  const version =
    opts?.appVersion ?? (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.0');
  const env = detectRuntimeInfo();
  const recent = loadCrashLogs();
  const maxLogs = opts?.maxRecentLogs ?? 5;

  const lines: string[] = [
    '### Environment',
    `- **App**: InkFolio v${version}`,
    `- **Runtime**: ${env.runtime}`,
    `- **Viewport**: ${env.viewport}`,
    `- **Locale**: ${env.lang}`,
    `- **User-Agent**: ${sanitizeDiagnosticText(env.ua, 240)}`,
    `- **Generated**: ${new Date().toISOString()}`,
  ];

  const logsToInclude: CrashLogEntry[] = [];
  if (opts?.primaryError) {
    logsToInclude.push(opts.primaryError);
  }
  for (let i = recent.length - 1; i >= 0 && logsToInclude.length < maxLogs; i--) {
    const item = recent[i];
    if (!logsToInclude.some((x) => x.id === item.id)) {
      logsToInclude.push(item);
    }
  }

  if (logsToInclude.length > 0) {
    lines.push('', '### Recent Error Logs (Sanitized)');
    for (const entry of logsToInclude) {
      lines.push(`- **[${entry.timestamp}] (${entry.source})**: ${entry.message}`);
      if (entry.stack) {
        lines.push('```text', entry.stack, '```');
      }
    }
  } else {
    lines.push('', '### Recent Error Logs', '- None recorded.');
  }

  return lines.join('\n');
}

export function buildGitHubIssueUrl(opts?: {
  title?: string;
  appVersion?: string;
  primaryError?: CrashLogEntry | null;
}): string {
  const title =
    opts?.title ||
    (opts?.primaryError
      ? `[Crash] ${opts.primaryError.message.slice(0, 80)}`
      : '[Bug] ');
  const diagnostics = buildDiagnosticsReport({
    appVersion: opts?.appVersion,
    primaryError: opts?.primaryError,
    maxRecentLogs: 3,
  });

  const body = [
    '### Describe the bug / Mô tả lỗi',
    '<!-- Steps to reproduce / Các bước tái hiện lỗi -->',
    '',
    diagnostics,
  ].join('\n');

  const safeBody = body.length > 4200 ? `${body.slice(0, 4200)}\n... [truncated]` : body;
  const params = new URLSearchParams({
    title,
    labels: 'bug',
    body: safeBody,
  });
  return `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
}

export function buildBugReportMailtoUrl(opts?: {
  subject?: string;
  appVersion?: string;
  primaryError?: CrashLogEntry | null;
}): string {
  const version =
    opts?.appVersion ?? (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.0');
  const subject =
    opts?.subject ||
    (opts?.primaryError
      ? `[InkFolio v${version} Crash] ${opts.primaryError.message.slice(0, 60)}`
      : `[InkFolio v${version}] Bug Report / Feedback`);

  const diagnostics = buildDiagnosticsReport({
    appVersion: version,
    primaryError: opts?.primaryError,
    maxRecentLogs: 2,
  });
  const body = `Describe what happened / Mô tả lỗi:\n\n---\n${diagnostics}`;
  const safeBody = body.length > 1600 ? `${body.slice(0, 1600)}\n... [truncated]` : body;

  const params = new URLSearchParams({ subject, body: safeBody });
  return `mailto:${DEVELOPER_EMAIL}?${params.toString()}`;
}
