import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  ArrowClockwise,
  Bug,
  Check,
  Copy,
  EnvelopeSimple,
  WarningOctagon,
} from '@phosphor-icons/react';
import {
  DEVELOPER_EMAIL,
  DEVELOPER_X_HANDLE,
  DEVELOPER_X_URL,
  buildBugReportMailtoUrl,
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  recordCrashEntry,
  type CrashLogEntry,
} from '../engine/crashReporter';
import { detectInitialLanguage, translate } from '../i18n/translations';

interface Props {
  children: ReactNode;
}

interface State {
  crashEntry: CrashLogEntry | null;
  copied: boolean;
}

export class CrashBoundary extends Component<Props, State> {
  state: State = {
    crashEntry: null,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      crashEntry: {
        id: 'pending',
        timestamp: new Date().toISOString(),
        source: 'react-boundary',
        message: error?.message || 'Unexpected rendering error',
        stack: error?.stack,
      },
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const saved = recordCrashEntry({
      source: 'react-boundary',
      message: error?.message || 'Unexpected rendering error',
      stack: error?.stack,
      componentStack: errorInfo.componentStack ?? undefined,
    });
    this.setState({ crashEntry: saved });
  }

  private handleCopyDiagnostics = async () => {
    const report = buildDiagnosticsReport({ primaryError: this.state.crashEntry });
    try {
      await navigator.clipboard.writeText(report);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  render(): ReactNode {
    const { crashEntry, copied } = this.state;
    if (!crashEntry) return this.props.children;

    const lang = detectInitialLanguage();
    const githubUrl = buildGitHubIssueUrl({ primaryError: crashEntry });
    const mailtoUrl = buildBugReportMailtoUrl({ primaryError: crashEntry });

    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-zinc-100 p-4 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <WarningOctagon size={22} weight="duotone" />
            </div>
            <div>
              <h1 className="text-base font-semibold">
                {translate(lang, 'crash.title')}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                {translate(lang, 'crash.desc')}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-red-200/80 bg-red-50/70 p-3 dark:border-red-900/50 dark:bg-red-950/30">
            <div className="font-mono text-xs font-medium text-red-800 dark:text-red-200 break-words">
              {crashEntry.message}
            </div>
            {crashEntry.stack && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[11px] font-medium text-red-700/80 dark:text-red-300/80">
                  {translate(lang, 'crash.techDetails')}
                </summary>
                <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/5 p-2 font-mono text-[10px] text-zinc-700 dark:bg-black/30 dark:text-zinc-300">
                  {crashEntry.stack}
                </pre>
              </details>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <ArrowClockwise size={14} />
              <span>{translate(lang, 'crash.reload')}</span>
            </button>

            <button
              type="button"
              onClick={() => void this.handleCopyDiagnostics()}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
              <span>
                {copied ? translate(lang, 'crash.copiedLog') : translate(lang, 'crash.copyLog')}
              </span>
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <a
              href={githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 hover:border-blue-400 hover:bg-blue-50/60 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Bug size={14} />
              <span>{translate(lang, 'crash.reportGithub')}</span>
            </a>

            <a
              href={mailtoUrl}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 hover:border-blue-400 hover:bg-blue-50/60 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <EnvelopeSimple size={14} />
              <span>{translate(lang, 'crash.emailReport')}</span>
            </a>
          </div>

          <div className="mt-4 border-t border-zinc-200 pt-3 text-center text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            {translate(lang, 'crash.devContact')}
            <a href={`mailto:${DEVELOPER_EMAIL}`} className="text-blue-600 hover:underline dark:text-blue-400">
              {DEVELOPER_EMAIL}
            </a>
            {' · '}
            <a
              href={DEVELOPER_X_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              X ({DEVELOPER_X_HANDLE})
            </a>
          </div>
        </div>
      </div>
    );
  }
}
