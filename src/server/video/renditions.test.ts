import { describe, expect, it } from "vitest";
import {
  ENCODE_TIMEOUT_FLOOR_MS,
  ENCODE_TIMEOUT_UNKNOWN_MS,
  encodeTimeoutMs,
  LADDER,
  planRenditions,
  renditionRules,
} from "@/server/video/renditions";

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

  /**
   * The rule inverts when the source itself will not play.
   *
   * An HEVC master is kept but never streamed, so a copy at its own height is
   * not a wasteful re-encode — it is the only playable picture there will be.
   */
  describe("for a source no browser plays", () => {
    const unplayable = (source: number) =>
      planRenditions(source, { originalPlayable: false }).map((plan) => plan.height);

    it("reaches the source height instead of stopping short of it", () => {
      expect(unplayable(1080)).toEqual([1080, 720, 480]);
      expect(unplayable(720)).toEqual([720, 480]);
      expect(unplayable(480)).toEqual([480]);
    });

    it("makes one copy at its own size for a source below the whole ladder", () => {
      // A 360p phone clip has nothing on the ladder at or below it, and still
      // has to play. Same compression as the smallest step, since it is no
      // bigger than one.
      expect(unplayable(360)).toEqual([360]);
      expect(planRenditions(360, { originalPlayable: false })[0]?.crf).toBe(
        planRenditions(2160)[2]?.crf,
      );
    });

    it("still never upscales", () => {
      for (const source of [240, 361, 480, 719, 720, 1081, 1440, 2160]) {
        for (const plan of planRenditions(source, { originalPlayable: false })) {
          expect(plan.height).toBeLessThanOrEqual(source);
        }
      }
    });

    it("changes nothing for a source that plays as it is", () => {
      expect(planRenditions(720, { originalPlayable: true })).toEqual(planRenditions(720));
      expect(planRenditions(480, { originalPlayable: true })).toEqual([]);
    });
  });

  /**
   * `LIGHTER_COPIES=false`: a copy only where there would otherwise be nothing
   * to play, and only one.
   */
  describe("with the lighter copies off", () => {
    const off = (height: number | null, width: number | null, originalPlayable = false) =>
      planRenditions(height, { originalPlayable, sourceWidth: width, lighterCopies: false });
    const heightOf = (height: number, width: number | null) =>
      off(height, width).map((p) => p.height);

    it("makes nothing at all for a video that already plays, however large", () => {
      for (const [height, width] of [
        [2160, 3840],
        [1080, 1920],
        [720, 1280],
        [1920, 1080],
        [360, 640],
      ]) {
        expect(off(height, width, true)).toEqual([]);
      }
    });

    it("makes one copy at the master's own size for one that does not", () => {
      expect(heightOf(1080, 1920)).toEqual([1080]);
      expect(heightOf(720, 1280)).toEqual([720]);
      expect(heightOf(360, 640)).toEqual([360]);
      // Between steps: the ladder would have made its one copy at 480.
      expect(heightOf(600, 800)).toEqual([600]);
    });

    it("stops the short side at 1080", () => {
      expect(heightOf(2160, 3840)).toEqual([1080]);
      expect(heightOf(1440, 2560)).toEqual([1080]);
    });

    it("reads a portrait clip by its short side, so an iPhone's keeps its size", () => {
      // The ladder would call 1920 tall "above 1080p" and make 608 × 1080.
      expect(heightOf(1920, 1080)).toEqual([1920]);
      expect(heightOf(1280, 720)).toEqual([1280]);
      // A 4K portrait master comes down to 1080 across, 1920 tall.
      expect(heightOf(3840, 2160)).toEqual([1920]);
    });

    it("falls back to the height when the width is not known", () => {
      expect(heightOf(1440, null)).toEqual([1080]);
      expect(heightOf(720, null)).toEqual([720]);
    });

    it("never goes above the source, and never lands on an odd height", () => {
      for (const [height, width] of [
        [1081, 1921],
        [721, 1281],
        [359, 641],
        [2161, 3841],
        [1921, 1081],
      ]) {
        const [plan] = off(height, width);
        expect(plan.height).toBeLessThanOrEqual(height);
        expect(plan.height % 2).toBe(0);
      }
    });

    it("compresses the copy like the ladder step of its size", () => {
      const ladder = planRenditions(2160);
      expect(off(2160, 3840)[0]?.crf).toBe(ladder[0]?.crf);
      expect(off(1920, 1080)[0]?.crf).toBe(ladder[0]?.crf);
      expect(off(720, 1280)[0]?.crf).toBe(ladder[1]?.crf);
      expect(off(360, 640)[0]?.crf).toBe(ladder[2]?.crf);
    });

    it("makes nothing without a known height, as with the ladder", () => {
      for (const value of [null, 0, -1, Number.NaN]) {
        expect(off(value, 1920)).toEqual([]);
      }
    });

    it("leaves the ladder exactly as it was when the switch is on", () => {
      for (const height of [240, 480, 720, 1080, 2160]) {
        for (const originalPlayable of [true, false]) {
          expect(planRenditions(height, { originalPlayable, lighterCopies: true })).toEqual(
            planRenditions(height, { originalPlayable }),
          );
        }
      }
    });

    it("tells the worker page which of the two it is running", () => {
      expect(renditionRules(true, true)).toEqual({ ladder: LADDER.join(", ") });
      expect(renditionRules(false, true).ladder).not.toBe(renditionRules(true, true).ladder);
    });

    it("tells it a third thing with transcoding off, whatever the ladder says (D162)", () => {
      const off = renditionRules(true, false);
      expect(renditionRules(false, false)).toEqual(off);
      expect(off.ladder).not.toBe(renditionRules(true, true).ladder);
      expect(off.ladder).not.toBe(renditionRules(false, true).ladder);
    });
  });
});

/**
 * How long an encode may run.
 *
 * Thirty minutes for anything used to be the limit, and a 97-minute 1080p60
 * AV1 master took nineteen minutes to copy on a desktop CPU — on a server a few
 * times slower the copy was stopped and called failed. It now follows the
 * video's length (D138).
 */
describe("the time an encode is given", () => {
  const minutes = (value: number) => value * 60_000;

  it("is four times the video's own length", () => {
    expect(encodeTimeoutMs(minutes(97))).toBe(minutes(388));
    expect(encodeTimeoutMs(minutes(30))).toBe(minutes(120));
  });

  it("is never less than an hour, however short the video", () => {
    expect(encodeTimeoutMs(5_000)).toBe(ENCODE_TIMEOUT_FLOOR_MS);
    expect(encodeTimeoutMs(minutes(15))).toBe(ENCODE_TIMEOUT_FLOOR_MS);
    expect(ENCODE_TIMEOUT_FLOOR_MS).toBe(minutes(60));
  });

  it("is long rather than short when the length is not known", () => {
    for (const unknown of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(encodeTimeoutMs(unknown)).toBe(ENCODE_TIMEOUT_UNKNOWN_MS);
    }
    expect(ENCODE_TIMEOUT_UNKNOWN_MS).toBeGreaterThan(ENCODE_TIMEOUT_FLOOR_MS);
  });
});
