import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EventTimeline } from "./EventTimeline";
import type { TraceRecordModel } from "@/types/api";

function makeEvent(
  overrides: Partial<TraceRecordModel> = {},
): TraceRecordModel {
  return {
    seq: 1,
    timestamp_ns: 1_700_000_000_000_000_000,
    category: "storage",
    level: "STORAGE",
    event_type: "PageReadEvent",
    event: {
      page_id: 3,
      file_offset: 12288,
      source: "disk",
      duration_ns: 4200,
    },
    ...overrides,
  };
}

const noop = {
  paused: false,
  onTogglePause: vi.fn(),
  onClear: vi.fn(),
  droppedByServer: 0,
  droppedByClient: 0,
  totalReceived: 0,
};

describe("EventTimeline", () => {
  it("guides the user when nothing has happened yet", () => {
    render(<EventTimeline {...noop} events={[]} connection="open" />);
    expect(screen.getByText("No events yet")).toBeInTheDocument();
    expect(screen.getByText(/Insert a row or open a page/)).toBeInTheDocument();
  });

  it("shows the connection state so a dead engine is obvious", () => {
    const { rerender } = render(
      <EventTimeline {...noop} events={[]} connection="open" />,
    );
    expect(screen.getByText("live")).toBeInTheDocument();

    rerender(<EventTimeline {...noop} events={[]} connection="closed" />);
    expect(screen.getByText("disconnected")).toBeInTheDocument();
  });

  it("renders an event with its sequence number and payload facts", () => {
    render(
      <EventTimeline
        {...noop}
        events={[makeEvent()]}
        connection="open"
        totalReceived={1}
      />,
    );

    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(screen.getByText("PageRead")).toBeInTheDocument();
    expect(screen.getByText(/page_id=3/)).toBeInTheDocument();
    expect(screen.getByText(/file_offset=12288/)).toBeInTheDocument();
    // Durations are humanised rather than dumped as raw nanoseconds.
    expect(screen.getByText(/4\.2 µs/)).toBeInTheDocument();
  });

  it("orders newest first, because that is what you are watching", () => {
    render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[
          makeEvent({ seq: 1 }),
          makeEvent({ seq: 2 }),
          makeEvent({ seq: 3 }),
        ]}
      />,
    );
    const rendered = screen
      .getAllByText(/^#\d+$/)
      .map((node) => node.textContent);
    expect(rendered).toEqual(["#3", "#2", "#1"]);
  });

  it("filters by category", async () => {
    const user = userEvent.setup();
    render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[
          makeEvent({
            seq: 1,
            category: "storage",
            event_type: "PageReadEvent",
          }),
          makeEvent({
            seq: 2,
            category: "record",
            event_type: "RecordInsertedEvent",
          }),
        ]}
      />,
    );

    expect(screen.getByText("PageRead")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByLabelText("Filter events by category"),
      "record",
    );
    expect(screen.queryByText("PageRead")).not.toBeInTheDocument();
    expect(screen.getByText("RecordInserted")).toBeInTheDocument();
  });

  it("reports dropped events instead of pretending the feed is complete", () => {
    render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[makeEvent()]}
        droppedByServer={120}
        droppedByClient={5}
      />,
    );
    const notice = screen.getByText(/125 events were dropped/);
    expect(notice).toHaveTextContent("120 by the server's backpressure policy");
    expect(notice).toHaveTextContent("has gaps");
  });

  it("announces the drop without putting the counter in the live region", async () => {
    // role="status" is aria-live="polite" and a polite region re-announces on
    // every text change. The counter rises on every 100ms flush that
    // overflows, so the banner used to re-announce ten times a second for as
    // long as the condition held, which is exactly when the page needs to
    // stay usable. The live region carries a sentence that does not change.
    const { rerender } = render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[makeEvent()]}
        droppedByClient={5}
      />,
    );

    const live = screen.getByRole("status");
    expect(live).toHaveTextContent("Events are being dropped");
    expect(live.textContent).not.toMatch(/\d/);

    const before = live.textContent;
    rerender(
      <EventTimeline
        {...noop}
        connection="open"
        events={[makeEvent()]}
        droppedByClient={900}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe(before);
    expect(screen.getByText(/900 events were dropped/)).toBeInTheDocument();
  });

  it("falls back to 'all' when the chosen category leaves the buffer", async () => {
    // Choose "record", press Clear, insert a row. The option is gone with the
    // buffer, so a controlled <select> renders blank, and every storage event
    // that arrives afterwards is filtered out by a filter the control no
    // longer shows while the empty state tells the user to insert a row.
    const user = userEvent.setup();
    const { rerender } = render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[
          makeEvent({ seq: 1, category: "storage" }),
          makeEvent({
            seq: 2,
            category: "record",
            event_type: "RecordInsertedEvent",
          }),
        ]}
      />,
    );

    const select = screen.getByLabelText<HTMLSelectElement>(
      "Filter events by category",
    );
    await user.selectOptions(select, "record");
    expect(select.value).toBe("record");

    rerender(<EventTimeline {...noop} connection="open" events={[]} />);
    expect(select.value).toBe("all");

    rerender(
      <EventTimeline
        {...noop}
        connection="open"
        events={[makeEvent({ seq: 3, category: "storage" })]}
      />,
    );
    expect(screen.getByText("PageRead")).toBeInTheDocument();
  });

  it("restores the chosen category when it comes back", () => {
    // The fallback is on the effective filter, not the stored choice, so a
    // category reappearing restores what the user asked for rather than
    // quietly leaving them on "all".
    const storage = makeEvent({ seq: 1, category: "storage" });
    const record = makeEvent({
      seq: 2,
      category: "record",
      event_type: "RecordInsertedEvent",
    });
    const { rerender } = render(
      <EventTimeline {...noop} connection="open" events={[storage, record]} />,
    );

    const select = screen.getByLabelText<HTMLSelectElement>(
      "Filter events by category",
    );
    return userEvent.selectOptions(select, "record").then(() => {
      rerender(
        <EventTimeline {...noop} connection="open" events={[storage]} />,
      );
      expect(select.value).toBe("all");
      rerender(
        <EventTimeline
          {...noop}
          connection="open"
          events={[storage, record]}
        />,
      );
      expect(select.value).toBe("record");
      expect(screen.queryByText("PageRead")).not.toBeInTheDocument();
    });
  });

  it("can be paused, and says so", async () => {
    const onTogglePause = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <EventTimeline
        {...noop}
        connection="open"
        events={[]}
        onTogglePause={onTogglePause}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(onTogglePause).toHaveBeenCalled();

    rerender(
      <EventTimeline
        {...noop}
        connection="open"
        events={[]}
        paused
        onTogglePause={onTogglePause}
      />,
    );
    expect(screen.getByRole("button", { name: "Resume" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("Paused")).toBeInTheDocument();
  });
});
