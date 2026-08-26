import { describe, expect, it } from "vitest";
import { nextVersionNumber } from "@/lib/version-lines";

describe("the next version number on a card", () => {
  it("starts at one when the card is empty", () => {
    expect(nextVersionNumber([])).toBe(1);
  });

  it("counts from the highest reached, not from how many are left", () => {
    // v2 deleted, v1 and v3 remain: the next is v4, because v3 is taken and a
    // count of two would have said three.
    expect(nextVersionNumber([{ versionNumber: 1 }, { versionNumber: 3 }])).toBe(4);
  });

  it("does not care what order they arrive in", () => {
    expect(nextVersionNumber([{ versionNumber: 3 }, { versionNumber: 1 }])).toBe(4);
  });
});
