/**
 * TanStack Query hooks for engine state.
 *
 * Query keys are structured `[resource, databaseId, ...]` so a mutation can
 * invalidate exactly the slice it affected. Inserting a row, for example,
 * changes the records, the page list, the database summary, the event feed and
 * the database's size on disk, but nothing belonging to another database.
 *
 * Every read here takes an id that can be null, because the explorer renders
 * before a database is chosen. The null case is expressed with `skipToken`
 * rather than `enabled`: `skipToken` is the value TanStack accepts in place of
 * a query function, so the closure below it only ever sees a narrowed `string`
 * and the compiler enforces what `enabled` could only promise.
 */

import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { api, type TraceLevelName } from "@/lib/api";
import {
  SAMPLE_DATABASE_ID,
  SAMPLE_PAGE_SIZE,
  sampleDatabaseSql,
} from "@/lib/demoSql";
import type {
  BufferPoolResponse,
  CatalogResponse,
  CreateIndexRequest,
  DatabaseDetail,
  DatabaseListResponse,
  HealthResponse,
  IndexDetail,
  IndexListResponse,
  IndexSearchResponse,
  LockTableResponse,
  PageDetailModel,
  PageListResponse,
  QueryResultModel,
  RecordsResponse,
  RecoveryReportModel,
  SessionListResponse,
  TableDetail,
  TransactionListResponse,
  WalResponse,
} from "@/types/api";

export const queryKeys = {
  health: ["health"] as const,
  databases: ["databases"] as const,
  database: (id: string) => ["database", id] as const,
  catalog: (id: string) => ["catalog", id] as const,
  table: (id: string, table: string) => ["table", id, table] as const,
  records: (id: string, table: string, offset: number, limit: number) =>
    ["records", id, table, offset, limit] as const,
  indexes: (id: string, table?: string) =>
    ["indexes", id, table ?? "*"] as const,
  index: (id: string, name: string, maxNodes: number) =>
    ["index", id, name, maxNodes] as const,
  indexSearch: (id: string, name: string, value: string) =>
    ["indexSearch", id, name, value] as const,
  bufferPool: (id: string) => ["bufferPool", id] as const,
  transactions: (id: string) => ["transactions", id] as const,
  wal: (id: string, limit: number) => ["wal", id, limit] as const,
  recovery: (id: string) => ["recovery", id] as const,
  locks: (id: string) => ["locks", id] as const,
  sessions: (id: string) => ["sessions", id] as const,
  pages: (id: string) => ["pages", id] as const,
  page: (id: string, pageId: number) => ["page", id, pageId] as const,
};

/**
 * Everything that changes when the database is written to.
 *
 * Entries are deliberately *partial* keys. `invalidateQueries` matches by
 * prefix unless `exact` is set, so `["records", databaseId]` reaches every
 * table-and-page-sized variant the records hook registers, and the builders
 * that take an offset, a limit or a node ceiling are written out by hand here
 * rather than invented arguments to satisfy a builder. One consequence worth
 * knowing: a builder call whose key starts with a prefix already in this list
 * is a no-op, which is how `queryKeys.indexes(id)` sat here doing nothing.
 *
 * `databases` belongs here even though a write never adds or removes one.
 * Each entry in that list carries `size_bytes`, `modified_ns` and `is_open`,
 * and the picker prints the size: leaving it out froze that number between
 * create and delete, which is the single most visible consequence of an INSERT
 * in a storage explorer.
 */
function invalidateDatabase(
  client: ReturnType<typeof useQueryClient>,
  databaseId: string,
): void {
  for (const key of [
    queryKeys.databases,
    queryKeys.database(databaseId),
    queryKeys.catalog(databaseId),
    queryKeys.pages(databaseId),
    queryKeys.bufferPool(databaseId),
    queryKeys.transactions(databaseId),
    ["wal", databaseId],
    queryKeys.recovery(databaseId),
    queryKeys.locks(databaseId),
    queryKeys.sessions(databaseId),
    ["indexes", databaseId],
    ["index", databaseId],
    ["indexSearch", databaseId],
    ["table", databaseId],
    ["records", databaseId],
    ["page", databaseId],
  ]) {
    void client.invalidateQueries({ queryKey: key });
  }
}

// -- reads -----------------------------------------------------------------

/**
 * Whether the running build has a feature, defaulting to *present*.
 *
 * The default matters. `/health` takes a moment to arrive, and treating an
 * unanswered question as "absent" would make every panel flicker off and back
 * on at load. A feature is only hidden once the engine has actually said it is
 * missing, which is what the WASM build does for step mode, because there is
 * no thread there for a paused execution to sit on.
 */
