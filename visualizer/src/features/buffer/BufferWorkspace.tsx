/**
 * The buffer pool workspace.
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │ hit rate · resident · evictions · reads and writes avoided   │
 *   ├──────────────────────────────────────────────────────────────┤
 *   │ workloads:  [ scan ] [ scan twice ] [ point lookups ] [ … ]  │
 *   ├──────────────────────────────────────────────────────────────┤
 *   │                    the frame grid                            │
 *   └──────────────────────────────────────────────────────────────┘
 *
 * The workloads are the point. A cache's behaviour is only legible when you can
 * *cause* it: run a scan twice and watch the second one hit; run a scan of a
 * table bigger than the pool and watch it hit nothing at all, because every page
 * it wants was evicted by the pages behind it. That last one, sequential
 * flooding, is the reason real systems do not use plain LRU, and it is far
 * more convincing to watch than to read.
 *
 * Each button runs real SQL through the ordinary query endpoint. Nothing here
 * is simulated.
 */

import { useState } from "react";
import {
  Button,
  ErrorNotice,
  Panel,
  QueryState,
} from "@/components/primitives";
import { useBufferPool, useCatalog, useRunQuery } from "@/hooks/useEngine";
import { WORKLOADS } from "@/lib/demoSql";
import { formatPercent } from "@/lib/format";
import { FrameGrid, PoolCounters } from "./FrameGrid";

export function BufferWorkspace({
  databaseId,
  selectedPageId,
  onSelectPage,
}: {
  databaseId: string;
  /** The page the inspector is on, so the frame holding it can be marked. */
  selectedPageId?: number | null;
  onSelectPage?: (pageId: number) => void;
}) {
  const [live, setLive] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const pool = useBufferPool(databaseId, {
    refetchInterval: live ? 800 : false,
  });
  const catalog = useCatalog(databaseId);
  const run = useRunQuery(databaseId);

  const table = catalog.data?.tables[0]?.name ?? null;

  return (
    <div className="flex min-h-0 w-full flex-col gap-2">
      <Panel
        title="Buffer pool"
        subtitle={
          pool.data
            ? `${pool.data.resident}/${pool.data.capacity} frames · ` +
              // Through the shared helper rather than a local toFixed, which
              // is what let this read 94% while the counter inside this very
              // panel read 93.8%: one field, two precisions, both on screen.
              `${formatPercent(pool.data.stats.hit_rate)} hit rate`
            : undefined
        }
        actions={
          <Button onClick={() => setLive((on) => !on)} aria-pressed={live}>
            {live ? "Pause polling" : "Resume polling"}
          </Button>
        }
      >
        <QueryState query={pool} loading="Reading the pool">
          {(data) => <PoolCounters pool={data} />}
        </QueryState>
      </Panel>

      <Panel title="Workloads" subject={table ?? undefined}>
        <div className="space-y-2 p-3">
          {!table ? (
            <p className="text-muted text-dense">
              Create a table and insert some rows first. The pool has nothing to
              cache until the engine reads something.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {WORKLOADS.map((workload) => (
                  <Button
                    key={workload.id}
                    title={workload.hint}
                    disabled={run.isPending}
                    onClick={() => {
                      setNote(workload.hint);
                      run.mutate({ sql: workload.sql(table), maxRows: 1 });
                    }}
                  >
                    {workload.label}
                  </Button>
                ))}
              </div>
              {note ? <p className="text-muted text-dense">{note}</p> : null}
              {run.isError ? <ErrorNotice error={run.error} /> : null}
            </>
          )}
        </div>
      </Panel>

      <div className="min-h-0 flex-1">
        <Panel
          title="Frames"
          subtitle={
            pool.data
              ? `${pool.data.page_size} B per page · coldest is evicted next`
              : undefined
          }
          className="h-full"
        >
          {/*
            This panel used to answer a failed `pool` fetch with an EmptyState
            reading "Unavailable" while the panel fifty lines above answered the
            same failure of the same query with an ErrorNotice. A failure is not
            an absence: the engine's message and a retry are what the reader
            needs, so both go through QueryState and both now say so.
          */}
          <QueryState query={pool} loading="Reading the pool">
            {(data) => (
              // The selected page reaches the grid from the page root, which
              // it did not before: `FrameGrid` has always taken the prop and
              // nothing ever passed it, so the ring marking "this frame holds
              // the page you are inspecting" never once rendered. It is the
              // only thing tying the grid back to the inspector, and it is
              // needed because frames are drawn in frame order, which is not
              // page order and changes under you while the pool is polled.
              <FrameGrid
                pool={data}
                selectedPageId={selectedPageId}
                onSelectPage={onSelectPage}
              />
            )}
          </QueryState>
        </Panel>
      </div>
    </div>
  );
}
