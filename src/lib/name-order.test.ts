import { describe, expect, it } from "vitest";
import { compareNames } from "@/lib/name-order";

/**
 * The alphabet, checked in memory.
 *
 * The database sorts most lists and this sorts the short ones already in hand;
 * both have to be the same alphabet, or a list reads differently depending on
 * which query drew it. `video-service.int.test.ts` holds the database's half
 * against the same names.
 */

const sorted = (names: string[]) => [...names].sort(compareNames);

describe("names in memory", () => {
  it("reads as a Vietnamese alphabet rather than as bytes", () => {
    expect(sorted(["Zebra", "apple", "Ánh", "IMG_7402", "đá", "Bình", "Ăn"])).toEqual([
      "Ánh",
      "apple",
      "Ăn",
      "Bình",
      "đá",
      "IMG_7402",
      "Zebra",
    ]);
  });

  it("puts đ after d, where the Vietnamese alphabet puts it", () => {
    // Not a decorated `d`, which is what an English collation would make of it
    // and would sort `đá` in among the d-words instead of after them.
    expect(compareNames("dứa", "đá")).toBeLessThan(0);
  });

  it("does not treat case as a difference", () => {
    expect(compareNames("apple", "Apple")).toBe(0);
  });

  it("does treat a tone mark as one", () => {
    expect(compareNames("ma", "mà")).not.toBe(0);
  });
});
