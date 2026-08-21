import { describe, expect, it } from "vitest";
import { planRenditions } from "@/server/video/renditions";

/**
 * Which copies of a video are worth making.
 *
 * The rule that matters is "strictly smaller than the source". Getting it wrong
 * upscales -- inventing detail that was never shot -- or re-encodes a frame at
 * its own size, spending a minute of CPU and some quality to produce something
 * no better than the file already there.
 */
describe("planning renditions", () => {
  const heightsFor = (source: number | null) => planRenditions(source).map((plan) => plan.height);

  it("makes nothing without a known height", () => {
    for (const value of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(planRenditions(value)).toEqual([]);
    }
  });

  it("makes every smaller step for a tall source", () => {
    expect(heightsFor(2160)).toEqual([1080, 720, 480]);
  });

  it("skips the step matching the source rather than re-encoding it", () => {
    expect(heightsFor(1080)).toEqual([720, 480]);
    expect(heightsFor(720)).toEqual([480]);
  });

  it("makes nothing for a source already smaller than the ladder", () => {
    // The 240p masters in the demo project: there is nothing useful below them.
    expect(heightsFor(480)).toEqual([]);
    expect(heightsFor(240)).toEqual([]);
  });

  it("never proposes a height at or above the source", () => {
    for (const source of [240, 361, 480, 719, 720, 1081, 1440, 2160]) {
      for (const plan of planRenditions(source)) {
        expect(plan.height).toBeLessThan(source);
      }
    }
  });

  it("compresses smaller frames harder, since they tolerate it", () => {
    const plans = planRenditions(2160);
    const crfs = plans.map((plan) => plan.crf);
    expect(crfs).toEqual([...crfs].sort((a, b) => a - b));
    expect(new Set(crfs).size).toBe(crfs.length);
  });

  it("orders them largest first, which is the order a picker lists them", () => {
    const heights = heightsFor(2160);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
  });
});
