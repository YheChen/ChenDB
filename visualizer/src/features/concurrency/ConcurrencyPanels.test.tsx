/**
 * The lock table and one session console.
 *
 * Both panels exist to make a wait legible, and both used to lose that at the
 * moment it mattered:
 *
 * * the lock table is three columns of identifiers with no header association
 *   and no name, so read linearly it is "users:4.1, #7 X, #9" with nothing
 *   saying which is which;
 * * the wait-for line under it reads "#9 ▶ #7", where the glyph is the entire
 *   claim and nothing else in the line says which of the two is stuck;
 * * the console had no verbal pending state at all. A statement blocked on
 *   another session's row lock showed a dimmed button over the previous run's
 *   rows, which is what a click that never registered also looks like, in the
 *   one workspace built to demonstrate exactly that wait.
 */

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { httpTransport, setTransport, type Transport } from "@/lib/transport";
import type { LockTableResponse } from "@/types/api";
import { LockCounters, LockTable } from "./LockTable";
import { SessionConsole } from "./SessionConsole";

function locks(overrides: Partial<LockTableResponse> = {}): LockTableResponse {
  return {
    entries: [
      {
        resource: "users:4.1",
        holders: { "7": "exclusive" },
        waiters: [9],
      },
      { resource: "users:4.2", holders: { "9": "shared" }, waiters: [] },
    ],
    wait_for: [{ waiter: 9, blockers: [7] }],
    stats: {
      granted: 12,
      released: 10,
      waits: 3,
      deadlocks: 1,
      timeouts: 0,
    },
    readers_blocked: 0,
    ...overrides,
  };
}

describe("LockTable", () => {
  it("says nothing is locked rather than drawing an empty table", () => {
    render(<LockTable locks={locks({ entries: [], wait_for: [] })} />);
    expect(screen.getByText("Nothing is locked")).toBeInTheDocument();
  });

  it("names the table and ties every cell to a header", () => {
    // Without these the three columns read as a flat run of identifiers:
    // "users:4.1, #7 X, #9", with nothing saying which is the resource, which
    // is the holder and which is waiting.
    render(<LockTable locks={locks()} />);

    const table = screen.getByRole("table", {
      name: /rows locked right now/i,
    });
    for (const name of ["Resource", "Held by", "Waiting"]) {
      expect(
        within(table).getByRole("columnheader", { name }),
      ).toBeInTheDocument();
    }
    // The resource identifies the row, so it is the row's header cell.
    expect(
      within(table).getByRole("rowheader", { name: "users:4.1" }),
    ).toBeInTheDocument();
  });

  it("spells out the lock mode rather than leaving it to the colour", () => {
    render(<LockTable locks={locks()} />);
    expect(screen.getByText("#7 X")).toBeInTheDocument();
    expect(screen.getByText("#9 S")).toBeInTheDocument();
  });

  it("shows the wait-for edge that explains the block", () => {
    render(<LockTable locks={locks()} />);
    expect(screen.getByText(/▶/)).toBeInTheDocument();
  });

  it("says who is waiting for whom rather than leaving it to the arrow", () => {
    // The glyph was the only thing in the line that said which of the two
    // transactions is stuck, and it reaches neither a screen reader nor
    // anyone who cannot make it out. It is hidden now, and the words beside
    // it carry the same sentence in the same order.
    render(<LockTable locks={locks()} />);

    const glyph = screen.getByText(/▶/);
    expect(glyph).toHaveAttribute("aria-hidden", "true");

    const words = screen.getByText("waits for");
    expect(words.parentElement).toHaveTextContent("#9 ▶ waits for #7");
  });
});

describe("LockCounters", () => {
  it("shows the zero readers blocked, because the zero is the point", () => {
    render(<LockCounters locks={locks()} />);
    expect(screen.getByText("readers blocked")).toBeInTheDocument();
  });

  it("survives a response that omits readers_blocked", () => {
    // Optional on the wire. `String(undefined)` printed the word "undefined".
    const { readers_blocked: _omitted, ...rest } = locks();
    render(<LockCounters locks={rest} />);
    expect(screen.queryByText("undefined")).not.toBeInTheDocument();
  });
});

/**
 * A transport that never answers, so a mutation stays pending for the whole
 * test. That is the real shape of the case: a statement blocked on another
 * session's row lock is a request the engine has not replied to yet.
 */
function silentTransport(): Transport {
  return {
    kind: "wasm",
    request: <T,>() => new Promise<T>(() => {}),
    subscribe: () => () => {},
  };
}

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

afterEach(() => setTransport(httpTransport));

describe("SessionConsole", () => {
  it("says it is waiting instead of only dimming the button", async () => {
    setTransport(silentTransport());
    const user = userEvent.setup();
    render(
      withClient(
        <SessionConsole
          databaseId="demo"
          session="bob"
          info={undefined}
          defaultSql="UPDATE users SET label = 'x' WHERE id = 1;"
        />,
      ),
    );

    const run = screen.getByRole("button", { name: "Run as bob" });
    await user.click(run);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Running…" })).toBeDisabled(),
    );
    expect(
      screen.getByText(/stays here until that session commits or rolls back/),
    ).toBeInTheDocument();
  });

  it("puts the session name in the case the database uses it", () => {
    // The panel title is recased to uppercase by CSS, so a session passed as
    // the title read ALICE directly above a button reading "Run as alice".
    // The accessible name below is the source text, so the lowercase here is
    // the point: the identifier goes through `subject` and is not recased.
    render(
      withClient(
        <SessionConsole
          databaseId="demo"
          session="alice"
          info={undefined}
          defaultSql="SELECT 1;"
        />,
      ),
    );
    expect(
      screen.getByRole("region", { name: "Session alice" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Session" }),
    ).toBeInTheDocument();
  });

  it("does not print a dangling separator when the isolation level is absent", () => {
    render(
      withClient(
        <SessionConsole
          databaseId="demo"
          session="alice"
          info={{
            session: "alice",
            transaction_id: 7,
            isolation_level: null,
            snapshot: null,
            statements: 1,
            snapshots_taken: 1,
            locks_held: 1,
            waiting_for: [],
          }}
          defaultSql="SELECT 1;"
        />,
      ),
    );
    expect(screen.getByText("#7")).toBeInTheDocument();
    // One of each, so the counts read as English rather than as "1 lock(s)".
    expect(screen.getByText("1 snapshot")).toBeInTheDocument();
    expect(screen.getByText("1 lock")).toBeInTheDocument();
  });
});
