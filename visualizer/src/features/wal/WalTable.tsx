/**
 * The log as what it is: a list, in order, that only ever grows at one end.
 *
 *   LSN      txn   type        page   size    ↩ prev
 *   0        1     update      4      1 KiB,
 *   1068     1     update      7      552 B   0
 *   1620     1     commit, 44 B    1068
 *
 * Newest **last**, unlike the undo log and unlike the event timeline. A log is
 * read forwards, recovery replays it forwards, and the `prev_lsn` chain only
 * makes sense pointing backwards up the page. Reversing it to match the other
 * panels would make the one thing this view is for harder to see.
 *
 * `prev_lsn` is drawn because it is the part of an ARIES record people have
 * usually read about and never seen: each record points at the same
 * transaction's previous one, so a transaction is a chain threaded through a
 * file that is otherwise strictly chronological.
 */

import {
  Badge,
  EmptyState,
  Field,
  type BadgeTone,
} from "@/components/primitives";
import {
  cn,
  formatBytes,
  formatCount,
  formatDuration,
  formatPercent,
} from "@/lib/format";
import type { WalRecordModel, WalResponse } from "@/types/api";

const TYPE_TONE: Record<string, BadgeTone> = {
  update: "neutral",
  // `ok`, not the `heap` alias it used to carry: a commit record is a settled
  // outcome, and naming it after a page type only worked because the two
  // happen to share a hue.
  commit: "ok",
  abort: "danger",
  checkpoint: "accent",
};

export function WalTable({
  wal,
  onSelectPage,
}: {
  wal: WalResponse;
  onSelectPage?: (pageId: number) => void;
}) {
  if (!wal.enabled) {
    return (
      <EmptyState
        title="No log"
        hint="This database was opened without a write-ahead log."
      />
    );
  }
  if (wal.records.length === 0) {
    return (
      <EmptyState
        title="The log is empty"
        hint="Which is what a clean shutdown or a fresh checkpoint leaves. Write a row and it starts filling."
      />
    );
  }

  const hidden = wal.total_records - wal.records.length;

  return (
    <div className="min-h-0 overflow-auto">
      {hidden > 0 ? (
        <p className="text-muted bg-surface-sunken px-2 py-1 text-label">
          Showing the last {formatCount(wal.records.length)} of{" "}
          {formatCount(wal.total_records)} records.
        </p>
      ) : null}
      <table className="w-full border-collapse font-mono text-dense">
        {/* A <table> takes its accessible name from a caption and this one had
            none, so it announced as "table" with nothing to say which. Off
            screen because the panel header directly above already says it
            there, and a second visible title would be noise. */}
        <caption className="sr-only">
          The write-ahead log, oldest record first
        </caption>
        <thead className="sticky top-0 bg-surface-sunken">
          {/* Lowercase, which is what the diagram at the top of this file has
              shown all along. The rendered header had drifted to Title Case
              and then half-way back: six Title Case cells and then "↩ prev". */}
          <tr className="text-muted text-left">
            <th scope="col" className="px-2 py-1 font-medium">
              LSN
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              txn
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              type
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              page
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              size
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              undo
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              {/* The arrow is drawn, not read: with scope= in place a reader
                  announces this header once per row, and "leftwards arrow with
                  hook" seven times is not help. */}
              <span aria-hidden="true">↩ </span>prev
            </th>
          </tr>
        </thead>
        <tbody>
          {wal.records.map((record) => (
            <Row
              key={record.lsn}
              record={record}
              durable={record.lsn < wal.flushed_lsn}
              onSelectPage={onSelectPage}
            />
          ))}
        </tbody>
      </table>
      {wal.truncated_tail ? (
        // amber-700, not the -600 this started as: at 10px the bar is 4.5:1,
        // and -600 reads 3.19:1 on the light surface against -700's 5.02:1.
        <p className="px-2 py-1 text-label text-amber-700 dark:text-amber-400">
          The last record in the file is incomplete. The process died part-way
          through writing it. Recovery stops here, which is correct.
        </p>
      ) : null}
      {wal.buffered_bytes > 0 ? (
        <p className="text-muted px-2 py-1 text-label">
          …and {formatBytes(wal.buffered_bytes)} still staged in memory, not yet
          written. A crash right now would lose exactly that much.
        </p>
      ) : null}
    </div>
  );
}

