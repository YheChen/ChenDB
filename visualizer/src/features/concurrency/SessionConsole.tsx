/**
 * One console: one session, one transaction, one view of the database.
 *
 *   ┌─ SESSION alice ──────── read committed ── #7 active ──┐
 *   │ [BEGIN] [COMMIT] [ROLLBACK]     snapshot xmin=7 xmax=9│
 *   │ SELECT * FROM users;                          [ Run ] │
 *   ├───────────────────────────────────────────────────────┤
 *   │ id  label                                             │
 *   │  1  ada                                               │
 *   └───────────────────────────────────────────────────────┘
 *
 * Two of these side by side is the whole demonstration. They talk to the same
 * database through the same API and differ in exactly one thing: the
 * ``?session=`` on every request. That is enough for them to hold separate
 * transactions, see different rows, and block each other.
 *
 * The snapshot is printed in the header rather than hidden in a panel, because
 * "why can't I see the row the other console just inserted" is the question
 * this whole view exists to answer, and ``xmin=7 xmax=9 active={7}`` is the
 * answer.
 */

import { useState } from "react";
import { Badge, Button, ErrorNotice, Panel } from "@/components/primitives";
import {
  useRunQuery,
  useTransactionAction,
  useTransactions,
} from "@/hooks/useEngine";
import { cn, formatValue, plural } from "@/lib/format";
import type { QueryResultModel, SessionModel } from "@/types/api";

export function SessionConsole({
  databaseId,
  session,
  info,
  defaultSql,
}: {
  databaseId: string;
  session: string;
  info: SessionModel | undefined;
  defaultSql: string;
}) {
  const [sql, setSql] = useState(defaultSql);
  const [results, setResults] = useState<QueryResultModel[] | null>(null);

  const transactions = useTransactions(databaseId, { session });
  const run = useRunQuery(databaseId, session);
  const act = useTransactionAction(databaseId, session);

  const open = transactions.data?.in_explicit_transaction ?? false;
  const busy = run.isPending || act.isPending;
  // `waiting_for` is optional on the wire (Pydantic gives it a default), so a
  // session that has never blocked may not carry the field at all.
  const waitingFor = info?.waiting_for ?? [];
  const statements = info?.statements ?? 0;
  const snapshotsTaken = info?.snapshots_taken ?? 0;
  const locksHeld = info?.locks_held ?? 0;

  return (
    <Panel
      className="h-full"
      title="Session"
      // The session name goes through `subject` rather than `title`: `title`
      // is uppercased, so this header read ALICE directly above a button
      // reading "Run as alice".
      subject={session}
      subtitle={
        info?.transaction_id
          ? `#${info.transaction_id}` +
            // The isolation level is optional on the wire, and the separator
            // used to be printed either way, leaving a trailing "#7 · ".
            (info.isolation_level ? ` · ${info.isolation_level}` : "")
          : "no transaction"
      }
      actions={
        <div className="flex items-center gap-1.5">
          <Button
            variant="primary"
            disabled={busy || open}
            onClick={() => act.mutate("begin")}
          >
            BEGIN
          </Button>
          <Button disabled={busy || !open} onClick={() => act.mutate("commit")}>
            COMMIT
          </Button>
          <Button
            variant="danger"
            disabled={busy || !open}
            onClick={() => act.mutate("rollback")}
          >
            ROLLBACK
          </Button>
        </div>
      }
    >
      <div className="flex min-h-0 flex-col">
        <div className="space-y-1 border-b border-subtle px-3 py-2 font-mono text-dense">
          {info?.snapshot ? (
            <p
              className="text-muted"
              title="The set of transactions this session can see"
            >
              snapshot {info.snapshot}
            </p>
          ) : (
            <p className="text-muted">no snapshot; nothing read yet</p>
          )}
          <p className="text-muted flex flex-wrap gap-x-3">
            <span>{plural(statements, "stmt")}</span>
            <span title="One per transaction under repeatable read, one per statement under read committed">
              {plural(snapshotsTaken, "snapshot")}
            </span>
            <span>{plural(locksHeld, "lock")}</span>
            {waitingFor.length > 0 ? (
              <Badge tone="danger">
                waiting on {waitingFor.map((t) => `#${t}`).join(", ")}
              </Badge>
            ) : null}
          </p>
        </div>

        <div className="space-y-2 p-3">
          <textarea
            value={sql}
            onChange={(event) => setSql(event.target.value)}
            spellCheck={false}
            rows={3}
            aria-label={`SQL for ${session}`}
            className={cn(
              "w-full resize-y rounded border border-subtle",
              "bg-surface-sunken px-2 py-1.5 font-mono text-dense",
              "focus:ring-1 focus:ring-accent focus:outline-none",
            )}
          />
          <Button
            variant="primary"
            disabled={busy || !sql.trim()}
            onClick={() =>
              run.mutate({ sql }, { onSuccess: (data) => setResults(data) })
            }
          >
            {run.isPending ? "Running…" : `Run as ${session}`}
          </Button>
          {run.isError ? <ErrorNotice error={run.error} /> : null}
          {act.isError ? <ErrorNotice error={act.error} /> : null}
          {act.data ? (
            <p className="text-muted font-mono text-dense">
              {act.data.message}
            </p>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-auto border-t border-subtle">
          {/*
            The blocked case said nothing at all. A dimmed button over the
            previous run's rows is indistinguishable from a click that never
            registered, and this is the one workspace built to show a statement
            waiting on another session's lock, so the sentence below is the
            demonstration rather than decoration around it. A spinner would say
            less than the sentence does.
          */}
          {run.isPending ? (
            <p className="text-muted border-b border-subtle px-3 py-2 text-dense">
              Waiting for the engine. If the other session holds this row, it
              stays here until that session commits or rolls back.
            </p>
          ) : null}
          <Results results={results} session={session} />
        </div>
      </div>
    </Panel>
  );
}

function Results({
  results,
  session,
}: {
  results: QueryResultModel[] | null;
  session: string;
}) {
  if (!results) {
    return (
      <p className="text-muted p-3 text-dense">
        Run something. Whatever comes back is what <em>this</em> session can
        see, which is not necessarily what the other one can.
      </p>
    );
  }

  const last = results[results.length - 1];
  if (!last?.returns_rows) {
    return (
      <p className="p-3 font-mono text-dense">{last?.message || "done"}</p>
    );
  }

  return (
    <table className="w-full border-collapse font-mono text-dense">
      {/*
        Two of these tables sit side by side holding different rows of the same
        table, which is the entire point of the workspace and is carried
        visually by which half of the split the table is in. The caption is
        what carries it to anyone not reading the layout.
      */}
      <caption className="sr-only">Rows {session} can see</caption>
      <thead className="sticky top-0 bg-surface-sunken">
        <tr className="text-muted text-left">
          {last.columns.map((column) => (
            <th key={column.name} scope="col" className="px-2 py-1 font-medium">
              {column.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {last.rows.map((row, index) => (
          <tr key={index} className="border-t border-subtle">
            {row.map((value, column) => (
              <td key={column} className="px-2 py-1">
                {formatValue(value)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
