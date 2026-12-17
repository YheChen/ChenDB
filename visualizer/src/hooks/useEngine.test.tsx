/**
 * What a write invalidates, and what a read deliberately does not.
 *
 * These are the two halves of one decision that nothing else in the suite
 * covers. Fourteen panels read through this module, and every one of them goes
 * stale silently when the decision is wrong: there is no error, no empty
 * state, just a catalog that still lists four tables after you created a
 * fifth. That failure is invisible to a component test, which is why it
 * survived here.
 *
 * Two bugs these exist for, both found by reading rather than by failing:
 *
 *   * the gate was `rows_affected > 0`, which the engine sets only for INSERT,
 *     UPDATE and DELETE, so `CREATE TABLE` and `BEGIN` refreshed nothing;
 *   * the invalidation list omitted `databases`, so the file size printed
 *     beside each name never moved between a create and a delete.
 */

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { httpTransport, setTransport, type Transport } from "@/lib/transport";
import type { QueryResultModel } from "@/types/api";
import { queryKeys, useRunQuery } from "./useEngine";

/**
 * A statement outcome with every counter at zero, overridden per test.
 *
 * Zero is the honest default: it is what the engine reports for a `SELECT`,
 * and it is what it reports for `BEGIN`, which is the whole difficulty.
 */
function outcome(over: Partial<QueryResultModel> = {}): QueryResultModel {
  return {
    statement_kind: "SelectStatement",
    returns_rows: true,
    message: "",
    columns: [],
    rows: [],
    record_ids: [],
    plan: null,
    rows_returned: 0,
    rows_affected: 0,
    rows_scanned: 0,
    rows_rejected: 0,
    pages_read: 0,
    pages_written: 0,
    duration_ns: 1,
    truncated: false,
    cancelled: false,
    ...over,
  };
}

/** A transport that answers the query endpoint with whatever is handed in. */
function transportReturning(results: QueryResultModel[]): Transport {
  return {
    kind: "wasm",
    request: <T,>() => Promise.resolve(results as T),
    subscribe: () => () => {},
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  /** Every key `invalidateQueries` was asked for, as its leading resource. */
  const resources = () =>
    invalidate.mock.calls.map((call) => String(call[0]?.queryKey?.[0]));
  return { wrapper, invalidate, resources };
}

/** Run one script through `useRunQuery` and report what it invalidated. */
async function runReturning(results: QueryResultModel[]) {
  const { wrapper, invalidate, resources } = harness();
  setTransport(transportReturning(results));
  const { result } = renderHook(() => useRunQuery("demo"), { wrapper });
  result.current.mutate({ sql: "irrelevant, the transport is fixed" });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return { invalidate, resources };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  setTransport(httpTransport);
  vi.restoreAllMocks();
});

describe("what running SQL refreshes", () => {
  it("refreshes nothing after a read, so a SELECT is not a refetch storm", async () => {
    const { invalidate } = await runReturning([outcome()]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refreshes the catalog after DDL, which writes pages but no rows", async () => {
    // Measured on the engine: CREATE TABLE reports rows_affected 0 and
    // pages_written 6. Gating on rows alone left the new table invisible.
    const { resources } = await runReturning([
      outcome({
        statement_kind: "CreateTableStatement",
        returns_rows: false,
        pages_written: 6,
      }),
    ]);
    expect(resources()).toContain("catalog");
  });

  it("refreshes after transaction control, which writes nothing at all", async () => {
    // BEGIN reports 0 rows and 0 pages, and still has to move the transaction
    // panel: it is the one write the counters cannot see.
    const { resources } = await runReturning([
      outcome({ statement_kind: "BeginStatement", returns_rows: false }),
    ]);
    expect(resources()).toContain("transactions");
  });

  it("refreshes after a write that only touched rows", async () => {
    const { resources } = await runReturning([
      outcome({
        statement_kind: "InsertStatement",
        returns_rows: false,
        rows_affected: 1,
        pages_written: 1,
      }),
    ]);
    expect(resources()).toContain("records");
  });

  it("refreshes when any statement in the script wrote, not only the last", async () => {
    const { resources } = await runReturning([
      outcome({ statement_kind: "CreateTableStatement", pages_written: 6 }),
      outcome(),
    ]);
    expect(resources()).toContain("catalog");
  });

  it("refreshes the database list, which carries the size on disk", async () => {
    const { resources } = await runReturning([
      outcome({ statement_kind: "InsertStatement", rows_affected: 1 }),
    ]);
    expect(resources()).toContain(queryKeys.databases[0]);
  });
});
