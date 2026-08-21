import { describe, expect, it } from "vitest";
import {
  ASPECT_CLASS,
  ASPECT_RATIO,
  DEFAULT_APPEARANCE,
  GRID_COLUMNS,
  normalizeAppearance,
  ROW_MEDIA_WIDTH,
  TITLE_CLAMP,
} from "@/lib/board-appearance";

/**
 * Reading board settings back out of storage.
 *
 * localStorage is not a trusted source: it holds whatever an older release
 * wrote, whatever a person typed into devtools, and whatever a half-finished
 * write left behind. A board that throws on a stale value is worse than one
 * that quietly falls back, so each field falls back on its own.
 */
describe("normalising stored appearance", () => {
  it("falls back entirely on anything that is not an object", () => {
    for (const value of [null, undefined, 7, "grid", [], true]) {
      expect(normalizeAppearance(value)).toEqual(DEFAULT_APPEARANCE);
    }
  });

  it("keeps a whole valid setting", () => {
    const stored = {
      layout: "list",
      cardSize: "l",
      aspect: "portrait",
      scale: "fill",
      showInfo: false,
      titleLines: 2,
    };
    expect(normalizeAppearance(stored)).toEqual(stored);
  });

  it("replaces only the fields it cannot read", () => {
    // What an older release plus a bad edit looks like.
    const mixed = normalizeAppearance({ layout: "list", cardSize: "xl", aspect: "wide" });
    expect(mixed.layout).toBe("list");
    expect(mixed.cardSize).toBe(DEFAULT_APPEARANCE.cardSize);
    expect(mixed.aspect).toBe("wide");
    expect(mixed.showInfo).toBe(DEFAULT_APPEARANCE.showInfo);
  });

  it("treats any title count other than two as one line", () => {
    expect(normalizeAppearance({ titleLines: 2 }).titleLines).toBe(2);
    expect(normalizeAppearance({ titleLines: 9 }).titleLines).toBe(1);
    expect(normalizeAppearance({ titleLines: "2" }).titleLines).toBe(1);
  });

  it("defaults to fitting rather than cropping", () => {
    // Cropping is offered, but a thumbnail that crops is lying about the
    // framing, so it is not what somebody gets without asking.
    expect(DEFAULT_APPEARANCE.scale).toBe("fit");
  });
});

describe("the class maps", () => {
  it("covers every value of every setting", () => {
    for (const size of ["s", "m", "l"] as const) {
      expect(GRID_COLUMNS[size]).toBeTruthy();
      expect(ROW_MEDIA_WIDTH[size]).toBeTruthy();
    }
    for (const aspect of ["wide", "square", "portrait"] as const) {
      expect(ASPECT_CLASS[aspect]).toBeTruthy();
      expect(ASPECT_RATIO[aspect]).toBeGreaterThan(0);
    }
    for (const lines of [1, 2] as const) expect(TITLE_CLAMP[lines]).toBeTruthy();
  });

  it("orders the sizes and the shapes as the controls present them", () => {
    const width = (value: string) => Number(/minmax\((\d+)px/.exec(value)![1]);
    expect(width(GRID_COLUMNS.s)).toBeLessThan(width(GRID_COLUMNS.m));
    expect(width(GRID_COLUMNS.m)).toBeLessThan(width(GRID_COLUMNS.l));

    expect(ASPECT_RATIO.wide).toBeGreaterThan(ASPECT_RATIO.square);
    expect(ASPECT_RATIO.square).toBeGreaterThan(ASPECT_RATIO.portrait);
  });
});