function Row({
  record,
  durable,
  onSelectPage,
}: {
  record: WalRecordModel;
  durable: boolean;
  onSelectPage?: (pageId: number) => void;
}) {
  const isUpdate = record.record_type === "update";
  return (
    <tr className={cn("border-t border-subtle", !durable && "opacity-60")}>
      <td className="text-muted px-2 py-1 tabular-nums">{record.lsn}</td>
      <td className="px-2 py-1 tabular-nums">
        {record.transaction_id === 0 ? (
          <span
            className="text-muted"
            title="Engine bookkeeping, outside any transaction"
          >
            —
          </span>
        ) : (
          `#${record.transaction_id}`
        )}
      </td>
      <td className="px-2 py-1">
        <span className="flex flex-wrap items-center gap-1">
          <Badge tone={TYPE_TONE[record.record_type] ?? "neutral"}>
            {record.record_type}
          </Badge>
          {/*
            "This record would be lost in a crash right now" is the one fact
            this panel exists to carry, and it used to travel entirely on a
            60% opacity plus a title= on the <tr>. Neither is a channel: title
            on a non-interactive row is announced by nothing, reachable by no
            keyboard and absent on touch, and opacity is weight rather than
            information. So the word is here, and the opacity stays as
            reinforcement rather than as the message.
          */}
          {durable ? null : (
            <Badge tone="warn" title="Not on the disk yet; an fsync away">
              staged
            </Badge>
          )}
        </span>
      </td>
      <td className="px-2 py-1">
        {isUpdate && onSelectPage ? (
          <button
            type="button"
            onClick={() => onSelectPage(record.page_id)}
            className="text-accent hover:underline"
            title="Open this page in the inspector"
          >
            {record.page_id}
          </button>
        ) : isUpdate ? (
          record.page_id
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
      <td className="px-2 py-1">{formatBytes(record.size)}</td>
      <td className="px-2 py-1">
        {record.before_image_size > 0 ? (
          <span title="The transaction's first write to this page, so it carries the image to roll back to">
            {formatBytes(record.before_image_size)}
          </span>
        ) : (
          <span
            className="text-muted"
            title="Redo only. This page was already captured"
          >
            —
          </span>
        )}
      </td>
      <td className="text-muted px-2 py-1 tabular-nums">
        {record.prev_lsn > 0 ? record.prev_lsn : "—"}
      </td>
    </tr>
  );
}

export function WalCounters({ wal }: { wal: WalResponse }) {
  const commitsPerSecond =
    wal.stats.mean_sync_ns > 0 ? 1e9 / wal.stats.mean_sync_ns : 0;
  const avoided =
    wal.stats.records_appended + wal.stats.records_coalesced > 0
      ? wal.stats.records_coalesced /
        (wal.stats.records_appended + wal.stats.records_coalesced)
      : 0;

  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 p-3 sm:grid-cols-4">
      <Field
        label="log size"
        value={formatBytes(wal.size_bytes)}
        title="On disk. A checkpoint takes this to zero."
      />
      <Field
        label="records"
        value={formatCount(wal.total_records)}
        title="In the file right now, not since the handle opened"
      />
      <Field
        label="fsync"
        // formatDuration, not a hand-divided microsecond figure: the unit has
        // to scale. An SSD hides the difference, but a mean sync of 8.2 ms on
        // a loaded container rendered "8200 µs" here while the recovery panel
        // one screen up printed "8.20 ms" for the same kind of measurement.
        value={
          wal.stats.syncs > 0 ? formatDuration(wal.stats.mean_sync_ns) : "—"
        }
        title="Average, over every commit. This is the expensive call."
      />
      <Field
        label="commit ceiling"
        value={
          commitsPerSecond > 0
            ? `${formatCount(Math.round(commitsPerSecond))}/s`
            : "—"
        }
        title="One second divided by the fsync. Nothing about how much work each transaction did, which is why real systems batch commits."
      />
      <Field
        label="images avoided"
        // formatPercent, which keeps the decimal that `toFixed(0)` threw
        // away. This is a coalescing rate during a bulk insert, so it moves
        // in tenths once it is high, and rounding to a whole number froze it
        // at "99%" across the whole run. The `> 0` fork went too: it existed
        // to spell "0%", which is now what the helper returns.
        value={formatPercent(avoided)}
        title="Writes that replaced a staged record for the same page instead of adding one. A bulk insert is almost all of them."
      />
      <Field label="syncs" value={formatCount(wal.stats.syncs)} />
      <Field label="checkpoints" value={formatCount(wal.stats.checkpoints)} />
      <Field
        label="reclaimed"
        value={formatBytes(wal.stats.bytes_reclaimed)}
        title="Log bytes discarded by checkpoints"
      />
    </dl>
  );
}
