/**
 * The results footer, and one badge that lied for thirteen milestones.
 *
 * `seq scan` was a literal string from Milestone 3 until Milestone 16. Index
 * scans arrived in Milestone 5 and joins in Milestone 13, so from that point on
 * the badge was wrong for every query the planner did anything interesting
 * with, and it was wrong in the most persuasive way available, by naming a
 * real access path with total confidence.
 *
 * Nothing caught it because no test rendered this footer. These do.
 */

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/lib/api";
import { RUN_CHORD } from "@/features/sql/runChord";
import { ResultsPanel } from "./ResultsPanel";
import type {
  OperatorNodeModel,
  PlanModel,
  QueryResultModel,
} from "@/types/api";

function node(
  operator_type: string,
  children: string[] = [],
): OperatorNodeModel {
  return {
    operator_id: `${operator_type.toLowerCase()}_1`,
    operator_type,
    detail: "",
    children,
    output_columns: [{ name: "email", type: "TEXT" }],
    estimated_rows: null,
    estimated_cost: null,
    estimated_io_cost: null,
    estimated_cpu_cost: null,
    next_calls: 0,
    input_rows: 0,
    output_rows: 0,
    rows_rejected: 0,
    duration_ns: 0,
  };
}

function plan(...types: string[]): PlanModel {
  return {
    nodes: types.map((type) => node(type)),
    root_id: `${types[0]?.toLowerCase()}_1`,
    alternatives: [],
    rewrites: [],
    estimated_cost: 12.5,
    statistics: null,
  };
}

function result(overrides: Partial<QueryResultModel> = {}): QueryResultModel {
  return {
    statement_kind: "SelectStatement",
    returns_rows: true,
    message: "",
    columns: [{ name: "email", type: "TEXT" }],
    rows: [["ada@example.com"]],
    record_ids: [],
    plan: null,
    rows_returned: 1,
    rows_affected: 0,
    rows_scanned: 4,
    rows_rejected: 3,
    pages_read: 2,
    pages_written: 0,
    duration_ns: 91_000,
    truncated: false,
    cancelled: false,
    ...overrides,
  };
}

/** The panel shows the *last* statement of a script, so one is enough. */
const render1 = (r: QueryResultModel) =>
  render(<ResultsPanel results={[r]} isPending={false} error={undefined} />);

