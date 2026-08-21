import { describe, expect, it } from "vitest";
import { fitTile } from "@/components/workflow/thumbnail-scrubber";

/**
 * Fitting a storyboard cell into a card thumbnail.
 *
 * The poster beside it is `object-contain`, for the reason recorded in D025: a
 * thumbnail that reshapes the picture is lying about the framing. A cell of a
 * sprite sheet is a background, where `object-fit` does not apply, so the same
 * result has to be chosen rather than declared — and choosing wrong distorts
 * every frame of a video that is not 16:9.
 */
describe("fitting a tile into the card", () => {
  it("fills the width of a cell matching the card", () => {
    expect(fitTile(160, 90)).toEqual({ width: "100%", height: "auto" });
  });

  it("fills the width of anything wider, letterboxing above and below", () => {
    expect(fitTile(160, 68)).toEqual({ width: "100%", height: "auto" });
  });

  it("fills the height of a vertical cell, letterboxing at the sides", () => {
    // A phone cut: stretched to the card it would be unrecognisable.
    expect(fitTile(160, 284)).toEqual({ height: "100%", width: "auto" });
  });

  it("fills the height of a 4:3 cell, which is narrower than the card", () => {
    expect(fitTile(160, 120)).toEqual({ height: "100%", width: "auto" });
  });

  it("falls back to the width rather than dividing by zero", () => {
    expect(fitTile(160, 0)).toEqual({ width: "100%", height: "auto" });
    expect(fitTile(0, 90)).toEqual({ width: "100%", height: "auto" });
    expect(fitTile(Number.NaN, 90)).toEqual({ width: "100%", height: "auto" });
  });
});
