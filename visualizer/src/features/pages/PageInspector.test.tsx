import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageInspector } from "./PageInspector";
import type { PageDetailModel } from "@/types/api";

/** Long enough that it would be unmistakable if it leaked into a button's name. */
const RAW_RECORD_HEX = "0a1f0000deadbeef".repeat(6);

const PAGE: PageDetailModel = {
  summary: {
    page_id: 2,
    page_type: "HEAP",
    file_offset: 512,
    lsn: 7,
    checksum: 123,
    checksum_valid: true,
    slot_count: 2,
    live_record_count: 1,
    free_space: 160,
    reclaimable_space: 20,
    next_page_id: null,
    owner: "users",
    error: null,
    dirty: false,
  },
  header_fields: [
    {
      name: "lsn",
      offset: 4,
      size: 8,
      value: 7,
      raw_hex: "0700000000000000",
      description: "The log record that last described this page.",
    },
  ],
  slots: [
    {
      slot_id: 0,
      offset: 208,
      length: 48,
      is_live: true,
      raw_hex: RAW_RECORD_HEX,
      record: {
        values: [1, "alice"],
        fields: [
          {
            index: 0,
            name: "id",
            type_name: "INT",
            is_null: false,
            offset: 1,
            length: 4,
            value: 1,
          },
          {
            index: 1,
            name: "name",
            type_name: "TEXT",
            is_null: false,
            offset: 5,
            length: 5,
            value: "alice",
          },
        ],
        null_bitmap_hex: "00",
        null_bitmap_bits: [false, false],
        null_bitmap_size: 1,
        total_size: 48,
      },
      decode_error: null,
    },
    { slot_id: 1, offset: 0, length: 0, is_live: false, raw_hex: "" },
  ],
  // "ChenDB", then zero padding: printable bytes the ASCII column must show.
  raw_hex: "4368656e4442" + "00".repeat(250),
  page_size: 256,
  header_size: 24,
  slot_directory_end: 32,
  free_start: 32,
  free_end: 208,
};

function renderInspector() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PageInspector databaseId="demo" pageId={2} />
    </QueryClientProvider>,
  );
}

/** The inspector opens on Layout; everything interesting lives behind a tab. */
async function openTab(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("tab", { name }));
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(PAGE), { status: 200 })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PageInspector", () => {
  it("prompts when no page is chosen", () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <PageInspector databaseId="demo" pageId={null} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("No page selected")).toBeInTheDocument();
  });

  it("wires the tablist to the region it swaps", async () => {
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Slots");

    const panel = screen.getByRole("tabpanel");
    const selected = screen.getByRole("tab", { name: "Slots" });
    expect(panel).toHaveAttribute("aria-labelledby", selected.id);
    expect(selected).toHaveAttribute("aria-controls", panel.id);
  });

  it("keeps the revealed bytes out of the slot button's name", async () => {
    // The <pre> used to be a child of the button, so selecting a slot appended
    // 96 characters of hex to the name the screen reader reads out.
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Slots");

    const row = screen.getByRole("button", { name: /slot 0/ });
    expect(row).toHaveAttribute("aria-expanded", "false");

    await user.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).not.toHaveTextContent(RAW_RECORD_HEX);

    const hex = document.getElementById(
      row.getAttribute("aria-controls") ?? "",
    );
    expect(hex).toBeVisible();
    expect(hex).toHaveTextContent(RAW_RECORD_HEX);
    expect(row.contains(hex)).toBe(false);
  });

  it("hides the bytes of a slot that is not selected", async () => {
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Slots");
    expect(screen.queryByText(RAW_RECORD_HEX)).not.toBeVisible();
  });

  it("does not offer a tombstone as something that expands", async () => {
    // A deleted slot's entry is (0,0) and its raw_hex is empty, so there is
    // nothing to reveal. It used to report aria-expanded all the same.
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Slots");

    expect(screen.getByText("deleted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /slot 1/ })).toBeNull();
    for (const button of screen.getAllByRole("button")) {
      expect(button.textContent).not.toContain("deleted");
    }
  });

  it("decodes a full row of the hexdump's ASCII column", async () => {
    // Sixteen bytes a row: the six printable ones, then the padding as dots.
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Hex");
    expect(screen.getByText("|ChenDB..........|")).toBeInTheDocument();
  });

  it("names the header table and its columns", async () => {
    const user = userEvent.setup();
    renderInspector();
    await openTab(user, "Header");

    expect(
      screen.getByRole("table", { name: /header fields of page 2/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Offset" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "lsn" })).toBeInTheDocument();
  });
});
