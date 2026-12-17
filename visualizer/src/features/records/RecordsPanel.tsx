/**
 * Every row of one table, read straight off the heap.
 *
 * This panel never plans anything: it is a sequential scan with an offset
 * window, which is why the footer reports rows scanned, pages read and elapsed
 * time beside a "seq scan" badge. The same SELECT run in the Execution
 * workspace goes through the planner and may read an index instead, and the
 * difference between the two footers is the point of showing them at all.
 */

import { useState } from "react";
import {
  Badge,
  Button,
  EmptyState,
  Panel,
  QueryState,
} from "@/components/primitives";
import { useDeleteRecord, useRecords } from "@/hooks/useEngine";
import { cn, formatCount, formatDuration, formatValue } from "@/lib/format";

const PAGE_SIZE_OPTIONS = [25, 50, 100, 250];

/**
 * The panel is split so the body can be remounted when the table changes.
 *
 * `useRecords` keeps the previous query's data as placeholder data, which is
 * what makes paging feel instant instead of blanking between pages. Across a
 * *table* change it did something else: the rows of the table you had just
 * left were drawn under the new table's heading, under the new table's column
 * names, with the per-row delete button already rebound to the new table. A
 * click inside that window sent one table's record id to another table's
 * delete endpoint, and the engine does not catch it either, because `heap.get`
 * resolves a page by global id without checking it belongs to this heap's
 * chain. The row would be tombstoned in one table while index entries came out
 * of the other, decoded against the wrong schema.
 *
 * Keying the body on the database and the table is what stops that tree
 * existing at all: a new key is a new component with a new query observer, and
 * a new observer has no previous data to stand in. Paging keeps its
 * placeholder, because changing the offset does not change the key, and the
 * offset reset that used to need an effect comes free with the remount.
 */
export function RecordsPanel({
  databaseId,
  table,
  onSelectPage,
}: {
  databaseId: string | null;
  table: string | null;
  onSelectPage: (pageId: number) => void;
}) {
  if (!databaseId) {
    return (
      <Panel title="Rows" className="h-full">
        <EmptyState title="No database open" />
      </Panel>
    );
  }

  if (!table) {
    return (
      <Panel title="Rows" className="h-full">
        <EmptyState
          title="No table selected"
          hint="Pick one from the catalog, or run CREATE TABLE in the Execution workspace."
        />
      </Panel>
    );
  }

  return (
    <RecordsTable
      key={`${databaseId}/${table}`}
      databaseId={databaseId}
      table={table}
      onSelectPage={onSelectPage}
    />
  );
}

function RecordsTable({
  databaseId,
  table,
  onSelectPage,
}: {
  databaseId: string;
  table: string;
  onSelectPage: (pageId: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(50);
  const query = useRecords(databaseId, table, offset, limit);
  const remove = useDeleteRecord(databaseId, table);

  return (
    <Panel
      title="Rows"
      subject={table}
      subtitle={
        query.data
          ? `${formatCount(query.data.returned)} shown from offset ` +
            // The offset is the number in this sentence that actually grows:
            // paging a 50-row window into a large heap reaches five digits
            // while `returned` stays at 50, and it was the unseparated one.
            formatCount(query.data.offset)
          : undefined
      }
      className="h-full"
      bodyClassName="flex flex-col"
      actions={
        <>
          <select
            aria-label="Rows per page"
            value={limit}
            onChange={(event) => {
              setLimit(Number(event.target.value));
              setOffset(0);
            }}
            className="surface-sunken rounded border border-subtle px-1.5 py-0.5 text-dense"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size} rows
              </option>
            ))}
          </select>
          <Button
            onClick={() => setOffset((current) => Math.max(0, current - limit))}
            disabled={offset === 0}
          >
            ← Prev
          </Button>
          <Button
            onClick={() => setOffset((current) => current + limit)}
            disabled={!query.data?.has_more}
          >
            Next →
          </Button>
        </>
      }
    >
      <QueryState
        query={query}
        loading="Scanning"
        empty={{
          when: (data) => data.rows.length === 0,
          title: "No rows",
          hint: "Run an INSERT in the Execution workspace to watch a row land in a heap page.",
        }}
      >
        {(data) => (
          <>
            <div className="scroll-thin min-h-0 flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">
                  Rows of {table}, in the order the heap stores them
                </caption>
                <thead className="surface-sunken sticky top-0 z-10">
                  <tr className="border-b border-subtle">
                    <th
                      scope="col"
                      className="text-muted px-2 py-1.5 font-medium"
                    >
                      #
                    </th>
                    <th
                      scope="col"
                      className="text-muted px-2 py-1.5 font-medium"
                      title="Physical address: (page, slot). PostgreSQL calls this a ctid."
                    >
                      rid
                    </th>
                    {data.columns.map((column) => (
                      <th
                        key={column.name}
                        scope="col"
                        className="px-2 py-1.5 font-medium"
                      >
                        <span>{column.name}</span>
                        {/* Spelled out, not encoded. This said "¬∅", which is
                            notation no database tool uses and nothing in the
                            app explained, while the Table panel one row up
                            already renders the same constraint as the words
                            NOT NULL. */}
                        <span className="text-muted ml-1.5 font-mono text-label font-normal">
                          {column.type}
                          {column.primary_key ? " PK" : ""}
                          {column.nullable ? "" : " NOT NULL"}
                        </span>
                      </th>
                    ))}
                    <th scope="col" className="w-8">
                      <span className="sr-only">Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, index) => (
                    <tr
                      key={`${row.record_id.page_id}-${row.record_id.slot_id}`}
                      className="border-b border-subtle hover:bg-surface-sunken"
                    >
                      <td className="text-muted px-2 py-1 font-mono text-label">
                        {offset + index + 1}
                      </td>
                      <td className="px-2 py-1">
                        <button
                          type="button"
                          onClick={() => onSelectPage(row.record_id.page_id)}
                          title={`Inspect page ${row.record_id.page_id}`}
                          // accent-strong rather than accent: the row turns
                          // sunken on hover, where plain accent reads 4.40:1.
                          className="font-mono text-label text-accent-strong hover:underline"
                        >
                          ({row.record_id.page_id},{row.record_id.slot_id})
                        </button>
                      </td>
                      {row.values.map((value, columnIndex) => (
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
                      <td className="px-1 py-1">
                        <button
                          type="button"
                          aria-label={`Delete row at page ${row.record_id.page_id} slot ${row.record_id.slot_id}`}
                          onClick={() =>
                            remove.mutate({
                              pageId: row.record_id.page_id,
                              slotId: row.record_id.slot_id,
                            })
                          }
                          className="text-muted px-1 hover:text-red-600"
                          title="Tombstone this row"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <footer className="text-muted flex shrink-0 flex-wrap items-center gap-3 border-t border-subtle px-3 py-1.5 font-mono text-label">
              <span title="Rows the heap scan touched, including any skipped by the offset">
                scanned {formatCount(data.rows_scanned)}
              </span>
              <span>returned {formatCount(data.returned)}</span>
              <span title="Page reads this request caused. A hit served from the buffer pool costs about a third of a miss; the Buffer pool workspace shows which.">
                pages read {formatCount(data.pages_read)}
              </span>
              <span>{formatDuration(data.duration_ns)}</span>
              <Badge
                tone="neutral"
                title="This panel always reads the heap in physical order. An index scan is chosen by the planner, which only sees SQL. Run a SELECT in the Execution workspace to see one."
              >
                seq scan
              </Badge>
            </footer>
          </>
        )}
      </QueryState>
    </Panel>
  );
}
