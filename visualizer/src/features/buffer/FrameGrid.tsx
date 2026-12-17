/**
 * The buffer pool as a grid of frames.
 *
 *   ┌────┬────┬────┬────┬────┬────┬────┬────┐
 *   │ p4 │ p5 │ p6*│ p7 │ p1 │ p2 │ p3 │    │   * = dirty
 *   └────┴────┴────┴────┴────┴────┴────┴────┘
 *     ▲                              ▲    ▲
 *   coldest, evicted next        hottest  free
 *
 * A cache is one of the few parts of a database whose behaviour is genuinely
 * *visual*: you can watch a working set settle in, and watch a sequential scan
 * wipe it out. That only works if the grid keeps a fixed shape, so free frames
 * are drawn too, and a page appearing reads as a change rather than as the whole
 * layout reflowing.
 *
 * Frames are shown in **frame order**, not recency order, for the same reason:
 * a frame is a physical slot, and watching one slot's contents get replaced is
 * the thing worth seeing. Recency is shown as colour instead, the coldest
 * resident frame is the one eviction takes next, and it is highlighted, because
 * "which one goes next" is the question the policy exists to answer.
 *
 * ## Why the grid is a group rather than a list
 *
 * Each frame used to carry `role="listitem"` on its own `<button>`. An explicit
 * role replaces the implicit one, so every frame was announced as a plain list
 * item with nothing saying it could be activated, and the `aria-pressed` beside
 * it was discarded: that attribute is only supported on role=button. The
 * container is a named `role="group"` now and the buttons are left as buttons,
 * which is also what the sibling pattern in PageListPanel does. Selection is
 * `aria-current`, matching that file, because a frame is not a toggle; clicking
 * one opens its page in the inspector.
 *
 * ## Why the whole grid is one tab stop
 *
 * A full pool is 256 drawn frames, and every resident one was its own tab stop,
 * so a keyboard user leaving this panel for the legend below it pressed Tab a
 * couple of hundred times. Arrow keys move within the grid instead and Tab
 * enters and leaves it, which is the roving-tabindex pattern `components/Tabs`
 * already uses for the three tablists.
 *
 * Left and Right only, not Up and Down: how many frames fit on a row is decided
 * by CSS (`auto-fill` against the container's width) and is not knowable here,
 * so an Up that quietly moved one cell to the left would be worse than an Up
 * that does nothing. Frame order is the order the grid is read in anyway.
 */

import { useEffect, useRef, useState } from "react";
import { Badge, EmptyState, Field } from "@/components/primitives";
import {
  cn,
  formatBytes,
  formatCount,
  formatPercent,
  plural,
} from "@/lib/format";
import type { BufferPoolResponse, FrameModel } from "@/types/api";

/** Frames past this are summarised rather than drawn; 512 boxes helps nobody. */
const MAX_FRAMES_DRAWN = 256;

