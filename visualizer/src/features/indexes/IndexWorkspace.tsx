/**
 * The index workspace.
 *
 *   ┌──────────────┬──────────────────────────────────────────────┐
 *   │ indexes      │  point lookup:  [ value ]  → path, matches   │
 *   │  users_age   │──────────────────────────────────────────────│
 *   │  users_pk    │                                              │
 *   │              │      the real B+ tree, node by node          │
 *   │ + create     │                                              │
 *   └──────────────┴──────────────────────────────────────────────┘
 *
 * Everything drawn here is read out of the engine's actual pages: the page ids
 * are real page ids, and clicking a node opens it in the page inspector, where
 * the same bytes appear as a hexdump. There is no separate model of the tree in
 * the browser to drift out of sync with the one on disk.
 *
 * A traced lookup highlights the path the engine took, root to leaf, the same
 * descent :meth:`BPlusTree.search` performs, which is the clearest way to show
 * why three page reads beat scanning four thousand pages.
 */

import { useEffect, useState } from "react";
import { SplitPane } from "@/components/SplitPane";
import {
  Badge,
  Button,
  EmptyState,
  ErrorNotice,
  Field,
  Panel,
  QueryState,
} from "@/components/primitives";
import {
  useCreateIndex,
  useIndex,
  useIndexSearch,
  useIndexes,
} from "@/hooks/useEngine";
import { cn, formatCount, plural } from "@/lib/format";
import { STORAGE_KEYS, readStored, writeStored } from "@/lib/storage";
import type { IndexSummary } from "@/types/api";
import { BTreeView } from "./BTreeView";

