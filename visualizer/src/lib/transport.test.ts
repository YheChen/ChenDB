/**
 * The seam, exercised by a transport that is not HTTP.
 *
 * An abstraction with one implementation is a claim, not a fact. These tests
 * swap in a transport that never touches `fetch` or `WebSocket` and drive the
 * real `api` object and the real event-stream hook through it, which is
 * exactly what the WASM build will do, minus a Python interpreter.
 *
 * If a future change reaches around `getTransport()` and calls `fetch`
 * directly, `assertNoNetwork` below fails rather than the WASM build silently
 * losing an endpoint.
 */

import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import {
  ApiRequestError,
  extractError,
  getTransport,
  httpTransport,
  isApiRequestError,
  setTransport,
  type StreamHandlers,
  type Transport,
} from "./transport";
import { useEventStream } from "@/hooks/useEventStream";
import type { TraceRecordModel } from "@/types/api";

/** A transport with no network under it at all. */
function fakeTransport(
  routes: Record<string, unknown> = {},
): Transport & { seen: string[]; push: StreamHandlers | null } {
  const state = {
    kind: "wasm" as const,
    seen: [] as string[],
    push: null as StreamHandlers | null,

    async request<T>(path: string, init?: RequestInit): Promise<T> {
      state.seen.push(`${init?.method ?? "GET"} ${path}`);
      if (path in routes) return routes[path] as T;
      throw new ApiRequestError(404, "NotFound", `no fake route for ${path}`);
    },

    subscribe(_databaseId: string, handlers: StreamHandlers) {
      state.push = handlers;
      handlers.onState("open");
      return () => {
        state.push = null;
      };
    },
  };
  return state;
}

let assertNoNetwork: () => void;

beforeEach(() => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const socketSpy = vi.spyOn(globalThis, "WebSocket" as never);
  assertNoNetwork = () => {
    expect(
      fetchSpy,
      "the transport was bypassed and fetch was called",
    ).not.toHaveBeenCalled();
    expect(
      socketSpy,
      "the transport was bypassed and a socket was opened",
    ).not.toHaveBeenCalled();
  };
});

afterEach(() => {
  setTransport(httpTransport);
  vi.restoreAllMocks();
});

describe("the active transport", () => {
  it("is HTTP unless something says otherwise", () => {
    expect(getTransport().kind).toBe("http");
  });

  it("can be swapped, and the api client follows it", async () => {
    const fake = fakeTransport({
      "/health": { engine_version: "1.3.0", milestone: 13 },
    });
    setTransport(fake);

    const health = await api.health();

    expect(health.engine_version).toBe("1.3.0");
    expect(fake.seen).toEqual(["GET /health"]);
    assertNoNetwork();
  });

  it("carries the method and body of a write", async () => {
    const fake = fakeTransport({ "/databases": { database_id: "demo" } });
    setTransport(fake);

    await api.createDatabase({ database_id: "demo", page_size: 4096 });

    expect(fake.seen).toEqual(["POST /databases"]);
    assertNoNetwork();
  });

  it("passes the session through, because two consoles depend on it", async () => {
    const fake = fakeTransport({
      "/databases/demo/query?session=alice": [{ message: "ok" }],
    });
    setTransport(fake);

    await api.runQuery("demo", "SELECT 1 FROM t", undefined, "alice");

    expect(fake.seen[0]).toContain("session=alice");
    assertNoNetwork();
  });

  it("surfaces an error from a transport that never saw a status code", async () => {
    setTransport(fakeTransport());
    await expect(api.getCatalog("demo")).rejects.toThrow(ApiRequestError);
  });
});