export function useFeature(name: string): boolean {
  const health = useHealth();
  return health.data?.features[name] ?? true;
}

export function useHealth(): UseQueryResult<HealthResponse> {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: api.health,
    // Doubles as a liveness probe: a failure flips the header to
    // "disconnected" within a few seconds.
    refetchInterval: 5_000,
    retry: false,
  });
}

export function useDatabases(): UseQueryResult<DatabaseListResponse> {
  return useQuery({
    queryKey: queryKeys.databases,
    queryFn: api.listDatabases,
  });
}

export function useDatabase(id: string | null): UseQueryResult<DatabaseDetail> {
  return useQuery({
    queryKey: queryKeys.database(id ?? ""),
    queryFn: id ? () => api.getDatabase(id) : skipToken,
  });
}

export function useCatalog(id: string | null): UseQueryResult<CatalogResponse> {
  return useQuery({
    queryKey: queryKeys.catalog(id ?? ""),
    queryFn: id ? () => api.getCatalog(id) : skipToken,
  });
}

export function useTable(
  id: string | null,
  table: string | null,
): UseQueryResult<TableDetail> {
  return useQuery({
    queryKey: queryKeys.table(id ?? "", table ?? ""),
    queryFn: id && table ? () => api.getTable(id, table) : skipToken,
    // An unknown table is an expected state, not a transient failure.
    retry: false,
  });
}

