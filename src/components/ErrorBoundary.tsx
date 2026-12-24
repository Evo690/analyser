import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}

/**
 * Last-resort boundary so an unexpected exception renders a readable screen
 * (with the error + a way out) instead of a blank page.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-xl font-bold">Something went wrong</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-200">
          Prism hit an unexpected error and stopped rendering. Your saved analyses are stored in this browser and are not affected.
        </p>
        <pre className="mt-4 max-h-40 w-full overflow-auto rounded-lg bg-ink-850 p-3 text-left text-[11px] text-ink-300">{error.message || String(error)}</pre>
        <div className="mt-5 flex gap-2">
          <button onClick={() => this.setState({ error: null })} className="cursor-pointer rounded-lg border border-ink-500/60 bg-ink-800 px-4 py-2 text-sm transition hover:bg-ink-700">
            Try again
          </button>
          <button onClick={() => window.location.reload()} className="cursor-pointer rounded-lg bg-engine px-4 py-2 text-sm font-semibold text-ink-950 transition hover:bg-emerald-300">
            Reload Prism
          </button>
        </div>
      </div>
    );
  }
}
