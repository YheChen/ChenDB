/**
 * The workspace shell.
 *
 *   ┌────────────────────────────────────────────────────────────────────┐
 *   │ database · trace level · engine state                              │
 *   ├────────────────────────────────────────────────────────────────────┤
 *   │ [ Storage ] [ SQL ] [ Execution ] … [ MVCC ]          ← workspaces │
 *   ├────────────────────────────────────────────────────────────────────┤
 *   │                                                                    │
 *   │  Storage:   Catalog · Table · Rows │ Disk map │ Page inspector     │
 *   │  SQL:       Editor                 │ Tokens / AST                  │
 *   │  Execution: Editor                 │ Plan · Results · Step controls│
 *   │  Indexes:   Index list             │ Point lookup · B+ tree        │
 *   │  Buffer:    Counters               │ Workloads │ Frame grid        │
 *   │  Txns:      BEGIN/COMMIT           │ Undo log │ Timeline           │
 *   │  WAL:       Checkpoint/Crash       │ Recovery │ The log            │
 *   │  MVCC:      Two consoles           │ Locks │ Wait-for graph        │
 *   │                                                                    │
 *   ├────────────────────────────────────────────────────────────────────┤
 *   │ Event timeline (shared by every workspace)                         │
 *   └────────────────────────────────────────────────────────────────────┘
 *
 * A workspace tab appears only when `/health` says its feature exists. The SQL
 * tab was absent in Milestone 1 and appears in Milestone 2, Execution in
 * Milestone 3, Indexes in Milestone 5; later milestones add the buffer pool,
 * transactions, the WAL and MVCC the same way. There has never been a Plan
 * tab, which that sentence used to list: the plan tree lives inside Execution.
 * Nothing is ever shown greyed out for a feature the engine does not have.
 *
 * ## Which selections are state and which are derived
 *
 * The open database and the selected table are *preferences*: what the visitor
 * last asked for, restored from storage. What is actually on screen has to
 * agree with the server, and the two are not the same thing, because a table
 * can be dropped and a database can be deleted while a name for it sits in
 * this browser.
 *
 * `activeTable` is therefore derived during render rather than corrected by an
 * effect. The effect version committed one frame holding a name the catalog no
 * longer had, and in that frame the detail and record panels mounted queries
 * for it and fired a request that could only 404. Switching database hit this
 * every time, because the remembered table belongs to the database you left.
 *
 * `databaseId` deliberately stays an effect, and the difference is worth
 * writing down. It has writers that legitimately run ahead of the server's
 * list: the first-run seed below, and the create form in the top bar, both of
 * which name a database the list query has not refetched yet. Derived against
 * a stale list, a database created a moment ago is "not in the list", so the
 * selection would snap to some other database and then back again once the
 * refetch landed. An effect that only ever fills a gap has no such flicker.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SplitPane } from "@/components/SplitPane";
import { TabList, tabPanelProps } from "@/components/Tabs";
import {
  CatalogPanel,
  TableDetailPanel,
} from "@/features/catalog/CatalogPanel";
import { EventTimeline } from "@/features/events/EventTimeline";
import { TopBar } from "@/features/layout/TopBar";
import { PageInspector } from "@/features/pages/PageInspector";
import { PageListPanel } from "@/features/pages/PageListPanel";
import { RecordsPanel } from "@/features/records/RecordsPanel";
import { ExecutionWorkspace } from "@/features/execution/ExecutionWorkspace";
import { BufferWorkspace } from "@/features/buffer/BufferWorkspace";
import { TransactionWorkspace } from "@/features/transactions/TransactionWorkspace";
import { WalWorkspace } from "@/features/wal/WalWorkspace";
import { ConcurrencyWorkspace } from "@/features/concurrency/ConcurrencyWorkspace";
import { IndexWorkspace } from "@/features/indexes/IndexWorkspace";
import { SqlWorkspace } from "@/features/sql/SqlWorkspace";
import {
  useCatalog,
  useDatabase,
  useDatabases,
  useSeedSampleDatabase,
  useHealth,
} from "@/hooks/useEngine";
import { useEventStream } from "@/hooks/useEventStream";
import { useTheme } from "@/hooks/useTheme";
import {
  STORAGE_KEYS,
  readOneOf,
  readStored,
  writeStored,
} from "@/lib/storage";
import type { TraceLevelName } from "@/lib/api";
import type { CatalogResponse } from "@/types/api";

/** Shared by the tablist and the region it controls, so the ids line up. */
const TABS_ID = "workspace";