export function IndexWorkspace({
  databaseId,
  onSelectPage,
}: {
  databaseId: string;
  onSelectPage?: (pageId: number) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(() =>
    readStored(STORAGE_KEYS.index),
  );
  const [searchValue, setSearchValue] = useState("");
  const indexes = useIndexes(databaseId);
  const list = indexes.data?.indexes;

  // Derived, not synchronised. The shape this replaces corrected `selected`
  // from an effect, which runs one commit *after* the render that used the
  // old value, so there was always a pass in which the panel showed a
  // selection the list it had just received already contradicted.
  //
  // The part that outlived the render, though, is that the same effect wrote
  // its own fallback back to storage. Dropping an index therefore did not
  // just move the user off it, it forgot that they had ever chosen it. So
  // `chosen` is the raw intent and the fallback happens on the way out, the
  // way the event timeline handles a category that has left the buffer: an
  // index that comes back is selected again rather than quietly replaced, and
  // only an explicit pick is stored.
  //
  // `list === undefined` is the load, and it has to come first. Falling back
  // is only meaningful once there is something to fall back to; without that
  // branch the remembered name is dropped for the length of a round trip and
  // the panel the user came back to opens blank.
  const selected =
    list === undefined ||
    (chosen !== null && list.some((index) => index.name === chosen))
      ? chosen
      : (list[0]?.name ?? null);

  const select = (name: string) => {
    setChosen(name);
    writeStored(STORAGE_KEYS.index, name);
  };

  useEffect(() => setSearchValue(""), [selected]);

  return (
    <SplitPane
      direction="horizontal"
      initialPercent={26}
      minPercent={18}
      maxPercent={45}
      label="Resize the index list"
      className="min-h-0 w-full"
      first={
        <div className="min-h-0 w-full pr-1">
          <IndexListPanel
            databaseId={databaseId}
            selected={selected}
            onSelect={select}
          />
        </div>
      }
      second={
        <div className="flex min-h-0 w-full flex-col gap-2 pl-1">
          <SearchPanel
            databaseId={databaseId}
            indexName={selected}
            value={searchValue}
            onChange={setSearchValue}
          />
          <div className="min-h-0 flex-1">
            <TreePanel
              databaseId={databaseId}
              indexName={selected}
              searchValue={searchValue}
              onSelectPage={onSelectPage}
            />
          </div>
        </div>
      }
    />
  );
}

// -- the list ---------------------------------------------------------------

function IndexListPanel({
  databaseId,
  selected,
  onSelect,
}: {
  databaseId: string;
  selected: string | null;
  onSelect: (name: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const query = useIndexes(databaseId);

  return (
    <Panel
      title="Indexes"
      subtitle={
        query.data
          ? plural(query.data.indexes.length, "index", "indexes")
          : undefined
      }
      className="h-full"
      actions={
        <Button
          onClick={() => setCreating((open) => !open)}
          aria-pressed={creating}
        >
          {creating ? "Cancel" : "New index"}
        </Button>
      }
    >
      {creating ? (
        <CreateIndexForm
          databaseId={databaseId}
          onDone={() => setCreating(false)}
        />
      ) : null}

      <QueryState
        query={query}
        loading="Reading indexes"
        empty={{
          when: (data) => data.indexes.length === 0,
          title: "No indexes yet",
          hint: "Run CREATE INDEX in the Execution workspace, or use the button above. Every query is a sequential scan until one exists.",
        }}
      >
        {(data) => (
          <ul className="divide-y divide-subtle">
            {data.indexes.map((index) => (
              <IndexRow
                key={index.index_id}
                index={index}
                selected={index.name === selected}
                onSelect={() => onSelect(index.name)}
              />
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}

function IndexRow({
  index,
  selected,
  onSelect,
}: {
  index: IndexSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        aria-label={
          `${index.name} on ${index.table_name}.${index.column_name}, ` +
          `${plural(index.entry_count, "entry", "entries")}, height ${index.height}`
        }
        className={cn(
          "w-full px-3 py-2 text-left transition-colors",
          selected ? "bg-accent/12" : "hover:bg-surface-sunken",
        )}
      >
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">
            {index.name}
          </span>
          {index.unique ? <Badge tone="accent">unique</Badge> : null}
        </div>
        <p className="text-muted mt-0.5 font-mono text-label">
          {index.table_name}.{index.column_name} ·{" "}
          {index.data_type.toLowerCase()}
        </p>
        <p className="text-muted mt-0.5 font-mono text-label">
          h{index.height} · {plural(index.entry_count, "entry", "entries")} ·{" "}
          {plural(index.page_count, "page")}
        </p>
      </button>
    </li>
  );
}

function CreateIndexForm({
  databaseId,
  onDone,
}: {
  databaseId: string;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [table, setTable] = useState("");
  const [column, setColumn] = useState("");
  const [unique, setUnique] = useState(false);
  const create = useCreateIndex(databaseId);

  return (
    <form
      className="surface-sunken space-y-2 border-b border-subtle p-3"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate({ name, table, column, unique }, { onSuccess: onDone });
      }}
    >
      {(
        [
          ["Index name", name, setName],
          ["Table", table, setTable],
          ["Column", column, setColumn],
        ] as const
      ).map(([label, value, set]) => (
        <label key={label} className="block">
          <span className="text-muted text-label tracking-wide uppercase">
            {label}
          </span>
          <input
            required
            value={value}
            onChange={(event) => set(event.target.value)}
            className="surface mt-0.5 w-full rounded border border-subtle px-2 py-1 font-mono text-xs"
          />
        </label>
      ))}
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={unique}
          onChange={(event) => setUnique(event.target.checked)}
        />
        <span>
          unique
          <span className="text-muted">
            : rejects duplicates, NULLs are exempt
          </span>
        </span>
      </label>
      {create.isError ? <ErrorNotice error={create.error} /> : null}
      <Button type="submit" disabled={create.isPending}>
        {create.isPending ? "Building…" : "Create index"}
      </Button>
    </form>
  );
}

// -- traced lookup ----------------------------------------------------------

function SearchPanel({
  databaseId,
  indexName,
  value,
  onChange,
}: {
  databaseId: string;
  indexName: string | null;
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const search = useIndexSearch(databaseId, indexName, value);

  return (
    <Panel
      title="Point lookup"
      // The index name goes through `subject`, not `subtitle`: Panel
      // uppercases its title slot, and an index created as `users_pk` has no
      // business being shown as USERS_PK two panels from a catalog that spells
      // it in the case the database holds.
      subject={indexName ?? undefined}
      subtitle={indexName ? undefined : "Select an index"}
    >
      <div className="space-y-2 p-3">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onChange(draft);
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="a key to look up"
            aria-label="Key to look up"
            disabled={!indexName}
            className="surface-sunken min-w-0 flex-1 rounded border border-subtle px-2 py-1 font-mono text-xs"
          />
          <Button type="submit" disabled={!indexName}>
            Search
          </Button>
          {value ? <Button onClick={() => onChange("")}>Clear</Button> : null}
        </form>

        {/*
          The "nothing typed yet" branch stays outside QueryState because it is
          not a query state: `useIndexSearch` is disabled until a key is
          entered, and a disabled query is `isPending` forever, so QueryState
          would park a spinner on an idle panel.
        */}
        {!value ? (
          <p className="text-muted text-dense">
            Enter a key to trace the descent. The path from the root is
            highlighted in the tree below.
          </p>
        ) : (
          <QueryState query={search} loading="Descending">
            {(data) => (
              <div className="space-y-2">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
                  <Field label="found" value={data.found ? "yes" : "no"} />
                  <Field label="matches" value={data.matches.length} />
                  <Field
                    label="pages read"
                    value={data.pages_visited}
                    title="Nodes touched. Equal to the height for a clean descent, more when duplicates span leaves and the search steps right."
                  />
                  <Field label="height" value={data.height} />
                </dl>
                <p className="text-muted font-mono text-label">
                  path: {data.path.map((page) => `p${page}`).join(" → ")}
                </p>
                {data.matches.length > 0 ? (
                  <p className="text-muted font-mono text-label">
                    rows: {data.matches.slice(0, 12).join(" ")}
                    {data.matches.length > 12
                      ? ` … +${data.matches.length - 12}`
                      : ""}
                  </p>
                ) : null}
              </div>
            )}
          </QueryState>
        )}
      </div>
    </Panel>
  );
}

// -- the tree ---------------------------------------------------------------

function TreePanel({
  databaseId,
  indexName,
  searchValue,
  onSelectPage,
}: {
  databaseId: string;
  indexName: string | null;
  searchValue: string;
  onSelectPage?: (pageId: number) => void;
}) {
  const query = useIndex(databaseId, indexName);
  const search = useIndexSearch(databaseId, indexName, searchValue);

  return (
    <Panel
      title="B+ tree"
      subtitle={
        query.data
          ? `height ${query.data.tree.height} · ` +
            plural(query.data.tree.nodes.length, "node") +
            (query.data.tree.truncated ? " · truncated" : "")
          : undefined
      }
      className="h-full"
    >
      {/*
        "No index selected" is a state of the workspace, not of the query: with
        no name the query is disabled, so it never leaves `isPending` and
        QueryState would show a spinner for a tree nobody asked for.
      */}
      {!indexName ? (
        <EmptyState
          title="No index selected"
          hint="Choose one on the left to see its tree."
        />
      ) : (
        <QueryState query={query} loading="Reading the tree">
          {(data) => (
            <div className="space-y-1">
              {data.tree.truncated ? (
                // Quiet, like the four other "we drew fewer rows than exist"
                // notices in the explorer, rather than the amber it used to
                // wear. Amber is reserved for something actually lost: a torn
                // log tail, dropped events. A display budget loses nothing.
                // The tint also set no foreground, so the one amber thing in
                // the tree with default-coloured text was this.
                <p className="text-muted border-b border-subtle px-3 py-1.5 text-dense">
                  Only the first {plural(data.tree.nodes.length, "node")} are
                  shown. The tree is larger than the display budget.
                </p>
              ) : null}
              <BTreeView
                tree={data.tree}
                highlightedPath={search.data?.path ?? []}
                onSelectPage={onSelectPage}
              />
              <TreeLegend
                stats={data.stats}
                entryCount={data.index.entry_count}
              />
            </div>
          )}
        </QueryState>
      )}
    </Panel>
  );
}

function TreeLegend({
  stats,
  entryCount,
}: {
  stats: {
    splits: number;
    root_splits: number;
    searches: number;
    inserts: number;
  };
  entryCount: number;
}) {
  return (
    <div className="border-t border-subtle px-3 py-2">
      <div className="text-muted mb-1.5 flex flex-wrap gap-3 text-label">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-4 rounded-sm bg-sky-500/40" />{" "}
          internal (separators only)
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-4 rounded-sm bg-emerald-500/40" />{" "}
          leaf (keys + record ids)
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-px w-4 border-t border-dashed border-accent" />{" "}
          sibling link
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-5">
        <Field label="entries" value={formatCount(entryCount)} />
        <Field label="inserts" value={formatCount(stats.inserts)} />
        <Field
          label="splits"
          value={stats.splits}
          title="A node overflowed and was cut in two, pushing a separator into its parent."
        />
        <Field
          label="root splits"
          value={stats.root_splits}
          title="The only operation that changes the tree's height: every leaf gets one level deeper at once."
        />
        <Field label="searches" value={formatCount(stats.searches)} />
      </dl>
      <p className="text-muted mt-1.5 text-label">
        Sizes are real bytes on real pages. Click a node to open it in the page
        inspector, or walk the tree with the arrow keys.
      </p>
    </div>
  );
}
