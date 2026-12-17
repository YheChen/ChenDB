/**
 * The shared primitives, the tablist and the storage wrapper, in one file, for
 * the same reason the primitives themselves are in one file.
 *
 * What is tested here is only the behaviour that nothing else can check: the
 * keyboard model `TabList` exists to implement, the four-way fork `QueryState`
 * exists to stop drifting, the identifier casing `Panel.subject` exists to
 * preserve, and the two ways a stale `localStorage` value used to get into a
 * closed union. Appearance is not tested, because these tests run without the
 * stylesheet; the two blocks below that do read a class name are pinning an
 * agreement between components, which no stylesheet can hold and no reader
 * can see.
 */

import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  BADGE_TONES,
  Badge,
  ErrorNotice,
  Field,
  Panel,
  QueryState,
} from "./primitives";
import { TabList, tabPanelProps } from "./Tabs";
import {
  STORAGE_KEYS,
  readOneOf,
  readStored,
  writeStored,
} from "@/lib/storage";

// -- tabs -------------------------------------------------------------------

type View = "tokens" | "ast" | "plan";
const VIEWS = [
  { id: "tokens", label: "Tokens" },
  { id: "ast", label: "AST" },
  { id: "plan", label: "Plan" },
] as const satisfies readonly { id: View; label: string }[];

function Tabbed({ onChange }: { onChange?: (next: View) => void } = {}) {
  const [view, setView] = useState<View>("tokens");
  return (
    <>
      <TabList
        label="Pipeline stage"
        idBase="pipeline"
        items={VIEWS}
        value={view}
        onChange={(next) => {
          setView(next);
          onChange?.(next);
        }}
      />
      <div {...tabPanelProps("pipeline", view)}>{view} contents</div>
    </>
  );
}

