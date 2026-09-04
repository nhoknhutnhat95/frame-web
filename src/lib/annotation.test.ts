import { describe, expect, it } from "vitest";
import {
  clamp01,
  computeRenderedRect,
  countAnnotationPoints,
  freehandToPath,
  isPointInsideRect,
  normalizeRectPoints,
  shouldSamplePoint,
  toNormalizedPoint,
  toRenderedPoint,
} from "@/lib/annotation";
import type { AnnotationShape } from "@/schemas/annotation";

describe("computeRenderedRect", () => {
  it("letterboxes a 16:9 video in a 4:3 container", () => {
    const rect = computeRenderedRect({ width: 800, height: 600 }, { width: 1920, height: 1080 });
    expect(rect.width).toBe(800);
    expect(rect.height).toBeCloseTo(450, 6);
    expect(rect.left).toBe(0);
    expect(rect.top).toBeCloseTo(75, 6);
  });

  it("pillarboxes a 4:3 video in a 16:9 container", () => {
    const rect = computeRenderedRect({ width: 1600, height: 900 }, { width: 640, height: 480 });
    expect(rect.height).toBe(900);
    expect(rect.width).toBeCloseTo(1200, 6);
    expect(rect.top).toBe(0);
    expect(rect.left).toBeCloseTo(200, 6);
  });

  it("fills exactly when the ratios match", () => {
    const rect = computeRenderedRect({ width: 1280, height: 720 }, { width: 1920, height: 1080 });
    expect(rect).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
  });

  it("falls back to the container when the intrinsic size is unknown", () => {
    expect(computeRenderedRect({ width: 500, height: 400 }, { width: 0, height: 0 })).toEqual({
      left: 0,
      top: 0,
      width: 500,
      height: 400,
    });
  });

  /**
   * Cover is what "Lấp đầy" draws the picture with. The overlay used to map
   * through contain regardless, so in a tall stage a stroke sat where the
   * letterboxed picture would have been, on top of a picture scaled three
   * times larger.
   */
  describe("in cover", () => {
    it("scales a 16:9 video past the sides of a tall container", () => {
      const rect = computeRenderedRect(
        { width: 400, height: 800 },
        { width: 1920, height: 1080 },
        "cover",
      );
      expect(rect.height).toBe(800);
      expect(rect.width).toBeCloseTo(1422.22, 2);
      expect(rect.top).toBe(0);
      // Centred, so what is cropped away is split between the two sides.
      expect(rect.left).toBeCloseTo(-511.11, 2);
    });

    it("keeps the picture's centre where contain keeps it", () => {
      const container = { width: 400, height: 800 };
      const intrinsic = { width: 1920, height: 1080 };
      const contain = computeRenderedRect(container, intrinsic);
      const cover = computeRenderedRect(container, intrinsic, "cover");
      expect(cover.left + cover.width / 2).toBeCloseTo(contain.left + contain.width / 2, 6);
      expect(cover.top + cover.height / 2).toBeCloseTo(contain.top + contain.height / 2, 6);
    });

    it("is the same rectangle as contain when the ratios match", () => {
      const container = { width: 1280, height: 720 };
      const intrinsic = { width: 1920, height: 1080 };
      expect(computeRenderedRect(container, intrinsic, "cover")).toEqual(
        computeRenderedRect(container, intrinsic),
      );
    });
  });
});

