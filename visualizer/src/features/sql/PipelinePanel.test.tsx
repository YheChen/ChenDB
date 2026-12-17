import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PipelinePanel } from "./PipelinePanel";
import { RUN_CHORD } from "./runChord";
import type { AstNodeModel, ParseResponse, TokenModel } from "@/types/api";

const SQL = "SELECT age FROM t WHERE age >= 18";

/** The <li> an AST node occupies, found by the tooltip its row carries. */
const rowFor = (nodeType: string): HTMLElement =>
  screen.getByTitle(new RegExp(`^${nodeType}`)).closest("li")!;

function token(
  index: number,
  type: string,
  lexeme: string,
  start: number,
  extra: Partial<TokenModel> = {},
): TokenModel {
  return {
    index,
    type,
    lexeme,
    start,
    end: start + lexeme.length,
    line: 1,
    column: start + 1,
    keyword: null,
    value: null,
    ...extra,
  };
}

function node(
  node_id: number,
  node_type: string,
  start: number,
  end: number,
  extra: Partial<AstNodeModel> = {},
): AstNodeModel {
  return {
    node_id,
    node_type,
    start,
    end,
    line: 1,
    column: start + 1,
    text: SQL.slice(start, end),
    children: [],
    attributes: {},
    label: "",
    ...extra,
  };
}

const RESULT: ParseResponse = {
  sql: SQL,
  ok: true,
  lexed_ok: true,
  token_count: 3,
  node_count: 4,
  duration_ns: 120_000,
  tokens: [
    token(0, "keyword", "SELECT", 0, { keyword: "SELECT" }),
    token(1, "identifier", "age", 7),
    token(2, "int_literal", "18", 30, { value: 18 }),
  ],
  statements: [
    {
      root_id: 3,
      kind: "SelectStatement",
      start: 0,
      end: SQL.length,
      text: SQL,
    },
  ],
  ast: {
    root_ids: [3],
    nodes: [
      node(0, "ColumnRef", 24, 27, {
        label: "age",
        attributes: { name: "age" },
      }),
      node(1, "Literal", 30, 32, {
        label: "18",
        attributes: { value: 18, data_type: "INTEGER" },
      }),
      node(2, "BinaryOp", 24, 32, {
        label: ">=",
        children: [0, 1],
        attributes: { operator: ">=" },
      }),
      node(3, "SelectStatement", 0, SQL.length, { children: [2] }),
    ],
  },
};

function renderPanel(props: Partial<Parameters<typeof PipelinePanel>[0]> = {}) {
  return render(
    <PipelinePanel
      result={RESULT}
      selection={null}
      onSelect={vi.fn()}
      view="ast"
      onChangeView={vi.fn()}
      {...props}
    />,
  );
}

