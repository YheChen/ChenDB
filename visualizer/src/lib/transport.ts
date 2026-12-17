/**
 * How the app reaches the engine, over HTTP, or from inside the same process.
 *
 *     api.getCatalog(id)  ──▶  transport.request("/databases/…/catalog")
 *                                     │
 *                          ┌──────────┴──────────┐
 *                          ▼                     ▼
 *                    httpTransport         (a WASM transport)
 *                    fetch + WebSocket     the ASGI app, in the tab
 *
 * Every one of the 37 call sites in the app already funnelled through a single
 * `request()`, so this splits that one function in two rather than touching
 * any of them. The point is a build of the visualizer that carries the engine
 * with it, CPython compiled to WebAssembly, the same routers, the same
 * Pydantic models, no server and no network. `docs/milestone-14-transport.md`
 * has the spike that established it works.
 *
 * Two things live here that used to be spread out, and both belong to the
 * transport rather than to the app:
 *
 * * **Reconnection.** Backoff after a dropped socket is meaningless for a
 *   transport that cannot disconnect, so it moved out of `useEventStream` and
 *   into the HTTP implementation.
 * * **"Cannot reach the engine".** Also HTTP-only. An in-process transport has
 *   no such failure mode and should not have to pretend.
 */

import type { TraceRecordModel } from "@/types/api";

export const API_VERSION = "v1";
export const API_PREFIX = `/api/${API_VERSION}`;

/** Backoff for a dropped event stream: quick enough to notice a restart,
 *  slow enough not to hammer a server that is down. */
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 10_000;

export type ConnectionState =
  "idle" | "connecting" | "open" | "closed" | "reconnecting" | "error";

/** What the server pushes down the event stream.
 *
 * Nothing *in* `hello` or `error` is read: the first carries a greeting the UI
 * already knows, and the second arrives immediately before the server closes
 * the socket, which the reconnect path below handles on its own. Its arrival
 * is used, though: `hello` is the handshake, and the backoff in `subscribe`
 * resets on it rather than on a socket merely opening.
 *
 * Unlike every REST shape in `types/api.ts`, this union is hand-written: the
 * generator reads the server's OpenAPI document and FastAPI does not describe
 * WebSocket frames there, so `make types-check` does not cover this boundary.
 * That is why {@link isServerMessage} exists and why `request`'s `as T` has no
 * equivalent: one side of the wire is checked by a tool, the other is not.
 */
type ServerMessage =
  | {
      type: "hello";
      database_id: string;
      last_seq: number;
      trace_level: string;
    }
  | { type: "events"; events: TraceRecordModel[] }
  | { type: "dropped"; count: number; total_dropped: number }
  | { type: "error"; error: string; message: string };

/**
 * Does this parsed frame look like something worth handing to the app?
 *
 * Deliberately shallow: it checks the discriminant and, for the two variants
 * whose payload is actually read, that the payload has the shape the reader
 * assumes. Individual trace records are not inspected, because a wrong field
 * inside one renders as a blank cell while a non-array `events` reaches
 * `push(...batch)` and throws inside a socket callback, which takes the stream
 * down for the rest of the session.
 */
function isServerMessage(value: unknown): value is ServerMessage {
  if (typeof value !== "object" || value === null) return false;
  const frame = value as { type?: unknown; events?: unknown; count?: unknown };
  switch (frame.type) {
    case "events":
      return Array.isArray(frame.events);
    case "dropped":
      return typeof frame.count === "number";
    case "hello":
    case "error":
      return true;
    default:
      return false;
  }
}

export type StreamHandlers = {
  onState: (state: ConnectionState) => void;
  onEvents: (events: TraceRecordModel[]) => void;
  onDropped: (count: number) => void;
};

export type Transport = {
  /** Which implementation this is, for `/health`-style reporting and tests. */
  readonly kind: "http" | "wasm";
  /** One request, with the path relative to {@link API_PREFIX}. */
  request<T>(path: string, init?: RequestInit): Promise<T>;
  /** Start the live event stream. Returns the teardown. */
  subscribe(databaseId: string, handlers: StreamHandlers): () => void;
};