describe("the access path badge", () => {
  it("says index scan when the planner chose one", () => {
    render1(result({ plan: plan("Project", "IndexScan") }));
    expect(screen.getByText("index scan")).toBeInTheDocument();
    expect(screen.queryByText("seq scan")).not.toBeInTheDocument();
  });

  it("says seq scan when the planner chose that", () => {
    render1(result({ plan: plan("Project", "Filter", "SeqScan") }));
    expect(screen.getByText("seq scan")).toBeInTheDocument();
  });

  it("reports both sides of a join that reads them differently", () => {
    // The interesting case, and the one a single hardcoded label could never
    // express: a hash join with an index on the build side only.
    render1(result({ plan: plan("HashJoin", "IndexScan", "SeqScan") }));
    expect(screen.getByText("index scan + seq scan")).toBeInTheDocument();
  });

  // `queryByText(/scan/)` would match the "scanned 4" counter, so the badge is
  // asked for by its exact labels.
  const noBadge = () => {
    for (const label of ["seq scan", "index scan", "index scan + seq scan"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  };

  it("says nothing at all when there is no plan", () => {
    // An INSERT has no operator tree. Naming an access path for it would be
    // inventing one.
    render1(result({ plan: null, statement_kind: "InsertStatement" }));
    noBadge();
  });

  it("says nothing when a plan somehow has no scan in it", () => {
    render1(result({ plan: plan("Project") }));
    noBadge();
  });
});

describe("the footer counters", () => {
  it("reports what the statement cost", () => {
    render1(result({ plan: plan("SeqScan") }));
    expect(screen.getByText(/scanned 4/)).toBeInTheDocument();
    expect(screen.getByText(/returned 1/)).toBeInTheDocument();
  });

  it("does not claim the buffer pool is absent", () => {
    // It shipped in Milestone 7; the tooltip said otherwise until Milestone 16.
    const { container } = render1(result({ plan: plan("SeqScan") }));
    expect(container.innerHTML).not.toMatch(/no buffer pool/i);
    expect(container.innerHTML).not.toMatch(/until Milestone/i);
  });
});

/**
 * The row ceiling.
 *
 * This is the only panel the user types arbitrary SQL into, and it had no
 * ceiling at all while every sibling list view declared one. The server's own
 * limit is 10,000 rows and the editor never lowers it.
 */
describe("the row ceiling", () => {
  const manyRows = (count: number) =>
    Array.from({ length: count }, (_, i) => [`user${i}@example.com`]);

  it("draws an ordinary result whole and says nothing about it", () => {
    render1(result({ rows: manyRows(10), rows_returned: 10 }));
    // One header row plus ten.
    expect(screen.getAllByRole("row")).toHaveLength(11);
    expect(screen.queryByText(/not drawn/)).not.toBeInTheDocument();
  });

  it("caps a large result and says exactly what it held back", () => {
    render1(result({ rows: manyRows(700), rows_returned: 700 }));
    expect(screen.getAllByRole("row")).toHaveLength(501);
    expect(screen.getByText(/…and 200 rows not drawn/)).toBeInTheDocument();
  });

  it("keeps the footer truthful about the whole result", () => {
    // The counters report what the engine did, not what the DOM holds.
    render1(result({ rows: manyRows(700), rows_returned: 700 }));
    expect(screen.getByText(/returned 700/)).toBeInTheDocument();
  });
});

describe("the error notice", () => {
  const renderError = (error: unknown) =>
    render(
      <ResultsPanel results={undefined} isPending={false} error={error} />,
    );

  it("reads the code off the error class the transport actually throws", () => {
    // It used to rebuild that shape inline with a `"code" in error` cast.
    renderError(
      new ApiRequestError(400, "ParseError", "unexpected token at line 1"),
    );
    expect(screen.getByText("ParseError")).toBeInTheDocument();
    expect(screen.getByText("unexpected token at line 1")).toBeInTheDocument();
  });

  it("still reports a failure that did not come from the engine", () => {
    renderError(new Error("Failed to fetch"));
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("Failed to fetch")).toBeInTheDocument();
  });

  it("does not take any object with a code for an engine error", () => {
    // Exactly the shape the `"code" in error` cast used to accept. A rejected
    // value with a `code` is not the transport's error, and printing its code
    // as the failure class would be inventing a provenance it does not have.
    renderError({ code: "ECONNREFUSED", message: "connect ECONNREFUSED" });
    expect(screen.queryByText("ECONNREFUSED")).not.toBeInTheDocument();
    expect(screen.getByText("Error")).toBeInTheDocument();
  });
});

describe("the empty state", () => {
  it("names the shortcut the reader's own keyboard has", () => {
    // The hint spelled the command glyph outright, and `npm run build:wasm`
    // publishes this explorer as a static site that runs anywhere, so the
    // first thing a reader on Windows met was a key they do not have.
    render(
      <ResultsPanel results={undefined} isPending={false} error={undefined} />,
    );
    expect(screen.getByText(/Write a statement and press/)).toHaveTextContent(
      RUN_CHORD,
    );
  });
});

describe("the results table", () => {
  it("has an accessible name and scoped column headers", () => {
    render1(result({ plan: plan("SeqScan") }));
    expect(
      screen.getByRole("table", { name: "Query results" }),
    ).toBeInTheDocument();
    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveAttribute("scope", "col");
    }
  });

  it("names each statement's table apart in a script", () => {
    render(
      <ResultsPanel
        results={[result(), result()]}
        isPending={false}
        error={undefined}
      />,
    );
    expect(
      screen.getByRole("table", { name: "Results of statement 1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Results of statement 2" }),
    ).toBeInTheDocument();
  });
});

describe("counting", () => {
  it("says one row, not one row(s)", () => {
    render1(result({ rows_returned: 1 }));
    expect(screen.getByText("1 row")).toBeInTheDocument();
  });

  it("says two rows", () => {
    render1(result({ rows: [["a"], ["b"]], rows_returned: 2 }));
    expect(screen.getByText("2 rows")).toBeInTheDocument();
  });

  it("counts affected rows the same way", () => {
    render1(
      result({ returns_rows: false, rows_affected: 1, message: "INSERT 1" }),
    );
    expect(screen.getByText(/· 1 row affected/)).toBeInTheDocument();
  });
});

describe("while a statement is running", () => {
  it("does not claim nothing has run", () => {
    render(<ResultsPanel results={undefined} isPending error={undefined} />);
    expect(screen.queryByText("Nothing run yet")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      /Running the statement/,
    );
  });

  it("keeps the previous rows on screen during a re-run", () => {
    render(<ResultsPanel results={[result()]} isPending error={undefined} />);
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
  });
});
