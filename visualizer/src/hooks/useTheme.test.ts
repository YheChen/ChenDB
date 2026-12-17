/**
 * One theme, one owner, and every caller seeing the same one.
 *
 * The hook used to hold a `useState` per caller, which is a private copy of a
 * value there is only ever one of. Two components call it: the toggle in the
 * top bar and `ExplorerPage`, whose copy is the one handed to Monaco. So the
 * first click flipped the page and left the SQL editor rendering in the old
 * theme for the rest of the session, because nothing ever told the second
 * caller that anything had happened.
 *
 * It survived review because each caller is correct on its own. The defect
 * only exists *between* them, which is why the tests below mount two, through
 * `renderHook` twice rather than two hooks in one tree: separate roots, no
 * shared parent, nothing between them but the module.
 */

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { STORAGE_KEYS } from "@/lib/storage";
import { useTheme } from "./useTheme";

/**
 * A `localStorage` that stores things.
 *
 * The one this environment provides is a bare object: `setItem` is not a
 * function, so `lib/storage` catches the TypeError and every write silently
 * does nothing. That path is real, it is the Safari-private-mode case the
 * wrapper was written for, and it is the wrong half to be running here, where
 * the whole question is what a toggle records and what a mount does not.
 */
function installStorage(): void {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  });
}

describe("useTheme", () => {
  beforeEach(installStorage);

  it("hands two independent callers the same value", () => {
    const topBar = renderHook(() => useTheme());
    const page = renderHook(() => useTheme());
    expect(page.result.current[0]).toBe(topBar.result.current[0]);
  });

  it("shows one caller's toggle to the other", () => {
    const topBar = renderHook(() => useTheme());
    const page = renderHook(() => useTheme());
    const before = page.result.current[0];

    act(() => topBar.result.current[1]());

    expect(topBar.result.current[0]).not.toBe(before);
    expect(page.result.current[0]).toBe(topBar.result.current[0]);
  });

  it("puts the choice on the document and in storage", () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current[1]());
    const theme = result.current[0];

    expect(document.documentElement.classList.contains("dark")).toBe(
      theme === "dark",
    );
    expect(localStorage.getItem(STORAGE_KEYS.theme)).toBe(theme);
  });

  it("writes nothing until something is toggled", () => {
    // A mount effect used to persist whatever class it found, so a first-time
    // visitor on a dark OS had "dark" pinned into storage without choosing it,
    // and switching the OS to light afterwards left them dark for good.
    renderHook(() => useTheme());
    expect(localStorage.getItem(STORAGE_KEYS.theme)).toBeNull();
  });

  it("uses the key the inline script in index.html reads", () => {
    // That script runs before any module loads, which is why there is no flash
    // of the wrong theme on arrival, and it cannot import `STORAGE_KEYS`. The
    // key is spelled out in both places; this is where the two can be compared.
    expect(STORAGE_KEYS.theme).toBe("chendb.theme");
  });
});
