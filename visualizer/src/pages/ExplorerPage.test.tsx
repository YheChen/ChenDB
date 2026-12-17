/**
 * The shell: the frame every workspace hangs in.
 *
 * Nothing in the suite had ever rendered this page or the top bar, so the
 * structure a keyboard or screen-reader user navigates by, one main landmark,
 * one `h1`, and a tablist actually wired to the region it controls, was
 * asserted nowhere. Neither was the rule the shell exists for: a feature this
 * build of the engine does not have gets no tab at all.
 *
 * These drive the real page against a stub transport, because every fact in
 * that list is produced by composition and none of it is visible from inside
 * a component. The prop that reached `FrameGrid` as `undefined` for the life
 * of the feature is the case in point: `FrameGrid`'s own tests passed the
 * whole time, because they pass the prop themselves.
 *
 * A path with no fixture rejects rather than answering `{}`: a panel then
 * shows its error notice, which is handled UI, instead of rendering something
 * half-shaped. The chrome asserted here does not depend on those panels.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * jsdom has no `matchMedia`, and Monaco's theme service calls it while the
 * module is still evaluating. This page imports the SQL workspace statically,
 * so the stub has to exist before the import below is reached, which is what
 * `vi.hoisted` is for. It belongs in `test/setup.ts` beside the WebSocket
 * stub; it is here because this is the first test to render the whole page.
 */
