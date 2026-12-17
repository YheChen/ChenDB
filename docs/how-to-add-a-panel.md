# Adding a visualizer panel

The engine side is covered by `docs/how-to-instrument.md`. This is the rest.

## 1. Expose it over HTTP

**Schema**: a Pydantic model in `engine/server/schemas/`:

```python
class BTreeNodeModel(ApiModel):
    page_id: int
    level: int
    keys: list[str]
    children: list[int]
    next_leaf_id: int | None
```

**Mapper**: in `engine/server/mappers.py`, and nowhere else:

```python
def btree_node_to_api(node: BTreeNode) -> BTreeNodeModel:
    return BTreeNodeModel(...)
```

**Router**: a synchronous handler, so FastAPI runs it in a worker thread:

```python
@router.get("/indexes/{index_name}", response_model=BTreeModel)
def get_index(managed: DatabaseDep, index_name: str) -> BTreeModel:
    with managed.use() as db:              # lock held
        snapshot = db.index_snapshot(index_name)   # immutable copy
    return mappers.btree_to_api(snapshot)  # lock released: pure CPU
```

Take the lock, copy a snapshot, release, then map. Never serialize under the
lock, one slow client would stall every query.

**Feature flag**: flip it in `engine/server/app.py`:

```python
FEATURES = { ..., "indexes": True }
```

## 2. Regenerate the types

```bash
python scripts/generate_api_types.py
```

Writes `docs/openapi.json` and `visualizer/src/types/api.ts`. Never hand-edit
the latter. A renamed Pydantic field should break the TypeScript build, and it
only can if the file is generated.

## 3. Add the client call and hook

`visualizer/src/lib/api.ts`:

```ts
getIndex: (id: string, name: string) =>
  request<IndexDetail>(`/databases/${id}/indexes/${name}`),
```

The response type comes from `src/types/api.ts` and nowhere else. If the name
you want is not in there, the Pydantic model is not in the OpenAPI document
yet, and step 2 is where to fix that.

`visualizer/src/hooks/useEngine.ts`: and add the key to
`invalidateDatabase()` if a write changes it:

```ts
export function useIndex(id: string | null, name: string | null) {
  return useQuery({
    queryKey: queryKeys.index(id ?? "", name ?? ""),
    queryFn: () => api.getIndex(id!, name!),
    enabled: Boolean(id && name),
  });
}
```

## 4. Build the panel

One directory under `visualizer/src/features/`. Use `Panel` from
`components/primitives` so the chrome matches, and `QueryState` for the four
states, loading, error, empty and populated. Do not hand-write that ladder: it
was written out about twenty times and had already drifted, so one failed query
rendered as an error in the counters panel and as an empty state reading
"Unavailable" in the frames panel directly below it.

```tsx
export function IndexPanel({ databaseId, indexName }: Props) {
  const query = useIndex(databaseId, indexName);
  return (
    <Panel title="B+ tree" subtitle={indexName ?? undefined} className="h-full">
      <QueryState
        query={query}
        loading="Reading index"
        empty={{
          when: (index) => index.tree.nodes.length === 0,
          title: "The index is empty",
          hint: "Insert a row and it appears here.",
        }}
      >
        {(index) => <TreeView tree={index.tree} />}
      </QueryState>
    </Panel>
  );
}
```

`loading` names what is being read, because "Loading" on six panels at once
says nothing about which one is slow. An empty state says what to do next, not
just "no data". `QueryState` wires retry from the query itself, which is the
other thing half the hand-written copies forgot.

Four more primitives exist so that panels do not grow private copies, which is
what happened the first time:

- **`Badge`** with a `tone` from `BADGE_TONES`, never a colour class. The tones
  are meanings, not hues, and the page-type ones are aliases of the meanings
  they share a colour with, so `toneForPageType()` and a hand-picked `ok` cannot
  disagree. Size is a prop; it cannot travel in `className`.
- **`Field`** for a label/value pair in a metadata grid. Five features had grown
  a private `Stat` or `Counter` that was this with another name.
- **`TabList`** and `tabPanelProps` for anything with tabs. Three places
  declared `role="tab"` and implemented none of what the role promises; this
  one carries the arrow keys, the roving tab stop and the panel wiring.
- **`readStored` / `writeStored` / `readOneOf`** from `src/lib/storage.ts` for
  anything remembered across reloads, with the key declared in `STORAGE_KEYS`.
  There were five hand-copied localStorage wrappers and they had already
  drifted on what to do with an empty string. Never cast a stored value to a
  union: `readOneOf` is what checks it, because localStorage is editable by
  hand and a renamed workspace outlives the rename.

## 5. Mount it behind the flag

