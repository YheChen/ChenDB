import { describe, expect, it } from "vitest";
import {
  cn,
  formatBytes,
  formatCount,
  formatDuration,
  formatHex,
  formatPercent,
  formatValue,
  hexBytes,
  hexToAscii,
  percentOf,
  plural,
} from "./format";

describe("formatBytes", () => {
  it("uses binary units, because pages are powers of two", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(256)).toBe("256 B");
    expect(formatBytes(4096)).toBe("4.0 KiB");
    expect(formatBytes(1024 * 1024)).toBe("1.0 MiB");
  });

  it("drops the decimal once the number is large enough to not need it", () => {
    expect(formatBytes(1024 * 150)).toBe("150 KiB");
  });

  it("survives nonsense rather than rendering NaN", () => {
    expect(formatBytes(Number.NaN)).toBe("—");
  });
});

describe("formatDuration", () => {
  it("picks a scale that keeps storage timings readable", () => {
    expect(formatDuration(512)).toBe("512 ns");
    expect(formatDuration(2_500)).toBe("2.5 µs");
    expect(formatDuration(3_400_000)).toBe("3.40 ms");
    expect(formatDuration(2_000_000_000)).toBe("2.00 s");
  });

  it("rejects negatives instead of showing them", () => {
    expect(formatDuration(-1)).toBe("—");
  });
});

describe("formatPercent", () => {
  it("takes a rate, not a percentage", () => {
    expect(formatPercent(0.938)).toBe("93.8%");
  });

  it("keeps one decimal, so one number cannot read two ways", () => {
    // The drift this closes: the pool's hit rate rendered as 94% in a panel
    // subtitle and 93.8% in a counter a few pixels below it, off one field.
    expect(formatPercent(0.94)).toBe("94.0%");
  });

  it("drops the decimal only where it says nothing", () => {
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(1)).toBe("100%");
  });

  it("tells nothing apart from nearly nothing", () => {
    expect(formatPercent(0.00004)).toBe("0.0%");
  });

  it("survives nonsense rather than rendering NaN, as formatBytes does", () => {
    // A hit rate over zero requests is 0/0, which the engine reports as it is.
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("plural", () => {
  it("agrees with the count, zero included", () => {
    expect(plural(0, "row")).toBe("0 rows");
    expect(plural(1, "row")).toBe("1 row");
    expect(plural(4, "row")).toBe("4 rows");
  });

  it("is told the irregular plural rather than guessing it", () => {
    // Two of the strings this replaced read "1 entries" in a B+ tree node
    // label and "1 index(es)" in the index list.
    expect(plural(1, "entry", "entries")).toBe("1 entry");
    expect(plural(3, "entry", "entries")).toBe("3 entries");
    expect(plural(1, "event was", "events were")).toBe("1 event was");
    expect(plural(2, "event was", "events were")).toBe("2 events were");
  });

  it("puts an adjective on the noun, where it agrees for free", () => {
    // "…and 4 more frames not drawn": the number and the noun are not next to
    // each other, which is why several call sites wanted a bare-noun helper.
    expect(plural(1, "more frame")).toBe("1 more frame");
    expect(plural(4, "more frame")).toBe("4 more frames");
  });

  it("separates thousands, because a plural is a sentence", () => {
    expect(plural(12_000, "page")).toBe("12,000 pages");
  });
});

describe("formatValue", () => {
  it("renders NULL distinctly from an empty string", () => {
    expect(formatValue(null)).toBe("NULL");
    expect(formatValue("")).toBe("");
  });

  it("renders booleans as SQL-ish literals", () => {
    expect(formatValue(true)).toBe("true");
    expect(formatValue(false)).toBe("false");
  });

  it("keeps zero visible", () => {
    expect(formatValue(0)).toBe("0");
    expect(formatValue(0.0)).toBe("0");
  });
});

describe("hex helpers", () => {
  it("splits a hex string into byte pairs", () => {
    expect(hexBytes("deadbeef")).toEqual(["de", "ad", "be", "ef"]);
    expect(hexBytes("")).toEqual([]);
  });

  it("renders printable ASCII and dots for the rest", () => {
    // "ChenDB" followed by NUL and 0xff, as the magic actually appears on disk.
    expect(hexToAscii("4368656e444200ff")).toBe("ChenDB..");
  });

  it("zero-pads hex to a fixed width", () => {
    expect(formatHex(0xc70f)).toBe("0x0000c70f");
    expect(formatHex(255, 2)).toBe("0xff");
  });
});

describe("percentOf", () => {
  it("clamps rather than overflowing a layout bar", () => {
    expect(percentOf(50, 100)).toBe(50);
    expect(percentOf(150, 100)).toBe(100);
    expect(percentOf(-5, 100)).toBe(0);
  });

  it("treats a zero total as empty instead of dividing by zero", () => {
    expect(percentOf(10, 0)).toBe(0);
  });
});

describe("misc", () => {
  it("formats counts with separators", () => {
    expect(formatCount(1234567)).toBe("1,234,567");
  });

  it("joins class names and drops falsy entries", () => {
    expect(cn("a", false, undefined, "b", null)).toBe("a b");
  });
});
