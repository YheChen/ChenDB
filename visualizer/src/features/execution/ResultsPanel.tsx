/**
 * Query results, with the cost of producing them.
 *
 * The footer is the point: rows scanned versus rows returned is what makes a
 * missing index visible, and an index scan is what closes the gap.
 */

import { Badge, EmptyState, Panel, Spinner } from "@/components/primitives";
import { isApiRequestError } from "@/lib/api";
import {
  cn,
  formatCount,
  formatDuration,
  formatValue,
  plural,
} from "@/lib/format";
import { RUN_CHORD } from "@/features/sql/runChord";
import type { PlanModel, QueryResultModel } from "@/types/api";

/**
 * Rows past this are summarised rather than drawn.
 *
 * This is the one panel the user types arbitrary SQL into, and nothing between
 * the editor and the DOM had a ceiling. The server's own is
 * `max_rows_per_query = 10_000`, and `api.runQuery` only sends a lower
 * `max_rows` when a caller passes one, which only the three demo buttons do; a
 * four-column SELECT at the server ceiling is roughly 70,000 elements built in
 * one synchronous render. Every other list view here already declares its
 * number and says what it hid: `MAX_FRAMES_DRAWN`, `MAX_BYTES_RENDERED`, the
 * event timeline's last 500, the paginated records table. This one did not.
 *
 * The footer below is deliberately *not* capped with it. Those counters report
 * what the engine did, and they stay true about the whole result.
 */
const MAX_ROWS_DRAWN = 500;

/**
 * How the chosen plan reads its tables, `seq scan`, `index scan`, or both.
 *
 * Read off the plan rather than assumed. This badge was the literal string
 * "seq scan" from Milestone 3 until Milestone 16, so every index scan the
 * planner chose from Milestone 5 onward was mislabelled, and every join from
 * Milestone 13 was reported by only one of its two sides.
 */
function accessPath(plan: PlanModel | null | undefined): string | null {
  if (!plan) return null;
  const scans = plan.nodes
    .map((node) => node.operator_type)
    .filter((type) => type.endsWith("Scan"));
  if (scans.length === 0) return null;
  const kinds = [...new Set(scans)].map((type) =>
    type === "IndexScan" ? "index scan" : "seq scan",
  );
  // A join can read one side each way, and saying so is the interesting part.
  return [...new Set(kinds)].sort().join(" + ");
}

