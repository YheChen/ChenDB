/**
 * An accessible tablist.
 *
 * Three places in the app declared `role="tablist"`, `role="tab"` and
 * `aria-selected` and then implemented none of what those roles promise: every
 * tab was a separate tab stop, no arrow key did anything, nothing said which
 * region a tab controlled, and the region itself was not a tabpanel. Declaring
 * the roles without the behaviour is worse than leaving them off, because a
 * screen reader announces "tab, 2 of 4" and the arrow keys then do nothing.
 *
 * The WAI-ARIA tabs pattern, as implemented here:
 *
 *   ┌─────────┬─────────┬─────────┐
 *   │ Tokens  │   AST   │  Plan   │
 *   └─────────┴─────────┴─────────┘
 *     tabIndex 0        -1        -1     Tab enters the list and leaves it
 *     ← → wrap, Home and End jump        instead of walking all three
 *     selection follows focus, and focus follows selection
 *
 * Selection moves focus only when the *keyboard* moved it. A click has already
 * focused the tab, and a selection restored from localStorage or forced by a
 * workspace disappearing must not pull focus away from wherever the reader is.
 * That is what `movedByKey` below is for.
 *
 * All three call sites swap one region's contents rather than mounting a panel
 * per tab, so there is one panel id and the panel points back at whichever tab
 * is selected. `tabPanelProps` is what wires it, and it lives here so the id
 * format is written once.
 */

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/format";

export type TabItem<T extends string> = { id: T; label: ReactNode };

const tabDomId = (idBase: string, id: string) => `${idBase}-tab-${id}`;
const panelDomId = (idBase: string) => `${idBase}-panel`;

export function TabList<T extends string>({
  label,
  value,
  onChange,
  items,
  idBase,
  className,
  tabClassName = "px-2 py-1 text-xs",
}: {
  /** Names the tablist for assistive technology, e.g. "Workspace". */
  label: string;
  value: T;
  onChange: (next: T) => void;
  items: readonly TabItem<T>[];
  /**
   * Prefix for the tab and panel ids. Must be unique in the document, and the
   * same string must go to `tabPanelProps`: the panel usually lives in another
   * component, so a `useId` generated in here could not reach it.
   */
  idBase: string;
  /** Classes for the tablist itself. The tabs' colours are not negotiable. */
  className?: string;
  /** Per-tab metrics. Padding and size differ by call site; colour does not. */
  tabClassName?: string;
}) {
  const nodes = useRef(new Map<T, HTMLButtonElement>());
  const movedByKey = useRef(false);

  useEffect(() => {
    if (!movedByKey.current) return;
    movedByKey.current = false;
    nodes.current.get(value)?.focus();
  }, [value]);

  function select(index: number) {
    const next = items[index];
    if (!next || next.id === value) return;
    movedByKey.current = true;
    onChange(next.id);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const here = items.findIndex((item) => item.id === value);
    if (here < 0) return;
    const last = items.length - 1;
    switch (event.key) {
      case "ArrowLeft":
        select(here === 0 ? last : here - 1);
        break;
      case "ArrowRight":
        select(here === last ? 0 : here + 1);
        break;
      case "Home":
        select(0);
        break;
      case "End":
        select(last);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    /*
      Roving tab stop: the arrow keys belong to the list and the tab stop
      belongs to the selected tab, which is the pattern drawn at the top of this
      file. The rule wants a tabIndex here, and putting one here is what would
      break it.
    */
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("flex gap-1", className)}
    >
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={tabDomId(idBase, item.id)}
            aria-selected={selected}
            aria-controls={panelDomId(idBase)}
            tabIndex={selected ? 0 : -1}
            ref={(element) => {
              if (element) nodes.current.set(item.id, element);
              else nodes.current.delete(item.id);
            }}
            onClick={() => onChange(item.id)}
            className={cn(
              "rounded font-medium transition-colors",
              tabClassName,
              selected ? "bg-accent text-on-accent" : "hover:bg-surface-sunken",
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Props for the region a `TabList` controls. Spread onto the element that
 * holds the selected tab's content, with the same `idBase`.
 *
 * `tabIndex: 0` is deliberate even though these panels contain focusable
 * things: all three are scroll containers, and a scroll container that cannot
 * take focus cannot be scrolled from the keyboard.
 */
export function tabPanelProps(idBase: string, selected: string) {
  return {
    id: panelDomId(idBase),
    role: "tabpanel" as const,
    "aria-labelledby": tabDomId(idBase, selected),
    tabIndex: 0,
  };
}
