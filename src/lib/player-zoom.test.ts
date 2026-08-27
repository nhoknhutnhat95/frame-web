import { describe, expect, it } from "vitest";
import {
  ACTUAL_SIZE,
  clampPan,
  FILL,
  FIT,
  isZoomed,
  MAX_SCALE,
  MIN_SCALE,
  scaleOf,
  zoomIn,
  zoomLabel,
  zoomOut,
  type Zoom,
} from "@/lib/player-zoom";

/**
 * Zooming the stage.
 *
 * Fit and fill are framings, not magnifications, which is the thing worth being
 * careful about: they are already drawn at whatever the box allows, so stepping
 * "in" from them has to land somewhere visibly larger rather than at 100%,
 * where nothing would appear to happen.
 */
describe("stepping through zoom", () => {
  const scale = (value: number): Zoom => ({ kind: "scale", value });

  it("treats a framing as drawn at its natural size", () => {
    expect(scaleOf(FIT)).toBe(1);
    expect(scaleOf(FILL)).toBe(1);
    expect(scaleOf(scale(2))).toBe(2);
  });

  it("steps in past 100% from a framing", () => {
    // Landing on 100% here would look like the click did nothing.
    expect(zoomIn(FIT)).toEqual(scale(1.5));
    expect(zoomIn(FILL)).toEqual(scale(1.5));
  });

  it("steps out below 100% from a framing", () => {
    expect(zoomOut(FIT)).toEqual(scale(0.75));
  });

  it("walks the ladder in both directions", () => {
    expect(zoomIn(scale(1))).toEqual(scale(1.5));
    expect(zoomIn(scale(1.5))).toEqual(scale(2));
    expect(zoomOut(scale(2))).toEqual(scale(1.5));
    expect(zoomOut(scale(1.5))).toEqual(scale(1));
  });

  it("stops at the ends rather than running away", () => {
    expect(zoomIn(scale(MAX_SCALE))).toEqual(scale(MAX_SCALE));
    expect(zoomOut(scale(MIN_SCALE))).toEqual(scale(MIN_SCALE));
  });

  it("knows when the picture is actually magnified", () => {
    expect(isZoomed(FIT)).toBe(false);
    expect(isZoomed(FILL)).toBe(false);
    expect(isZoomed(ACTUAL_SIZE)).toBe(false);
    expect(isZoomed(scale(2))).toBe(true);
    expect(isZoomed(scale(0.5))).toBe(true);
  });

  it("names each state the way the menu shows it", () => {
    expect(zoomLabel(FIT)).toBe("Vừa khung");
    expect(zoomLabel(FILL)).toBe("Lấp đầy");
    expect(zoomLabel(ACTUAL_SIZE)).toBe("100%");
    expect(zoomLabel(scale(1.5))).toBe("150%");
  });
});

describe("panning a zoomed picture", () => {
  const box = { width: 800, height: 450 };

  it("has nowhere to go when nothing is magnified", () => {
    // Otherwise leaving a zoom would strand the frame off-centre.
    expect(clampPan({ x: 200, y: 100 }, FIT, box)).toEqual({ x: 0, y: 0 });
    expect(clampPan({ x: 200, y: 100 }, ACTUAL_SIZE, box)).toEqual({ x: 0, y: 0 });
  });

  it("allows exactly the overhang the magnification created", () => {
    // At 2x the picture is one box wider, so half a box each way.
    expect(clampPan({ x: 1000, y: 1000 }, { kind: "scale", value: 2 }, box)).toEqual({
      x: 400,
      y: 225,
    });
    expect(clampPan({ x: -1000, y: -1000 }, { kind: "scale", value: 2 }, box)).toEqual({
      x: -400,
      y: -225,
    });
  });

  it("leaves a drag inside the limits alone", () => {
    expect(clampPan({ x: 50, y: -20 }, { kind: "scale", value: 2 }, box)).toEqual({
      x: 50,
      y: -20,
    });
  });
});
