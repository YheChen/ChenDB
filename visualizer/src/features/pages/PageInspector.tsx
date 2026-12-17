/**
 * The page inspector: header fields, slot directory, decoded records, raw hex.
 *
 * Everything shown comes from `GET /pages/{id}`, real bytes read from the real
 * file. Nothing here is reconstructed client-side.
 */

import { useEffect, useId, useState } from "react";
import {
  Badge,
  EmptyState,
  Field,
  Panel,
  QueryState,
  toneForPageType,
} from "@/components/primitives";
import { TabList, tabPanelProps, type TabItem } from "@/components/Tabs";
import { usePage } from "@/hooks/useEngine";
import { cn, formatBytes, formatHex, formatValue } from "@/lib/format";
import { HexView } from "./HexView";
import { PageLayoutBar } from "./PageLayoutBar";
import type { PageDetailModel, SlotDetailModel } from "@/types/api";

type Tab = "layout" | "header" | "slots" | "hex";

const TABS: readonly TabItem<Tab>[] = [
  { id: "layout", label: "Layout" },
  { id: "header", label: "Header" },
  { id: "slots", label: "Slots" },
  { id: "hex", label: "Hex" },
];

/** Shared by the tablist and the region it swaps, so the two can point at each other. */
const TAB_IDS = "page-inspector";

export function PageInspector({
  databaseId,
  pageId,
}: {
  databaseId: string | null;
  pageId: number | null;
}) {
  const [tab, setTab] = useState<Tab>("layout");
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const query = usePage(databaseId, pageId);

  // Selecting a different page must not keep a stale slot selection, which
  // would highlight unrelated bytes in the hex view.
  useEffect(() => setSelectedSlotId(null), [pageId]);

  const body = () => {
    if (pageId === null) {
      // Ahead of QueryState on purpose: with no page chosen the query is
      // disabled, and a disabled query stays pending, so handing it over would
      // spin forever instead of saying what to do.
      return (
        <EmptyState
          title="No page selected"
          hint="Choose a page from the disk map to inspect its header, slot directory and raw bytes."
        />
      );
    }

    return (
      <QueryState query={query} loading="Reading page">
        {(page) => (
          <div className="flex min-h-0 flex-col">
            <PageHeaderSummary page={page} />
            <TabList
              label="Page inspector views"
              idBase={TAB_IDS}
              items={TABS}
              value={tab}
              onChange={setTab}
              className="shrink-0 border-b border-subtle px-2 py-1.5"
            />
            <div
              {...tabPanelProps(TAB_IDS, tab)}
              className="scroll-thin min-h-0 flex-1 overflow-auto"
            >
              {tab === "layout" ? (
                <PageLayoutBar
                  page={page}
                  selectedSlotId={selectedSlotId}
                  onSelectSlot={setSelectedSlotId}
                />
              ) : null}
              {tab === "header" ? <HeaderFields page={page} /> : null}
              {tab === "slots" ? (
                <SlotList
                  page={page}
                  selectedSlotId={selectedSlotId}
                  onSelectSlot={setSelectedSlotId}
                />
              ) : null}
              {tab === "hex" ? (
                <HexView page={page} selectedSlotId={selectedSlotId} />
              ) : null}
            </div>
          </div>
        )}
      </QueryState>
    );
  };

  return (
    <Panel
      title="Page inspector"
      subtitle={pageId === null ? "select a page" : `page ${pageId}`}
      className="h-full"
      bodyClassName="flex flex-col"
    >
      {body()}
    </Panel>
  );
}