type WorkspaceId =
  | "storage"
  | "sql"
  | "execution"
  | "indexes"
  | "buffer"
  | "transactions"
  | "wal"
  | "mvcc";

const WORKSPACES: { id: WorkspaceId; label: string; feature: string }[] = [
  { id: "storage", label: "Storage", feature: "storage" },
  { id: "sql", label: "SQL", feature: "sql" },
  { id: "execution", label: "Execution", feature: "execution" },
  { id: "indexes", label: "Indexes", feature: "indexes" },
  { id: "buffer", label: "Buffer pool", feature: "buffer_pool" },
  { id: "transactions", label: "Transactions", feature: "transactions" },
  { id: "wal", label: "WAL", feature: "wal" },
  { id: "mvcc", label: "MVCC", feature: "mvcc" },
];

const WORKSPACE_IDS = WORKSPACES.map((entry) => entry.id);

export function ExplorerPage() {
  const [databaseId, setDatabaseId] = useState<string | null>(() =>
    readStored(STORAGE_KEYS.database),
  );
  const [workspace, setWorkspace] = useState<WorkspaceId>(
    // Validated rather than cast. The tab set has grown from two to eight, so
    // any browser that visited an older build may be holding an id that is no
    // longer a `WorkspaceId`, and a cast would put it in a variable typed as
    // one and surface later as a tablist with nothing selected.
    () => readOneOf(STORAGE_KEYS.workspace, WORKSPACE_IDS) ?? "storage",
  );
  const [selectedPageId, setSelectedPageId] = useState<number | null>(null);
  const [selectedTable, setSelectedTable] = useState<string | null>(() =>
    readStored(STORAGE_KEYS.table),
  );
  const [theme] = useTheme();

  const health = useHealth();
  const databases = useDatabases();
  const database = useDatabase(databaseId);
  const catalog = useCatalog(databaseId);

  // Fall back to the first available database when none is chosen, or when the
  // remembered one has been deleted.
  useEffect(() => {
    if (!databases.data) return;
    const available = databases.data.databases.map(
      (entry) => entry.database_id,
    );
    if (databaseId && available.includes(databaseId)) return;
    setDatabaseId(available[0] ?? null);
  }, [databases.data, databaseId]);

  // Nothing to explore, so make something. The explorer used to open on eight
  // panels all reading "No database open", which is accurate and useless: every
  // panel needs a database and a first-time visitor has no reason to know that
  // `+ New` is the way in.
  //
  // Once, and only when the workspace is genuinely empty. A visitor who deletes
  // the sample meant to delete it, and a ref rather than state because two
  // renders before the mutation settles would otherwise create it twice.
  const seedAttempted = useRef(false);
  // `mutate`, not the whole mutation, the way `ExecutionWorkspace` takes it:
  // TanStack hands back a fresh result object on every state change, so
  // `[databases.data, seedSample]` listed a value that changes on each render
  // while reading as though the seed tracked the database list alone. Nothing
  // went wrong, because the ref above already holds this to one attempt, but
  // the list was not true and the ref was the only thing making that safe.
  const { mutate: seedSample } = useSeedSampleDatabase();
  useEffect(() => {
    if (!databases.data || seedAttempted.current) return;
    seedAttempted.current = true;
    if (databases.data.databases.length > 0) return;
    seedSample(undefined, { onSuccess: (id) => setDatabaseId(id) });
  }, [databases.data, seedSample]);

  const activeTable = resolveTable(catalog.data, selectedTable);

  useEffect(() => writeStored(STORAGE_KEYS.database, databaseId), [databaseId]);
  useEffect(() => writeStored(STORAGE_KEYS.workspace, workspace), [workspace]);
  // The derived name, not the remembered one: it is what the visitor is
  // looking at, and it is what they should come back to.
  useEffect(() => writeStored(STORAGE_KEYS.table, activeTable), [activeTable]);

  // Default to the meta page: it is the most instructive page in the file, and
  // an empty inspector on arrival teaches nothing. Keyed on the database only,
  // so switching workspaces (or arriving from a click on a B+ tree node)
  // keeps whatever page is selected.
  useEffect(() => setSelectedPageId(databaseId ? 0 : null), [databaseId]);

  // Jump to the Storage tab so the click actually shows the page: the
  // inspector lives there, and a click that silently changed hidden state
  // would read as broken. That rule was written down once, as a comment on
  // the indexes branch, and then honoured by four branches out of five. The
  // one that missed was Execution, which is where you land after running a
  // query, so its link-styled row ids were the ones most likely to be clicked
  // and the ones that did nothing. One definition, above all five callers, is
  // what stops the sixth from missing it too.
  const inspectPage = useCallback((pageId: number) => {
    setSelectedPageId(pageId);
    setWorkspace("storage");
  }, []);

  const features = health.data?.features ?? {};
  const available = WORKSPACES.filter(
    (entry) => features[entry.feature] !== false,
  );
  const traceLevel = (database.data?.trace_level ??
    "STORAGE") as TraceLevelName;

  // A remembered workspace whose feature this build does not have must not
  // render: the tab for it is already hidden, and showing the panels anyway
  // would be the one thing this shell promises never to do. Falling back to
  // the first available tab rather than to "storage" keeps `shown` a workspace
  // that has a tab, which is what the panel's `aria-labelledby` points at.
  const shown = available.some((entry) => entry.id === workspace)
    ? workspace
    : (available[0]?.id ?? "storage");
  const shownLabel =
    WORKSPACES.find((entry) => entry.id === shown)?.label ?? "Workspace";

  // The tabs are what make the region a tabpanel. With one workspace there is
  // no tablist, so there is no tab for `aria-labelledby` to point at either.
  const hasTabs = available.length > 1;
  const panelProps = hasTabs ? tabPanelProps(TABS_ID, shown) : {};

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <TopBar
        databaseId={databaseId}
        onSelectDatabase={setDatabaseId}
        traceLevel={traceLevel}
      />

      <main className="flex min-h-0 flex-1 flex-col gap-2">
        {hasTabs ? (
          <TabList
            label="Workspace"
            idBase={TABS_ID}
            items={available}
            value={shown}
            onChange={setWorkspace}
            className="surface shrink-0 rounded-lg border px-2 py-1.5"
            tabClassName="px-3 py-1 text-xs"
          />
        ) : null}

        <SplitPane
          direction="vertical"
          initialPercent={66}
          minPercent={30}
          maxPercent={85}
          label="Resize the workspace against the event timeline"
          className="min-h-0 flex-1"
          first={
            <div {...panelProps} className="flex min-h-0 w-full">
              {/*
                Keyed on what is on screen, so switching workspace or database
                remounts the boundary. A crash caused by one page's bytes or
                one database's catalog then clears itself the moment the user
                navigates away from it, which is the move they would try first
                anyway.
              */}
              <ErrorBoundary key={`${shown}:${databaseId}`} label={shownLabel}>
                {shown === "mvcc" && databaseId ? (
                  <ConcurrencyWorkspace databaseId={databaseId} />
                ) : shown === "wal" && databaseId ? (
                  <WalWorkspace
                    databaseId={databaseId}
                    onSelectPage={inspectPage}
                  />
                ) : shown === "transactions" && databaseId ? (
                  <TransactionWorkspace
                    databaseId={databaseId}
                    onSelectPage={inspectPage}
                  />
                ) : shown === "buffer" && databaseId ? (
                  <BufferWorkspace
                    databaseId={databaseId}
                    selectedPageId={selectedPageId}
                    onSelectPage={inspectPage}
                  />
                ) : shown === "indexes" && databaseId ? (
                  <IndexWorkspace
                    databaseId={databaseId}
                    onSelectPage={inspectPage}
                  />
                ) : shown === "execution" && databaseId ? (
                  <ExecutionWorkspace
                    databaseId={databaseId}
                    theme={theme}
                    onSelectPage={inspectPage}
                  />
                ) : shown === "sql" && databaseId ? (
                  <SqlWorkspace databaseId={databaseId} theme={theme} />
                ) : (
                  <StorageWorkspace
                    databaseId={databaseId}
                    selectedTable={activeTable}
                    onSelectTable={setSelectedTable}
                    selectedPageId={selectedPageId}
                    onSelectPage={setSelectedPageId}
                  />
                )}
              </ErrorBoundary>
            </div>
          }
          second={
            <div className="min-h-0 w-full pt-1">
              <ErrorBoundary label="Event timeline">
                <TimelinePane databaseId={databaseId} />
              </ErrorBoundary>
            </div>
          }
        />
      </main>
    </div>
  );
}

