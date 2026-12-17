/**
 * The frame grid.
 *
 * The grid's whole job is to make the cache legible, so the tests assert the
 * three things that carry meaning: free frames are drawn (so the grid keeps a
 * fixed shape), dirty frames are distinguishable, and the frame eviction will
 * take next is marked, because "which one goes next" is the question the
 * policy exists to answer.
 *
 * The last four cover the part that is not visible at all. Every frame used to
 * declare `role="listitem"` on its own button, and these tests encoded that by
 * querying for list items seven times, so the wrong semantics had a test
 * holding them in place. What they assert now is the contract a keyboard or
 * screen-reader user actually gets: a frame is a button, and the grid is one
 * tab stop with arrow keys inside it rather than up to 256 stops in a row.
 */

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FrameGrid, PoolCounters } from "./FrameGrid";
import type { BufferPoolResponse, FrameModel } from "@/types/api";

function frame(
  overrides: Partial<FrameModel> & { frame_id: number },
): FrameModel {
  return {
    page_id: null,
    dirty: false,
    reads: 0,
    writes: 0,
    recency: -1,
    resident_for_ns: 0,
    ...overrides,
  };
}

function pool(overrides: Partial<BufferPoolResponse> = {}): BufferPoolResponse {
  return {
    capacity: 4,
    page_size: 4096,
    resident: 3,
    dirty: 1,
    bytes_used: 3 * 4096,
    frames: [
      frame({ frame_id: 0, page_id: 7, recency: 0, reads: 5 }),
      frame({ frame_id: 1, page_id: 8, recency: 2, reads: 1 }),
      frame({ frame_id: 2, page_id: 9, recency: 1, dirty: true, writes: 3 }),
      frame({ frame_id: 3 }),
    ],
    stats: {
      // 93.8%, not 90%: a rate that survives rounding to a whole number
      // proves nothing about the field that used to render at two precisions
      // a few pixels apart, 94% in the panel subtitle and 93.8% here.
      hits: 938,
      misses: 62,
      lookups: 1000,
      hit_rate: 0.938,
      evictions: 6,
      dirty_evictions: 2,
      writes_absorbed: 40,
      flushes: 1,
      pages_flushed: 3,
    },
    logical_reads: 100,
    physical_reads: 10,
    logical_writes: 50,
    physical_writes: 10,
    ...overrides,
  };
}

/** The frames a keyboard user can actually reach: tabIndex 0 and not disabled. */
function tabStops(): HTMLElement[] {
  return screen.getAllByRole("button").filter((node) => node.tabIndex === 0);
}

