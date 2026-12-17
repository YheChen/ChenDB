/**
 * Live diagnostic events, buffered for a React tree.
 *
 * Three things this hook has to get right:
 *
 * 1. **Bounded memory.** The engine can emit thousands of events per second at
 *    VERBOSE. The buffer keeps only the newest `capacity` and reports how many
 *    it discarded, mirroring the server's own ring buffer.
 * 2. **Batched rendering.** One React state update per event would make the UI
 *    slower than the engine it is watching. Incoming events are staged in a ref
 *    and flushed on an interval.
 * 3. **Pausing without disconnecting.** A paused stream keeps its socket and
 *    drops what arrives, so resuming does not replay a backlog.
 * 4. **Belonging to one database.** The timeline carries no per-event database
 *    label, so an event from the database you just left is indistinguishable
 *    from one you are looking at. Switching resets the buffer and every
 *    counter, the same way the rest of the explorer resets its selection.
 *
 * Where the events *come from* is the transport's business. Reconnection with
 * backoff used to live here, and moved out with it: a transport running the
 * engine inside the tab cannot disconnect, so there would be nothing for that
 * code to do.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { getTransport, type ConnectionState } from "@/lib/transport";
import type { TraceRecordModel } from "@/types/api";

export type { ConnectionState };

export interface EventStreamState {
  events: TraceRecordModel[];
  connection: ConnectionState;
  droppedByServer: number;
  droppedByClient: number;
  totalReceived: number;
  clear: () => void;
}

const DEFAULT_CAPACITY = 2_000;
const FLUSH_INTERVAL_MS = 100;

/**
 * The buffer and the two numbers that describe it, as one value.
 *
 * They are one value because they are computed together: how many events the
 * client discarded is a function of how far the buffer overran its capacity,
 * and nothing else ever changes it. Holding them in separate `useState` calls
 * meant the overflow count was computed where the buffer was, which is to say
 * `setDroppedByClient` was called from inside the `setEvents` updater. React
 * requires an updater to be pure and deliberately runs it twice under
 * StrictMode to catch exactly that, so the one number in this hook that exists
 * to report dropped data was itself double-counted in development.
 */
type Buffer = {
  events: TraceRecordModel[];
  droppedByClient: number;
  totalReceived: number;
};

type BufferAction =
  | { type: "flush"; batch: TraceRecordModel[]; capacity: number }
  | { type: "clear" };

const EMPTY: Buffer = { events: [], droppedByClient: 0, totalReceived: 0 };

function reduceBuffer(state: Buffer, action: BufferAction): Buffer {
  if (action.type === "clear") return EMPTY;
  const merged = state.events.concat(action.batch);
  const overflow = Math.max(0, merged.length - action.capacity);
  return {
    events: overflow === 0 ? merged : merged.slice(overflow),
    droppedByClient: state.droppedByClient + overflow,
    totalReceived: state.totalReceived + action.batch.length,
  };
}

export function useEventStream(
  databaseId: string | null,
  options: { capacity?: number; paused?: boolean } = {},
): EventStreamState {
  const capacity = options.capacity ?? DEFAULT_CAPACITY;
  const paused = options.paused ?? false;

  const [buffer, dispatch] = useReducer(reduceBuffer, EMPTY);
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [droppedByServer, setDroppedByServer] = useState(0);

  const pending = useRef<TraceRecordModel[]>([]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  // Stable, so the subscribe effect below can depend on it without tearing the
  // socket down every render.
  const clear = useCallback(() => {
    pending.current = [];
    dispatch({ type: "clear" });
    setDroppedByServer(0);
  }, []);

  // Flush staged events on a timer rather than per message.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pending.current.length === 0) return;
      const batch = pending.current;
      pending.current = [];
      dispatch({ type: "flush", batch, capacity });
    }, FLUSH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [capacity]);

  useEffect(() => {
    // Start from nothing, before deciding whether there is anything to
    // subscribe to. The hook stays mounted across a database change, so
    // without this the previous database's rows stay on screen under the new
    // one's heading, and whatever was staged but not yet flushed arrives after
    // the switch and joins them. Deleting the last database runs this too: an
    // explorer with nothing open should not still be showing a timeline.
    clear();
    if (!databaseId) {
      setConnection("idle");
      return;
    }
    return getTransport().subscribe(databaseId, {
      onState: setConnection,
      onEvents: (batch) => {
        if (pausedRef.current) return;
        pending.current.push(...batch);
      },
      onDropped: (count) => setDroppedByServer((total) => total + count),
    });
  }, [databaseId, clear]);

  return {
    events: buffer.events,
    connection,
    droppedByServer,
    droppedByClient: buffer.droppedByClient,
    totalReceived: buffer.totalReceived,
    clear,
  };
}
