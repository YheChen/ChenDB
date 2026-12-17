/**
 * Small shared UI primitives.
 *
 * Kept in one file on purpose: each is a handful of lines, and a developer tool
 * needs a consistent dense look far more than it needs a component library.
 */

import { useId, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { cn } from "@/lib/format";

// -- panel ------------------------------------------------------------------

export function Panel({
  title,
  subject,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  /** A fixed label for the panel. Rendered uppercase, so never user data. */
  title: ReactNode;
  /**
   * The database identifier this panel is about, in the case the database
   * uses it.
   *
   * It exists because `title` is uppercased and a table name was going
   * through it: a table created as `users` appeared as ROWS · USERS while the
   * catalog two panels to the left showed `users`, and an `OrderItems` lost
   * its casing entirely. Recasing an identifier is the wrong liberty for a
   * database explorer to take, and folding it into `subtitle` would bury it
   * under the row counts that already live there. The session console has the
   * milder version of the same thing: a header reading ALICE directly above a
   * button reading "Run as alice".
   */
  subject?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  // A <section> is only a region landmark once it has an accessible name, and
  // the <h2> inside it does not supply one. Naming it here names all 31.
  const headingId = useId();
  const subjectId = useId();

  return (
    <section
      aria-labelledby={subject ? `${headingId} ${subjectId}` : headingId}
      className={cn(
        "surface flex min-h-0 flex-col overflow-hidden rounded-lg border",
        className,
      )}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-subtle px-3 py-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <h2
              id={headingId}
              className="truncate text-xs font-semibold tracking-wide uppercase"
            >
              {title}
            </h2>
            {subject ? (
              <span
                id={subjectId}
                className="text-muted min-w-0 truncate font-mono text-dense"
              >
                {subject}
              </span>
            ) : null}
          </div>
          {subtitle ? (
            <p className="text-muted truncate text-dense">{subtitle}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        ) : null}
      </header>
      <div
        className={cn(
          "scroll-thin min-h-0 flex-1 overflow-auto",
          bodyClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

// -- button -----------------------------------------------------------------

type ButtonVariant = "default" | "primary" | "danger" | "ghost";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "border border-subtle hover:bg-surface-sunken",
  primary:
    "border border-transparent bg-accent text-on-accent hover:opacity-90",
  danger: "border border-transparent bg-red-600 text-white hover:bg-red-700",
  ghost: "border border-transparent hover:bg-surface-sunken",
};

export function Button({
  variant = "default",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "rounded px-2 py-1 text-xs font-medium transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-40",
        BUTTON_VARIANTS[variant],
        className,
      )}
    />
  );
}

// -- badge ------------------------------------------------------------------

/**
 * The one table of badge colours, and the only place a badge colour is written.
 *
 * Every name in it used to be a *page type*, so a feature that needed a
 * running, paused or failed tone had nothing to reach for and hand-rolled the
 * whole chrome instead. Four files do exactly that, three of them while
 * already importing `Badge`, and the tone strings they carry have drifted
 * against this table across six hues, mostly by a single shade digit. Four of
 * them fall back to a bare `bg-zinc-500/15` that sets no foreground at all.
 *
 * So the names below are roles, and the page types are aliases onto them.
 *
 * The pairings are measured, not guessed. Each comment gives WCAG contrast of
 * the foreground against that tone's own background, light theme then dark;
 * where a tone is a 15% tint the two numbers per theme are over
 * `--surface-raised` and over `--surface-sunken`, because a badge sits on
 * both. Badge text is 10px, so the bar is 4.5:1 and every number below clears
 * it. Two did not before: `danger` in light (red-600, 3.84:1) and `accent` in
 * light, which is why `--accent-strong` exists.
 */
const EMERALD = "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"; // 6.57 / 5.93 · 8.73 / 10.61
const SKY = "bg-sky-500/15 text-sky-700 dark:text-sky-300"; //                 5.02 / 4.53 · 8.08 / 9.79
const VIOLET = "bg-violet-500/15 text-violet-700 dark:text-violet-300"; //     6.00 / 5.39 · 7.79 / 9.31
const ZINC = "bg-zinc-500/15 text-zinc-600 dark:text-zinc-300"; //             6.41 / 5.77 · 9.76 / 11.71

export const BADGE_TONES = {
  /** No meaning beyond "this is a value": a sunken chip. 5.34 · 6.83 */
  neutral: "bg-surface-sunken text-muted",
  /** Present on purpose and deliberately uninteresting. */
  muted: ZINC,
  /** The thing the user picked, or the one figure a panel is about. */
  accent: "bg-accent/15 text-accent-strong", //                               5.72 / 5.14 · 5.21 / 6.37
  /** A settled, successful outcome: committed, finished, served from cache. */
  ok: EMERALD,
  /** Under way or informational. Not a problem. */
  info: SKY,
  /** Worth looking at, not yet wrong: an estimate that drifted, a dirty frame. */
  warn: "bg-amber-500/15 text-amber-800 dark:text-amber-300", //                6.34 / 5.72 · 8.91 / 10.89
  /** Failed, aborted, or about to destroy something. */
  danger: "bg-red-500/15 text-red-700 dark:text-red-300", //                    5.17 / 4.64 · 7.71 / 9.12
  /** The engine's own bookkeeping rather than user data. */
  structural: VIOLET,

  // Page types. Aliases, not a second vocabulary: a META page is the engine's
  // own bookkeeping, a HEAP page holds the rows, and so on, so each one is
  // defined as the role it already shared a hue with.
  meta: VIOLET,
  heap: EMERALD,
  schema: SKY,
  free: ZINC,

  // Plan shape. The plan tree colours an operator by what it does to the
  // pipeline rather than by whether it went well, and its own comment names
  // these two: pink where the row count can multiply, orange where the
  // pipeline stops dead and buffers.
  multiplying: "bg-pink-500/15 text-pink-800 dark:text-pink-300", //            6.45 / 5.80 · 7.97 / 9.48
  blocking: "bg-orange-500/15 text-orange-800 dark:text-orange-300", //         6.25 / 5.63 · 8.10 / 9.76
} as const;

export type BadgeTone = keyof typeof BADGE_TONES;

/**
 * The two badge sizes, as a prop, because a size cannot travel in `className`.
 *
 * `cn` joins rather than merges, so `<Badge className="text-dense">` leaves
 * both `text-dense` and the base `text-label` on the element, and Tailwind
 * emits `.text-dense` before `.text-label`: the base paints, whatever the
 * attribute lists last. The plan tree had been asking for 11px that way since
 * the type scale landed and getting 10px, and nothing could have told it.
 * A prop is the only version of this that cannot silently lose.
 */
const BADGE_SIZES = {
  /** 10px. What a badge is by default: a label, not a word in a sentence. */
  label: "text-label",
  /** 11px, for a badge sitting on the baseline of 11px body text. */
  dense: "text-dense",
} as const;

export type BadgeSize = keyof typeof BADGE_SIZES;

export function Badge({
  tone = "neutral",
  size = "label",
  children,
  className,
  title,
}: {
  tone?: BadgeTone;
  size?: BadgeSize;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 font-mono font-medium",
        BADGE_SIZES[size],
        BADGE_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Map a page type or owner onto a consistent colour across every panel. */
export function toneForPageType(pageType: string): BadgeTone {
  if (pageType.startsWith("META")) return "meta";
  if (pageType.startsWith("HEAP")) return "heap";
  if (pageType.startsWith("SCHEMA")) return "schema";
  if (pageType.startsWith("FREE")) return "free";
  return "danger";
}

// -- states -----------------------------------------------------------------

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="text-sm font-medium">{title}</p>
      {hint ? <p className="text-muted max-w-sm text-xs">{hint}</p> : null}
      {action}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="text-muted flex h-full items-center justify-center gap-2 p-6 text-xs"
    >
      <span
        aria-hidden
        className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
      />
      {label}…
    </div>
  );
}

export function ErrorNotice({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
    >
      {/*
        "Request failed" rather than "Something went wrong": this is the most
        repeated sentence in the UI, at 24 call sites, and the generic version
        told the reader nothing the red did not. The specific part is the
        engine's own message underneath, which is why there is no `what` prop
        here; a subject threaded through 24 call sites would be ceremony.

        The red is the one `BADGE_TONES.danger` carries, which is also the
        one the results panel's query error and the page inspector's decode
        error already carry. This headline was the only place in the tree
        still saying "failed" a shade digit away from the other three. The
        shades are measured, like that table's: on `--surface-raised`, where
        every one of these notices actually renders, red-600 reads 4.76:1 in
        light and red-400 5.84:1 in dark, which clears the 4.5:1 this size
        needs with little to spare, and red-600 drops to 4.24:1 the first time
        a notice lands on `--surface-sunken`. red-700 and red-300 read 6.42:1
        and 8.79:1 on raised, 5.72:1 and 10.24:1 on sunken.
      */}
      <p className="text-sm font-medium text-red-700 dark:text-red-300">
        Request failed
      </p>
      <p className="text-muted max-w-md text-xs">{message}</p>
      {onRetry ? (
        <Button onClick={onRetry} variant="default">
          Retry
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The loading / error / empty / data fork, once.
 *
 * It was hand-written about twenty times and had already drifted: the same
 * shape of query rendered as `ErrorNotice` in the Counters panel and as an
 * `EmptyState` reading "Unavailable" in the Frames panel directly below it,
 * so one failure produced two different screens on one page.
 *
 * `children` is a function rather than a node so the data arrives narrowed:
 * TanStack's result is a discriminated union, and by the time it is called
 * `data` is no longer `T | undefined`. Retry is wired from the query itself,
 * which is the other thing half the call sites forgot.
 *
 * `empty` carries its own predicate because emptiness is per-query: zero rows
 * in one panel, zero tables *and* the system tables hidden in another.
 */
export function QueryState<T, E = Error>({
  query,
  loading,
  empty,
  children,
}: {
  query: UseQueryResult<T, E>;
  /** What is being read, for the spinner. Specific, not "Loading". */
  loading: string;
  empty?: {
    when: (data: T) => boolean;
    title: string;
    hint?: ReactNode;
    action?: ReactNode;
  };
  children: (data: T) => ReactNode;
}): ReactNode {
  if (query.isPending) return <Spinner label={loading} />;
  if (query.isError) {
    return (
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  if (empty?.when(query.data)) {
    return (
      <EmptyState title={empty.title} hint={empty.hint} action={empty.action} />
    );
  }
  return children(query.data);
}

// -- field ------------------------------------------------------------------

/**
 * A label/value pair for dense metadata grids.
 *
 * Five feature files had grown a private `Stat` or `Counter` that is this
 * component with a different name. Four were byte-identical to each other and
 * differed from this one only in leaning on a `font-mono text-[11px]` set on
 * the surrounding <dl>; the fifth, the buffer pool's headline counters, drew
 * its value larger, which is what `lead` is for. Replacing them means dropping
 * the font classes from those four <dl> elements, because Field sets the
 * value's size and family itself.
 */
export function Field({
  label,
  value,
  title,
  mono = true,
  lead = false,
}: {
  label: string;
  value: ReactNode;
  /** Shown on hover. The private copies called this `hint`. */
  title?: string;
  mono?: boolean;
  /** Draw the value as a headline number rather than a grid cell. */
  lead?: boolean;
}) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-muted text-label tracking-wide uppercase">{label}</dt>
      <dd
        className={cn(
          "truncate",
          lead ? "text-sm font-semibold" : "text-xs",
          mono && "font-mono",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