describe("FrameGrid", () => {
  it("draws every frame, including the free ones", () => {
    // A fixed shape means a page appearing reads as a change, not a reflow.
    render(<FrameGrid pool={pool()} />);
    expect(screen.getAllByRole("button")).toHaveLength(4);
    expect(
      screen.getByRole("button", { name: /frame 3, free/ }),
    ).toBeInTheDocument();
  });

  it("shows which page is in which frame", () => {
    render(<FrameGrid pool={pool()} />);
    expect(screen.getByText("p7")).toBeInTheDocument();
    expect(screen.getByText("p9")).toBeInTheDocument();
  });

  it("labels a dirty frame as dirty", () => {
    render(<FrameGrid pool={pool()} />);
    expect(
      screen.getByRole("button", { name: /page 9, dirty/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /page 7, clean/ }),
    ).toBeInTheDocument();
  });

  it("marks the frame eviction will take next", () => {
    // The highest recency rank among resident frames, page 8 here.
    render(<FrameGrid pool={pool()} />);
    expect(
      screen.getByRole("button", { name: /page 8.*evicted next/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /page 7.*evicted next/ }),
    ).not.toBeInTheDocument();
  });

  it("rings the frame holding the page the inspector is on", () => {
    // The prop existed from the start and no caller ever passed it, so this
    // ring had never rendered. It is the only thing linking the grid back to
    // the inspector: frames are drawn in frame order, which is not page order.
    render(<FrameGrid pool={pool()} selectedPageId={9} />);
    expect(screen.getByRole("button", { name: /page 9/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: /page 7/ })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks nothing when no page is selected, free frames included", () => {
    // Both "nothing selected" and a free frame's page_id are null, so a bare
    // equality would ring every free frame in the pool at once.
    render(<FrameGrid pool={pool()} selectedPageId={null} />);
    for (const name of [/frame 3, free/, /page 7/]) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("opens a page in the inspector when a frame is clicked", () => {
    const onSelectPage = vi.fn();
    render(<FrameGrid pool={pool()} onSelectPage={onSelectPage} />);
    return userEvent
      .click(screen.getByRole("button", { name: /page 9/ }))
      .then(() => expect(onSelectPage).toHaveBeenCalledWith(9));
  });

  it("does not offer a free frame as clickable", async () => {
    const onSelectPage = vi.fn();
    render(<FrameGrid pool={pool()} onSelectPage={onSelectPage} />);
    const free = screen.getByRole("button", { name: /frame 3, free/ });
    expect(free).toBeDisabled();
    await userEvent.click(free);
    expect(onSelectPage).not.toHaveBeenCalled();
  });

  it("summarises frames it does not draw rather than dropping them", () => {
    const many = pool({
      capacity: 400,
      frames: Array.from({ length: 400 }, (_, n) => frame({ frame_id: n })),
    });
    render(<FrameGrid pool={many} />);
    expect(screen.getByText(/144 more frames not drawn/)).toBeInTheDocument();
  });

  it("says so rather than rendering nothing when there is no pool", () => {
    render(<FrameGrid pool={pool({ capacity: 0, frames: [] })} />);
    expect(screen.getByText("No frames")).toBeInTheDocument();
  });

  it("reports the whole grid in one accessible label", () => {
    render(<FrameGrid pool={pool()} />);
    expect(
      screen.getByRole("group", { name: "4 buffer pool frames, 3 resident" }),
    ).toBeInTheDocument();
  });

  it("announces a frame as a button rather than as a list item", () => {
    // `role="listitem"` on the <button> replaced the implicit button role, so
    // a screen reader heard "frame 3, page 7, dirty" with nothing saying it
    // could be activated, and the aria-pressed beside it was dropped.
    render(<FrameGrid pool={pool()} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /page 7/ })).toBeInTheDocument();
  });

  it("is one tab stop for the grid rather than one per frame", () => {
    render(<FrameGrid pool={pool()} />);
    const stops = tabStops();
    expect(stops).toHaveLength(1);
    // ...and it is a resident frame. A free frame is disabled, so parking the
    // only tabIndex 0 on one would mean no tab stop at all.
    expect(stops[0]).toBe(screen.getByRole("button", { name: /page 7/ }));
  });

  it("moves between frames with the arrow keys, and wraps", async () => {
    const user = userEvent.setup();
    render(<FrameGrid pool={pool()} />);

    await user.tab();
    expect(screen.getByRole("button", { name: /page 7/ })).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: /page 8/ })).toHaveFocus();

    await user.keyboard("{End}");
    expect(screen.getByRole("button", { name: /page 9/ })).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: /page 7/ })).toHaveFocus();

    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: /page 9/ })).toHaveFocus();

    await user.keyboard("{Home}");
    expect(screen.getByRole("button", { name: /page 7/ })).toHaveFocus();
  });

  it("keeps a tab stop when the frame it was resting on is evicted", async () => {
    // The pool is repolled every 800ms while the user is standing in the grid,
    // so the frame holding the roving target can go free between two renders.
    // A stored-and-trusted target would leave tabIndex 0 on a disabled button
    // and drop the whole grid out of the tab order with the user inside it.
    const user = userEvent.setup();
    const { rerender } = render(<FrameGrid pool={pool()} />);
    await user.tab();
    expect(screen.getByRole("button", { name: /page 7/ })).toHaveFocus();

    rerender(
      <FrameGrid
        pool={pool({
          resident: 2,
          frames: [
            frame({ frame_id: 0 }),
            frame({ frame_id: 1, page_id: 8, recency: 2, reads: 1 }),
            frame({ frame_id: 2, page_id: 9, recency: 1, dirty: true }),
            frame({ frame_id: 3 }),
          ],
        })}
      />,
    );

    const stops = tabStops();
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBe(screen.getByRole("button", { name: /page 8/ }));
  });
});

describe("PoolCounters", () => {
  it("leads with the hit rate, at the precision that shows movement", () => {
    render(<PoolCounters pool={pool()} />);
    expect(screen.getByText("93.8%")).toBeInTheDocument();
  });

  it("shows residency against capacity", () => {
    render(<PoolCounters pool={pool()} />);
    expect(screen.getByText("3 / 4")).toBeInTheDocument();
  });

  it("shows how much I/O never happened", () => {
    // 100 logical reads, 10 physical: 90 syscalls the pool absorbed.
    render(<PoolCounters pool={pool()} />);
    expect(
      screen.getByText(/90 reads never reached the disk/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/40 writes never reached the disk/),
    ).toBeInTheDocument();
  });

  it("says nothing was saved rather than showing a misleading zero", () => {
    const cold = pool({
      logical_reads: 10,
      physical_reads: 10,
      logical_writes: 5,
      physical_writes: 5,
    });
    render(<PoolCounters pool={cold} />);
    expect(screen.getAllByText("nothing avoided yet")).toHaveLength(2);
  });

  it("survives a pool that has done nothing at all", () => {
    const fresh = pool({
      resident: 0,
      dirty: 0,
      bytes_used: 0,
      logical_reads: 0,
      physical_reads: 0,
      logical_writes: 0,
      physical_writes: 0,
      stats: { ...pool().stats, hits: 0, misses: 0, lookups: 0, hit_rate: 0 },
    });
    // `0%` rather than `0.0%`, which is the one distinction the shared
    // formatter draws: exactly nothing, as against a pool that served one
    // request in a million and would otherwise also read `0.0%`.
    render(<PoolCounters pool={fresh} />);
    expect(screen.getByText("0%")).toBeInTheDocument();
  });
});