export function FrameGrid({
  pool,
  selectedPageId,
  onSelectPage,
}: {
  pool: BufferPoolResponse;
  selectedPageId?: number | null;
  onSelectPage?: (pageId: number) => void;
}) {
  const drawn = pool.frames.slice(0, MAX_FRAMES_DRAWN);
  // A free frame is disabled, so it is not reachable from the keyboard and is
  // not part of the rotation.
  const reachable = drawn.filter((frame) => frame.page_id !== null);

  const [focused, setFocused] = useState<number | null>(null);
  const nodes = useRef(new Map<number, HTMLButtonElement>());
  const movedByKey = useRef(false);

  // The roving target is re-derived every render rather than trusted, because
  // the pool is repolled while the user is in the grid and the frame holding
  // the target can be evicted between two renders. A stale id would leave
  // tabIndex=0 on a disabled button, which is not a tab stop at all, and the
  // grid would silently drop out of the tab order with the user inside it.
  const roving =
    reachable.find((frame) => frame.frame_id === focused)?.frame_id ??
    reachable[0]?.frame_id ??
    null;

  // Only follow the roving target with real focus when a key moved it. A
  // repoll that evicted the focused frame also changes `roving`, and stealing
  // focus every 800ms would be unusable.
  useEffect(() => {
    if (!movedByKey.current) return;
    movedByKey.current = false;
    if (roving !== null) nodes.current.get(roving)?.focus();
  }, [roving]);

  if (pool.frames.length === 0) {
    return <EmptyState title="No frames" hint="The pool has no capacity." />;
  }

  const hidden = pool.frames.length - drawn.length;
  const coldest = coldestResident(pool.frames);

  function moveTo(index: number) {
    const next = reachable[index];
    if (!next || next.frame_id === roving) return;
    movedByKey.current = true;
    setFocused(next.frame_id);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const here = reachable.findIndex((frame) => frame.frame_id === roving);
    if (here < 0) return;
    const last = reachable.length - 1;
    switch (event.key) {
      case "ArrowLeft":
        moveTo(here === 0 ? last : here - 1);
        break;
      case "ArrowRight":
        moveTo(here === last ? 0 : here + 1);
        break;
      case "Home":
        moveTo(0);
        break;
      case "End":
        moveTo(last);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <div className="space-y-2 p-3">
      {/*
        The grid owns the arrow keys and each frame owns its own activation,
        which is why 256 frames are one tab stop (see above). The rule sees a
        keyboard handler on a group and cannot see the buttons under it.
      */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(56px, 1fr))" }}
        role="group"
        aria-label={`${pool.capacity} buffer pool frames, ${pool.resident} resident`}
        onKeyDown={onKeyDown}
      >
        {drawn.map((frame) => (
          <Frame
            key={frame.frame_id}
            frame={frame}
            nextToGo={frame.page_id !== null && frame.page_id === coldest}
            // `!= null` and not a bare equality: a free frame's page_id is
            // null, and so is "nothing selected".
            selected={
              selectedPageId != null && selectedPageId === frame.page_id
            }
            tabIndex={frame.frame_id === roving ? 0 : -1}
            onFocus={() => setFocused(frame.frame_id)}
            register={(element) => {
              if (element) nodes.current.set(frame.frame_id, element);
              else nodes.current.delete(frame.frame_id);
            }}
            onSelect={onSelectPage}
          />
        ))}
      </div>

      {hidden > 0 ? (
        <p className="text-muted text-label">
          …and {plural(hidden, "more frame")} not drawn.
        </p>
      ) : null}

      <div className="text-muted flex flex-wrap gap-3 text-label">
        <Swatch className="bg-emerald-500/30" label="resident" />
        <Swatch
          className="bg-amber-500/40"
          label="dirty: the disk copy is stale"
        />
        {/*
          The two accent marks are drawn here the way a frame draws them:
          inside the box for the eviction victim, outside it for the page the
          inspector is on. That difference is all there is to tell them apart,
          and it did not need explaining while the selection never rendered.
        */}
        <Swatch
          className="ring-2 ring-accent ring-inset"
          label="coldest: evicted next"
        />
        <Swatch
          className="ring-2 ring-accent"
          label="open in the page inspector"
        />
        <Swatch className="bg-surface-sunken" label="free" />
      </div>
    </div>
  );
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn("inline-block h-2.5 w-4 rounded-sm", className)} />
      {label}
    </span>
  );
}

/** The page eviction will take next: the resident frame with the highest rank. */
function coldestResident(frames: FrameModel[]): number | null {
  let worst: FrameModel | null = null;
  for (const frame of frames) {
    if (frame.page_id === null) continue;
    if (worst === null || frame.recency > worst.recency) worst = frame;
  }
  return worst?.page_id ?? null;
}

