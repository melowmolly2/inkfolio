import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildBugReportMailtoUrl,
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  clearCrashLogs,
  CRASH_LOG_STORAGE_KEY,
  DEVELOPER_EMAIL,
  DEVELOPER_X_HANDLE,
  DEVELOPER_X_URL,
  GITHUB_ISSUES_NEW_URL,
  loadCrashLogs,
  MAX_CRASH_ENTRIES,
  recordCrashEntry,
  sanitizeDiagnosticText,
} from '../crashReporter';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('crashReporter', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes developer contact constants', () => {
    expect(DEVELOPER_EMAIL).toBe('minhchuantom@gmail.com');
    expect(DEVELOPER_X_HANDLE).toBe('@melowmolly69');
    expect(DEVELOPER_X_URL).toBe('https://x.com/melowmolly69');
    expect(GITHUB_ISSUES_NEW_URL).toBe('https://github.com/melowmolly2/inkfolio/issues/new');
  });

  it('sanitizes Windows/macOS/Linux usernames and sensitive tokens', () => {
    const raw = [
      'Error at C:\\Users\\Acer\\Documents\\GitHub\\inkfolio\\src\\App.tsx:42',
      'mac: /Users/minh/Desktop/secret.pdf',
      'linux: /home/devuser/notes/a.json',
      'token: ghp_1234567890abcdef1234567890',
      'pat: github_pat_11ABCDEFGH_secretvalue123',
      'auth: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    ].join('\n');

    const cleaned = sanitizeDiagnosticText(raw);
    expect(cleaned).not.toContain('Acer');
    expect(cleaned).not.toContain('minh');
    expect(cleaned).not.toContain('devuser');
    expect(cleaned).not.toContain('ghp_1234567890');
    expect(cleaned).not.toContain('github_pat_11ABCDEFGH');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(cleaned).toContain('C:\\Users\\<user>\\Documents');
    expect(cleaned).toContain('/Users/<user>/Desktop');
    expect(cleaned).toContain('/home/<user>/notes');
    expect(cleaned).toContain('[REDACTED_TOKEN]');
    expect(cleaned).toContain('Bearer [REDACTED]');
  });

  it('truncates overly long diagnostic text', () => {
    const longText = 'x'.repeat(250);
    const cleaned = sanitizeDiagnosticText(longText, 100);
    expect(cleaned.length).toBeLessThan(130);
    expect(cleaned).toContain('... [truncated]');
  });

  it('records, caps at MAX_CRASH_ENTRIES, and clears crash logs', () => {
    expect(loadCrashLogs()).toEqual([]);

    for (let i = 0; i < MAX_CRASH_ENTRIES + 5; i++) {
      recordCrashEntry({
        source: 'error',
        message: `Boom #${i} in C:\\Users\\SecretName\\file.ts`,
        stack: `at fn (C:\\Users\\SecretName\\file.ts:${i}:1)`,
      });
    }

    const logs = loadCrashLogs();
    expect(logs).toHaveLength(MAX_CRASH_ENTRIES);
    expect(logs[0].message).toContain('Boom #5');
    expect(logs[logs.length - 1].message).toContain(`Boom #${MAX_CRASH_ENTRIES + 4}`);
    expect(logs[0].message).not.toContain('SecretName');
    expect(logs[0].stack).not.toContain('SecretName');

    clearCrashLogs();
    expect(loadCrashLogs()).toEqual([]);
    expect(localStorage.getItem(CRASH_LOG_STORAGE_KEY)).toBeNull();
  });

  it('handles corrupted localStorage gracefully', () => {
    localStorage.setItem(CRASH_LOG_STORAGE_KEY, '{not-valid-json');
    expect(loadCrashLogs()).toEqual([]);
  });

  it('builds pre-filled GitHub Issue and mailto URLs with sanitized diagnostics', () => {
    const entry = recordCrashEntry({
      source: 'react-boundary',
      message: 'Cannot read property foo of undefined at C:\\Users\\Acer\\app.tsx',
      stack: 'TypeError: Cannot read property foo\n  at C:\\Users\\Acer\\app.tsx:10:5',
    });

    const report = buildDiagnosticsReport({ appVersion: '1.4.0', primaryError: entry });
    expect(report).toContain('InkFolio v1.4.0');
    expect(report).toContain('react-boundary');
    expect(report).not.toContain('Acer');

    const ghUrl = buildGitHubIssueUrl({ appVersion: '1.4.0', primaryError: entry });
    expect(ghUrl.startsWith(`${GITHUB_ISSUES_NEW_URL}?`)).toBe(true);
    const ghParsed = new URL(ghUrl);
    expect(ghParsed.searchParams.get('labels')).toBe('bug');
    expect(ghParsed.searchParams.get('title')).toContain('[Crash]');
    expect(ghParsed.searchParams.get('body')).toContain('InkFolio v1.4.0');
    expect(ghParsed.searchParams.get('body')).not.toContain('Acer');

    const mailUrl = buildBugReportMailtoUrl({ appVersion: '1.4.0', primaryError: entry });
    expect(mailUrl.startsWith(`mailto:${DEVELOPER_EMAIL}?`)).toBe(true);
    expect(mailUrl).toContain('InkFolio');
    expect(mailUrl).not.toContain('Acer');
  });
});
