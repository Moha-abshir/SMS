import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { forceFreshReload, isChunkLoadError } from '../lib/lazyWithRetry';

interface WorkspaceErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
}

interface WorkspaceErrorBoundaryState {
  error: Error | null;
}

/** Keeps a failed route/chunk recoverable without blaming the user's connection when online. */
export class WorkspaceErrorBoundary extends Component<WorkspaceErrorBoundaryProps, WorkspaceErrorBoundaryState> {
  state: WorkspaceErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): WorkspaceErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[WorkspaceErrorBoundary]', error, info);
  }

  componentDidUpdate(prevProps: WorkspaceErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  private handleReload = () => {
    void forceFreshReload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const isChunkFailure = !isOffline && isChunkLoadError(error);

    const title = isOffline
      ? 'You appear to be offline'
      : isChunkFailure
        ? 'Application updated'
        : "This section couldn't display";

    const description = isOffline
      ? 'Check your internet connection and try again to load this view.'
      : isChunkFailure
        ? 'A newer version of this page is available. Reload to load the latest files.'
        : 'An unexpected error interrupted this view. Your saved data is safe — try again or reload the page.';

    return (
      <div className="flex min-h-[50vh] w-full items-center justify-center p-6">
        <div
          role="alert"
          className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-[#091326]"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-400">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{description}</p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              className="workspace-button-secondary inline-flex items-center gap-1.5"
              onClick={this.handleRetry}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Try again
            </button>
            <button
              type="button"
              className="workspace-button-primary inline-flex items-center gap-1.5"
              onClick={this.handleReload}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload page
            </button>
          </div>

          {error.message && (
            <details className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-left dark:border-slate-800 dark:bg-[#060d1a]">
              <summary className="cursor-pointer select-none text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Technical details
              </summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600 dark:text-slate-400">
                {error.message}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
