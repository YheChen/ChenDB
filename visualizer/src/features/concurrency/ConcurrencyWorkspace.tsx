/**
 * The concurrency workspace: two consoles, one database.
 *
 *   ┌──────────────────────────────────────────────────────────────────┐
 *   │ frozen · next · vacuum horizon              [ Vacuum ]           │
 *   ├───────────────────────────────┬──────────────────────────────────┤
 *   │ alice                         │ bob                              │
 *   │ BEGIN / COMMIT / ROLLBACK     │ BEGIN / COMMIT / ROLLBACK        │
 *   │ snapshot xmin=7 xmax=9        │ snapshot xmin=9 xmax=9           │
 *   │ SELECT * FROM users;          │ INSERT INTO users VALUES (…)     │
 *   ├───────────────────────────────┴──────────────────────────────────┤
 *   │ LOCKS   resource · held by · waiting · the wait-for graph        │
 *   └──────────────────────────────────────────────────────────────────┘
 *
 * Everything in this project up to Milestone 9 could be shown with one console.
 * This cannot: "a reader does not wait for a writer" is a statement about two
 * things happening at once, and a single console can only ever demonstrate one
 * of them.
 *
 * The scripted walkthroughs exist because the interesting states are two or
 * three steps deep and easy to get wrong by hand, and getting them wrong looks
 * exactly like the engine misbehaving.
 */

import { useState } from "react";
import { SplitPane } from "@/components/SplitPane";
import {
  Button,
  ErrorNotice,
  Field,
  Panel,
  QueryState,
} from "@/components/primitives";
import {
  useCatalog,
  useLocks,
  useSessions,
  useTable,
  useVacuum,
} from "@/hooks/useEngine";
import { insertRow } from "@/lib/demoRows";
import { walkthroughs } from "@/lib/demoSql";
import { formatCount, plural } from "@/lib/format";
import { LockCounters, LockTable } from "./LockTable";
import { SessionConsole } from "./SessionConsole";

const ALICE = "alice";
const BOB = "bob";