describe("PipelinePanel", () => {
  it("prompts before anything has been parsed", () => {
    renderPanel({ result: undefined });
    expect(screen.getByText("Nothing parsed yet")).toBeInTheDocument();
  });

  it("renders the AST tree from the flat node list", () => {
    renderPanel();
    // The tree is reassembled from `children` ids, so every node must appear
    // exactly once even though the API sends a flat array.
    expect(screen.getByText("SelectStatement")).toBeInTheDocument();
    expect(screen.getByText("BinaryOp")).toBeInTheDocument();
    expect(screen.getAllByText("ColumnRef")).toHaveLength(1);
    expect(screen.getByText(">=")).toBeInTheDocument();
  });

  it("exposes each node's span and position in its tooltip", () => {
    renderPanel();
    expect(
      screen.getByTitle("BinaryOp · characters 24–32 · line 1, column 25"),
    ).toBeInTheDocument();
  });

  it("selects a node on click and deselects on a second click", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    const { rerender } = renderPanel({ onSelect });

    await user.click(screen.getByTitle(/^BinaryOp/));
    expect(onSelect).toHaveBeenCalledWith({ kind: "node", nodeId: 2 });

    rerender(
      <PipelinePanel
        result={RESULT}
        selection={{ kind: "node", nodeId: 2 }}
        onSelect={onSelect}
        view="ast"
        onChangeView={vi.fn()}
      />,
    );
    await user.click(screen.getByTitle(/^BinaryOp/));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("nests each node inside its parent, so depth is structure", () => {
    // Depth used to be an aria-hidden `└─` prefix and nothing else, so a
    // nested expression and a flat run of unrelated nodes were announced
    // identically, in the one view whose whole subject is what contains what.
    renderPanel();
    expect(rowFor("SelectStatement")).toContainElement(rowFor("BinaryOp"));
    expect(rowFor("BinaryOp")).toContainElement(rowFor("ColumnRef"));
    expect(rowFor("BinaryOp")).toContainElement(rowFor("Literal"));
    expect(rowFor("SelectStatement").parentElement).toHaveAttribute(
      "role",
      "list",
    );
  });

  it("keeps the token list a list once the marker is gone", () => {
    // Tailwind's preflight sets list-style: none, and VoiceOver drops the list
    // semantics along with the marker unless the role is spelled out. Asked
    // for by attribute rather than by role on purpose: `getByRole("list")`
    // finds a bare <ul> just as happily, because testing-library reads the
    // implicit role off the tag and never sees the stylesheet. That spelling
    // passed against a <ul> with the role deleted, which is the whole defect.
    renderPanel({ view: "tokens" });
    expect(screen.getByRole("list")).toHaveAttribute("role", "list");
  });

  it("marks the selected node for assistive technology", () => {
    renderPanel({ selection: { kind: "node", nodeId: 2 } });
    expect(screen.getByTitle(/^BinaryOp/)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTitle(/^ColumnRef/)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("switches to the token view", async () => {
    const onChangeView = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onChangeView });

    await user.click(screen.getByRole("tab", { name: "Tokens" }));
    expect(onChangeView).toHaveBeenCalledWith("tokens");
  });

  it("lists tokens with their type, keyword and decoded value", () => {
    renderPanel({ view: "tokens" });
    // "SELECT" appears twice: as the lexeme and as the keyword badge.
    expect(screen.getAllByText("SELECT")).toHaveLength(2);
    expect(screen.getByText("keyword")).toBeInTheDocument();
    expect(screen.getByText("int_literal")).toBeInTheDocument();
    expect(screen.getByText("identifier")).toBeInTheDocument();
    // Decoded literal values are shown, not just the source text.
    expect(screen.getAllByText("18").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("[30:32]")).toBeInTheDocument();
  });

  it("selects a token on click", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderPanel({ view: "tokens", onSelect });

    await user.click(screen.getByText("identifier").closest("button")!);
    expect(onSelect).toHaveBeenCalledWith({ kind: "token", index: 1 });
  });

  it("explains an empty AST when parsing failed part-way", () => {
    renderPanel({
      result: {
        ...RESULT,
        ok: false,
        statements: [],
        ast: { nodes: [], root_ids: [] },
        error: {
          kind: "ParseError",
          message: "expected a table name, found end of input",
          start: 16,
          end: 17,
          line: 1,
          column: 17,
          expected: ["a table name"],
          found: "end of input",
        },
      },
    });
    expect(screen.getByText("No statements")).toBeInTheDocument();
    expect(
      screen.getByText(/token view still shows what scanned/),
    ).toBeInTheDocument();
  });

  it("distinguishes a failed tokenize from an empty input", () => {
    renderPanel({
      view: "tokens",
      result: {
        ...RESULT,
        ok: false,
        lexed_ok: false,
        tokens: [],
        token_count: 0,
      },
    });
    expect(screen.getByText("Tokenizing failed")).toBeInTheDocument();
  });

  it("labels each statement when a script has several", () => {
    renderPanel({
      result: {
        ...RESULT,
        ast: { ...RESULT.ast, root_ids: [3, 3] },
        statements: [RESULT.statements[0]!, RESULT.statements[0]!],
      },
    });
    expect(screen.getByText("statement 1")).toBeInTheDocument();
    expect(screen.getByText("statement 2")).toBeInTheDocument();
  });
  it("counts in words that match the number", () => {
    // The subtitle used to read "1 statement(s)", which is the shortcut a
    // reviewer reads as nobody having looked at the singular case.
    renderPanel();
    expect(screen.getByText("4 nodes · 1 statement")).toBeInTheDocument();

    renderPanel({ view: "tokens", result: { ...RESULT, token_count: 1 } });
    expect(screen.getByText("1 token")).toBeInTheDocument();
  });

  it("spells the run shortcut for the platform the reader is on", () => {
    // Hardcoding the command glyph told a reader on Windows to press a key
    // their keyboard does not have; the WASM build reaches any platform.
    renderPanel({ result: undefined });
    expect(screen.getByText(/Write some SQL and press/)).toHaveTextContent(
      RUN_CHORD,
    );
  });

  it("wires each tab to the region it controls", () => {
    renderPanel();
    const ast = screen.getByRole("tab", { name: "AST" });
    const panel = screen.getByRole("tabpanel");
    expect(ast).toHaveAttribute("aria-selected", "true");
    expect(ast).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", ast.id);
  });

  it("moves between stages with the arrow keys", async () => {
    // The roles were declared here long before any of the behaviour they
    // promise: every tab was its own tab stop and no arrow key did anything.
    const onChangeView = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onChangeView });

    screen.getByRole("tab", { name: "AST" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(onChangeView).toHaveBeenCalledWith("tokens");
  });
});
