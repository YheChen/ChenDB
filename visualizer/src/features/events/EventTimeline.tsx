/**
 * The live event timeline.
 *
 * Diagnostic events arrive over the WebSocket as the engine works. Each row is
 * one thing the storage engine actually did, a page read, an allocation, a
 * record insert, with the numbers it reported.
 *
 * ## The one live region, and why it is not the banner
 *
 * The dropped-events banner used to carry `role="status"`, which implies
 * `aria-live="polite"`, and its text leads with a running count. The stream
 * flushes every 100ms and raises that count on every flush that overflows the
 * ring buffer, so the banner re-announced up to ten times a second for as long
 * as the engine was outrunning the client: a polite queue that never drains,
 * during the exact workload where the user can least afford it. The event list
 * below it was correctly left un-live, so the restraint was applied to the
 * obvious case and missed on the one that fires.
 *
 * What a reader needs is the transition, not the running total. The banner is
 * ordinary text now and a separate hidden region carries one fixed sentence,
 * mounted only while events are being dropped. Its text never changes while it
 * is mounted, so it announces once.
 */

import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  EmptyState,
  Panel,
  type BadgeTone,
} from "@/components/primitives";
import type { ConnectionState } from "@/hooks/useEventStream";
import {
  formatCount,
  formatDuration,
  formatTimestamp,
  formatValue,
  plural,
} from "@/lib/format";
import type { TraceRecordModel } from "@/types/api";

/**
 * Categories are whatever the engine emits, so this is a lookup with a
 * fallback rather than an exhaustive map. The fallback used to be a bare
 * `bg-zinc-500/15`, which set a background and no foreground at all.
 */
const CATEGORY_TONE: Record<string, BadgeTone> = {
  lifecycle: "structural",
  storage: "info",
  record: "ok",
};

const CONNECTION_LABEL: Record<
  ConnectionState,
  { text: string; tone: BadgeTone }
> = {
  idle: { text: "idle", tone: "muted" },
  connecting: { text: "connecting", tone: "warn" },
  open: { text: "live", tone: "ok" },
  reconnecting: { text: "reconnecting", tone: "warn" },
  closed: { text: "disconnected", tone: "danger" },
  error: { text: "error", tone: "danger" },
};

/** Fields worth surfacing inline, in the order they read best.
 *
 * A whitelist rather than every field, because an event carries whatever its
 * emitter knew and most of it is noise on one line. New event types add their
 * distinguishing fields here; anything omitted is still in the expanded view.
 */
const SUMMARY_KEYS = [
  "index_name",
  "key",
  "low",
  "high",
  "promoted_key",
  "page_id",
  "new_page_id",
  "sibling_page_id",
  "child_page_id",
  "slot_id",
  "file_offset",
  "length",
  "page_type",
  "action",
  "source",
  "found",
  "matches",
  "rows_emitted",
  "pages_scanned",
  "pages_visited",
  "leaves_visited",
  "depth",
  "is_root_split",
  "reclaimed_bytes",
  "duration_ns",
];

function summarize(event: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of SUMMARY_KEYS) {
    const value = event[key];
    if (value === undefined || value === null) continue;
    if (key === "duration_ns" && typeof value === "number") {
      parts.push(formatDuration(value));
    } else {
      parts.push(`${key}=${formatValue(value)}`);
    }
  }
  return parts.join("  ");
}

export function EventTimeline({
  events,
  connection,
  droppedByServer,
  droppedByClient,
  totalReceived,
  paused,
  onTogglePause,
  onClear,
}: {
  events: TraceRecordModel[];
  connection: ConnectionState;
  droppedByServer: number;
  droppedByClient: number;
  totalReceived: number;
  paused: boolean;
  onTogglePause: () => void;
  onClear: () => void;
}) {
  const [filter, setFilter] = useState<string>("all");

  const categories = useMemo(
    () => ["all", ...new Set(events.map((event) => event.category))],
    [events],
  );

  // Two values that have to agree, with only one of them derived: the options
  // come out of the buffer, the selection did not. Select "record", press
  // Clear, insert a row. The option is gone with the buffer, a controlled
  // <select> whose value matches no option renders blank in every browser, and
  // the storage events that follow are hidden by a filter the control no
  // longer shows, under an empty state reading "No events yet. Insert a row or
  // open a page", which is what the user just did. Clear is not needed for it
  // either: a quiet category ages out of the 2,000-event ring buffer on its
  // own.
  //
  // So the effective filter falls back while the raw choice is kept: if the
  // category comes back, so does the user's intent.
  const active = categories.includes(filter) ? filter : "all";

  const visible = useMemo(() => {
    const filtered =
      active === "all"
        ? events
        : events.filter((event) => event.category === active);
    // Newest first: during a scan the interesting event is the latest one.
    return filtered.slice(-500).reverse();
  }, [events, active]);

  const status = CONNECTION_LABEL[connection];
  const dropped = droppedByServer + droppedByClient;

  return (
    <Panel
      title="Event timeline"
      subtitle={`${formatCount(totalReceived)} received${dropped > 0 ? ` · ${formatCount(dropped)} dropped` : ""}`}
      className="h-full"
      actions={
        <>
          <Badge
            tone={status.tone}
            title={
              connection === "open"
                ? "Streaming live from the engine"
                : "The engine is not sending events right now"
            }
          >
            {status.text}
          </Badge>
          <select
            aria-label="Filter events by category"
            value={active}
            onChange={(event) => setFilter(event.target.value)}
            className="surface-sunken rounded border border-subtle px-1.5 py-0.5 text-dense"
          >
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
          <Button onClick={onTogglePause} aria-pressed={paused}>
            {paused ? "Resume" : "Pause"}
          </Button>
          <Button onClick={onClear}>Clear</Button>
        </>
      }
    >
      {dropped > 0 ? (
        <>
          <p className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-dense text-amber-800 dark:text-amber-300">
            {plural(dropped, "event was", "events were")} dropped
            {droppedByServer > 0
              ? ` (${formatCount(droppedByServer)} by the server's backpressure policy)`
              : ""}
            . The timeline below has gaps. Lower the trace level to keep up.
          </p>
          {/*
            Announced once, when dropping starts, because this text does not
            change while it is mounted. The counts stay in the banner above and
            in the panel subtitle, where they update silently.
          */}
          <p role="status" className="sr-only">
            Events are being dropped. The timeline has gaps.
          </p>
        </>
      ) : null}

      {visible.length === 0 ? (
        <EmptyState
          title={paused ? "Paused" : "No events yet"}
          hint={
            paused
              ? "Resume to keep receiving events from the engine."
              : "Insert a row or open a page. Every storage operation the engine performs appears here."
          }
        />
      ) : (
        <ul className="divide-y divide-subtle font-mono text-dense">
          {visible.map((event) => (
            <li
              key={event.seq}
              className="flex gap-2 px-3 py-1 hover:bg-surface-sunken"
            >
              <span className="text-muted w-10 shrink-0 text-right">
                #{event.seq}
              </span>
              <span className="text-muted w-20 shrink-0">
                {formatTimestamp(event.timestamp_ns)}
              </span>
              <Badge
                tone={CATEGORY_TONE[event.category] ?? "neutral"}
                className="w-20 shrink-0 justify-center overflow-hidden"
              >
                {event.category}
              </Badge>
              <span className="w-44 shrink-0 truncate font-sans font-medium">
                {event.event_type.replace(/Event$/, "")}
              </span>
              <span className="text-muted min-w-0 flex-1 truncate">
                {summarize(event.event)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