describe("coordinate mapping", () => {
  it("round-trips a point through normalise and render", () => {
    const rect = computeRenderedRect({ width: 800, height: 600 }, { width: 1920, height: 1080 });
    const original = { x: 400, y: 300 };
    const normalized = toNormalizedPoint(original, rect);
    const restored = toRenderedPoint(normalized, rect);
    expect(restored.x).toBeCloseTo(original.x, 6);
    expect(restored.y).toBeCloseTo(original.y, 6);
  });

  it("keeps a drawing anchored to the picture across a resize", () => {
    // Draw at the centre of a small player...
    const small = computeRenderedRect({ width: 640, height: 480 }, { width: 1920, height: 1080 });
    const normalized = toNormalizedPoint({ x: 320, y: 240 }, small);
    expect(normalized.x).toBeCloseTo(0.5, 6);
    expect(normalized.y).toBeCloseTo(0.5, 6);

    // ...and it must still be the centre after going fullscreen.
    const large = computeRenderedRect({ width: 2560, height: 1440 }, { width: 1920, height: 1080 });
    const restored = toRenderedPoint(normalized, large);
    expect(restored.x).toBeCloseTo(1280, 6);
    expect(restored.y).toBeCloseTo(720, 6);
  });

  it("maps the corners of the rendered rect to 0 and 1", () => {
    const rect = computeRenderedRect({ width: 800, height: 600 }, { width: 1920, height: 1080 });
    expect(toNormalizedPoint({ x: rect.left, y: rect.top }, rect)).toEqual({ x: 0, y: 0 });
    expect(
      toNormalizedPoint({ x: rect.left + rect.width, y: rect.top + rect.height }, rect),
    ).toEqual({ x: 1, y: 1 });
  });

  it("clamps points dragged into the letterbox bars", () => {
    const rect = computeRenderedRect({ width: 800, height: 600 }, { width: 1920, height: 1080 });
    const aboveVideo = toNormalizedPoint({ x: 400, y: 0 }, rect);
    expect(aboveVideo.y).toBe(0);
    const belowVideo = toNormalizedPoint({ x: 400, y: 600 }, rect);
    expect(belowVideo.y).toBe(1);
  });

  it("rejects points outside the rendered rectangle", () => {
    const rect = computeRenderedRect({ width: 800, height: 600 }, { width: 1920, height: 1080 });
    expect(isPointInsideRect({ x: 400, y: 300 }, rect)).toBe(true);
    expect(isPointInsideRect({ x: 400, y: 10 }, rect)).toBe(false);
  });
});

describe("clamp01", () => {
  it("bounds values to the unit interval", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.5)).toBe(0.5);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });
});

describe("normalizeRectPoints", () => {
  it("normalises a rectangle dragged bottom-right to top-left", () => {
    expect(normalizeRectPoints({ x: 0.8, y: 0.9 }, { x: 0.2, y: 0.3 })).toEqual({
      x: 0.2,
      y: 0.3,
      width: 0.6000000000000001,
      height: 0.6000000000000001,
    });
  });
});

describe("shouldSamplePoint", () => {
  it("always keeps the first point", () => {
    expect(shouldSamplePoint(undefined, { x: 0.5, y: 0.5 })).toBe(true);
  });

  it("drops points closer than the sampling threshold", () => {
    expect(shouldSamplePoint({ x: 0.5, y: 0.5 }, { x: 0.5005, y: 0.5 })).toBe(false);
    expect(shouldSamplePoint({ x: 0.5, y: 0.5 }, { x: 0.52, y: 0.5 })).toBe(true);
  });
});

describe("countAnnotationPoints", () => {
  it("counts freehand samples and two points per segment shape", () => {
    const shapes: AnnotationShape[] = [
      {
        id: "a",
        type: "freehand",
        points: [
          { x: 0, y: 0 },
          { x: 0.5, y: 0.5 },
          { x: 1, y: 1 },
        ],
        color: "#ff3ea5",
        strokeWidth: 3,
      },
      {
        id: "b",
        type: "arrow",
        start: { x: 0, y: 0 },
        end: { x: 1, y: 1 },
        color: "#ffd23f",
        strokeWidth: 3,
      },
    ];
    expect(countAnnotationPoints(shapes)).toBe(5);
  });
});

describe("freehandToPath", () => {
  const rect = { left: 0, top: 0, width: 100, height: 100 };

  it("returns an empty path for no points", () => {
    expect(freehandToPath([], rect)).toBe("");
  });

  it("emits a degenerate segment for a single point so the dot paints", () => {
    expect(freehandToPath([{ x: 0.5, y: 0.5 }], rect)).toBe("M 50 50 L 50 50");
  });

  it("emits a move followed by lines", () => {
    expect(
      freehandToPath(
        [
          { x: 0, y: 0 },
          { x: 0.5, y: 0.5 },
        ],
        rect,
      ),
    ).toBe("M 0.00 0.00 L 50.00 50.00");
  });
});
