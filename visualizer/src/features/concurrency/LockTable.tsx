/**
 * The lock table and the wait-for graph.
 *
 *   users:4.1   held by #7 exclusive        waiting: #9
 *   users:4.2   held by #9 exclusive        waiting: #7
 *
 *   wait-for:   #7 ──▶ #9 ──▶ #7      a cycle. Somebody loses.
 *
 * **Every row here is a writer.** Under MVCC a reader takes no lock at all, so
 * an empty table during a heavy read workload is the feature working rather
 * than the panel failing, which is why the counters spell out
 * "readers blocked: 0" instead of leaving it to be inferred.
 *
 * The graph is drawn as arrows rather than a node diagram. A cycle among two or
 * three transactions is legible as text and a force-directed layout of four
 * nodes is not, and the deadlock detector breaks cycles as they form, so what
 * is usually on screen is a chain rather than a loop.
 */

import { Badge, EmptyState, Field } from "@/components/primitives";
import { formatCount } from "@/lib/format";
import type { LockTableResponse } from "@/types/api";

export function LockTable({ locks }: { locks: LockTableResponse }) {
  if (locks.entries.length === 0) {
    return (
      <EmptyState
        title="Nothing is locked"
        hint="Which is the usual state. A reader never takes a lock; only two writers on the same row need one."
      />
    );
  }

  return (
    <div className="min-h-0 overflow-auto">
      <table className="w-full border-collapse font-mono text-dense">
        <caption className="sr-only">
          Rows locked right now, which transaction holds each one, and which
          transactions are waiting for it.
        </caption>
        <thead className="sticky top-0 bg-surface-sunken">
          <tr className="text-muted text-left">
            <th scope="col" className="px-2 py-1 font-medium">
              Resource
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              Held by
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              Waiting
            </th>
          </tr>
        </thead>
        <tbody>
          {locks.entries.map((entry) => (
            <tr key={entry.resource} className="border-t border-subtle">
              {/*
                The resource identifies the row, so it is the row's header
                cell. That is also what lets a screen reader announce "users:
                4.1, held by" instead of reading three bare values.
              */}
              <th
                scope="row"
                className="px-2 py-1 text-left font-normal"
                title="table : page . slot, one row"
              >
                {entry.resource}
              </th>
              <td className="px-2 py-1">
                {Object.entries(entry.holders).map(([txn, mode]) => (
                  <Badge
                    key={txn}
                    tone={mode === "exclusive" ? "danger" : "neutral"}
                    className="mr-1"
                  >
                    #{txn} {mode === "exclusive" ? "X" : "S"}
                  </Badge>
                ))}
              </td>
              <td className="px-2 py-1">
                {entry.waiters.length === 0 ? (
                  <span className="text-muted" title="Nobody is waiting">
                    —
                  </span>
                ) : (
                  entry.waiters.map((txn) => (
                    <Badge key={txn} tone="accent" className="mr-1">
                      #{txn}
                    </Badge>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {locks.wait_for.length > 0 ? (
        <div className="border-t border-subtle px-2 py-1.5 font-mono text-dense">
          <span className="text-muted">wait-for </span>
          {locks.wait_for.map((edge) => (
            <span key={edge.waiter} className="mr-3">
              #{edge.waiter}
              {/*
                The arrow was carrying the whole relation on its own. Read
                aloud, "#9 ▶ #7" is two numbers, and with three edges on the
                line they run together into one list of numbers with nothing
                saying which of them is stuck behind which. The glyph stays,
                because a cycle is legible at a glance as arrows and not as
                prose; it is hidden from assistive technology and the same
                sentence is spelled beside it.
              */}
              <span aria-hidden> ▶ </span>
              <span className="sr-only"> waits for </span>
              {edge.blockers.map((b) => `#${b}`).join(", ")}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function LockCounters({ locks }: { locks: LockTableResponse }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 p-3 sm:grid-cols-5">
      <Field label="granted" value={formatCount(locks.stats.granted)} />
      <Field
        label="waits"
        value={formatCount(locks.stats.waits)}
        title="Requests that had to block. Against 'granted' this is how much contention there actually is, rather than how much the design permits."
      />
      <Field
        label="deadlocks"
        value={formatCount(locks.stats.deadlocks)}
        title="Cycles found in the wait-for graph. Each one cost the youngest transaction in it a rollback."
      />
      <Field label="timeouts" value={formatCount(locks.stats.timeouts)} />
      <Field
        label="readers blocked"
        // Optional on the wire, and `String(undefined)` is the string
        // "undefined", which is what this printed before.
        value={formatCount(locks.readers_blocked ?? 0)}
        title="Always zero, and shown so the zero is visible. Under MVCC a reader takes no lock, so nothing could block one."
      />
    </dl>
  );
}
