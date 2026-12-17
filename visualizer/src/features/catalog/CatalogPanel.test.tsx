import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogPanel, TableDetailPanel } from "./CatalogPanel";
import type { CatalogResponse, TableDetail, TableSummary } from "@/types/api";

function summary(overrides: Partial<TableSummary> = {}): TableSummary {
  return {
    table_id: 1,
    name: "users",
    column_count: 1,
    row_count: 1,
    page_count: 1,
    is_system: false,
    ...overrides,
  };
}

const CATALOG: CatalogResponse = {
  tables: [summary()],
  system_tables: [
    summary({ table_id: 9, name: "chendb_tables", is_system: true }),
  ],
  next_object_id: 10,
  stats: {
    lookups: 4,
    cache_hits: 3,
    hit_rate: 0.75,
    scans: 1,
    tables_created: 1,
    indexes_created: 0,
  },
};

const DETAIL: TableDetail = {
  table_id: 1,
  name: "OrderItems",
  is_system: false,
  schema: { columns: [], null_bitmap_size: 1, fixed_row_size: 4 },
  columns: [
    {
      name: "id",
      type: "INTEGER",
      nullable: false,
      primary_key: true,
      fixed_size: 4,
    },
  ],
  storage: {
    first_page: 2,
    last_page: 2,
    page_ids: [2],
    page_count: 1,
    row_count: 1,
    version_count: 1,
    bytes_allocated: 256,
    free_space: 100,
    reclaimable_space: 0,
  },
};

function wrap(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

function respond(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
}

beforeEach(() => respond(CATALOG));
afterEach(() => vi.unstubAllGlobals());

describe("CatalogPanel", () => {
  function renderPanel() {
    return wrap(
      <CatalogPanel
        databaseId="demo"
        selectedTable={null}
        onSelectTable={() => undefined}
      />,
    );
  }

  it("counts in words that match the number, and keeps the rate's decimal", async () => {
    // "1 table(s)" was the shortcut here, and the hit rate was rounded to a
    // whole number, which hides exactly the movement a cache hit rate is
    // watched for. `formatPercent` is the one precision in the tree.
    renderPanel();
    expect(
      await screen.findByText("1 table · catalog cache 75.0% hit"),
    ).toBeInTheDocument();
  });

  it("spells the abbreviated row line out for a reader who cannot see it", async () => {
    renderPanel();
    expect(
      await screen.findByRole("button", { name: "users, 1 column, 1 row" }),
    ).toBeInTheDocument();
  });

  it("says which rows are the catalog's own tables", async () => {
    // aria-label replaces the row's subtree rather than adding to it, so the
    // `system` badge beside the name was announced to nobody. The "system
    // tables" heading above those rows is one list item, which a reader
    // moving from button to button never lands on.
    renderPanel();
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Show system" }));

    expect(
      screen.getByRole("button", {
        name: "chendb_tables, system table, 1 column, 1 row",
      }),
    ).toBeInTheDocument();
    // And the user's own tables say nothing of the sort.
    expect(
      screen.getByRole("button", { name: "users, 1 column, 1 row" }),
    ).toBeInTheDocument();
  });
});

describe("TableDetailPanel", () => {
  it("carries the table's identifier in the region's name", async () => {
    // `subject`, not `subtitle`: the panel label is uppercased by Panel and a
    // table created as `OrderItems` must not be announced as ORDERITEMS, nor
    // be buried under the counts that live in the subtitle.
    respond(DETAIL);
    wrap(<TableDetailPanel databaseId="demo" table="OrderItems" />);
    expect(
      await screen.findByRole("region", { name: "Table OrderItems" }),
    ).toBeInTheDocument();
  });

  it("names its columns table and scopes its headers", async () => {
    respond(DETAIL);
    wrap(<TableDetailPanel databaseId="demo" table="OrderItems" />);
    const table = await screen.findByRole("table", {
      name: /columns of OrderItems/i,
    });
    expect(
      within(table).getByRole("columnheader", { name: "constraints" }),
    ).toBeInTheDocument();
  });
});
