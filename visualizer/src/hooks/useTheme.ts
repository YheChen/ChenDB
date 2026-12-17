/**
 * Light/dark theme: one value, one owner.
 *
 * This used to be a `useState` inside the hook, which handed every caller its
 * own copy of a value there is only ever one of. Two components called it: the
 * toggle in the top bar, and `ExplorerPage`, whose copy is the one that reaches
 * Monaco. So the first click on the toggle flipped the whole page and left the
 * SQL editor rendering in the old theme for the rest of the session, because
 * nothing ever told ExplorerPage's copy that anything had happened.
 *
 * `useSyncExternalStore` is what React ships for exactly this shape: the value
 * lives in the module, every caller subscribes to the same one, and the effect
 * that used to re-apply the class on mount disappears with it.
 *
 * The class on `<html>` is set by an inline script in `index.html` before first
 * paint, which is why there is no flash of the wrong theme on load. That script
 * is also the only reader of the stored value; this module only ever writes it,
 * and it cannot import `STORAGE_KEYS` because it runs before any module does.
 */

import { useSyncExternalStore } from "react";
import { STORAGE_KEYS, writeStored } from "@/lib/storage";

export type Theme = "light" | "dark";

const listeners = new Set<() => void>();

/**
 * The inline script has already resolved the stored choice against the OS
 * preference by the time this module loads, so the class it left on `<html>`
 * is the answer rather than something to recompute.
 */
function themeOnDocument(): Theme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

let theme: Theme = themeOnDocument();

function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot(): Theme {
  return theme;
}

/**
 * Storage is written here and nowhere else, which is a change: the old effect
 * ran on mount and persisted whatever the class happened to be. A first-time
 * visitor on a dark OS therefore had "dark" pinned into storage without ever
 * choosing it, and switching their OS to light afterwards left them on dark
 * for good. Only an actual toggle is a choice, so only a toggle is recorded.
 */
function toggle(): void {
  theme = theme === "dark" ? "light" : "dark";
  document.documentElement.classList.toggle("dark", theme === "dark");
  writeStored(STORAGE_KEYS.theme, theme);
  for (const listener of listeners) listener();
}

export function useTheme(): [Theme, () => void] {
  return [useSyncExternalStore(subscribe, getSnapshot), toggle];
}