export function useRecords(
  id: string | null,
  table: string | null,
  offset: number,
  limit: number,
): UseQueryResult<RecordsResponse> {
  return useQuery({
    queryKey: queryKeys.records(id ?? "", table ?? "", offset, limit),
    queryFn:
      id && table ? () => api.listRecords(id, table, offset, limit) : skipToken,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

export function usePages(id: string | null): UseQueryResult<PageListResponse> {
  return useQuery({
    queryKey: queryKeys.pages(id ?? ""),
    queryFn: id ? () => api.listPages(id) : skipToken,
  });
}

export function usePage(
  id: string | null,
  pageId: number | null,
): UseQueryResult<PageDetailModel> {
  return useQuery({
    queryKey: queryKeys.page(id ?? "", pageId ?? -1),
    // Page 0 is a real page, so this is the one id that has to be compared
    // against null rather than tested for truth.
    queryFn: id && pageId !== null ? () => api.getPage(id, pageId) : skipToken,
  });
}

export function useIndexes(
  id: string | null,
  table?: string,
): UseQueryResult<IndexListResponse> {
  return useQuery({
    queryKey: queryKeys.indexes(id ?? "", table),
    queryFn: id ? () => api.listIndexes(id, table) : skipToken,
  });
}

export function useIndex(
  id: string | null,
  name: string | null,
  maxNodes = 512,
): UseQueryResult<IndexDetail> {
  return useQuery({
    queryKey: queryKeys.index(id ?? "", name ?? "", maxNodes),
    queryFn: id && name ? () => api.getIndex(id, name, maxNodes) : skipToken,
    // A dropped index is an expected state, not a transient failure.
    retry: false,
  });
}

/**
 * Trace one point lookup. Only enabled once a value is typed, so opening the
 * panel does not run a search nobody asked for.
 */
export function useIndexSearch(
  id: string | null,
  name: string | null,
  value: string,
): UseQueryResult<IndexSearchResponse> {
  return useQuery({
    queryKey: queryKeys.indexSearch(id ?? "", name ?? "", value),
    queryFn:
      id && name && value !== ""
        ? () => api.searchIndex(id, name, value)
        : skipToken,
    retry: false,
  });
}

/**
 * The frame grid. Polled rather than pushed: the pool changes on *every* page
 * read, so streaming it would be a firehose, and a cache's interesting
 * behaviour (a working set settling in, a scan wiping it out) is visible at
 * a human refresh rate anyway.
 */
export function useBufferPool(
  id: string | null,
  { refetchInterval = 1000 }: { refetchInterval?: number | false } = {},
): UseQueryResult<BufferPoolResponse> {
  return useQuery({
    queryKey: queryKeys.bufferPool(id ?? ""),
    queryFn: id ? () => api.getBufferPool(id) : skipToken,
    refetchInterval,
  });
}

/**
 * The transaction timeline and the open transaction's undo log.
 *
 * Polled for the same reason the pool is: the undo log grows on every write to
 * a page it has not seen yet, and a stream of that would be noise. Unlike the
 * pool, this is also *correctness*-relevant: a forgotten open transaction is
 * something the user must be able to see.
 *
 * It does not follow that the polling outlives the panel. The explorer renders
 * one workspace at a time, so leaving this one unmounts the only observer and
 * the polling stops, which is correct and which an earlier version of this
 * comment claimed the opposite of. The flag below buys the narrower thing it
 * says it buys.
 */
export function useTransactions(
  id: string | null,
  {
    refetchInterval = 1500,
    session,
  }: { refetchInterval?: number | false; session?: string } = {},
): UseQueryResult<TransactionListResponse> {
  return useQuery({
    queryKey: [...queryKeys.transactions(id ?? ""), session ?? "default"],
    queryFn: id ? () => api.getTransactions(id, session) : skipToken,
    refetchInterval,
    // Unlike the pool, this keeps polling in a hidden tab. An open transaction
    // is state the user is responsible for ending, and finding out it exists
    // only when the tab regains focus is too late to be useful.
    refetchIntervalInBackground: true,
  });
}

/**
 * The log, as a window onto its most recent records.
 *
 * Polled rather than streamed, for the reason the pool is: there is one record
 * per page write, so a stream of them would be the busiest thing in the app and
 * the interesting shape (the log filling up, then collapsing at a checkpoint)
 * is perfectly legible at a human refresh rate.
 */
export function useWal(
  id: string | null,
  {
    limit = 200,
    refetchInterval = 1500,
  }: { limit?: number; refetchInterval?: number | false } = {},
): UseQueryResult<WalResponse> {
  return useQuery({
    queryKey: queryKeys.wal(id ?? "", limit),
    queryFn: id ? () => api.getWal(id, limit) : skipToken,
    refetchInterval,
  });
}

/** What the last open had to repair. Static until the database is reopened. */
export function useRecovery(
  id: string | null,
): UseQueryResult<RecoveryReportModel> {
  return useQuery({
    queryKey: queryKeys.recovery(id ?? ""),
    queryFn: id ? () => api.getRecovery(id) : skipToken,
  });
}

/**
 * The lock table and the wait-for graph.
 *
 * Polled fast. A lock that is held for two hundred milliseconds is invisible
 * at a one-second refresh, and short-lived contention is most of what there is
 * to see with two consoles driven by hand.
 *
 * No `refetchIntervalInBackground`, unlike the transaction list. Both of these
 * had it, copied from there along with a justification that does not transfer:
 * a lock is held by a statement that is running right now, so there is nothing
 * for a hidden tab to keep watch over. The flag only ever cost two requests a
 * second against a tab nobody was looking at.
 */
export function useLocks(
  id: string | null,
  { refetchInterval = 600 }: { refetchInterval?: number | false } = {},
): UseQueryResult<LockTableResponse> {
  return useQuery({
    queryKey: queryKeys.locks(id ?? ""),
    queryFn: id ? () => api.getLocks(id) : skipToken,
    refetchInterval,
  });
}

/** Every session's transaction, snapshot and lock count. Polled like locks. */
export function useSessions(
  id: string | null,
  { refetchInterval = 600 }: { refetchInterval?: number | false } = {},
): UseQueryResult<SessionListResponse> {
  return useQuery({
    queryKey: queryKeys.sessions(id ?? ""),
    queryFn: id ? () => api.getSessions(id) : skipToken,
    refetchInterval,
  });
}

// -- writes ----------------------------------------------------------------

/**
 * BEGIN, COMMIT and ROLLBACK as one hook.
 *
 * A rollback rewrites pages the rest of the UI is displaying, rows, the disk
 * map, the catalog, the page inspector, so every one of them is invalidated,
 * not just the transaction panel. Anything less would leave the explorer
 * showing rows that no longer exist, which is exactly the "fake frontend
 * simulation" this project refuses to ship.
 */
export function useTransactionAction(databaseId: string, session?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: "begin" | "commit" | "rollback") => {
      if (action === "begin") return api.beginTransaction(databaseId, session);
      if (action === "commit")
        return api.commitTransaction(databaseId, session);
      return api.rollbackTransaction(databaseId, session);
    },
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

export function useVacuum(databaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.vacuum(databaseId),
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

export function useCheckpoint(databaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.checkpoint(databaseId),
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

/**
 * The crash button. **Destroys uncommitted work.**
 *
 * Everything is invalidated afterwards, not just the log: recovery really did
 * roll pages back, so rows, the disk map, the catalog and the page inspector
 * are all showing state that no longer exists. Refreshing only the WAL panel
 * would leave the rest of the explorer confidently wrong, which is the failure
 * mode this project exists to avoid.
 */
export function useCrash(databaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.crash(databaseId),
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

export function useCreateDatabase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: { database_id: string; page_size: number }) =>
      api.createDatabase(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.databases });
    },
  });
}

