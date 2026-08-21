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
const WIDE = 16 / 9;
const PORTRAIT = 9 / 16;
const BY_WIDTH = { width: "100%", height: "auto" };
const BY_HEIGHT = { height: "100%", width: "auto" };

describe("fitting a tile into the card", () => {
  it("fills the width of a cell matching the card", () => {
    expect(fitTile(160, 90, WIDE)).toEqual(BY_WIDTH);
  });

  it("fills the width of anything wider, letterboxing above and below", () => {
    expect(fitTile(160, 68, WIDE)).toEqual(BY_WIDTH);
  });

  it("fills the height of a vertical cell, letterboxing at the sides", () => {
    // A phone cut: stretched to the card it would be unrecognisable.
    expect(fitTile(160, 284, WIDE)).toEqual(BY_HEIGHT);
  });

  it("fills the height of a 4:3 cell, which is narrower than the card", () => {
    expect(fitTile(160, 120, WIDE)).toEqual(BY_HEIGHT);
  });

  it("follows the card's shape rather than assuming 16:9", () => {
    // The same cell fits differently once the person picks a portrait card.
    expect(fitTile(160, 120, WIDE)).toEqual(BY_HEIGHT);
    expect(fitTile(160, 120, PORTRAIT)).toEqual(BY_WIDTH);
  });

  it("inverts the choice when asked to fill rather than fit", () => {
    // Filling pins the other side and lets the overflow be clipped.
    expect(fitTile(160, 90, WIDE, "fill")).toEqual(BY_HEIGHT);
    expect(fitTile(160, 284, WIDE, "fill")).toEqual(BY_WIDTH);
  });

  it("falls back to the width rather than dividing by zero", () => {
    expect(fitTile(160, 0, WIDE)).toEqual(BY_WIDTH);
    expect(fitTile(0, 90, WIDE)).toEqual(BY_WIDTH);
    expect(fitTile(Number.NaN, 90, WIDE)).toEqual(BY_WIDTH);
    expect(fitTile(160, 90, 0)).toEqual(BY_WIDTH);
  });
});
