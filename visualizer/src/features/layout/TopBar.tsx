/**
 * The header: which database, how verbose, and is the engine alive.
 *
 * The feature flags behind the workspace tabs come from `/health`, so panels
 * for features that do not exist are never shown. Nothing here pretends to
 * work.
 *
 * `/health` also reports a milestone number, and a badge next to the wordmark
 * used to print it. It is gone. The guard in `test/uiText.test.ts` could not
 * see it, because the "M" was a JSX text node and the number arrived as data,
 * but the rule it guards applies all the same: a milestone number is this
 * project's own bookkeeping and tells somebody looking at a database nothing.
 * The build identity a user can act on is the engine version, and the status
 * pill on the right already carries it.
 */

import { useState, type FormEvent } from "react";
import { Badge, Button } from "@/components/primitives";
import {
  useCreateDatabase,
  useDatabases,
  useHealth,
  useSetTraceLevel,
} from "@/hooks/useEngine";
import { TRACE_LEVELS, type TraceLevelName } from "@/lib/api";
import { cn, formatBytes } from "@/lib/format";
import { useTheme } from "@/hooks/useTheme";

const DEFAULT_PAGE_SIZE = 4096;
const PAGE_SIZE_CHOICES = [256, 512, 1024, 4096, 8192];

export function TopBar({
  databaseId,
  onSelectDatabase,
  traceLevel,
}: {
  databaseId: string | null;
  onSelectDatabase: (id: string | null) => void;
  traceLevel: TraceLevelName;
}) {
  const health = useHealth();
  const databases = useDatabases();
  const setTrace = useSetTraceLevel(databaseId ?? "");
  const [theme, toggleTheme] = useTheme();
  const [creating, setCreating] = useState(false);

  const connected = health.isSuccess;
  const starting = health.isPending;

  return (
    <header className="surface flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
      <h1 className="flex items-baseline gap-2 text-sm font-bold tracking-tight">
        ChenDB
        <span className="text-muted hidden text-dense font-normal sm:inline">
          Visual Database Explorer
        </span>
      </h1>

      <div className="mx-2 h-5 w-px bg-subtle" />

      <label className="flex items-center gap-1.5">
        <span className="text-muted text-label tracking-wide uppercase">
          database
        </span>
        <select
          aria-label="Select database"
          value={databaseId ?? ""}
          onChange={(event) => onSelectDatabase(event.target.value || null)}
          className="surface-sunken min-w-32 rounded border border-subtle px-2 py-1 font-mono text-xs"
        >
          <option value="">(none)</option>
          {databases.data?.databases.map((entry) => (
            <option key={entry.database_id} value={entry.database_id}>
              {entry.database_id} ({formatBytes(entry.size_bytes)})
            </option>
          ))}
        </select>
      </label>

      <Button
        onClick={() => setCreating((open) => !open)}
        aria-expanded={creating}
      >
        + New
      </Button>

      <div className="mx-2 h-5 w-px bg-subtle" />

      <label className="flex items-center gap-1.5">
        <span
          className="text-muted text-label tracking-wide uppercase"
          title="How much internal detail the engine reports. Higher levels cost more; the engine runs identically at every level."
        >
          trace
        </span>
        <select
          aria-label="Trace level"
          value={traceLevel}
          disabled={!databaseId}
          onChange={(event) =>
            setTrace.mutate(event.target.value as TraceLevelName)
          }
          className="surface-sunken rounded border border-subtle px-2 py-1 font-mono text-xs disabled:opacity-40"
        >
          {TRACE_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>

      <div className="flex-1" />

      {/*
        Three states, not two. The engine takes a moment to answer even once
        its transport is up, and for that moment `isSuccess` is false while
        nothing is wrong. Painting that red made the app look broken to its
        own author for two minutes: the WASM build shows a full UI reading
        "disconnected" for the tail of a twenty-second boot. "starting" is the
        truth, and amber is what it looks like.

        `role="status"` sits on the wrapper rather than on the badge, because
        `Badge` forwards no role and a live region has to outlive its contents
        anyway. The dot takes `bg-current` rather than a fourth colour class:
        it is the badge's own foreground, so it cannot drift away from the text
        beside it the way three hand-written pairs of colours had begun to.

        It is named because it is not the page's only status region: every
        `Spinner` is one too, so a reader listing regions would otherwise meet
        several called nothing. The name does not displace the pill's text,
        which is what a live region announces when it changes.

        The pill is a badge at badge size now, 10px rather than 11px. Passing
        `text-dense` to get the old size back does nothing: Tailwind emits
        `.text-label` after `.text-dense`, both at one class of specificity, so
        the one the class attribute lists last is not the one that wins.
      */}
      <span role="status" aria-label="Engine status" className="flex">
        <Badge
          tone={connected ? "ok" : starting ? "warn" : "danger"}
          className="gap-1.5"
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full bg-current",
              starting && "animate-pulse",
            )}
          />
          {connected
            ? `engine ${health.data.engine_version}`
            : starting
              ? "starting"
              : "disconnected"}
        </Badge>
      </span>

      <Button
        onClick={toggleTheme}
        aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
        title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      >
        {theme === "dark" ? "☀" : "☾"}
      </Button>

      {creating ? (
        <CreateDatabaseForm
          onDone={(id) => {
            setCreating(false);
            if (id) onSelectDatabase(id);
          }}
        />
      ) : null}
    </header>
  );
}

function CreateDatabaseForm({
  onDone,
}: {
  onDone: (id: string | null) => void;
}) {
  const [databaseId, setDatabaseId] = useState("demo");
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const create = useCreateDatabase();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { database_id: databaseId, page_size: pageSize },
      { onSuccess: (created) => onDone(created.database_id) },
    );
  };

  return (
    <form
      onSubmit={submit}
      className="surface flex w-full flex-wrap items-end gap-2 rounded border p-2"
    >
      <label className="block">
        <span className="text-muted text-label tracking-wide uppercase">
          name
        </span>
        <input
          // This form mounts only when the reader clicks "New", so the focus
          // lands on the field they just asked for rather than moving under
          // them on page load, which is the case the rule is about.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          value={databaseId}
          onChange={(event) => setDatabaseId(event.target.value)}
          pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
          maxLength={64}
          required
          className="surface-sunken block rounded border border-subtle px-2 py-1 font-mono text-xs"
        />
      </label>
      <label className="block">
        <span
          className="text-muted text-label tracking-wide uppercase"
          title="Small pages fill after a handful of rows, which makes page chaining easy to watch."
        >
          page size
        </span>
        <select
          value={pageSize}
          onChange={(event) => setPageSize(Number(event.target.value))}
          className="surface-sunken block rounded border border-subtle px-2 py-1 font-mono text-xs"
        >
          {PAGE_SIZE_CHOICES.map((size) => (
            <option key={size} value={size}>
              {size} B{size === 256 ? " (demo)" : ""}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="primary" disabled={create.isPending}>
        Create
      </Button>
      <Button onClick={() => onDone(null)}>Cancel</Button>
      {create.isError ? (
        <span
          role="alert"
          className="text-dense text-red-700 dark:text-red-300"
        >
          {create.error.message}
        </span>
      ) : null}
    </form>
  );
}
