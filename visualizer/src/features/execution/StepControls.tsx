/**
 * Step-through controls and the current checkpoint.
 *
 * Every button maps to one API call on a real execution that is genuinely
 * blocked on a condition variable inside the engine, nothing here is simulated
 * or replayed from a recording.
 *
 *   Step            pause at the very next checkpoint of any kind
 *   Next row        run until a row comes out of the top of the tree
 *   Next page read  run until the storage engine reads a page
 *   Continue        run to completion
 *   Cancel          unwind the operator tree and release the database lock
 *
 * Cancel is always enabled while an execution is live, because a paused query
 * holds its database's lock and cancelling is the only way to get it back.
 *
 * ## The two live regions
 *
 * Pressing Step changes four things on screen and, until recently, announced
 * none of them: only the error path had a region, so somebody driving the one
 * control this workspace exists for heard nothing at all unless it failed.
 *
 * Both regions are in the DOM from the first render, holding nothing, rather
 * than appearing along with their first value. A region that is inserted at
 * the same moment it gains text is the case assistive technology routinely
 * misses, and the empty wrapper is free: it draws no box and the vertical
 * rhythm is margins on the children rather than a `gap` on the column.
 *
 * They are split because they change at different rates. The checkpoint moves
 * on every Step, and is the announcement the reader pressed the button for;
 * the state moves a handful of times across a whole execution. The steps
 * counter is in neither, because "41 steps" on the front of every
 * announcement is how a live region gets switched off.
 */

import { Badge, Button, type BadgeTone } from "@/components/primitives";
import { plural } from "@/lib/format";
import type { ResumeModeName } from "@/lib/api";
import type { ExecutionDetail } from "@/types/api";

/**
 * Execution state as a role, not a colour.
 *
 * Three of these rows used to carry a `dark:` foreground and three did not,
 * inside one object literal, so `running` and `pending` rendered at 2.99:1 and
 * 4.03:1 on 10px text, and `running` is exactly what a reader is looking at
 * while they drive this panel. The shared tones are measured in both themes.
 */
const STATE_TONE: Record<string, BadgeTone> = {
  pending: "muted",
  running: "warn",
  paused: "info",
  finished: "ok",
  cancelled: "muted",
  failed: "danger",
};

/** What each checkpoint kind means, shown as a tooltip. */
const KIND_HELP: Record<string, string> = {
  operator_open:
    "An operator acquired its resources. Children open before their parents.",
  operator_next:
    "An operator was asked for a row. These travel DOWN the tree: the root asks its child, which asks its own child.",
  row_emitted:
    "A row came OUT of an operator. These travel UP: the scan produces, the filter passes it on, the projection reshapes it.",
  operator_close: "An operator released its resources.",
  page_read:
    "The storage engine read a page from disk. Reported through the diagnostics bus, so the pager knows nothing about stepping.",
};

const RESUME_BUTTONS: { mode: ResumeModeName; label: string; title: string }[] =
  [
    {
      mode: "step",
      label: "Step",
      title: "Pause at the next checkpoint of any kind",
    },
    {
      mode: "until_row",
      label: "Next row",
      title: "Run until a row is emitted",
    },
    {
      mode: "until_page_read",
      label: "Next page",
      title: "Run until the storage engine reads a page",
    },
  ];

export function StepControls({
  execution,
  isPending,
  onStart,
  onResume,
  onCancel,
  canStart,
  available = true,
}: {
  execution: ExecutionDetail | null;
  isPending: boolean;
  onStart: () => void;
  onResume: (mode: ResumeModeName) => void;
  onCancel: () => void;
  canStart: boolean;
  /** False in the WASM build. See the note rendered below. */
  available?: boolean;
}) {
  if (!available) {
    // Said out loud rather than silently removed. A reader who knows the
    // feature exists should find out why it is not here, and a reader who does
    // not learns something about what a browser cannot do.
    return (
      <div className="text-muted border-b border-subtle px-3 py-2 text-dense">
        Step-through needs a background thread to pause an execution on, and
        this build runs the engine inside the browser tab, which has none. Plans
        and costs below are real; only the stepping is missing.{" "}
        <span className="whitespace-nowrap">Run the server to step.</span>
      </div>
    );
  }

  const live = execution !== null && execution.state === "paused";
  const terminal =
    execution !== null &&
    ["finished", "cancelled", "failed"].includes(execution.state);

  return (
    <div className="flex flex-col border-b border-subtle p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="primary"
          onClick={onStart}
          disabled={!canStart || isPending || live}
          title="Start a stepped execution, paused at its first checkpoint"
        >
          <span aria-hidden>▶</span> Start stepping
        </Button>

        <span className="mx-1 h-5 w-px bg-subtle" />

        {RESUME_BUTTONS.map((button) => (
          <Button
            key={button.mode}
            onClick={() => onResume(button.mode)}
            disabled={!live || isPending}
            title={button.title}
          >
            {button.label}
          </Button>
        ))}
        <Button
          onClick={() => onResume("continue")}
          disabled={!live || isPending}
          title="Run to completion without pausing"
        >
          <span aria-hidden>⏭</span> Continue
        </Button>
        <Button
          variant="danger"
          onClick={onCancel}
          disabled={execution === null || terminal || isPending}
          title="Unwind the operator tree and release the database lock"
        >
          <span aria-hidden>✕</span> Cancel
        </Button>

        <div className="flex-1" />

        {execution ? (
          <span className="text-muted font-mono text-label">
            {plural(execution.steps_taken, "step")}
          </span>
        ) : null}
        <span aria-live="polite" aria-atomic="true">
          {execution ? (
            <Badge tone={STATE_TONE[execution.state] ?? "neutral"}>
              {execution.state}
            </Badge>
          ) : null}
        </span>
      </div>

      <div role="status">
        {execution?.pause_kind ? (
          <div className="surface-sunken mt-2 flex flex-wrap items-baseline gap-2 rounded p-2">
            <Badge tone="accent" title={KIND_HELP[execution.pause_kind]}>
              {execution.pause_kind}
            </Badge>
            {execution.pause_operator_id ? (
              <span className="font-mono text-dense font-semibold">
                {execution.pause_operator_id}
              </span>
            ) : null}
            <span className="text-muted min-w-0 flex-1 truncate font-mono text-dense">
              {execution.pause_detail}
            </span>
            <span className="text-muted font-mono text-label">
              {plural(execution.rows_so_far, "row")} out
            </span>
          </div>
        ) : null}
      </div>

      {execution?.error ? (
        <p
          role="alert"
          className="mt-2 rounded bg-red-500/10 p-2 font-mono text-dense text-red-700 dark:text-red-300"
        >
          {execution.error}
        </p>
      ) : null}

      {execution === null ? (
        <p className="text-muted mt-2 text-dense">
          Stepping runs the query on its own thread and blocks it at each
          checkpoint. Watch <code>next()</code> travel down the tree and rows
          travel back up.
        </p>
      ) : null}
    </div>
  );
}
