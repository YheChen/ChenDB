/**
 * Print every demo statement the visualizer can run, as JSON, for the guard in
 * `tests/integration/test_demo_sql.py` to execute against a real engine.
 *
 *     node scripts/emit_demo_sql.ts
 *
 * Run under plain Node, which strips TypeScript types but does not resolve
 * TypeScript's extensionless imports, hence the `.ts` below. Nothing is
 * generated to disk and nothing is committed: the test invokes this, so the
 * catalogue it checks is the one the app actually ships. A generated file would
 * be one more thing that can be stale, and the whole point of this guard is
 * that a stale demo is exactly the bug it exists to catch.
 *
 * The fixture table below is what the guard creates before running the
 * statements. Its shape is deliberate: a primary key, a NOT NULL column (so the
 * "break it half-way" demo has a constraint to violate), a nullable one, and a
 * BOOLEAN, so `literalFor` is exercised across every branch. It is called
 * `users` because the editor's examples name that table directly.
 */

import { demoStatements } from "../visualizer/src/lib/demoSql.ts";
import type { ColumnModel, TableDetail } from "../visualizer/src/types/api.ts";

const COLUMNS: ColumnModel[] = [
  { name: "id", type: "INTEGER", nullable: false, primary_key: true, fixed_size: 8 },
  { name: "email", type: "TEXT", nullable: false, primary_key: false, fixed_size: null },
  { name: "age", type: "INTEGER", nullable: true, primary_key: false, fixed_size: 8 },
  { name: "active", type: "BOOLEAN", nullable: true, primary_key: false, fixed_size: 1 },
];

/**
 * `schema` and `storage` are filled in rather than cast past. `demoSql.ts`
 * reads only `name` and `columns`, so the two zero-filled blocks below carry
 * no information, but writing them out is what puts this file inside the
 * guarantee the generated types exist for: rename a Pydantic field and this
 * fails to typecheck, which is the whole point of generating `api.ts`. The
 * `as never` casts that used to stand here bought silence from an editor for
 * a file that nothing typechecked.
 */
const FIXTURE: TableDetail = {
  table_id: 100,
  name: "users",
  is_system: false,
  schema: { columns: COLUMNS, null_bitmap_size: 1, fixed_row_size: null },
  columns: COLUMNS,
  storage: {
    first_page: 0,
    last_page: 0,
    page_ids: [],
    page_count: 0,
    row_count: 0,
    version_count: 0,
    bytes_allocated: 0,
    free_space: 0,
    reclaimable_space: 0,
  },
};

process.stdout.write(
  JSON.stringify(
    {
      table: {
        name: FIXTURE.name,
        columns: FIXTURE.columns.map((column) => ({
          name: column.name,
          type: column.type,
          nullable: column.nullable,
          primary_key: column.primary_key,
        })),
      },
      statements: demoStatements(FIXTURE),
    },
    null,
    2,
  ),
);
