/**
 * The step debugger's announcements, and the chip that faded out in the dark.
 *
 * Pressing Step changes four things on screen. Until these tests existed, the
 * only one of them inside a live region was the error, so somebody driving the
 * single control this workspace exists for heard nothing at all unless it
 * failed. Separately, three of the six state tones carried no `dark:`
 * foreground, and `running` is precisely the one a reader watches.
 */

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StepControls } from "./StepControls";
import type { ExecutionDetail } from "@/types/api";

const handlers = {
  isPending: false,
  onStart: () => {},
  onResume: () => {},
  onCancel: () => {},
  canStart: true,
};

/** A paused execution, which is the state every control is live in. */
function execution(overrides: Partial<ExecutionDetail> = {}): ExecutionDetail {
  return {
    execution_id: "exec_1",
    database_id: "demo",
    sql: "SELECT email FROM users WHERE age >= 18",
    statement_kind: "SelectStatement",
    state: "paused",
    steps_taken: 3,
    pause_kind: "row_emitted",
    pause_operator_id: "filter_1",
    pause_detail: "(age >= 18) passed",
    plan: null,
    current_row: null,
    rows_so_far: 2,
    result: null,
    error: "",
    age_seconds: 0,
    idle_seconds: 0,
    ...overrides,
  };
}

describe("the live regions", () => {
  it("has both of them before there is anything to announce", () => {
    // A region inserted at the same moment it gains its first value is the
    // case assistive technology routinely misses, so both are here from the
    // first render holding nothing.
    const { container } = render(
      <StepControls {...handlers} execution={null} />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(container.querySelector('[aria-live="polite"]')).toBeInTheDocument();
  });

  it("announces the whole checkpoint as one update", () => {
    render(<StepControls {...handlers} execution={execution()} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("row_emitted");
    expect(status).toHaveTextContent("filter_1");
    expect(status).toHaveTextContent("(age >= 18) passed");
    expect(status).toHaveTextContent("2 rows out");
  });

  it("announces the execution state", () => {
    render(<StepControls {...handlers} execution={execution()} />);
    expect(screen.getByText("paused").closest("[aria-live]")).not.toBeNull();
  });

  it("keeps the steps counter out of both regions", () => {
    // It moves on every press. On the front of every announcement it is how a
    // live region gets switched off.
    render(
      <StepControls {...handlers} execution={execution({ steps_taken: 41 })} />,
    );
    const steps = screen.getByText("41 steps");
    expect(screen.getByRole("status")).not.toContainElement(steps);
    expect(steps.closest("[aria-live]")).toBeNull();
  });
});

describe("the state chip", () => {
  const STATES = [
    "pending",
    "running",
    "paused",
    "finished",
    "cancelled",
    "failed",
  ] as const;

  it("pairs every state with a dark-theme foreground", () => {
    for (const state of STATES) {
      const { unmount } = render(
        <StepControls {...handlers} execution={execution({ state })} />,
      );
      expect(screen.getByText(state).className).toMatch(/dark:text-/);
      unmount();
    }
  });
});

describe("the controls", () => {
  it("keeps the decorative glyphs out of the button names", () => {
    render(<StepControls {...handlers} execution={null} />);
    for (const name of ["Start stepping", "Continue", "Cancel"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("counts one step as one step", () => {
    render(
      <StepControls {...handlers} execution={execution({ steps_taken: 1 })} />,
    );
    expect(screen.getByText("1 step")).toBeInTheDocument();
  });

  it("counts one emitted row as one row", () => {
    // The checkpoint line had the "s" written into it, so the first row out of
    // the tree, which is the one the reader pressed Step to see, announced
    // itself as "1 rows out".
    render(
      <StepControls {...handlers} execution={execution({ rows_so_far: 1 })} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 row out");
  });

  it("says why stepping is missing rather than removing it silently", () => {
    render(<StepControls {...handlers} execution={null} available={false} />);
    expect(screen.getByText(/needs a background thread/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
