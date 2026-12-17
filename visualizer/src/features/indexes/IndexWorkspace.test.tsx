/**
 * Which index the workspace is looking at.
 *
 * The selection is three things that have to agree: a name remembered in
 * localStorage from a previous visit, the list the engine actually has, and
 * whatever the user clicked since. It used to be held in state and corrected
 * by an effect; it is derived now, and these are the four behaviours that
 * derivation has to keep.
 *
 * The one worth stating is the loading window. A derivation that reads
 * `list[0]` and nothing else is shorter and wrong: the list is a round trip
 * away, so for that round trip there is no first index, the panel falls to
 * "Select an index", and the remembered name the user came back for appears
 * only once the request lands. Falling back is only correct once there is
 * something to fall back to.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndexWorkspace } from "./IndexWorkspace";
import { STORAGE_KEYS } from "@/lib/storage";
import type { IndexDetail, IndexSummary } from "@/types/api";

function summary(name: string, indexId = 1): IndexSummary {
  return {
    index_id: indexId,
    name,
    table_name: "users",
    column_name: "age",
    column_position: 1,
    data_type: "INTEGER",
    unique: false,
    root_page: 4,
    height: 1,
    entry_count: 3,
    page_count: 1,
  };
}

function detail(name: string): IndexDetail {
  return {
    index: summary(name),
    tree: {
      root_page_id: 4,
      height: 1,
      truncated: false,
      nodes: [
        {
          page_id: 4,
          level: 0,
          is_leaf: true,
          keys: ["10", "20", "30"],
          children: [],
          record_ids: ["(2,0)", "(2,1)", "(2,2)"],
          next_leaf_id: null,
          free_bytes: 100,
          entry_count: 3,
        },
      ],
    },
    stats: {
      searches: 0,
      inserts: 3,
      deletes: 0,
      splits: 0,
      root_splits: 0,
      range_scans: 0,
      nodes_visited: 0,
      leaves_visited: 0,
      pages_allocated: 1,
    },
  };
}

/**
 * Serve `names` as the index list, and a tree for any of them.
 *
 * `gate` holds the *list* back without holding the trees back, which is the
 * only way to observe the window the workspace spends knowing a remembered
 * name and not yet knowing whether it is still real.
 *
 * The 404 body deliberately does not contain the index name, so a test that
 * asserts a name has left the screen cannot be satisfied by an error message
 * quoting it back.
 */
function serve(names: string[], gate?: Promise<void>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      const single = url.split("/indexes/")[1];
      if (single !== undefined) {
        const name = decodeURIComponent(single.split(/[?/]/)[0] ?? "");
        return names.includes(name)
          ? new Response(JSON.stringify(detail(name)), { status: 200 })
          : new Response(JSON.stringify({ detail: "no such index" }), {
              status: 404,
            });
      }
      if (gate) await gate;
      return new Response(
        JSON.stringify({
          indexes: names.map((name, position) => summary(name, position + 1)),
        }),
        { status: 200 },
      );
    }),
  );
}

/**
 * A working `localStorage`, because this environment has none.
 *
 * What the run hands back is an object with no methods at all: Node's own
 * `localStorage` global shadows jsdom's and arrives unconfigured. Calling
 * `localStorage.clear()` in a `beforeEach` throws rather than clearing, which
 * is worth knowing before writing one. `lib/storage` wraps every access in a
 * try/catch precisely so that a storage like this degrades to "nothing is
 * remembered" instead of taking the panel down, so these tests cannot observe
 * a remembered name without supplying one. `primitives.test.tsx` carries the
 * same helper for the same reason.
 */
function inMemoryStorage(): Map<string, string> {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  });
  return data;
}

function renderWorkspace() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <IndexWorkspace databaseId="demo" />
    </QueryClientProvider>,
  );
}

let stored: Map<string, string>;

beforeEach(() => {
  stored = inMemoryStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("IndexWorkspace selection", () => {
  it("opens on the remembered index while the list is still loading", async () => {
    stored.set(STORAGE_KEYS.index, "users_pk");
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    serve(["users_age", "users_pk"], gate);

    renderWorkspace();

    // Before any response: the panel is about the remembered index and its
    // input is live, rather than blank for the length of a round trip.
    expect(screen.getByText("users_pk")).toBeInTheDocument();
    expect(screen.getByLabelText("Key to look up")).toBeEnabled();
    expect(screen.queryByText("Select an index")).not.toBeInTheDocument();

    open();
    expect(await screen.findByText("2 indexes")).toBeInTheDocument();
  });

  it("falls back to the first index when the remembered one is gone", async () => {
    stored.set(STORAGE_KEYS.index, "users_pk");
    serve(["users_age"]);

    renderWorkspace();

    expect(await screen.findByText("1 index")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("users_pk")).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText("users_age").length).toBeGreaterThan(0);
  });

  it("remembers the index the user chose, not the one it fell back to", async () => {
    // The fallback is a decision about this render, not about what the user
    // wants. Overwriting the stored name with it means recreating the index
    // does not bring the user back to it.
    stored.set(STORAGE_KEYS.index, "users_pk");
    serve(["users_age"]);

    renderWorkspace();

    // Waited out rather than sampled: the shape this replaces corrected the
    // selection from an effect, so it wrote the fallback one render *after*
    // the list arrived. Asserting as soon as the subtitle appears passes
    // against that too, which makes it no guard at all.
    await waitFor(() =>
      expect(screen.queryByText("users_pk")).not.toBeInTheDocument(),
    );
    expect(stored.get(STORAGE_KEYS.index)).toBe("users_pk");
  });

  it("stores the index the user picks", async () => {
    serve(["users_age", "users_pk"]);

    renderWorkspace();

    await userEvent.click(
      await screen.findByRole("button", { name: /^users_pk on users\.age/ }),
    );
    expect(stored.get(STORAGE_KEYS.index)).toBe("users_pk");
  });
});