/** An error carrying the server's structured envelope, when there is one. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

/**
 * Narrow an unknown error to the one this layer throws.
 *
 * `instanceof` alone is the usual spelling and is wrong here often enough to
 * matter: a mutation's `error` arrives as `unknown`, and a call site that
 * wants the `code` was writing its own `"code" in error` check to get at it,
 * which happily accepts any object with a `code` property. The class already
 * carries `status` and `code`; this is how to ask for them.
 */
export function isApiRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

type ErrorBody = {
  detail?: { error?: string; message?: string } | string;
  error?: string;
  message?: string;
};

export function extractError(status: number, body: unknown): ApiRequestError {
  const payload = body as ErrorBody | undefined;
  const detail = payload?.detail;
  if (detail && typeof detail === "object") {
    return new ApiRequestError(
      status,
      detail.error ?? "Error",
      detail.message ?? "Request failed",
    );
  }
  if (typeof detail === "string") {
    return new ApiRequestError(status, "Error", detail);
  }
  if (payload?.message) {
    return new ApiRequestError(
      status,
      payload.error ?? "Error",
      payload.message,
    );
  }
  return new ApiRequestError(status, "Error", `Request failed (${status})`);
}

// --------------------------------------------------------------------------
// Over HTTP, to a running `python -m engine.server`
// --------------------------------------------------------------------------

export const httpTransport: Transport = {
  kind: "http",

  async request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API_PREFIX}${path}`, {
        ...init,
        headers: {
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...init?.headers,
        },
      });
    } catch {
      // A network-level failure means the engine is not running; the UI shows
      // a distinct "disconnected" state rather than a generic error.
      throw new ApiRequestError(
        0,
        "Disconnected",
        "Cannot reach the engine. Is `python -m engine.server` running?",
      );
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    const body: unknown = text ? JSON.parse(text) : undefined;
    if (!response.ok) throw extractError(response.status, body);
    // Unchecked on purpose, and the one cast here that is allowed to be: `T`
    // comes from `types/api.ts`, which is generated from the server's own
    // OpenAPI document and compared against it by `make types-check`, so a
    // renamed field fails the build rather than arriving here. The event
    // stream gets no such guarantee, which is why it gets a runtime guard.
    return body as T;
  },

  subscribe(databaseId, handlers) {
    let disposed = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      handlers.onState(attempt === 0 ? "connecting" : "reconnecting");

      socket = new WebSocket(eventStreamUrl(databaseId));

      socket.onopen = () => {
        if (disposed) return;
        handlers.onState("open");
      };

      socket.onmessage = (raw) => {
        if (disposed) return;
        let message: unknown;
        try {
          message = JSON.parse(raw.data as string);
        } catch {
          return; // a malformed frame: ignore it rather than tear the stream down
        }
        if (!isServerMessage(message)) return;
        // The handshake, and the only thing that counts as this attempt having
        // worked. Resetting on `onopen` instead meant the backoff never
        // engaged against a server that accepts the socket and then closes it,
        // which is exactly what asking for a database that does not exist
        // does: the router accepts, sends an `error` frame and closes with
        // 4404, so every retry saw a fresh `attempt = 0` and the delay stayed
        // at 500 ms forever.
        if (message.type === "hello") attempt = 0;
        else if (message.type === "events") handlers.onEvents(message.events);
        else if (message.type === "dropped") handlers.onDropped(message.count);
      };

      socket.onerror = () => {
        if (!disposed) handlers.onState("error");
      };

      socket.onclose = () => {
        if (disposed) return;
        handlers.onState("closed");
        const delay = Math.min(
          RECONNECT_MAX_MS,
          RECONNECT_BASE_MS * 2 ** attempt,
        );
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (socket) {
        // Detach first: onclose would otherwise schedule a reconnect for a
        // stream we are deliberately leaving.
        socket.onclose = null;
        socket.close();
        socket = null;
      }
    };
  },
};

/** Absolute WebSocket URL for a database's live event stream. */
export function eventStreamUrl(databaseId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${API_PREFIX}/databases/${databaseId}/events/stream`;
}

// --------------------------------------------------------------------------
// Which one is in use
// --------------------------------------------------------------------------

let active: Transport = httpTransport;

/**
 * Swap the transport. Called once, before React mounts, by whichever entry
 * point is running, so nothing in the app ever has to ask which build it is.
 */
export function setTransport(transport: Transport): void {
  active = transport;
}

export function getTransport(): Transport {
  return active;
}