vi.hoisted(() => {
  Object.defineProperty(globalThis, "matchMedia", {
    configurable: true,
    value: (media: string) => ({
      media,
      matches: false,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { httpTransport, setTransport, type Transport } from "@/lib/transport";
import { ExplorerPage } from "./ExplorerPage";

const DATABASE = "demo";
const VERSION = "0.24.0";

/** One resident frame, clean and never re-read. */
function frame(frameId: number, pageId: number, recency: number) {
  return {
    frame_id: frameId,
    page_id: pageId,
    dirty: false,
    reads: 0,
    writes: 0,
    recency,
    resident_for_ns: 0,
  };
}

/** The endpoints the shell itself reads. Everything else is a rejection. */
function fixtures(features: Record<string, boolean>): Record<string, unknown> {
  return {
    "/health": {
      engine_version: VERSION,
      api_version: "v1",
      // In the payload on purpose. The badge used to print it, and the guard
      // in test/uiText.test.ts cannot see a number that arrives as data.
      milestone: 24,
      workspace: "workspace",
      open_databases: 1,
      features,
    },
    "/databases": {
      databases: [
        {
          database_id: DATABASE,
          size_bytes: 4096,
          modified_ns: 0,
          is_open: true,
        },
      ],
      workspace: "workspace",
    },
    [`/databases/${DATABASE}`]: {
      database_id: DATABASE,
      page_size: 4096,
      page_count: 2,
      file_size_bytes: 8192,
      format_version: 1,
      table_names: ["users"],
      table_count: 1,
      free_list_head: null,
      stats: {
        page_reads: 0,
        page_writes: 0,
        allocations: 2,
        recycled_allocations: 0,
        frees: 0,
        syncs: 0,
        bytes_read: 0,
        bytes_written: 0,
        read_time_ns: 0,
        write_time_ns: 0,
      },
      trace_level: "STORAGE",
    },
    [`/databases/${DATABASE}/catalog`]: {
      tables: [
        {
          table_id: 1,
          name: "users",
          column_count: 2,
          row_count: 3,
          page_count: 1,
          is_system: false,
        },
      ],
      system_tables: [],
      next_object_id: 2,
      stats: {
        lookups: 2,
        cache_hits: 1,
        hit_rate: 0.5,
        scans: 1,
        tables_created: 1,
        indexes_created: 0,
      },
    },
    [`/databases/${DATABASE}/buffer-pool`]: {
      capacity: 2,
      page_size: 4096,
      resident: 2,
      dirty: 0,
      bytes_used: 8192,
      // Page 0 sits in frame 1, so a frame matched by position rather than by
      // page would be the wrong one.
      frames: [frame(0, 1, 1), frame(1, 0, 0)],
      stats: {
        hits: 1,
        misses: 1,
        lookups: 2,
        hit_rate: 0.5,
        evictions: 0,
        dirty_evictions: 0,
        writes_absorbed: 0,
        flushes: 0,
        pages_flushed: 0,
      },
      logical_reads: 2,
      physical_reads: 2,
      logical_writes: 0,
      physical_writes: 0,
    },
  };
}

/**
 * `as T` is the same promise the real `request` makes: it hands back parsed
 * JSON typed by the caller, and nothing checks it at runtime there either.
 */
function engine(features: Record<string, boolean> = {}): Transport {
  const answers = fixtures(features);
  return {
    kind: "wasm",
    request: <T,>(path: string): Promise<T> =>
      path in answers
        ? Promise.resolve(answers[path] as T)
        : Promise.reject(new Error(`no fixture for ${path}`)),
    subscribe: () => () => {},
  };
}

function show(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

/**
 * The engine pill in the top bar.
 *
 * Asked for by name rather than taken as the page's only `role="status"`.
 * Every `Spinner` is a status region too, so from the moment a panel starts
 * loading there are several, and which of them are mounted when a given line
 * runs depends on how far the stubbed transport's promises happen to have
 * got. Unnamed, this raced green here and red on CI.
 */
function enginePill(): HTMLElement {
  return screen.getByRole("status", { name: "Engine status" });
}

/**
 * The workspace tabs, once `/health` has answered.
 *
 * Waiting for the status pill rather than for the tablist, because the
 * tablist is there first: until the features arrive every workspace is
 * offered, deliberately, so the tabs do not flicker in on arrival. A test
 * about which tabs exist has to wait for the answer, not for the list.
 *
 * It waits on the version rather than on the whole pill, so that rewording
 * the pill fails the one test about the pill instead of timing every test in
 * the file out on a signal that has nothing to do with them.
 */
async function workspaceTabs(): Promise<HTMLElement[]> {
  await waitFor(() => expect(enginePill()).toHaveTextContent(VERSION));
  const tablist = screen.getByRole("tablist", { name: "Workspace" });
  return within(tablist).getAllByRole("tab");
}

afterEach(() => setTransport(httpTransport));

describe("the explorer shell", () => {
  it("is one main landmark with one h1 above it", async () => {
    setTransport(engine());
    show(<ExplorerPage />);

    expect(screen.getAllByRole("main")).toHaveLength(1);
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("ChenDB");

    // The tabs live inside the landmark rather than beside it, so a reader who
    // jumps to the main region arrives at the workspace switcher too.
    const tabs = await workspaceTabs();
    expect(screen.getByRole("main")).toContainElement(tabs[0]!);
  });

  it("wires every tab to the region it controls", async () => {
    setTransport(engine());
    show(<ExplorerPage />);
    const tabs = await workspaceTabs();

    const panel = screen.getByRole("tabpanel");
    for (const tab of tabs) {
      const controls = tab.getAttribute("aria-controls") ?? "";
      expect(document.getElementById(controls)).toBe(panel);
    }

    const selected = tabs.filter(
      (tab) => tab.getAttribute("aria-selected") === "true",
    );
    expect(selected).toHaveLength(1);
    expect(panel).toHaveAttribute("aria-labelledby", selected[0]!.id);
    // Roving tabindex: Tab enters the list and leaves it, rather than walking
    // every workspace on the way to the panel.
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  it("moves the selection, and the panel with it, on an arrow key", async () => {
    const user = userEvent.setup();
    setTransport(engine());
    show(<ExplorerPage />);
    const tabs = await workspaceTabs();

    const first = tabs[0]!;
    const last = tabs.at(-1)!;

    // Left from the first tab, which wraps to the last. Left rather than
    // right because the tab to the right mounts Monaco, and Monaco needs a
    // canvas jsdom does not have; this is a test of the tablist.
    first.focus();
    await user.keyboard("{ArrowLeft}");

    await waitFor(() => expect(last).toHaveAttribute("aria-selected", "true"));
    expect(first).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      last.id,
    );
    // Focus follows the keyboard, so the next arrow lands where the reader is
    // rather than back on the tab they left.
    expect(last).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(first).toHaveAttribute("aria-selected", "true"));
  });

  it("gives a feature this build lacks no tab at all", async () => {
    setTransport(engine({ sql: false, mvcc: false }));
    show(<ExplorerPage />);
    const tabs = await workspaceTabs();
    const labels = tabs.map((tab) => tab.textContent);

    expect(labels).not.toContain("SQL");
    expect(labels).not.toContain("MVCC");
    expect(labels).toContain("Storage");
    // Not greyed out, not explaining itself: absent.
    expect(screen.queryByText("MVCC")).not.toBeInTheDocument();
  });

  it("names the engine version in the status pill, and no milestone", async () => {
    setTransport(engine());
    show(<ExplorerPage />);

    const status = enginePill();
    await waitFor(() => expect(status).toHaveTextContent(VERSION));
    // The milestone number is in the /health payload this stub answered with,
    // which is the only way it could reach the chrome again: assembled from a
    // server response, where the literal scan in test/uiText.test.ts is blind.
    expect(status.textContent).toBe(`engine ${VERSION}`);
  });

  it("hands the buffer pool the page the inspector is on", async () => {
    const user = userEvent.setup();
    setTransport(engine());
    show(<ExplorerPage />);
    const tabs = await workspaceTabs();

    await user.click(tabs.find((tab) => tab.textContent === "Buffer pool")!);

    const frame = await screen.findByRole("button", {
      name: /frame 1, page 0/,
    });
    expect(frame).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", { name: /frame 0, page 1/ }),
    ).not.toHaveAttribute("aria-current");
  });
});
