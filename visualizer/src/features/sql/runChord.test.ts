import { describe, expect, it } from "vitest";
import { RUN_CHORD, chordFor } from "./runChord";

describe("the run chord label", () => {
  it("names the command key on Apple platforms", () => {
    expect(chordFor("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(
      "⌘↵",
    );
    expect(
      chordFor("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"),
    ).toBe("⌘↵");
  });

  it("names Ctrl everywhere else, which is what the binding resolves to there", () => {
    expect(chordFor("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      "Ctrl+Enter",
    );
    expect(chordFor("Mozilla/5.0 (X11; Linux x86_64)")).toBe("Ctrl+Enter");
  });

  it("never shows a Windows reader a key their keyboard does not have", () => {
    // The bug this exists for: the glyph was hardcoded into the primary
    // action label and four other strings, and the WASM build reaches any
    // platform.
    expect(chordFor("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).not.toContain(
      "⌘",
    );
  });

  it("resolves at import from the running agent", () => {
    expect(RUN_CHORD).toBe(chordFor(navigator.userAgent));
  });
});
