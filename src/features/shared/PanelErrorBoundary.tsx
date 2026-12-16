"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props { panelName: string; children: ReactNode }
interface State { error: Error | null }

export class PanelErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[Vellum:${this.props.panelName}]`, error.message, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section role="alert" className="surface-panel p-6 space-y-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: "var(--accent-danger)" }}>
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{this.props.panelName} encountered a rendering exception</span>
        </div>
        <p style={{ color: "var(--ink-secondary)" }}>{this.state.error.message || "Unexpected panel state."}</p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-3.5 font-medium"
        >
          <RotateCcw className="h-3.5 w-3.5" /><span>Recover Panel</span>
        </button>
      </section>
    );
  }
}