function Frame({
  frame,
  nextToGo,
  selected,
  tabIndex,
  onFocus,
  register,
  onSelect,
}: {
  frame: FrameModel;
  nextToGo: boolean;
  selected: boolean;
  tabIndex: number;
  onFocus: () => void;
  register: (element: HTMLButtonElement | null) => void;
  onSelect?: (pageId: number) => void;
}) {
  const free = frame.page_id === null;
  const label = free
    ? `frame ${frame.frame_id}, free`
    : `frame ${frame.frame_id}, page ${frame.page_id}, ` +
      `${frame.dirty ? "dirty" : "clean"}, ` +
      `${plural(frame.reads, "read")}, ` +
      `recency ${frame.recency}${nextToGo ? ", evicted next" : ""}`;

  return (
    <button
      type="button"
      ref={register}
      disabled={free}
      tabIndex={tabIndex}
      aria-label={label}
      aria-current={selected ? "true" : undefined}
      title={label}
      onFocus={onFocus}
      onClick={() => frame.page_id !== null && onSelect?.(frame.page_id)}
      className={cn(
        "flex h-11 flex-col items-center justify-center rounded border text-label transition-colors",
        free
          ? "surface-sunken border-subtle opacity-50"
          : frame.dirty
            ? "border-amber-500/50 bg-amber-500/25 hover:bg-amber-500/40"
            : "border-emerald-500/40 bg-emerald-500/20 hover:bg-emerald-500/35",
        // Inside the box, so it reads as a different mark from the selection
        // ring outside it. A frame that is both shows one ring, and it is the
        // inset one: `cn` joins rather than merges, and only this group sets
        // the inset flag, so it survives into the pair below.
        nextToGo && "ring-2 ring-accent ring-inset",
        selected && "ring-2 ring-accent",
      )}
    >
      <span className="font-mono font-semibold">
        {free ? "—" : `p${frame.page_id}`}
      </span>
      {!free ? (
        <span className="text-muted font-mono text-tiny">
          {frame.dirty ? "dirty" : `r${frame.reads}`}
        </span>
      ) : null}
    </button>
  );
}

/** Hit rate, residency and the write-back win, as headline numbers. */
export function PoolCounters({ pool }: { pool: BufferPoolResponse }) {
  const savedReads = pool.logical_reads - pool.physical_reads;
  const savedWrites = pool.logical_writes - pool.physical_writes;

  return (
    <div className="space-y-3 p-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Field
          lead
          label="hit rate"
          // The precision lives in `formatPercent` now, so the subtitle of the
          // panel this sits in cannot drift from it: the two read 94% and
          // 93.8% a few pixels apart, from one field.
          value={formatPercent(pool.stats.hit_rate)}
          title={`${formatCount(pool.stats.hits)} hits of ${formatCount(pool.stats.lookups)} lookups`}
        />
        <Field
          lead
          label="resident"
          value={`${pool.resident} / ${pool.capacity}`}
          title={`${formatBytes(pool.bytes_used)} of page images held in memory`}
        />
        <Field
          lead
          label="evictions"
          value={formatCount(pool.stats.evictions)}
          title={`${formatCount(pool.stats.dirty_evictions)} had to be written back first`}
        />
        <Field
          lead
          label="dirty"
          value={formatCount(pool.dirty)}
          title="Frames whose disk copy is stale. Zero after a sync."
        />
      </dl>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Saved
          label="reads"
          logical={pool.logical_reads}
          physical={pool.physical_reads}
          saved={savedReads}
          hint="Page reads the pool served without a syscall."
        />
        <Saved
          label="writes"
          logical={pool.logical_writes}
          physical={pool.physical_writes}
          saved={savedWrites}
          hint="Write-back: a page written many times reaches the disk once."
        />
      </div>
    </div>
  );
}

function Saved({
  label,
  logical,
  physical,
  saved,
  hint,
}: {
  label: string;
  logical: number;
  physical: number;
  saved: number;
  hint: string;
}) {
  const fraction = logical > 0 ? Math.max(saved, 0) / logical : 0;
  return (
    <div className="surface-sunken rounded border border-subtle p-2">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-dense font-medium">{label}</span>
        <span className="text-muted font-mono text-label" title={hint}>
          {formatCount(logical)} asked · {formatCount(physical)} on disk
        </span>
      </div>
      <div className="surface h-2 overflow-hidden rounded-full">
        <div
          className="h-full rounded-full bg-emerald-500"
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
      <p className="text-muted mt-1 text-label">
        {saved > 0 ? (
          <>
            <Badge tone="accent">{formatPercent(fraction)}</Badge> avoided:{" "}
            {formatCount(saved)} {label} never reached the disk
          </>
        ) : (
          "nothing avoided yet"
        )}
      </p>
    </div>
  );
}
