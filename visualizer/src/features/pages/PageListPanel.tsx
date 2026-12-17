/**
 * The disk map: every page in the file, in file order.
 *
 * This is the view that makes "a database is a file of fixed-size pages"
 * concrete, page 0 is the header, then the schema, then the table's heap
 * chain, each at a byte offset you can point at.
 */

import {
  Badge,
  EmptyState,
  Panel,
  QueryState,
  toneForPageType,
} from "@/components/primitives";
import { usePages } from "@/hooks/useEngine";
import { cn, formatBytes, formatCount, percentOf, plural } from "@/lib/format";
import type { PageSummaryModel } from "@/types/api";

/**
 * Rows past this are summarised rather than drawn.
 *
 * There is no server-side paging to lean on: `list_pages` reads every page in
 * the file, and `invalidateDatabase` re-runs it after every write. The demo
 * database is seeded at 256 bytes a page (`SAMPLE_PAGE_SIZE`), so a heap page
 * holds a handful of rows and the page count tracks the row count closely.
 * This is also the panel the explorer opens on, so before the ceiling a few
 * thousand inserted rows meant a few thousand buttons of eight elements each,
 * rebuilt on every INSERT, with nowhere for the user to go.
 *
 * 400 is a screenful of scrolling, not a measured limit. If the whole map ever
 * has to be navigable the honest fix is offset/limit on /pages and a pager
 * like the records panel already has, not a larger number here.
 */
const MAX_PAGES_DRAWN = 400;

export function PageListPanel({
  databaseId,
  selectedPageId,
  onSelectPage,
}: {
  databaseId: string | null;
  selectedPageId: number | null;
  onSelectPage: (pageId: number) => void;
}) {
  const query = usePages(databaseId);

  const subtitle = query.data
    ? `${formatCount(query.data.page_count)} pages · ${formatBytes(query.data.total_bytes)} · ${formatBytes(query.data.page_size)}/page`
    : undefined;

  return (
    <Panel title="Disk map" subtitle={subtitle} className="h-full">
      {!databaseId ? (
        // Outside QueryState on purpose: with no database the query is
        // disabled, and a disabled query is pending forever, so letting it
        // through would spin instead of saying what is missing.
        <EmptyState
          title="No database open"
          hint="Create or select one above."
        />
      ) : (
        <QueryState query={query} loading="Reading pages">
          {(data) => {
            const drawn = data.pages.slice(0, MAX_PAGES_DRAWN);
            const hidden = data.pages.length - drawn.length;
            return (
              <>
                <ul className="divide-y divide-subtle">
                  {drawn.map((page) => (
                    <PageRow
                      key={page.page_id}
                      page={page}
                      pageSize={data.page_size}
                      selected={page.page_id === selectedPageId}
                      onSelect={() => onSelectPage(page.page_id)}
                    />
                  ))}
                </ul>
                {hidden > 0 ? (
                  <p className="text-muted border-t border-subtle px-3 py-2 text-label">
                    …and {plural(hidden, "more page")} not drawn.
                  </p>
                ) : null}
              </>
            );
          }}
        </QueryState>
      )}
    </Panel>
  );
}

function PageRow({
  page,
  pageSize,
  selected,
  onSelect,
}: {
  page: PageSummaryModel;
  pageSize: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const usedPercent = 100 - percentOf(page.free_space, pageSize);

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        // Without this the row reads as an unnamed button: everything in it is
        // visual (a badge, a fill bar, a count).
        //
        // The checksum clause is spelled out here because aria-label does not
        // add to the name, it *replaces* the subtree: the red CRC badge below
        // was the one state in this row that means the bytes on disk are
        // corrupt, and it was announced to nobody.
        aria-label={`Inspect page ${page.page_id}, ${page.page_type}, owned by ${page.owner}${
          page.checksum_valid ? "" : ", checksum failed"
        }`}
        className={cn(
          "w-full px-3 py-2 text-left transition-colors",
          selected ? "bg-accent/12" : "hover:bg-surface-sunken",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="w-8 shrink-0 text-right font-mono text-xs font-semibold">
            {page.page_id}
          </span>
          <Badge tone={toneForPageType(page.page_type)}>{page.page_type}</Badge>
          <span className="text-muted min-w-0 flex-1 truncate text-dense">
            {page.owner}
          </span>
          {!page.checksum_valid ? <Badge tone="danger">CRC</Badge> : null}
        </div>

        <div className="mt-1.5 flex items-center gap-2">
          {/* Fill bar: how much of the page is committed to header, slots and
              records. Makes a nearly-full heap page obvious at a glance. */}
          <div
            className="surface-sunken h-1.5 flex-1 overflow-hidden rounded-full"
            title={`${formatBytes(pageSize - page.free_space)} of ${formatBytes(pageSize)} used`}
          >
            <div
              className={cn(
                "h-full rounded-full",
                usedPercent > 90 ? "bg-amber-500" : "bg-emerald-500",
              )}
              style={{ width: `${usedPercent}%` }}
            />
          </div>
          <span className="text-muted shrink-0 font-mono text-label">
            {page.live_record_count > 0 || page.slot_count > 0
              ? `${page.live_record_count}/${page.slot_count} rows`
              : `@${page.file_offset}`}
          </span>
        </div>
      </button>
    </li>
  );
}