function PageHeaderSummary({ page }: { page: PageDetailModel }) {
  const { summary } = page;
  return (
    <div className="shrink-0 border-b border-subtle p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone={toneForPageType(summary.page_type)}>
          {summary.page_type}
        </Badge>
        <span className="font-mono text-sm font-semibold">
          page {summary.page_id}
        </span>
        <Badge tone={summary.checksum_valid ? "ok" : "danger"}>
          {summary.checksum_valid ? "checksum ok" : "checksum failed"}
        </Badge>
        {summary.owner ? <Badge tone="neutral">{summary.owner}</Badge> : null}
      </div>
      {summary.error ? (
        <p className="mb-2 rounded bg-red-500/10 p-2 text-dense text-red-700 dark:text-red-300">
          {summary.error}
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
        <Field label="file offset" value={summary.file_offset} />
        <Field
          label="slots"
          value={`${summary.slot_count} (${summary.live_record_count} live)`}
        />
        <Field label="free" value={formatBytes(summary.free_space)} />
        <Field
          label="reclaimable"
          value={formatBytes(summary.reclaimable_space)}
          title="Space held by tombstoned records. Not contiguous, so it cannot satisfy an insert until the page is compacted."
        />
        <Field label="checksum" value={formatHex(summary.checksum)} />
        <Field
          label="lsn"
          value={summary.lsn}
          title="Log sequence number: the log record that last described this page. Recovery replays anything whose LSN is newer than this, and skips the rest."
        />
        <Field label="next page" value={summary.next_page_id ?? "—"} />
        <Field label="page size" value={formatBytes(page.page_size)} />
      </dl>
    </div>
  );
}

function HeaderFields({ page }: { page: PageDetailModel }) {
  return (
    <table className="w-full text-left font-mono text-dense">
      <caption className="sr-only">
        Header fields of page {page.summary.page_id}, each with its byte offset,
        size, decoded value and raw bytes
      </caption>
      <thead className="surface-sunken text-muted sticky top-0">
        <tr>
          {/* "Offset" rather than the "@" this column used to carry: a screen
              reader announces that one as "commercial at", and it is the only
              column header that did not say what it held. */}
          <th scope="col" className="px-3 py-1.5 font-medium">
            Field
          </th>
          <th scope="col" className="px-3 py-1.5 font-medium">
            Offset
          </th>
          <th scope="col" className="px-3 py-1.5 font-medium">
            Size
          </th>
          <th scope="col" className="px-3 py-1.5 font-medium">
            Value
          </th>
          <th scope="col" className="px-3 py-1.5 font-medium">
            Bytes
          </th>
        </tr>
      </thead>
      <tbody>
        {page.header_fields.map((field) => (
          <tr
            key={field.name}
            className="border-t border-subtle align-top"
            title={field.description}
          >
            <th
              scope="row"
              className="px-3 py-1.5 text-left font-sans font-medium"
            >
              {field.name}
            </th>
            <td className="text-muted px-3 py-1.5">{field.offset}</td>
            <td className="text-muted px-3 py-1.5">{field.size}B</td>
            <td className="px-3 py-1.5">{String(field.value)}</td>
            <td className="text-muted px-3 py-1.5 break-all">
              {field.raw_hex}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SlotList({
  page,
  selectedSlotId,
  onSelectSlot,
}: {
  page: PageDetailModel;
  selectedSlotId: number | null;
  onSelectSlot: (slotId: number | null) => void;
}) {
  if (page.slots.length === 0) {
    return (
      <EmptyState
        title="No slot directory"
        hint={
          page.summary.page_type === "META"
            ? "The meta page has a fixed 60-byte header instead of a slot directory. See the Header tab."
            : "This page holds no records yet."
        }
      />
    );
  }

  return (
    <ul className="divide-y divide-subtle">
      {page.slots.map((slot) => (
        <SlotRow
          key={slot.slot_id}
          slot={slot}
          selected={selectedSlotId === slot.slot_id}
          onSelect={() =>
            onSelectSlot(selectedSlotId === slot.slot_id ? null : slot.slot_id)
          }
        />
      ))}
    </ul>
  );
}

/**
 * One entry of the slot directory.
 *
 * A live slot is a disclosure: it reveals the record's bytes and highlights
 * them in the hex view. A tombstone is not, and that distinction is the shape
 * of this component. Its directory entry is (0,0) and its `raw_hex` is empty,
 * so there is nothing to reveal, and the hex view refuses the selection too.
 * It used to be a button all the same, reporting `aria-expanded="true"` on
 * click while the only thing that changed was the row's tint, so the row
 * announced an expansion that had not happened and sent the reader looking for
 * content that does not exist. A tombstone is now plain text.
 *
 * The revealed <pre> is a sibling of the button rather than its child for two
 * reasons, both of which bit. A <button> takes phrasing content only, and more
 * concretely its accessible name is computed from its subtree: with the hex
 * inside, selecting a slot made the button announce itself as "slot 3 offset
 * 48 len 72 id=1 name=alice … 0a 1f 00 00 …". It is also a horizontal scroller,
 * which cannot be scrolled while a button is swallowing the drag. The same
 * reasoning is why the summary and the decoded fields below are spans: they
 * are still inside the button, where they belong, and they are no longer
 * block-level elements nested in one.
 */
function SlotRow({
  slot,
  selected,
  onSelect,
}: {
  slot: SlotDetailModel;
  selected: boolean;
  onSelect: () => void;
}) {
  const hexId = useId();

  const detail = (
    <>
      <span className="flex flex-wrap items-center gap-2 font-mono text-dense">
        <span className="font-semibold">slot {slot.slot_id}</span>
        {slot.is_live ? (
          <>
            <span className="text-muted">offset {slot.offset}</span>
            <span className="text-muted">len {slot.length}</span>
          </>
        ) : (
          <Badge
            tone="danger"
            title="Tombstone: the slot entry is (0,0). The bytes stay until the page is compacted, and the slot id is never reused by a different row unless it is reclaimed."
          >
            deleted
          </Badge>
        )}
      </span>

      {slot.record ? (
        <span className="mt-1.5 block space-y-1">
          <span className="flex flex-wrap gap-1">
            {slot.record.fields.map((field) => (
              <Badge
                key={field.index}
                tone={field.is_null ? "muted" : "ok"}
                className={field.is_null ? "italic" : undefined}
                title={
                  field.is_null
                    ? `${field.name}: NULL, flagged in the bitmap, occupies no bytes`
                    : `${field.name}: bytes ${field.offset}–${field.offset + field.length}`
                }
              >
                <span className="opacity-60">{field.name}=</span>
                {formatValue(field.value)}
              </Badge>
            ))}
          </span>
          <span className="text-muted block font-mono text-label">
            null bitmap 0x{slot.record.null_bitmap_hex} ={" "}
            {slot.record.null_bitmap_bits
              .map((bit) => (bit ? "1" : "0"))
              .join("")}
            <span className="ml-2">· {slot.record.total_size} bytes total</span>
          </span>
        </span>
      ) : null}

      {slot.decode_error ? (
        <span className="mt-1 block text-label text-red-700 dark:text-red-300">
          decode failed: {slot.decode_error}
        </span>
      ) : null}
    </>
  );

  if (!slot.is_live) {
    return <li className="px-3 py-2">{detail}</li>;
  }

  return (
    <li className={cn(selected && "bg-accent/8")}>
      <button
        type="button"
        onClick={onSelect}
        aria-expanded={selected}
        aria-controls={hexId}
        className="w-full px-3 py-2 text-left hover:bg-surface-sunken"
      >
        {detail}
      </button>
      {/* Kept in the DOM and toggled with `hidden` so `aria-controls` always
          resolves to something. */}
      <pre
        id={hexId}
        hidden={!selected}
        className="surface-sunken text-muted mx-3 mb-2 overflow-x-auto rounded p-2 font-mono text-label break-all whitespace-pre-wrap"
      >
        {slot.raw_hex || "(empty)"}
      </pre>
    </li>
  );
}