/**
 * Create the database the explorer opens with, and fill it.
 *
 * Two calls rather than one, because the API has no "create with contents"
 * endpoint and should not: creating a database and running SQL against it are
 * different operations with different failure modes, and a combined endpoint
 * would have to invent a policy for a half-built one. Here the policy is
 * simple, if the SQL fails the empty database is still there and the visitor
 * sees the error, which is the same thing they would see having typed it.
 */
export function useSeedSampleDatabase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.createDatabase({
        database_id: SAMPLE_DATABASE_ID,
        page_size: SAMPLE_PAGE_SIZE,
      });
      await api.runQuery(SAMPLE_DATABASE_ID, sampleDatabaseSql());
      return SAMPLE_DATABASE_ID;
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.databases });
    },
  });
}

export function useDeleteRecord(databaseId: string, table: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ pageId, slotId }: { pageId: number; slotId: number }) =>
      api.deleteRecord(databaseId, table, pageId, slotId),
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

export function useCreateIndex(databaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateIndexRequest) =>
      api.createIndex(databaseId, payload),
    // Building an index allocates pages and writes the catalog, so the storage
    // views are stale too, not just the index list.
    onSuccess: () => invalidateDatabase(client, databaseId),
  });
}

/**
 * Parse SQL. A mutation rather than a query: parsing is an explicit action the
 * user takes (⌘↵), not state to keep in sync. Nothing here invalidates any
 * cache, because parsing has no side effects on the database.
 */
export function useParseSql(databaseId: string) {
  return useMutation({
    mutationFn: (sql: string) => api.parseSql(databaseId, sql),
  });
}

/**
 * Statement kinds that change what the explorer shows without writing a page
 * or touching a row.
 *
 * The names are the AST node types the server documents on
 * `QueryResultModel.statement_kind`. They are listed because measuring the
 * engine is the only way to know: `BEGIN`, `COMMIT` and a `ROLLBACK` with
 * nothing to undo all report `rows_affected: 0, pages_written: 0`, and all
 * three move the transaction panel, the lock table and the session list.
 */
const TRANSACTION_CONTROL: readonly string[] = [
  "BeginStatement",
  "CommitStatement",
  "RollbackStatement",
];

/**
 * Did this statement change anything the rest of the explorer is showing?
 *
 * The gate used to be `rows_affected > 0`, which the engine sets only for
 * INSERT, UPDATE and DELETE, so every DDL statement typed into the SQL console
 * left the catalog, the disk map and the index list stale. Run against the
 * engine, `CREATE TABLE` reports 0 rows and 6 written pages, `CREATE INDEX`
 * 0 and 5, and a plain `SELECT` 0 and 0; so `pages_written` is what separates
 * a write from a read, and transaction control needs naming separately because
 * it writes nothing at all.
 */
function changedEngineState(result: QueryResultModel): boolean {
  return (
    result.rows_affected > 0 ||
    result.pages_written > 0 ||
    TRANSACTION_CONTROL.includes(result.statement_kind)
  );
}

/**
 * Run SQL. A mutation, not a query: executing is an action with side effects
 * (INSERT writes pages), so it must never be re-fetched automatically.
 */
export function useRunQuery(databaseId: string, session?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sql, maxRows }: { sql: string; maxRows?: number }) =>
      api.runQuery(databaseId, sql, maxRows, session),
    onSuccess: (results) => {
      // A read-only SELECT changes nothing and should not cause a refetch
      // storm; anything else should.
      if (results.some(changedEngineState)) {
        invalidateDatabase(client, databaseId);
      }
    },
    onError: () => {
      // A failed statement changes engine state too: it dooms the open
      // transaction, and it may have written rows before it raised. Leaving the
      // caches alone here would show a healthy transaction that is actually
      // refusing to accept anything.
      invalidateDatabase(client, databaseId);
    },
  });
}

export function useSetTraceLevel(databaseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (level: TraceLevelName) => api.setTraceLevel(databaseId, level),
    // The level reaches the UI through `DatabaseDetail.trace_level`, so this is
    // the invalidation that does the work. A second one on a `["trace", id]`
    // key used to sit above it, matching a query nothing ever registered.
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: queryKeys.database(databaseId),
      });
    },
  });
}
