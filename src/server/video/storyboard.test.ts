import { describe, expect, it } from "vitest";
import {
  MAX_STORYBOARD_TILES,
  planStoryboard,
  STORYBOARD_COLUMNS,
} from "@/server/video/storyboard";

/**
 * How many frames to take from a clip, and how far apart.
 *
 * Two ends to get wrong. Too few and scrubbing a long video jumps whole scenes
 * at a time; too many and a sheet balloons past what anybody wants to download
 * for a preview. The floor on the interval is what stops a five-second clip
 * being sliced into a hundred near-identical frames.
 */
describe("planning a storyboard", () => {
  it("has nothing to plan without a duration", () => {
    expect(planStoryboard(null)).toBeNull();
    expect(planStoryboard(0)).toBeNull();
    expect(planStoryboard(-1)).toBeNull();
    expect(planStoryboard(Number.NaN)).toBeNull();
    expect(planStoryboard(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("never asks for frames closer together than half a second", () => {
    const plan = planStoryboard(5_000)!;
    expect(plan.intervalMs).toBe(500);
    expect(plan.count).toBe(10);
  });

  it("gives a clip shorter than one interval a single frame", () => {
    const plan = planStoryboard(300)!;
    expect(plan.count).toBe(1);
    expect(plan.columns).toBe(1);
    expect(plan.rows).toBe(1);
  });

  it("caps the sheet however long the video is", () => {
    for (const minutes of [1, 23, 120]) {
      const plan = planStoryboard(minutes * 60_000)!;
      expect(plan.count).toBeLessThanOrEqual(MAX_STORYBOARD_TILES);
      expect(plan.columns).toBeLessThanOrEqual(STORYBOARD_COLUMNS);
      // Wide enough that the grid holds every frame it plans to take.
      expect(plan.columns * plan.rows).toBeGreaterThanOrEqual(plan.count);
    }
  });

  it("spreads the cap across the whole clip rather than sampling the start", () => {
    const durationMs = 23 * 60_000;
    const plan = planStoryboard(durationMs)!;
    // The last tile lands within one interval of the end.
    expect(plan.count * plan.intervalMs).toBeGreaterThanOrEqual(durationMs);
    expect((plan.count - 1) * plan.intervalMs).toBeLessThan(durationMs);
  });

  it("keeps the grid full-width once there are enough frames for it", () => {
    const plan = planStoryboard(60_000)!;
    expect(plan.columns).toBe(STORYBOARD_COLUMNS);
    expect(plan.rows).toBe(10);
    expect(plan.count).toBe(100);
  });

  it("narrows the grid rather than leaving a mostly empty row", () => {
    // Four frames should be a row of four, not a row of ten with six blanks.
    const plan = planStoryboard(2_000)!;
    expect(plan.count).toBe(4);
    expect(plan.columns).toBe(4);
    expect(plan.rows).toBe(1);
  });
});
