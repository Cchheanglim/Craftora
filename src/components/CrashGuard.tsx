import { Component, type ReactNode } from "react";
import { noteDiagnostic } from "../lib/engine";
import { Icon } from "./Icon";
import "./CrashGuard.css";

/**
 * Catches a crash while drawing what's inside it, so one broken part of Craftora shows a message instead of blanking
 * the whole window. `place` changing (another page opened) tries again; the crash goes into the diagnostics report.
 */
export class CrashGuard extends Component<{ place: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    console.error(error);
    const where = info.componentStack?.trim().split("\n").slice(0, 4).join(" < ") ?? "";
    noteDiagnostic(`crash in ${this.props.place}: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)} ${where}`);
  }

  componentDidUpdate(before: { place: string }) {
    if (this.state.failed && before.place !== this.props.place) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash" role="alert">
        <Icon name="alert" size={28} />
        <h2>This part of Craftora stopped working</h2>
        <p>Your project is saved. Try again, or reload Craftora if it happens again.</p>
        <div className="crash__actions">
          <button type="button" className="btn btn--secondary" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => location.reload()}>
            Reload Craftora
          </button>
        </div>
      </div>
    );
  }
}
