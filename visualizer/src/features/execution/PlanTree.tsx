/**
 * The physical operator tree, with actual statistics.
 *
 *     Project   email, (age * 2)          in 2  out 2
 *     └─ Filter   (age >= 18)             in 4  out 2   rejected 2
 *        └─ SeqScan   table=users         out 4
 *
 * Drawn root-first, which is how the data *flows* (rows come out of the top)
 * even though execution *pulls* downward. That is the volcano model's one
 * genuinely confusing property, so the arrows are labelled explicitly.
 *
 * When an execution is paused, the operator at the checkpoint is highlighted, so
 * you can see which node the engine is actually sitting in.
 *
 * From Milestone 6 each row also carries what the planner *expected*. The gap
 * between estimated and actual rows is where a slow query's explanation almost
 * always is, so it is shown inline and flagged once it exceeds 2x in either
 * direction. The same reason PostgreSQL's `EXPLAIN ANALYZE` prints
 * `rows=100 ... actual rows=90000` on one line.
 *
 * ## Nested lists, not role="tree"
 *
 * The hierarchy used to reach assistive technology not at all. Depth was a
 * computed `paddingLeft` and an `aria-hidden` `└─`, so a three-level plan and
 * a flat one were announced identically, in the one view whose entire subject
 * is parent and child. `role="tree"` would say the right word, but the ARIA
 * tree pattern owes its user arrow-key navigation, a roving tabindex and
 * `aria-expanded` on every parent; this view collapses nothing and selects
 * nothing, so implementing the half that is cheap would promise interactions
 * that are not here. Nested `<ul>` carries parent and child natively, costs no
 * keyboard model, and leaves each row free to be read as itself.
 *
 * The indentation is still a `paddingLeft` computed from depth, but it is now
 * only the *picture* of the structure rather than the whole of it. Indenting
 * the nested lists instead would step the right-hand edge inward one level at
 * a time, and the in/out, estimate and duration columns lining up down the
 * tree is the comparison this view exists to support.
 *
 * ## Why there is no aria-label on a row
 *
 * There was one, and it read `"SeqScan scan_1, 4 rows out"`. `aria-label`
 * replaces an element's whole subtree, so the predicate, the input rows, the
 * rejected count, the estimate and the duration, every number on screen, were
 * announced to nobody. The operator id was the one thing in that label not
 * also rendered, and it is worth having: it is what `StepControls` prints when
 * the engine pauses. So it is drawn instead, and the row says itself.
 */

import { Badge, EmptyState, type BadgeTone } from "@/components/primitives";
import { cn, formatCount, formatDuration, plural } from "@/lib/format";
import type {
  PlanAlternativeModel,
  OperatorNodeModel,
  PlanModel,
  PlanStatisticsModel,
} from "@/types/api";

/**
 * What an operator does to the pipeline, as a colour.
 *
 * The grouping is by effect, not by outcome, so the shape of a plan is
 * readable before any of the text is: pink where the row count can multiply,
 * orange where the pipeline stops dead and buffers. The two scans borrow the
 * page map's own tones on purpose, because they are reading the same thing it
 * draws: a SeqScan walks heap pages, an IndexScan walks the structure beside
 * them.
 */
const OPERATOR_TONE: Record<string, BadgeTone> = {
  SeqScan: "heap",
  IndexScan: "meta",
  Filter: "warn",
  Project: "info",
  HashJoin: "multiplying",
  NestedLoopJoin: "multiplying",
  HashAggregate: "blocking",
  Sort: "blocking",
  Limit: "muted",
};

/** How far an estimate may drift before it is worth pointing at. */
const ESTIMATE_TOLERANCE = 2;

/**
 * How wrong the row estimate was, as a multiple, or null when there is nothing
 * to compare. Symmetric: over-estimating by 10x and under-estimating by 10x are
 * equally bad, and both come out as 10.
 */
function estimateError(
  estimated: number | null,
  actual: number,
): number | null {
  if (estimated === null || estimated <= 0) return null;
  if (actual === 0) return estimated > ESTIMATE_TOLERANCE ? estimated : null;
  return Math.max(actual / estimated, estimated / actual);
}

