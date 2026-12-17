/** Formatting helpers shared across panels. Pure functions, easy to test. */

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB"] as const;
const NS_PER_MS = 1_000_000;

/** Human-readable byte count. Binary units, because pages are powers of two. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "—";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

/** Nanoseconds at a sensible scale. Storage timings span ns to seconds. */
export function formatDuration(ns: number): string {
  if (!Number.isFinite(ns) || ns < 0) return "—";
  if (ns < 1_000) return `${ns} ns`;
  if (ns < 1_000_000) return `${(ns / 1_000).toFixed(1)} µs`;
  if (ns < 1_000_000_000) return `${(ns / 1_000_000).toFixed(2)} ms`;
  return `${(ns / 1_000_000_000).toFixed(2)} s`;
}

/**
 * A 0..1 rate as a percentage, at one precision so two elements cannot
 * disagree about the same number.
 *
 * Five call sites hand-wrote `(x * 100).toFixed(n)` and two of them were the
 * same field: the buffer pool panel's subtitle read 94% while the counter a
 * few pixels below it read 93.8%. The decimal is the part worth keeping,
 * because rounding a hit rate to a whole number hides exactly the movement
 * you watch a hit rate for. There is deliberately no `digits` argument; one
 * would re-open the drift this closes.
 *
 * 0 and 100 are the two values a decimal says nothing about, so they lose it.
 * That also leaves `0%` meaning exactly nothing and `0.0%` meaning nearly
 * nothing, which is a distinction a pool that served one request out of a
 * million actually has. Non-finite input returns the placeholder, as
 * `formatBytes` does: a hit rate over zero requests is 0/0.
 */
export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return "—";
  const value = fraction * 100;
  const digits = value === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)}%`;
}

/** Thousands separators, so page and row counts stay readable. */
export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/**
 * `0 rows`, `1 row`, `4 rows`, and `1 entry` where English refuses to behave.
 *
 * Fifteen user-visible strings used the "row(s)" shortcut, and the
 * replacements did not converge: four files grew a private `count()`,
 * `rows()` or `countOf()` that differ only in name, and a dozen more inlined
 * the ternary. The counts go through `formatCount` because a plural is a
 * sentence, and a four-digit number in a sentence wants its separator.
 *
 * Where an adjective sits between the number and the noun, it belongs in
 * `one`: `plural(n, "more frame")` reads `4 more frames`. That covers the
 * call sites that looked like they wanted a bare noun, and keeps the count
 * and the word that has to agree with it in one expression.
 */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/**
 * Time of day from an epoch-nanosecond timestamp.
 *
 * Events carry nanoseconds because storage operations are measured in
 * microseconds; `Date` only takes milliseconds, so the fractional part is
 * rendered explicitly rather than rounded away.
 */
export function formatTimestamp(ns: number): string {
  const date = new Date(Math.floor(ns / NS_PER_MS));
  const clock = date.toLocaleTimeString("en-US", { hour12: false });
  const millis = String(date.getMilliseconds()).padStart(3, "0");
  return `${clock}.${millis}`;
}

/** Zero-padded hex, e.g. 0x0000c70f. */
export function formatHex(value: number, width = 8): string {
  return `0x${(value >>> 0).toString(16).padStart(width, "0")}`;
}

/** Split a hex string into byte pairs for display. */
export function hexBytes(hex: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(hex.slice(i, i + 2));
  return out;
}

/** Printable ASCII for a hexdump's right-hand column; '.' for anything else. */
export function hexToAscii(hex: string): string {
  return hexBytes(hex)
    .map((pair) => {
      const code = Number.parseInt(pair, 16);
      return code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : ".";
    })
    .join("");
}

/** Render a decoded SQL value for a results cell. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint")
    return String(value);
  // Whatever is left arrived as JSON, so it is an array or an object.
  // `String()` renders both as "[object Object]", which reads like a value the
  // column holds rather than a shape this function cannot render.
  return JSON.stringify(value);
}

/**
 * Percentage of a whole, clamped for layout bars.
 *
 * Returns a number, for `width: ${n}%`. `formatPercent` is the one that
 * returns text for a reader; the two are a hazard to confuse now that they
 * sit in the same module, so: bars here, sentences there.
 */
export function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.max(0, Math.min(100, (part / whole) * 100));
}

/**
 * Join class names, dropping falsy entries.
 *
 * A join, not a Tailwind merge: `cn("text-label", "text-dense")` returns both,
 * and which one paints is decided by the order Tailwind emitted the two rules,
 * not by the order they are listed here. So anything a component has to let a
 * caller change belongs in a prop, not in a `className`.
 */
export function cn(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(" ");
}
