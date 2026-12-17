/**
 * The one safe-localStorage wrapper, and the keys it is used with.
 *
 * There were five hand-copied versions and they had already drifted.
 * `ExplorerPage` and `IndexWorkspace` removed the key whenever the value was
 * *falsy*; the two SQL editors always wrote, empty string included; `useTheme`
 * had only the write half and left the read to an inline script in index.html.
 *
 * Nothing had exercised the difference, because no database id, table name or
 * index name is ever "". An editor cleared on purpose does produce "", and
 * under the falsy rule it would come back full of demo SQL on the next load.
 * So `writeStored` removes on `null` and stores an empty string as an empty
 * string: the behaviour the editors need, and the one the selections cannot
 * tell apart.
 *
 * Every call is wrapped because storage is not guaranteed to exist: Safari's
 * private mode throws from `setItem` once its quota is reached, and reading
 * `localStorage` at all throws in a frame whose cookies are blocked. Losing a
 * remembered selection is acceptable; taking the panel down with it is not.
 */

export const STORAGE_KEYS = {
  /** The open database. */
  database: "chendb.database",
  /** Which workspace tab is showing. Validate with `readOneOf`. */
  workspace: "chendb.workspace",
  /** The selected table in the catalog. */
  table: "chendb.table",
  /** The selected index in the index workspace. */
  index: "chendb.index",
  /** The SQL workspace's editor buffer. */
  sql: "chendb.sql",
  /** The execution workspace's editor buffer, which is a different buffer. */
  query: "chendb.query",
  /**
   * Light or dark. Also spelled out, unavoidably, in the inline script in
   * index.html: that script runs before any module loads, which is the whole
   * reason there is no flash of the wrong theme, and it cannot import this.
   */
  theme: "chendb.theme",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

export function readStored(key: StorageKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Store `value`, or remove the key when it is `null`. Never throws. */
export function writeStored(key: StorageKey, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage is unavailable. The selection still holds for this session.
  }
}

/**
 * Read a value that must belong to a closed set, or `null`.
 *
 * `ExplorerPage` used to do `read(WORKSPACE_KEY) as WorkspaceId`, which is a
 * promise to the compiler that nothing keeps: localStorage is editable by
 * hand, and a workspace that is renamed or removed leaves the old name behind
 * in every browser that ever visited. The cast then puts a string that is not
 * a `WorkspaceId` into a variable typed as one, and the failure surfaces
 * somewhere else entirely as a blank panel.
 */
export function readOneOf<T extends string>(
  key: StorageKey,
  allowed: readonly T[],
): T | null {
  const value = readStored(key);
  return value !== null && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}