describe("TabList", () => {
  it("is one tab stop, not one per tab", async () => {
    const user = userEvent.setup();
    render(<Tabbed />);
    const tabs = screen.getAllByRole("tab");

    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    await user.tab();
    expect(tabs[0]).toHaveFocus();
    await user.tab();
    expect(tabs[1]).not.toHaveFocus();
    expect(tabs[2]).not.toHaveFocus();
  });

  it("moves selection and focus with the arrow keys, wrapping", async () => {
    const user = userEvent.setup();
    render(<Tabbed />);
    const tabs = screen.getAllByRole("tab");

    await user.tab();
    await user.keyboard("{ArrowRight}");
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
    expect(tabs[1]?.tabIndex).toBe(0);
    expect(tabs[0]?.tabIndex).toBe(-1);

    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(tabs[2]).toHaveFocus();
    expect(screen.getByText("plan contents")).toBeInTheDocument();

    await user.keyboard("{ArrowRight}");
    expect(tabs[0]).toHaveFocus();
  });

  it("jumps to the ends with Home and End", async () => {
    const user = userEvent.setup();
    render(<Tabbed />);
    const tabs = screen.getAllByRole("tab");

    await user.tab();
    await user.keyboard("{End}");
    expect(tabs[2]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(tabs[0]).toHaveFocus();
  });

  it("does not steal focus when selection changes by prop", async () => {
    // The case this exists for: a workspace restored from localStorage, or
    // dropped because its feature went away, must not yank focus out of
    // whatever the reader was doing.
    function ExternallyDriven() {
      const [view, setView] = useState<View>("tokens");
      return (
        <>
          <button type="button" onClick={() => setView("plan")}>
            elsewhere
          </button>
          <TabList
            label="Pipeline stage"
            idBase="pipeline"
            items={VIEWS}
            value={view}
            onChange={setView}
          />
        </>
      );
    }
    const user = userEvent.setup();
    render(<ExternallyDriven />);

    const elsewhere = screen.getByRole("button", { name: "elsewhere" });
    await user.click(elsewhere);

    expect(screen.getByRole("tab", { name: "Plan" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(elsewhere).toHaveFocus();
  });

  it("wires each tab to the region it controls", () => {
    render(<Tabbed />);
    const panel = screen.getByRole("tabpanel");
    const selected = screen.getByRole("tab", { selected: true });

    expect(screen.getByRole("tablist")).toHaveAccessibleName("Pipeline stage");
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveAttribute("aria-controls", panel.id);
    }
    expect(panel).toHaveAttribute("aria-labelledby", selected.id);
    expect(panel).toHaveAccessibleName("Tokens");
  });
});

// -- panel ------------------------------------------------------------------

describe("Panel", () => {
  it("is a named region", () => {
    render(<Panel title="Disk map">body</Panel>);
    expect(
      screen.getByRole("region", { name: "Disk map" }),
    ).toBeInTheDocument();
  });

  it("does not recase the identifier it is about", () => {
    // `title` is uppercased by CSS, which is why a table created as
    // `OrderItems` used to be shown as ORDERITEMS. `subject` is the slot that
    // does not do that, and the region's name carries both.
    render(
      <Panel title="Rows" subject="OrderItems">
        body
      </Panel>,
    );
    const heading = screen.getByRole("heading", { name: "Rows" });
    const subject = screen.getByText("OrderItems");

    expect(heading.className).toContain("uppercase");
    expect(subject.className).not.toContain("uppercase");
    expect(
      screen.getByRole("region", { name: "Rows OrderItems" }),
    ).toBeInTheDocument();
  });
});

// -- badge ------------------------------------------------------------------

describe("Badge", () => {
  it("takes its size from a prop, not from the tone or the caller", () => {
    const { rerender } = render(<Badge>HashJoin</Badge>);
    expect(screen.getByText("HashJoin").className).toContain("text-label");

    rerender(<Badge size="dense">HashJoin</Badge>);
    const badge = screen.getByText("HashJoin");
    expect(badge.className).toContain("text-dense");
    expect(badge.className).not.toContain("text-label");
  });

  it("cannot have its size overridden through className", () => {
    // Both land on the element, because `cn` joins and does not merge, and
    // Tailwind emits `.text-dense` before `.text-label`, so the base is what
    // paints however the attribute is ordered. That is the whole reason
    // `size` is a prop. This fails the day `cn` starts resolving conflicts,
    // which is the day the comment beside BADGE_SIZES stops being true.
    render(<Badge className="text-dense">HashJoin</Badge>);
    const badge = screen.getByText("HashJoin").className;
    expect(badge).toContain("text-dense");
    expect(badge).toContain("text-label");
  });
});

// -- error notice -----------------------------------------------------------

describe("ErrorNotice", () => {
  it("says failure in the same red the danger badge does", () => {
    // The headline and a `danger` badge are the same statement in two places,
    // and they had drifted one shade apart: red-600/red-400 against
    // red-700/red-300. The contrast numbers are beside each of them; what
    // cannot be measured without a stylesheet is that they still agree.
    render(<ErrorNotice error={new Error("no table named 'nope'")} />);
    const headline = screen.getByText("Request failed").className;
    for (const shade of ["text-red-700", "dark:text-red-300"]) {
      expect(headline).toContain(shade);
      expect(BADGE_TONES.danger).toContain(shade);
    }
  });

  it("shows the engine's own message, not just that something went wrong", () => {
    render(<ErrorNotice error={new Error("no table named 'nope'")} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "no table named 'nope'",
    );
  });
});

// -- field ------------------------------------------------------------------

describe("Field", () => {
  it("covers both shapes the private copies had", () => {
    const { rerender } = render(<Field label="hit rate" value="98.4%" />);
    expect(screen.getByText("hit rate")).toBeInTheDocument();
    expect(screen.getByText("98.4%").className).toContain("text-xs");

    rerender(<Field label="hit rate" value="98.4%" lead mono={false} />);
    const value = screen.getByText("98.4%");
    expect(value.className).toContain("text-sm");
    expect(value.className).not.toContain("font-mono");
  });
});

// -- query state ------------------------------------------------------------

/** Enough of a TanStack result to drive the fork, in the shape v5 narrows on. */
function result<T>(
  state:
    | { status: "pending" }
    | { status: "error"; error: Error }
    | { status: "success"; data: T },
): UseQueryResult<T, Error> {
  return {
    isPending: state.status === "pending",
    isError: state.status === "error",
    isSuccess: state.status === "success",
    error: state.status === "error" ? state.error : null,
    data: state.status === "success" ? state.data : undefined,
    refetch: vi.fn(),
  } as unknown as UseQueryResult<T, Error>;
}

describe("QueryState", () => {
  const rows = (data: { rows: string[] }) => (
    <ul>
      {data.rows.map((row) => (
        <li key={row}>{row}</li>
      ))}
    </ul>
  );
  const empty = {
    when: (data: { rows: string[] }) => data.rows.length === 0,
    title: "No rows",
  };

  it("shows what is being read while it is pending", () => {
    render(
      <QueryState
        query={result<{ rows: string[] }>({ status: "pending" })}
        loading="Scanning"
      >
        {rows}
      </QueryState>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Scanning");
  });

  it("always reports a failure as a failure", () => {
    // The drift this replaced: one panel rendered a failed query as an
    // ErrorNotice and the panel directly below it rendered the same failure as
    // an EmptyState reading "Unavailable", so the engine's message was lost.
    render(
      <QueryState
        query={result<{ rows: string[] }>({
          status: "error",
          error: new Error("table 'users' does not exist"),
        })}
        loading="Scanning"
        empty={empty}
      >
        {rows}
      </QueryState>,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Request failed");
    expect(alert).toHaveTextContent("table 'users' does not exist");
    expect(screen.queryByText("No rows")).not.toBeInTheDocument();
  });

  it("asks the caller what empty means", () => {
    const { rerender } = render(
      <QueryState
        query={result({ status: "success", data: { rows: [] } })}
        loading="Scanning"
        empty={empty}
      >
        {rows}
      </QueryState>,
    );
    expect(screen.getByText("No rows")).toBeInTheDocument();

    rerender(
      <QueryState
        query={result({ status: "success", data: { rows: ["(1, 'ada')"] } })}
        loading="Scanning"
        empty={empty}
      >
        {rows}
      </QueryState>,
    );
    expect(screen.getByText("(1, 'ada')")).toBeInTheDocument();
  });

  it("renders data when no empty case was declared", () => {
    render(
      <QueryState
        query={result({ status: "success", data: { rows: [] } })}
        loading="Scanning"
      >
        {(data) => <p>{data.rows.length} rows</p>}
      </QueryState>,
    );
    expect(screen.getByText("0 rows")).toBeInTheDocument();
  });
});

// -- storage ----------------------------------------------------------------

/**
 * A working `localStorage`, because this environment does not have one: what
 * the jsdom run hands back is an object with no methods at all, which is
 * itself a fair demonstration that the wrapper degrades instead of throwing.
 */
function inMemoryStorage(): void {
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
}

describe("storage", () => {
  beforeEach(inMemoryStorage);
  afterEach(() => vi.unstubAllGlobals());

  it("refuses a value that is no longer one of the choices", () => {
    // The bug: `read(WORKSPACE_KEY) as WorkspaceId`. A browser that visited
    // before a workspace was renamed still holds the old name, and the cast
    // put it straight into a closed union.
    const workspaces = ["storage", "sql", "mvcc"] as const;
    writeStored(STORAGE_KEYS.workspace, "btree");
    expect(readOneOf(STORAGE_KEYS.workspace, workspaces)).toBeNull();

    writeStored(STORAGE_KEYS.workspace, "mvcc");
    expect(readOneOf(STORAGE_KEYS.workspace, workspaces)).toBe("mvcc");
  });

  it("removes on null and keeps an empty string", () => {
    // An editor the user cleared stays cleared. Two of the five copies this
    // replaced treated "" as "forget it", which would have refilled the editor
    // with demo SQL on the next load.
    writeStored(STORAGE_KEYS.sql, "SELECT 1;");
    expect(readStored(STORAGE_KEYS.sql)).toBe("SELECT 1;");

    writeStored(STORAGE_KEYS.sql, "");
    expect(readStored(STORAGE_KEYS.sql)).toBe("");

    writeStored(STORAGE_KEYS.sql, null);
    expect(readStored(STORAGE_KEYS.sql)).toBeNull();
  });

  it("survives a browser that will not store anything", () => {
    // Safari in private mode throws from setItem once its quota is reached,
    // and reading localStorage at all throws where cookies are blocked.
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("SecurityError");
      },
      setItem: () => {
        throw new DOMException("QuotaExceededError");
      },
      removeItem: () => {
        throw new DOMException("QuotaExceededError");
      },
    });

    expect(() => writeStored(STORAGE_KEYS.table, "users")).not.toThrow();
    expect(() => writeStored(STORAGE_KEYS.table, null)).not.toThrow();
    expect(readStored(STORAGE_KEYS.table)).toBeNull();
    expect(
      readOneOf(STORAGE_KEYS.theme, ["light", "dark"] as const),
    ).toBeNull();
  });
});