In `visualizer/src/pages/ExplorerPage.tsx`:

```tsx
const hasIndexes = useFeature("indexes");
...
{hasIndexes ? <IndexPanel … /> : null}
```

`useFeature`, not `useHealth().data?.features.indexes`. It defaults to
*present*, so a panel is hidden only once `/health` has said the feature is
missing, not during the moment the request is in flight. Reading the flag
directly makes every panel flicker off and back on at load, which is the bug
the hook exists to prevent.

Hidden, not disabled. A greyed-out control for something that does not exist is
worse than no control.

## 6. Test it

`visualizer/src/features/indexes/IndexPanel.test.tsx`: stub `fetch`, render, and
assert on what a user can perceive: roles, accessible names, visible text.
Every interactive element needs an accessible name; a row whose content is
entirely visual (a badge, a bar, a number) needs an explicit `aria-label`.

```tsx
expect(
  await screen.findByRole("button", { name: "Inspect page 2, HEAP, owned by users" }),
).toBeInTheDocument();
```

## Conventions

- **Dense, monospace, tabular figures.** Numbers line up in columns.
- **Show cost.** Rows scanned, pages read, elapsed. Cost visible is the point
  of the tool.
- **Colour means something.** Page type, slot state, event category. Never
  decoration. `toneForPageType()` keeps it consistent across panels.
- **Both themes.** Use the CSS variables in `index.css`, not hard-coded colours.
- **Keyboard reachable.** Focus is visible everywhere; the split dividers
  respond to arrows, Home and End.
- **Bounded rendering.** Cap what goes into the DOM (`HexView` renders at most
  8 KiB) and say so when truncating.

## If the panel has a "try it" button

Any SQL the panel will run on the user's behalf goes in
`visualizer/src/lib/demoSql.ts`, not inline in the component.

```ts
export const WORKLOADS: Workload[] = [
  { id: "scan", label: "Scan once", hint: "…", sql: (table) => `SELECT * FROM ${table};` },
];
```

Two reasons, and both are bugs this project has already shipped:

- **Build it from the open table, never from a guessed column name.**
  `demoRows.ts` has `insertRow`, `literalFor` and `notNullColumn` for exactly
  this. A hardcoded `VALUES (1, 'x')` works until someone's table has three
  columns, and then the button reports `row has 2 values but 3 columns`.
  The demonstration failing for a reason that has nothing to do with what it
  was demonstrating.
- **The catalogue is enumerable, so it gets tested.**
  `tests/integration/test_demo_sql.py` asks Node to evaluate that module and
  runs every statement in it against a real engine. A button that produces SQL
  the parser refuses fails CI by name. One shipped and sat in the UI for a
  whole milestone before that existed.

State what the statement should do, `parses`, `runs: "ok" | "error" | "skip"`,
and which fixture it needs. A demo that is *supposed* to fail is as much a
claim as one that works.

Check it with:

```bash
make demo-sql
```

## Don't tell the user a feature is missing

A tooltip is written once, while it is true, and then nobody reads it again. Six
of them had gone stale by Milestone 16. `"nothing executes yet (that is
Milestone 3)"`, `"There is no buffer pool yet"`, `"No index exists until
Milestone 5"`. Every one a confident statement of fact about an engine that had
done that thing for eight milestones or more.

`src/test/uiText.test.ts` reads every `.ts`/`.tsx` under `src/`, strips
comments, and fails on a string that names a numbered milestone:

```
src/features/pages/PageInspector.tsx:128
  title="Log sequence number. Always 0 until the write-ahead log arrives in …"
  → reads as pending. If it has shipped, describe what it does; if not, hide
    the control.
```

The comment/string division is the whole test. *"The buffer pool arrives in
Milestone 7"* in a comment is documentation of history and belongs there; the
same sentence in a `title=` is a lie told to a user.

So:

- **Describe what it does, not what it lacks.** "A hit served from the buffer
  pool costs about a third of a miss" instead of "there is no buffer pool yet".
- **Never name a numbered milestone, in any tense.** The rule used to allow a
  past-tense reference and the transactions demo had one, on purpose, which is
  how the door stayed open to the phrasings above. A milestone number means
  nothing to somebody using the explorer either way: say what the thing does,
  or say what used to happen without dating it.
- **For something genuinely unbuilt, use the feature flag**, not prose. `/health`
  reports what exists and the UI hides the rest; see `useFeature` and the WASM
  build's `execution_stepping`.

And do not hardcode a value the engine can tell you. The results footer's access
path badge was the literal string `seq scan` from Milestone 3 to Milestone 16, so
every index scan chosen from Milestone 5 on was mislabelled, persuasively, by
naming a real access path with total confidence.