/**
 * The table actually on screen, which is not always the one that was asked
 * for. Until the catalog arrives the remembered name is the best guess there
 * is, and guessing it is what lets the detail and record panels start fetching
 * in parallel with the catalog rather than a round trip behind it.
 *
 * A system table counts as present, so a visitor parked on one stays there,
 * but the fallback picks a user table: landing in the engine's own bookkeeping
 * is not where anybody wants to start.
 */
function resolveTable(
  catalog: CatalogResponse | undefined,
  remembered: string | null,
): string | null {
  if (!catalog) return remembered;
  const known = [...catalog.tables, ...catalog.system_tables];
  if (remembered && known.some((table) => table.name === remembered)) {
    return remembered;
  }
  return catalog.tables[0]?.name ?? null;
}

/**
 * The event stream, and the state it produces, live down here rather than at
 * the page root.
 *
 * The hook batches arriving events and flushes them on a 100 ms timer, so its
 * setters fire ten times a second for as long as the engine is doing anything
 * at all, which is precisely while the user is reading something expensive.
 * Held at the root, those ten renders a second reached every panel on screen,
 * the Monaco wrapper and the plan tree included, since nothing in this tree is
 * memoized. Held here they reach the timeline and stop. Nothing else ever read
 * `stream`, so this is a move rather than a rewrite.
 */
