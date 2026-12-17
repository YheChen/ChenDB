/**
 * These tests stand in for Monaco, which cannot be instantiated in jsdom.
 *
 * The fake editor below is not a convenience: it reproduces the one property
 * of `@monaco-editor/react` that the component has to survive. That wrapper
 * takes `onMount` into a ref on its first render, never reassigns it, and
 * calls it from a single effect keyed on "is the editor ready", so everything
 * registered inside `onMount` sees the first render's props forever. The fake
 * does exactly that and nothing else.
 */

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SqlEditor } from "./SqlEditor";
import { RUN_CHORD } from "./runChord";

const harness = vi.hoisted(() => ({
  mounts: 0,
  commands: [] as Array<() => void>,
  cursor: [] as Array<(event: { position: unknown }) => void>,
}));

vi.mock("@/lib/monaco", () => ({
  CHENDB_SQL: "chendb-sql",
  configureMonaco: () => undefined,
}));

vi.mock("@monaco-editor/react", async () => {
  const React = await import("react");

  function FakeEditor({
    value,
    onChange,
    onMount,
  }: {
    value: string;
    onChange: (next: string | undefined) => void;
    onMount: (editor: unknown, monaco: unknown) => void;
  }) {
    const first = React.useRef(onMount);
    React.useEffect(() => {
      harness.mounts += 1;
      first.current(
        {
          createDecorationsCollection: () => ({ set: () => undefined }),
          addCommand: (_binding: number, handler: () => void) =>
            harness.commands.push(handler),
          onDidChangeCursorPosition: (
            fn: (event: { position: unknown }) => void,
          ) => harness.cursor.push(fn),
          getModel: () => ({
            getOffsetAt: () => 7,
            getPositionAt: () => ({ lineNumber: 1, column: 1 }),
          }),
          revealRangeInCenterIfOutsideViewport: () => undefined,
        },
        {
          KeyMod: { CtrlCmd: 2048 },
          KeyCode: { Enter: 3 },
          MarkerSeverity: { Warning: 4, Error: 8 },
          Range: class {},
          editor: {
            setModelMarkers: () => undefined,
            TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 },
          },
        },
      );
    }, []);

    return React.createElement("textarea", {
      "aria-label": "editor",
      value,
      onChange: (event: { target: { value: string } }) =>
        onChange(event.target.value),
    });
  }

  return { default: FakeEditor };
});

function props(overrides: Partial<Parameters<typeof SqlEditor>[0]> = {}) {
  return {
    sql: "SELECT 1",
    onChange: vi.fn(),
    onParse: vi.fn(),
    result: undefined,
    isPending: false,
    theme: "light" as const,
    highlight: null,
    onCursorOffset: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  harness.mounts = 0;
  harness.commands.length = 0;
  harness.cursor.length = 0;
});

describe("SqlEditor", () => {
  it("runs the handlers of the current render, not the first", () => {
    // The defect: the registered command and the cursor listener both kept
    // the closures `onMount` was created with, so the shortcut re-parsed the
    // startup text for the rest of the session and the cursor-to-AST link
    // never fired against anything typed. The `useCallback` dependency list
    // said otherwise, which is why nobody caught it.
    const stale = props();
    const live = props();

    const { rerender } = render(<SqlEditor {...stale} />);
    rerender(<SqlEditor {...live} />);

    expect(harness.mounts).toBe(1);
    harness.commands[0]!();
    harness.cursor[0]!({ position: {} });

    expect(live.onParse).toHaveBeenCalledTimes(1);
    expect(stale.onParse).not.toHaveBeenCalled();
    expect(live.onCursorOffset).toHaveBeenCalledWith(7);
    expect(stale.onCursorOffset).not.toHaveBeenCalled();
  });

  it("names the shortcut the reader's own keyboard has", () => {
    render(<SqlEditor {...props()} />);
    expect(
      screen.getByRole("button", { name: `Parse ${RUN_CHORD}` }),
    ).toBeInTheDocument();
    expect(screen.getByText(`${RUN_CHORD} to parse`)).toBeInTheDocument();
  });
});
