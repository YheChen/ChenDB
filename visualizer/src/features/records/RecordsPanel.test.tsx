import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordsPanel } from "./RecordsPanel";
import type { ColumnModel, RecordsResponse } from "@/types/api";

function column(name: string, extra: Partial<ColumnModel> = {}): ColumnModel {
  return {
    name,
    type: "TEXT",
    nullable: true,
    primary_key: false,
    fixed_size: null,
    ...extra,
  };
}

function page(overrides: Partial<RecordsResponse> = {}): RecordsResponse {
  return {
    columns: [column("name")],
    rows: [{ record_id: { page_id: 2, slot_id: 0 }, values: ["alice"] }],
    offset: 0,
    limit: 50,
    returned: 1,
    has_more: false,
    rows_scanned: 1,
    pages_read: 1,
    duration_ns: 120_000,
    ...overrides,
  };
}

const USERS = page();

const ORDERS = page({
  columns: [column("sku")],
  rows: [{ record_id: { page_id: 7, slot_id: 3 }, values: ["SKU-1"] }],
});

/** Tables named here answer with a request that never settles. */
const held = new Set<string>();

function responseFor(url: string): RecordsResponse {
  return url.includes("/tables/orders/") ? ORDERS : USERS;
}

function renderPanel(table: string | null = "users") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (next: string | null) => (
    <QueryClientProvider client={client}>
      <RecordsPanel
        databaseId="demo"
        table={next}
        onSelectPage={() => undefined}
      />
    </QueryClientProvider>
  );
  const utils = render(tree(table));
  return {
    ...utils,
    show: (next: string | null) => utils.rerender(tree(next)),
  };
}

beforeEach(() => {
  held.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      for (const name of held) {
        if (url.includes(`/tables/${name}/`)) await new Promise(() => {});
      }
      return new Response(JSON.stringify(responseFor(url)), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RecordsPanel", () => {
  it("prompts when nothing is selected", () => {
    renderPanel(null);
    expect(screen.getByText("No table selected")).toBeInTheDocument();
  });

  it("never shows one table's rows under another table's heading", async () => {
    // The defect this exists for: `useRecords` keeps the previous query's
    // data as a placeholder, so a table change used to redraw the old table's
    // rows beneath the new table's name and column headers, with the delete
    // button already rebound to the new table. Deleting from that screen sent
    // one table's record id to another table's endpoint.
    const { show } = renderPanel("users");
    expect(await screen.findByText("alice")).toBeInTheDocument();

    held.add("orders");
    show("orders");

    expect(screen.queryByText("alice")).not.toBeInTheDocument();
    expect(screen.queryByText("name")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Scanning");
  });

  it("keeps the rows on screen while a different page of the same table loads", async () => {
    // The flip side, and the reason the placeholder is there at all: paging
    // must not blank the table.
    renderPanel("users");
    expect(await screen.findByText("alice")).toBeInTheDocument();

    held.add("users");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Next →" }));
    expect(screen.getByText("alice")).toBeInTheDocument();
  });

  it("sends the reader somewhere that exists when a table is empty", async () => {
    const { show } = renderPanel("users");
    await screen.findByText("alice");

    held.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(page({ rows: [], returned: 0 })), {
            status: 200,
          }),
      ),
    );
    show("empty");

    const hint = await screen.findByText(/Execution workspace/);
    expect(hint).toBeInTheDocument();
    // There is no panel called Schema anywhere in the explorer, and no insert
    // control to follow the instruction with.
    expect(screen.queryByText(/Schema panel/)).not.toBeInTheDocument();
  });

  it("spells NOT NULL out rather than encoding it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              page({
                columns: [
                  column("id", {
                    nullable: false,
                    primary_key: true,
                    type: "INTEGER",
                  }),
                ],
                rows: [{ record_id: { page_id: 2, slot_id: 0 }, values: [1] }],
              }),
            ),
            { status: 200 },
          ),
      ),
    );
    renderPanel("users");

    const header = await screen.findByRole("columnheader", { name: /^id/ });
    expect(header).toHaveTextContent("NOT NULL");
    expect(header).toHaveTextContent("PK");
    expect(header.textContent).not.toContain("¬");
  });

  it("names its table and its columns for a reader who cannot see it", async () => {
    renderPanel("users");
    const table = await screen.findByRole("table", { name: /Rows of users/ });
    for (const name of ["#", "rid", "name", "Delete"]) {
      expect(
        within(table).getByRole("columnheader", { name: new RegExp(name) }),
      ).toBeInTheDocument();
    }
  });
});