function TimelinePane({ databaseId }: { databaseId: string | null }) {
  const [paused, setPaused] = useState(false);
  const stream = useEventStream(databaseId, { paused });

  return (
    <EventTimeline
      events={stream.events}
      connection={stream.connection}
      droppedByServer={stream.droppedByServer}
      droppedByClient={stream.droppedByClient}
      totalReceived={stream.totalReceived}
      paused={paused}
      onTogglePause={() => setPaused((current) => !current)}
      onClear={stream.clear}
    />
  );
}

function StorageWorkspace({
  databaseId,
  selectedTable,
  onSelectTable,
  selectedPageId,
  onSelectPage,
}: {
  databaseId: string | null;
  selectedTable: string | null;
  onSelectTable: (table: string | null) => void;
  selectedPageId: number | null;
  onSelectPage: (pageId: number) => void;
}) {
  return (
    <SplitPane
      direction="horizontal"
      initialPercent={30}
      minPercent={20}
      maxPercent={48}
      label="Resize the catalog column"
      className="min-h-0 w-full"
      first={
        <div className="flex min-h-0 w-full flex-col gap-2 pr-1">
          <div className="min-h-0 flex-1">
            <CatalogPanel
              databaseId={databaseId}
              selectedTable={selectedTable}
              onSelectTable={onSelectTable}
            />
          </div>
          <div className="min-h-0 flex-1">
            <TableDetailPanel
              databaseId={databaseId}
              table={selectedTable}
              onSelectPage={onSelectPage}
            />
          </div>
          <div className="min-h-0 flex-1">
            <RecordsPanel
              databaseId={databaseId}
              table={selectedTable}
              onSelectPage={onSelectPage}
            />
          </div>
        </div>
      }
      second={
        <SplitPane
          direction="horizontal"
          initialPercent={38}
          minPercent={22}
          maxPercent={60}
          label="Resize the disk map against the page inspector"
          className="min-h-0 w-full pl-1"
          first={
            <div className="min-h-0 w-full pr-1">
              <PageListPanel
                databaseId={databaseId}
                selectedPageId={selectedPageId}
                onSelectPage={onSelectPage}
              />
            </div>
          }
          second={
            <div className="min-h-0 w-full pl-1">
              {/*
                Its own boundary because it is the one panel that renders
                whatever bytes happen to be on the page: an unrecognised page
                type or a half-written slot directory is a plausible crash,
                and it should not take the catalog and the disk map with it.
              */}
              <ErrorBoundary label="Page inspector">
                <PageInspector
                  databaseId={databaseId}
                  pageId={selectedPageId}
                />
              </ErrorBoundary>
            </div>
          }
        />
      }
    />
  );
}
