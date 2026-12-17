/**
 * Catches render errors so one broken panel cannot blank the whole tool.
 *
 * React has no hook equivalent: error boundaries must be class components.
 *
 * That first line was aspirational for a long time. There was exactly one
 * boundary in the tree, wrapped around the entire page and labelled with the
 * name of the application, so any panel's crash took the top bar with it and
 * left the user with no way to switch away from the database or the workspace
 * that had just caused it. The mounts are per region now, and `label` finally
 * names a region rather than the product.
 *
 * "Try again" only re-renders the same tree, so it recovers a transient
 * failure and loops immediately on a data-shaped one. The real escape hatch is
 * the caller's `key`: `ExplorerPage` keys the workspace boundary on the
 * workspace and the open database, so changing either remounts the boundary
 * and clears a stuck error without the user having to know that is the trick.
 */

import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/primitives";

interface Props {
  children: ReactNode;
  /** Names the region in the fallback, e.g. "Storage" or "Event timeline". */
  label?: string;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the stack in the console: this is a developer tool, and whoever is
    // using it can act on a stack trace.
    console.error(
      `[${this.props.label ?? "panel"}] render failed`,
      error,
      info,
    );
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        className="surface flex h-full flex-col items-center justify-center gap-2 rounded-lg border p-6 text-center"
      >
        <p className="text-sm font-medium text-red-600 dark:text-red-400">
          {this.props.label ?? "This panel"} crashed
        </p>
        <p className="text-muted max-w-md font-mono text-dense">
          {error.message}
        </p>
        <Button onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    );
  }
}