export function PlanTree({
  plan,
  activeOperatorId,
}: {
  plan: PlanModel | null | undefined;
  /** The operator the engine is paused inside, if any. */
  activeOperatorId?: string | null;
}) {
  if (!plan || plan.nodes.length === 0) {
    return (
      <EmptyState
        title="No plan"
        hint="INSERT and CREATE TABLE have no operator tree; they call straight into the storage engine. Run a SELECT to see one."
      />
    );
  }

  const byId = new Map(plan.nodes.map((node) => [node.operator_id, node]));

  return (
    <div className="p-3">
      <p className="text-muted mb-2 text-label tracking-wide uppercase">
        rows flow up · next() calls travel down
      </p>
      {/*
        `role="list"` restates what <ul> already means, and is needed anyway:
        Tailwind's preflight sets `list-style: none`, and VoiceOver drops list
        semantics from a list with no marker unless the role is explicit. The
        nesting is the only thing carrying depth, so it cannot be dropped.
      */}
      <ul role="list">
        <PlanRow
          operatorId={plan.root_id}
          byId={byId}
          depth={0}
          activeOperatorId={activeOperatorId ?? null}
        />
      </ul>
    </div>
  );
}

function PlanRow({
  operatorId,
  byId,
  depth,
  activeOperatorId,
}: {
  operatorId: string;
  byId: Map<string, OperatorNodeModel>;
  depth: number;
  activeOperatorId: string | null;
}) {
  const node = byId.get(operatorId);
  if (!node) return null;

  const active = activeOperatorId === operatorId;

  return (
    <li aria-current={active ? "step" : undefined}>
      <div
        className={cn(
          "flex items-baseline gap-2 rounded px-2 py-1",
          active && "ring-2 ring-accent ring-inset",
        )}
        style={{ paddingLeft: `${8 + depth * 20}px` }}
      >
        {depth > 0 ? (
          <span aria-hidden className="text-muted shrink-0 opacity-50">
            └─
          </span>
        ) : null}
        <Badge
          tone={OPERATOR_TONE[node.operator_type] ?? "neutral"}
          size="dense"
          className="shrink-0 font-semibold"
        >
          {node.operator_type}
        </Badge>
        <span className="text-muted shrink-0 font-mono text-label">
          {node.operator_id}
        </span>
        <span className="text-muted min-w-0 flex-1 truncate font-mono text-dense">
          {node.detail}
        </span>

        <span
          className="shrink-0 font-mono text-label"
          title={`${plural(node.input_rows, "row")} in, ${formatCount(node.output_rows)} out, over ${plural(node.next_calls, "next() call")}`}
        >
          <span className="text-muted">in</span> {formatCount(node.input_rows)}{" "}
          <span className="text-muted">out</span>{" "}
          {formatCount(node.output_rows)}
        </span>
        {node.rows_rejected > 0 ? (
          <Badge
            tone="danger"
            title="Rows whose predicate was not exactly TRUE, including NULL, which is not TRUE"
          >
            −{formatCount(node.rows_rejected)}
          </Badge>
        ) : null}
        <EstimateBadge node={node} />
        <span className="text-muted w-16 shrink-0 text-right font-mono text-label">
          {formatDuration(node.duration_ns)}
        </span>
      </div>

      {node.children.length > 0 ? (
        <ul role="list">
          {node.children.map((childId) => (
            <PlanRow
              key={childId}
              operatorId={childId}
              byId={byId}
              depth={depth + 1}
              activeOperatorId={activeOperatorId}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * The planner's estimate beside what happened.
 *
 * Silent when there is no estimate (a plan built before Milestone 6, or an
 * execution that never ran) and quiet when the estimate was close, a badge on
 * every row would train you to ignore it. Only the drift gets the badge, which
 * is what the `warn` tone is for.
 */
function EstimateBadge({ node }: { node: OperatorNodeModel }) {
  if (node.estimated_rows === null) return null;

  const expected = node.estimated_rows;
  const error = estimateError(expected, node.output_rows);
  const label = `est ${formatCount(Math.round(expected))}`;
  const compared =
    `planner expected ${plural(expected, "row")}, got ${formatCount(node.output_rows)}` +
    (node.estimated_cost !== null
      ? `; estimated cost ${node.estimated_cost.toFixed(1)}`
      : "");

  if (error === null || error < ESTIMATE_TOLERANCE) {
    return (
      <span
        className="text-muted shrink-0 font-mono text-label"
        title={compared}
      >
        {label}
      </span>
    );
  }

  return (
    <Badge
      tone="warn"
      className="shrink-0"
      title={`${compared}. Off by ${error.toFixed(1)}x. A bad row estimate is where a bad plan usually comes from.`}
    >
      {label} ({error.toFixed(1)}x off)
    </Badge>
  );
}

/** Every access path the planner weighed, and what each would have cost. */
export function AlternativesPanel({
  plan,
}: {
  plan: PlanModel | null | undefined;
}) {
  if (!plan || plan.alternatives.length === 0) {
    return (
      <EmptyState
        title="No alternatives"
        hint="Run a SELECT to see what the planner considered."
      />
    );
  }

  // Grouped by which question each answered. A query over one table makes one
  // decision and the grouping is invisible; a join makes several, and a flat
  // list of them reads as a contradiction, three entries marked "chosen".
  const groups = new Map<string, PlanAlternativeModel[]>();
  for (const alternative of plan.alternatives) {
    const key = alternative.decision || "access path";
    groups.set(key, [...(groups.get(key) ?? []), alternative]);
  }

  return (
    <div className="space-y-3 p-3">
      {[...groups].map(([decision, considered]) => {
        const cheapest = Math.min(...considered.map((a) => a.estimated_cost));
        return (
          <div key={decision}>
            {groups.size > 1 ? (
              <p className="text-muted mb-1 text-label tracking-wide uppercase">
                {decision}
              </p>
            ) : null}
            <ul role="list" className="space-y-1.5">
              {considered.map((alternative, index) => {
                const expected = Math.round(alternative.estimated_rows);
                return (
                  <li
                    key={`${alternative.description}-${index}`}
                    className={cn(
                      "rounded border px-2.5 py-1.5",
                      alternative.chosen
                        ? "border-accent bg-accent/8"
                        : "border-subtle opacity-70",
                    )}
                  >
                    <div className="flex items-baseline gap-2">
                      {/*
                        The glyph is the picture of "chosen", not the claim:
                        read aloud it is the name of a shape. The word itself
                        is on the line below, where "· cheapest" already sits,
                        because cheapest and chosen are different facts and a
                        rejected_because can separate them.
                      */}
                      <span aria-hidden className="text-label">
                        {alternative.chosen ? "▶" : "○"}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {alternative.description}
                      </span>
                      <span
                        className="shrink-0 font-mono text-dense"
                        title="Estimated cost. The unit is one page read; see engine/optimizer/cost.py."
                      >
                        {alternative.estimated_cost.toFixed(1)}
                      </span>
                    </div>
                    <p className="text-muted mt-0.5 pl-5 font-mono text-label">
                      {alternative.chosen ? "chosen · " : ""}
                      {plural(expected, "row")} expected
                      {alternative.rejected_because
                        ? ` · ${alternative.rejected_because}`
                        : cheapest === alternative.estimated_cost
                          ? " · cheapest"
                          : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      {plan.rewrites.length > 0 ? (
        <div>
          <p className="text-muted mb-1 text-label tracking-wide uppercase">
            rewrites applied
          </p>
          <div className="flex flex-wrap gap-1">
            {plan.rewrites.map((rule) => (
              <Badge key={rule} tone="neutral">
                {rule}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      {plan.statistics ? <StatisticsNote statistics={plan.statistics} /> : null}
    </div>
  );
}

function StatisticsNote({ statistics }: { statistics: PlanStatisticsModel }) {
  return (
    <div>
      <p className="text-muted mb-1 text-label tracking-wide uppercase">
        statistics used
      </p>
      <p className="text-muted font-mono text-label">
        {statistics.table_name}: {formatCount(statistics.row_count)} rows,{" "}
        {statistics.page_count} pages
      </p>
      {statistics.stale ? (
        <p
          className="mt-1 rounded bg-amber-500/10 px-2 py-1 text-label text-amber-800 dark:text-amber-300"
          title="Statistics are not refreshed on every write; that would cost a full scan per row. Run ANALYZE."
        >
          Stale: the table has been written to since ANALYZE, so every estimate
          above is based on the numbers shown. Run <code>ANALYZE</code> to
          refresh.
        </p>
      ) : null}
    </div>
  );
}
