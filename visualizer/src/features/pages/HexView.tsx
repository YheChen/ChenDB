/**
 * A hexdump with the page's regions colour-coded.
 *
 * The point is not to show hex, it is to make the *structure* visible: which
 * bytes are the header, which are the slot directory, which are the record a
 * slot points at. Selecting a slot highlights exactly its bytes, so the link
 * between "slot 1 says offset 4039, length 24" and the actual bytes at 4039 is
 * something you can see rather than something you take on trust.
 */

import { useMemo } from "react";
import { cn, formatCount, hexBytes, hexToAscii } from "@/lib/format";
import type { PageDetailModel } from "@/types/api";

const BYTES_PER_ROW = 16;
/** Rendering 4096 bytes as spans is fine; 64 KiB pages are not. */
const MAX_BYTES_RENDERED = 8192;

type ByteKind = "header" | "slots" | "free" | "records" | "selected";

/**
 * One colour per region, at the shades `BADGE_TONES` already settled on.
 *
 * This map was a second colour vocabulary rather than a use of the first, and
 * it had drifted a shade: `slots` was sky-600, which reads 4.02:1 on the light
 * panel surface against the 4.5:1 these 11px bytes need, and 3.58:1 on the
 * sunken one. Nothing caught it because the badge table's measurements stop at
 * the badge table. Measured through Tailwind 4's own oklch values, with the
 * converter checked against all four of `BADGE_TONES.danger`'s stated ratios
 * first; light raised / light sunken, then dark raised / dark sunken:
 *
 *   violet-700 · violet-300    7.29 / 6.49    9.08 / 10.58
 *   sky-700    · sky-300       5.85 / 5.21   10.14 / 11.81
 *   emerald-700 · emerald-300  5.37 / 4.78   11.13 / 12.96
 *
 * `free` is the deliberate exception and is not a pass: free bytes are drawn
 * faint on purpose, because the region being empty is the fact, not what the
 * zeroes in it say.
 */
const KIND_CLASS: Record<ByteKind, string> = {
  header: "text-violet-700 dark:text-violet-300",
  slots: "text-sky-700 dark:text-sky-300",
  free: "text-muted opacity-40",
  records: "text-emerald-700 dark:text-emerald-300",
  selected: "bg-accent text-on-accent rounded-xs",
};

/** The legend, in page order, drawn from the same map the bytes are. */
const LEGEND: readonly [kind: ByteKind, label: string][] = [
  ["header", "header"],
  ["slots", "slot directory"],
  ["free", "free space"],
  ["records", "records"],
];

function classify(
  offset: number,
  page: PageDetailModel,
  selection: { start: number; end: number } | null,
): ByteKind {
  if (selection && offset >= selection.start && offset < selection.end) {
    return "selected";
  }
  if (offset < page.header_size) return "header";
  if (offset < page.slot_directory_end) return "slots";
  if (offset < page.free_end) return "free";
  return "records";
}

export function HexView({
  page,
  selectedSlotId,
}: {
  page: PageDetailModel;
  selectedSlotId: number | null;
}) {
  const bytes = useMemo(() => hexBytes(page.raw_hex), [page.raw_hex]);

  const selection = useMemo(() => {
    if (selectedSlotId === null) return null;
    const slot = page.slots.find((entry) => entry.slot_id === selectedSlotId);
    if (!slot || !slot.is_live) return null;
    return { start: slot.offset, end: slot.offset + slot.length };
  }, [page.slots, selectedSlotId]);

  const truncated = bytes.length > MAX_BYTES_RENDERED;
  const visible = truncated ? bytes.slice(0, MAX_BYTES_RENDERED) : bytes;

  const rows: number[] = [];
  for (let start = 0; start < visible.length; start += BYTES_PER_ROW) {
    rows.push(start);
  }

  return (
    <div className="p-3 font-mono text-dense leading-5">
      {/* The swatches read their colours from KIND_CLASS rather than
          restating them. They used to be four hand-copied duplicates of it,
          which is a legend that can disagree with the thing it is a legend
          for, and the shade that was wrong was wrong in both places. */}
      <div className="text-muted mb-2 flex flex-wrap gap-3 text-label">
        {LEGEND.map(([kind, label]) => (
          <Legend key={kind} className={KIND_CLASS[kind]} label={label} />
        ))}
        {selection ? (
          <Legend
            className={cn(KIND_CLASS.selected, "px-1")}
            label={`slot ${selectedSlotId}`}
          />
        ) : null}
      </div>

      {rows.map((rowStart) => (
        <div key={rowStart} className="flex gap-3 whitespace-pre">
          <span className="text-muted select-none">
            {(page.summary.file_offset + rowStart)
              .toString(16)
              .padStart(8, "0")}
          </span>
          <span>
            {visible
              .slice(rowStart, rowStart + BYTES_PER_ROW)
              .map((pair, index) => {
                const offset = rowStart + index;
                return (
                  <span
                    key={offset}
                    className={KIND_CLASS[classify(offset, page, selection)]}
                  >
                    {pair}
                    {index === BYTES_PER_ROW - 1 ? "" : " "}
                  </span>
                );
              })}
          </span>
          <span className="text-muted">
            |
            {hexToAscii(
              visible.slice(rowStart, rowStart + BYTES_PER_ROW).join(""),
            )}
            |
          </span>
        </div>
      ))}

      {truncated ? (
        <p className="text-muted mt-2">
          …and {formatCount(bytes.length - MAX_BYTES_RENDERED)} more bytes not
          rendered.
        </p>
      ) : null}
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {/* The swatch is two U+2588 blocks, which a screen reader reads out as
          "full block full block" before every legend entry. */}
      <span aria-hidden className={cn("font-mono", className)}>
        ██
      </span>
      {label}
    </span>
  );
}