describe("the event stream over a transport that cannot disconnect", () => {
  const record = (seq: number): TraceRecordModel =>
    ({ seq, event_type: "PageRead", category: "storage" }) as TraceRecordModel;

  it("delivers events without a WebSocket anywhere", async () => {
    const fake = fakeTransport();
    setTransport(fake);
    vi.useFakeTimers();

    try {
      const { result } = renderHook(() => useEventStream("demo"));
      expect(result.current.connection).toBe("open");

      act(() => {
        fake.push?.onEvents([record(1), record(2)]);
        // The hook batches on a timer rather than rendering per event.
        vi.advanceTimersByTime(200);
      });

      expect(result.current.events).toHaveLength(2);
      expect(result.current.totalReceived).toBe(2);
      assertNoNetwork();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports what the producer dropped", async () => {
    const fake = fakeTransport();
    setTransport(fake);

    const { result } = renderHook(() => useEventStream("demo"));
    act(() => fake.push?.onDropped(17));

    await waitFor(() => expect(result.current.droppedByServer).toBe(17));
  });

  it("unsubscribes on unmount, so a swapped transport is not left holding a callback", () => {
    const fake = fakeTransport();
    setTransport(fake);

    const { unmount } = renderHook(() => useEventStream("demo"));
    expect(fake.push).not.toBeNull();
    unmount();
    expect(fake.push).toBeNull();
  });
});

describe("the error envelope", () => {
  // Unchanged by the split, and worth pinning: `message` is what every panel's
  // error notice shows, and `code` is read in exactly one place, where the
  // results panel names the failure class above the engine's sentence.
  it("unwraps the server's detail object", () => {
    const error = extractError(422, {
      detail: { error: "BindingError", message: "no column named 'nope'" },
    });
    expect(error.code).toBe("BindingError");
    expect(error.message).toBe("no column named 'nope'");
  });

  it("accepts a bare string detail", () => {
    expect(extractError(404, { detail: "no such page" }).message).toBe(
      "no such page",
    );
  });

  it("falls back to the status when the body says nothing useful", () => {
    expect(extractError(500, {}).message).toBe("Request failed (500)");
  });

  it("narrows to the class, not to anything that happens to carry a code", () => {
    // A panel wanting `code` off a mutation's `unknown` error was writing its
    // own `"code" in error` test, which this object passes and the class does
    // not describe.
    expect(isApiRequestError(extractError(404, {}))).toBe(true);
    expect(isApiRequestError({ code: "NotFound", status: 404 })).toBe(false);
    expect(isApiRequestError(new Error("plain"))).toBe(false);
    expect(isApiRequestError(null)).toBe(false);
  });
});

/**
 * The socket, driven by hand.
 *
 * jsdom has no WebSocket server, and the behaviour under test is entirely in
 * the transport's own state machine, so the class is replaced with one that
 * records its instances and lets a test fire `onopen`, `onmessage` and
 * `onclose` in whatever order the real server would.
 */
class FakeSocket {
  static instances: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  close() {
    this.closed = true;
  }

  /** What the server sends a client that asked for a database it does not have. */
  rejectAndClose() {
    this.onopen?.();
    this.onmessage?.({
      data: JSON.stringify({
        type: "error",
        error: "DatabaseNotFound",
        message: "no such database",
      }),
    });
    this.onclose?.();
  }

  greet() {
    this.onopen?.();
    this.onmessage?.({
      data: JSON.stringify({
        type: "hello",
        database_id: "demo",
        last_seq: 0,
        trace_level: "OFF",
      }),
    });
  }
}

describe("reconnect backoff", () => {
  const handlers: StreamHandlers = {
    onState: () => {},
    onEvents: () => {},
    onDropped: () => {},
  };

  let restoreSocket: () => void;

  beforeEach(() => {
    FakeSocket.instances = [];
    const original = globalThis.WebSocket;
    Object.defineProperty(globalThis, "WebSocket", {
      value: FakeSocket,
      configurable: true,
      writable: true,
    });
    restoreSocket = () => {
      Object.defineProperty(globalThis, "WebSocket", {
        value: original,
        configurable: true,
        writable: true,
      });
    };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    restoreSocket();
  });

  it("backs off against a server that accepts and then closes", () => {
    // The 4404 path: the router accepts the socket, sends an error frame and
    // closes. `attempt` used to reset in `onopen`, so this cycle reconnected
    // every 500 ms forever and the backoff this module exists for never ran.
    const dispose = httpTransport.subscribe("missing", handlers);
    try {
      FakeSocket.instances[0]?.rejectAndClose();
      vi.advanceTimersByTime(500);
      expect(FakeSocket.instances).toHaveLength(2);

      FakeSocket.instances[1]?.rejectAndClose();
      vi.advanceTimersByTime(500);
      expect(
        FakeSocket.instances,
        "the second retry waited 500 ms again, so the delay is not growing",
      ).toHaveLength(2);

      vi.advanceTimersByTime(500);
      expect(FakeSocket.instances).toHaveLength(3);
    } finally {
      dispose();
    }
  });

  it("starts over once the server completes its handshake", () => {
    const dispose = httpTransport.subscribe("demo", handlers);
    try {
      // Two failures first, so the delay has grown to 2000 ms.
      FakeSocket.instances[0]?.rejectAndClose();
      vi.advanceTimersByTime(500);
      FakeSocket.instances[1]?.rejectAndClose();
      vi.advanceTimersByTime(1000);
      expect(FakeSocket.instances).toHaveLength(3);

      FakeSocket.instances[2]?.greet();
      FakeSocket.instances[2]?.onclose?.();
      vi.advanceTimersByTime(500);
      expect(
        FakeSocket.instances,
        "a greeted socket proved the server is there, so the wait resets",
      ).toHaveLength(4);
    } finally {
      dispose();
    }
  });

  it("drops a frame whose payload is not the shape the reader assumes", () => {
    const seen: unknown[] = [];
    const dispose = httpTransport.subscribe("demo", {
      ...handlers,
      onEvents: (events) => seen.push(events),
    });
    try {
      const socket = FakeSocket.instances[0];
      socket?.onopen?.();
      // `events` is not an array. `JSON.parse` hands back `any`, so this used
      // to satisfy `TraceRecordModel[]` and reach `push(...batch)`, which
      // throws inside the socket callback and takes the stream down.
      socket?.onmessage?.({
        data: JSON.stringify({ type: "events", events: "not an array" }),
      });
      socket?.onmessage?.({ data: JSON.stringify({ type: "nonsense" }) });
      expect(seen).toEqual([]);

      socket?.onmessage?.({
        data: JSON.stringify({ type: "events", events: [{ seq: 1 }] }),
      });
      expect(seen).toHaveLength(1);
    } finally {
      dispose();
    }
  });
});
