/**
 * The buffer's two promises: an honest drop count, and one database at a time.
 *
 * Both are things the timeline states as fact and nothing checked. The footer
 * prints "dropped by this client" beside the server's own figure so the two
 * can be compared, and the rows carry no database label at all, so an event
 * from the database you just left is indistinguishable from one you are
 * looking at.
 *
 * Everything here renders inside `<StrictMode>`, deliberately. Both entry
 * points mount under it, and it is what makes React double-invoke a state
 * updater to expose an impure one. The drop count was computed by calling a
 * second setter from inside the `setEvents` updater, so in development the
 * number meant to report lost data was itself twice the truth; a test that
 * does not opt into StrictMode would not have seen it.
 */

import { StrictMode, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  httpTransport,
  setTransport,
  type StreamHandlers,
  type Transport,
} from "@/lib/transport";
import type { TraceRecordModel } from "@/types/api";
import { useEventStream } from "./useEventStream";

/**
 * A transport that only streams. It keeps one handler set per database, so a
 * test can push into the database the hook is no longer watching, which is the
 * staged-events-arrive-after-the-switch case.
 */
function streamOnly() {
  const open = new Map<string, StreamHandlers>();
  const transport: Transport = {
    kind: "wasm",
    request: () => Promise.reject(new Error("these tests never make requests")),
    subscribe(databaseId, handlers) {
      open.set(databaseId, handlers);
      handlers.onState("open");
      return () => open.delete(databaseId);
    },
  };
  return { transport, open };
}

const record = (seq: number): TraceRecordModel =>
  ({ seq, event_type: "PageRead", category: "storage" }) as TraceRecordModel;

const strict = ({ children }: { children: ReactNode }) => (
  <StrictMode>{children}</StrictMode>
);

afterEach(() => {
  setTransport(httpTransport);
  vi.useRealTimers();
});

describe("the client's own drop count", () => {
  it("counts each discarded event once, under the StrictMode both builds use", () => {
    const { transport, open } = streamOnly();
    setTransport(transport);
    vi.useFakeTimers();

    const { result } = renderHook(
      () => useEventStream("demo", { capacity: 2 }),
      { wrapper: strict },
    );

    act(() => {
      open.get("demo")?.onEvents([1, 2, 3, 4, 5].map(record));
      vi.advanceTimersByTime(200);
    });

    expect(result.current.events).toHaveLength(2);
    expect(result.current.droppedByClient).toBe(3);
    expect(result.current.totalReceived).toBe(5);
  });

  it("keeps the newest events, which is what the server's ring buffer does", () => {
    const { transport, open } = streamOnly();
    setTransport(transport);
    vi.useFakeTimers();

    const { result } = renderHook(
      () => useEventStream("demo", { capacity: 2 }),
      { wrapper: strict },
    );

    act(() => {
      open.get("demo")?.onEvents([1, 2, 3].map(record));
      vi.advanceTimersByTime(200);
    });

    expect(result.current.events.map((event) => event.seq)).toEqual([2, 3]);
  });
});

describe("switching database", () => {
  it("drops the previous timeline rather than showing two streams as one", () => {
    const { transport, open } = streamOnly();
    setTransport(transport);
    vi.useFakeTimers();

    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useEventStream(id),
      { wrapper: strict, initialProps: { id: "first" } },
    );

    act(() => {
      open.get("first")?.onEvents([record(1), record(2)]);
      open.get("first")?.onDropped(9);
      vi.advanceTimersByTime(200);
    });
    expect(result.current.events).toHaveLength(2);

    act(() => rerender({ id: "second" }));
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(result.current.events).toEqual([]);
    expect(result.current.totalReceived).toBe(0);
    expect(result.current.droppedByServer).toBe(0);
    expect(result.current.droppedByClient).toBe(0);
  });

  it("empties the timeline when the last database goes away", () => {
    const { transport, open } = streamOnly();
    setTransport(transport);
    vi.useFakeTimers();

    // `renderHook` takes the props type from `initialProps`, not from the
    // callback's annotation, so this one has to be a typed binding: the
    // rerender below passes null, and an inline literal would have fixed the
    // type at `{ id: string }`.
    const initialProps: { id: string | null } = { id: "first" };
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useEventStream(id),
      { wrapper: strict, initialProps },
    );

    act(() => {
      open.get("first")?.onEvents([record(1)]);
      vi.advanceTimersByTime(200);
    });
    expect(result.current.events).toHaveLength(1);

    act(() => rerender({ id: null }));

    expect(result.current.events).toEqual([]);
    expect(result.current.connection).toBe("idle");
  });

  it("discards events staged before the switch but not yet flushed", () => {
    const { transport, open } = streamOnly();
    setTransport(transport);
    vi.useFakeTimers();

    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useEventStream(id),
      { wrapper: strict, initialProps: { id: "first" } },
    );

    // Pushed, but the flush timer has not fired: these are in the staging ref,
    // not on screen, which is the half of the bug a visible-rows check misses.
    act(() => {
      open.get("first")?.onEvents([record(1), record(2)]);
    });
    act(() => rerender({ id: "second" }));
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(result.current.events).toEqual([]);
  });
});