export function ConcurrencyWorkspace({ databaseId }: { databaseId: string }) {
  const [note, setNote] = useState<string | null>(null);
  const [scripts, setScripts] = useState<{ alice: string; bob: string } | null>(
    null,
  );
  const [scriptVersion, setScriptVersion] = useState(0);

  const sessions = useSessions(databaseId);
  const locks = useLocks(databaseId);
  const catalog = useCatalog(databaseId);
  const vacuum = useVacuum(databaseId);

  // Null rather than a stand-in name. This used to fall back to "users", which
  // satisfied `noUncheckedIndexedAccess` and nothing else: on a database with
  // no tables the panel header asserted a table that does not exist, a console
  // opened pre-filled with a statement against it, and the button between them
  // honestly said "No table to demonstrate on".
  const table = catalog.data?.tables[0]?.name ?? null;
  // The walkthroughs write real SQL against real columns, so they need the
  // schema and not just the name.
  const detail = useTable(databaseId, table);
  const byName = new Map(
    (sessions.data?.sessions ?? []).map((entry) => [entry.session, entry]),
  );

  // A reader and a writer, which is the shape of every demonstration here.
  const aliceSql = scripts?.alice ?? (table ? `SELECT * FROM ${table};` : "");
  const bobSql =
    scripts?.bob ??
    (detail.data
      ? insertRow(detail.data, 9000)
      : table
        ? `SELECT * FROM ${table};`
        : "");

  // What remounts a console, stated as identity rather than inferred from the
  // SQL text. The consoles were keyed on the text itself, which got both ends
  // wrong: clicking the same walkthrough twice produced the same key, so it
  // silently failed to reload the script after the user had edited the
  // console; and any statement that changed which table comes first (a DROP,
  // or a CREATE that takes the lead) rewrote both keys and threw away typed
  // SQL and results in the one workspace whose whole point is holding two
  // sessions in an interleaved state while you look at them.
  //
  // Two events are legitimate: a walkthrough is loaded, and the schema arrives
  // and turns bob's placeholder SELECT into the real INSERT. Nothing else.
  const generation = scripts
    ? `script-${scriptVersion}`
    : detail.data
      ? "schema"
      : "blank";

  return (
    <div className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto">
      <Panel
        className="shrink-0"
        title="MVCC"
        subtitle={
          sessions.data
            ? plural(sessions.data.sessions.length, "session")
            : undefined
        }
        actions={
          <Button
            disabled={vacuum.isPending}
            title="Reclaim row versions no open snapshot can still want"
            onClick={() => {
              setNote(null);
              vacuum.mutate();
            }}
          >
            Vacuum
          </Button>
        }
      >
        <QueryState query={sessions} loading="Reading the sessions">
          {(data) => (
            <>
              <dl className="grid grid-cols-3 gap-x-4 gap-y-2 p-3">
                <Field
                  label="frozen xid"
                  value={formatCount(data.frozen_xid)}
                  title="Ids below this committed before this process started. ChenDB's entire commit log, in one number, possible only because a rollback here physically removes the work."
                />
                <Field label="next xid" value={formatCount(data.next_xid)} />
                <Field
                  label="vacuum horizon"
                  value={formatCount(data.oldest_snapshot_xmin)}
                  title="The oldest open snapshot. Nothing deleted at or above this can be reclaimed. A long-running transaction holds it down, which is the same mechanism behind PostgreSQL's most common 'why is my disk full'."
                />
              </dl>
              {vacuum.data ? (
                <p className="text-muted border-t border-subtle px-3 py-2 font-mono text-dense">
                  {vacuum.data.message}
                </p>
              ) : null}
              {vacuum.isError ? (
                <div className="px-3 pb-3">
                  <ErrorNotice error={vacuum.error} />
                </div>
              ) : null}
            </>
          )}
        </QueryState>
      </Panel>

      <Panel
        className="shrink-0"
        title="Walkthroughs"
        subject={table ?? undefined}
      >
        <div className="space-y-2 p-3">
          <div className="flex flex-wrap gap-1.5">
            {/* Disabled rather than hidden while the schema loads, and
                disabled rather than guessing if there is no table to use. */}
            {detail.data ? (
              walkthroughs(detail.data).map((walkthrough) => (
                <Button
                  key={walkthrough.id}
                  title={walkthrough.hint}
                  onClick={() => {
                    setNote(walkthrough.hint);
                    setScripts({
                      alice: walkthrough.alice,
                      bob: walkthrough.bob,
                    });
                    setScriptVersion((n) => n + 1);
                  }}
                >
                  {walkthrough.label}
                </Button>
              ))
            ) : (
              <Button disabled>
                {detail.isPending && catalog.data?.tables.length
                  ? "Reading the schema…"
                  : "No table to demonstrate on"}
              </Button>
            )}
          </div>
          <p className="text-muted text-dense">
            {note ??
              "Each of these loads a statement into both consoles. You run them, in the order the hint gives, because the order is the thing being demonstrated."}
          </p>
        </div>
      </Panel>

      <div className="min-h-[320px] flex-1">
        <SplitPane
          direction="horizontal"
          initialPercent={50}
          minPercent={25}
          maxPercent={75}
          label="Resize the two consoles against each other"
          className="h-full"
          first={
            <div className="min-h-0 w-full pr-1">
              <SessionConsole
                key={`${ALICE}-${generation}`}
                databaseId={databaseId}
                session={ALICE}
                info={byName.get(ALICE)}
                defaultSql={aliceSql}
              />
            </div>
          }
          second={
            <div className="min-h-0 w-full pl-1">
              <SessionConsole
                key={`${BOB}-${generation}`}
                databaseId={databaseId}
                session={BOB}
                info={byName.get(BOB)}
                defaultSql={bobSql}
              />
            </div>
          }
        />
      </div>

      {/*
        The minimum height sits on a wrapper rather than on the Panel. `cn` is
        a plain join with no Tailwind conflict resolution, and Panel's own base
        string carries `min-h-0`, so `min-h-[160px]` passed as a className only
        wins because Tailwind happens to emit it later in the stylesheet. That
        is the same wrapper the WAL and transaction workspaces already use.
      */}
      <div className="flex min-h-[160px] shrink-0 flex-col">
        <Panel
          className="flex-1"
          title="Locks"
          subtitle="writers only; a reader takes none"
        >
          <QueryState query={locks} loading="Reading the lock table">
            {(data) => (
              <>
                <LockCounters locks={data} />
                <div className="border-t border-subtle">
                  <LockTable locks={data} />
                </div>
              </>
            )}
          </QueryState>
        </Panel>
      </div>
    </div>
  );
}