export function ResultsPanel({
  results,
  isPending,
  error,
  onSelectPage,
}: {
  results: QueryResultModel[] | undefined;
  isPending: boolean;
  error: unknown;
  onSelectPage?: (pageId: number) => void;
}) {
  const last = results?.at(-1);

  const subtitle = () => {
    if (isPending) return "running…";
    if (!results) return undefined;
    if (results.length > 1) return `${results.length} statements`;
    return last?.returns_rows
      ? plural(last.rows_returned, "row")
      : last?.message;
  };

  return (
    <Panel
      title="Results"
      subtitle={subtitle()}
      className="h-full"
      bodyClassName="flex flex-col"
    >
      {error ? (
        <QueryError error={error} />
      ) : isPending && !results ? (
        // Only on the first run. A re-run keeps the previous rows on screen
        // rather than blanking them, which is what the "running…" subtitle is
        // for; the panel used to say "Nothing run yet" while a query ran.
        <Spinner label="Running the statement" />
      ) : !results ? (
        <EmptyState
          title="Nothing run yet"
          hint={`Write a statement and press ${RUN_CHORD}. A script runs every statement and reports each one.`}
        />
      ) : (
        <div className="scroll-thin min-h-0 flex-1 overflow-auto">
          {results.map((result, index) => (
            <StatementResult
              key={index}
              result={result}
              index={index}
              showHeading={results.length > 1}
              onSelectPage={onSelectPage}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

function QueryError({ error }: { error: unknown }) {
  // The transport throws `ApiRequestError`, which carries the server's own
  // error code, and exports `isApiRequestError` to ask for it. This site used
  // to rebuild that shape by hand with a `"code" in error` structural cast,
  // which accepts any object that happens to have a `code` property: the one
  // class the project defines, exports and tests, spelled out a second time
  // and more loosely. This is the only site in the tree that reads `code`.
  const api = isApiRequestError(error) ? error : null;
  const code = api?.code ?? "Error";
  const message =
    api?.message ?? (error instanceof Error ? error.message : String(error));

  return (
    <div role="alert" className="p-3">
      <p className="mb-1 font-mono text-dense font-semibold text-red-700 dark:text-red-300">
        {code}
      </p>
      <p className="text-dense text-red-700 dark:text-red-300">{message}</p>
    </div>
  );
}

function StatementResult({
  result,
  index,
  showHeading,
  onSelectPage,
}: {
  result: QueryResultModel;
  index: number;
  showHeading: boolean;
  onSelectPage?: (pageId: number) => void;
}) {
  return (
    <section className="border-b border-subtle last:border-b-0">
      {showHeading ? (
        <header className="surface-sunken flex items-baseline gap-2 px-3 py-1">
          <span className="text-muted font-mono text-label">{index + 1}</span>
          <span className="font-mono text-dense font-semibold">
            {result.statement_kind.replace("Statement", "")}
          </span>
          {result.message ? (
            <span className="text-muted truncate text-dense">
              {result.message}
            </span>
          ) : null}
        </header>
      ) : null}

      {result.returns_rows ? (
        <RowTable
          result={result}
          label={
            showHeading ? `Results of statement ${index + 1}` : "Query results"
          }
          onSelectPage={onSelectPage}
        />
      ) : (
        <p className="text-muted px-3 py-2 text-dense">
          {result.message || "done"}
          {result.rows_affected > 0
            ? ` · ${plural(result.rows_affected, "row")} affected`
            : ""}
        </p>
      )}

      <CostFooter result={result} />
    </section>
  );
}

function RowTable({
  result,
  label,
  onSelectPage,
}: {
  result: QueryResultModel;
  /** The table's accessible name. A script produces several of these. */
  label: string;
  onSelectPage?: (pageId: number) => void;
}) {
  if (result.rows.length === 0) {
    return (
      <p className="text-muted px-3 py-3 text-dense">
        No rows matched.{" "}
        {result.rows_scanned > 0
          ? `${plural(result.rows_scanned, "row")} scanned, all filtered out. Remember a NULL comparison is unknown, not true.`
          : "The table is empty."}
      </p>
    );
  }

  const hasRecordIds = result.record_ids.length === result.rows.length;
  const drawn = result.rows.slice(0, MAX_ROWS_DRAWN);
  const hidden = result.rows.length - drawn.length;

  return (
    <>
      <table
        aria-label={label}
        className="w-full border-collapse text-left text-xs"
      >
        <thead className="surface-sunken sticky top-0 z-10">
          <tr className="border-b border-subtle">
            <th scope="col" className="text-muted px-2 py-1 font-medium">
              #
            </th>
            {hasRecordIds ? (
              <th
                scope="col"
                className="text-muted px-2 py-1 font-medium"
                title="Physical address: (page, slot). PostgreSQL calls this a ctid."
              >
                rid
              </th>
            ) : null}
            {result.columns.map((column) => (
              <th
                scope="col"
                key={column.name}
                className="px-2 py-1 font-medium"
              >
                {column.name}
                <span className="text-muted ml-1.5 font-mono text-label font-normal">
                  {column.type ?? "?"}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {drawn.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              className="border-b border-subtle hover:bg-surface-sunken"
            >
              <td className="text-muted px-2 py-1 font-mono text-label">
                {rowIndex + 1}
              </td>
              {hasRecordIds ? (
                <td className="px-2 py-1">
                  {/*
                    Underlined, not merely accent-coloured: this is the one
                    control inside the table, and colour alone does not say so
                    to a reader who cannot separate it from the text beside it.
                  */}
                  <button
                    type="button"
                    onClick={() =>
                      onSelectPage?.(result.record_ids[rowIndex]!.page_id)
                    }
                    title={`Inspect page ${result.record_ids[rowIndex]!.page_id}`}
                    className="font-mono text-label text-accent underline decoration-dotted underline-offset-2 hover:decoration-solid"
                  >
                    ({result.record_ids[rowIndex]!.page_id},
                    {result.record_ids[rowIndex]!.slot_id})
                  </button>
                </td>
              ) : null}
              {row.map((value, columnIndex) => (
                <td
                  key={columnIndex}
                  className={cn(
                    "px-2 py-1 font-mono",
                    value === null && "text-muted italic",
                  )}
                >
                  {formatValue(value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {hidden > 0 ? (
        <p className="text-muted px-2 py-1.5 text-label">
          …and {plural(hidden, "row")} not drawn. The counters below are for the
          whole result; add a LIMIT to narrow it.
        </p>
      ) : null}
    </>
  );
}

function CostFooter({ result }: { result: QueryResultModel }) {
  return (
    <footer className="text-muted flex flex-wrap items-center gap-3 px-3 py-1.5 font-mono text-label">
      {result.returns_rows ? (
        <>
          <span title="Rows the scan produced before any filtering">
            scanned {formatCount(result.rows_scanned)}
          </span>
          <span title="Rows a filter dropped because the predicate was not exactly TRUE">
            rejected {formatCount(result.rows_rejected)}
          </span>
          <span>returned {formatCount(result.rows_returned)}</span>
        </>
      ) : (
        <span>affected {formatCount(result.rows_affected)}</span>
      )}
      <span title="Page reads and writes this statement caused. A read served from the buffer pool costs about a third of a miss.">
        pages {formatCount(result.pages_read)}r
        {result.pages_written > 0
          ? ` ${formatCount(result.pages_written)}w`
          : ""}
      </span>
      <span>{formatDuration(result.duration_ns)}</span>
      {result.truncated ? (
        // The engine stopped early at its own ceiling. Worth seeing, but the
        // rows that did arrive are real, so this is not a failure.
        <Badge tone="warn" title="The row ceiling cut this result short">
          truncated
        </Badge>
      ) : null}
      {result.cancelled ? <Badge tone="muted">cancelled</Badge> : null}
      {accessPath(result.plan) ? (
        <Badge
          tone="neutral"
          title="The access path the planner actually chose. An index scan needs an index covering the predicate and a cost model that believes it is cheaper. EXPLAIN shows what it rejected."
        >
          {accessPath(result.plan)}
        </Badge>
      ) : null}
    </footer>
  );
}
