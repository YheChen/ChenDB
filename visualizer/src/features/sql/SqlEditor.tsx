/**
 * The SQL editor.
 *
 * Two-way highlighting is the point of this panel:
 *
 *   selecting an AST node or token  →  its source range highlights here
 *   moving the cursor here          →  the innermost node containing it selects
 *
 * That link is what makes an AST legible. Every node carries the exact
 * character range it was parsed from, so the mapping is exact rather than
 * approximate.
 */

import Editor, { type OnMount } from "@monaco-editor/react";
import { useCallback, useEffect, useRef } from "react";
import type * as monacoNs from "monaco-editor/esm/vs/editor/editor.api";
import { BADGE_TONES, Button, Panel } from "@/components/primitives";
import { CHENDB_SQL, configureMonaco } from "@/lib/monaco";
import { EXAMPLES } from "@/lib/demoSql";
import { cn, formatDuration, plural } from "@/lib/format";
import type { ParseResponse, SqlErrorModel } from "@/types/api";
import { RUN_CHORD } from "./runChord";

/** `expected` is optional on the wire; normalise it once. */
function expectedList(error: SqlErrorModel): string[] {
  return error.expected ?? [];
}

configureMonaco();

export function SqlEditor({
  sql,
  onChange,
  onParse,
  result,
  isPending,
  theme,
  highlight,
  onCursorOffset,
  runLabel = `Parse ${RUN_CHORD}`,
  title = "SQL",
}: {
  sql: string;
  onChange: (next: string) => void;
  onParse: () => void;
  result: ParseResponse | undefined;
  isPending: boolean;
  theme: "light" | "dark";
  /** Character range to highlight, from the AST or token selection. */
  highlight: { start: number; end: number } | null;
  onCursorOffset: (offset: number) => void;
  /** The primary action's label: "Parse" here, "Run" in Execution. */
  runLabel?: string;
  title?: string;
}) {
  const editorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoNs | null>(null);
  const decorationsRef =
    useRef<monacoNs.editor.IEditorDecorationsCollection | null>(null);

  /*
   * Everything registered on the editor reads its handlers through this ref,
   * and the ref is refreshed on every render.
   *
   * `@monaco-editor/react` takes `onMount` into a ref on its first render and
   * never reassigns it, then calls it from one effect keyed on "is the editor
   * ready". So `onMount` runs exactly once, with the first render's closures,
   * for the lifetime of the editor. This used to be a `useCallback` with
   * `[onParse, onCursorOffset]` as its dependencies, which says the opposite:
   * it made the defect read as handled. In practice the run chord re-parsed
   * the startup text forever, and the cursor-to-AST link this file's header
   * calls the point of the panel only ever fired against text the user had
   * not typed.
   *
   * The empty dependency array below is now a true statement rather than a
   * misleading one.
   */
  const handlers = useRef({ onParse, onCursorOffset });
  useEffect(() => {
    handlers.current = { onParse, onCursorOffset };
  });

  const onMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    decorationsRef.current = editor.createDecorationsCollection([]);

    // CtrlCmd is Cmd on Apple platforms and Ctrl elsewhere; RUN_CHORD spells
    // whichever one this reader has.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () =>
      handlers.current.onParse(),
    );
    editor.onDidChangeCursorPosition((event) => {
      const offset = editor.getModel()?.getOffsetAt(event.position);
      if (offset !== undefined) handlers.current.onCursorOffset(offset);
    });
  }, []);

  // Error markers. Monaco owns the squiggle; the engine owns the position.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) return;

    if (!result?.error) {
      monaco.editor.setModelMarkers(model, "chendb", []);
      return;
    }
    const error = result.error;
    const from = model.getPositionAt(error.start);
    const to = model.getPositionAt(Math.max(error.end, error.start + 1));
    monaco.editor.setModelMarkers(model, "chendb", [
      {
        severity:
          error.kind === "UnsupportedSqlError"
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Error,
        message: expectedList(error).length
          ? `${error.message}\n\nExpected: ${expectedList(error).join(", ")}`
          : error.message,
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column,
        source: error.kind,
      },
    ]);
  }, [result]);

  // Selection highlight, driven by whatever node or token is selected.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    const collection = decorationsRef.current;
    if (!editor || !monaco || !model || !collection) return;

    if (!highlight || highlight.end <= highlight.start) {
      collection.set([]);
      return;
    }
    const from = model.getPositionAt(highlight.start);
    const to = model.getPositionAt(highlight.end);
    collection.set([
      {
        range: new monaco.Range(
          from.lineNumber,
          from.column,
          to.lineNumber,
          to.column,
        ),
        options: {
          className: "chendb-span-highlight",
          stickiness:
            monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      },
    ]);
    editor.revealRangeInCenterIfOutsideViewport(
      new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
    );
  }, [highlight]);

  const status = () => {
    if (isPending) return "parsing…";
    if (!result) return `${RUN_CHORD} to parse`;
    if (result.error) {
      const kind =
        result.error.kind === "UnsupportedSqlError" ? "unsupported" : "error";
      return `${kind} at line ${result.error.line}, column ${result.error.column}`;
    }
    return [
      plural(result.statements.length, "statement"),
      plural(result.token_count, "token"),
      plural(result.node_count, "node"),
      formatDuration(result.duration_ns),
    ].join(" · ");
  };

  return (
    <Panel
      title={title}
      subtitle={status()}
      className="h-full"
      bodyClassName="flex flex-col"
      actions={
        <>
          <select
            aria-label="Load an example"
            value=""
            onChange={(event) => {
              const example = EXAMPLES.find(
                (e) => e.label === event.target.value,
              );
              if (example) onChange(example.sql);
            }}
            className="surface-sunken max-w-40 rounded border border-subtle px-1.5 py-0.5 text-dense"
          >
            <option value="">Examples…</option>
            {EXAMPLES.map((example) => (
              <option key={example.label} value={example.label}>
                {example.label}
              </option>
            ))}
          </select>
          <Button variant="primary" onClick={onParse} disabled={isPending}>
            {runLabel}
          </Button>
        </>
      }
    >
      <div className="min-h-0 flex-1">
        <Editor
          language={CHENDB_SQL}
          theme={theme === "dark" ? "chendb-dark" : "chendb-light"}
          value={sql}
          onChange={(next) => onChange(next ?? "")}
          onMount={onMount}
          options={{
            fontSize: 13,
            fontFamily:
              'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
            minimap: { enabled: false },
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            renderLineHighlight: "line",
            automaticLayout: true,
            tabSize: 2,
            padding: { top: 8, bottom: 8 },
            // No completion list. It would have to come from the catalog, and
            // the endpoint behind this panel is the purely syntactic one:
            // /parse runs the lexer and parser and is handed no schema, so
            // there are no column names here to offer. Completing from the
            // token stream instead would suggest whatever the user last typed,
            // which is worse than suggesting nothing.
            quickSuggestions: false,
            suggestOnTriggerCharacters: false,
            wordBasedSuggestions: "off",
            occurrencesHighlight: "off",
            overviewRulerLanes: 0,
            scrollbar: {
              verticalScrollbarSize: 10,
              horizontalScrollbarSize: 10,
            },
          }}
        />
      </div>

      {result?.error ? (
        <div
          role="alert"
          className={cn(
            "shrink-0 border-t px-3 py-1.5 font-mono text-dense",
            // Tint and foreground come from the shared tone table. The pair
            // spelled out here was a shade lighter than every other amber and
            // red in the app, and the red failed its contrast bar.
            result.error.kind === "UnsupportedSqlError"
              ? `border-amber-500/30 ${BADGE_TONES.warn}`
              : `border-red-500/30 ${BADGE_TONES.danger}`,
          )}
        >
          <span className="font-sans font-semibold">{result.error.kind}</span>{" "}
          {result.error.message}
          {expectedList(result.error).length > 0 ? (
            <span className="opacity-70">
              {" "}
              · expected {expectedList(result.error).join(" | ")}
            </span>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
