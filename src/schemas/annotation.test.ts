import { describe, expect, it } from "vitest";
import { ANNOTATION_LIMITS } from "@/lib/constants";
import { annotationSchema, normalizeAnnotationInput } from "@/schemas/annotation";

const validShape = {
  id: "shape-1",
  type: "rect" as const,
  start: { x: 0.1, y: 0.1 },
  end: { x: 0.9, y: 0.9 },
  color: "#ff3ea5",
  strokeWidth: 3,
};

describe("annotationSchema", () => {
  it("accepts a well-formed annotation", () => {
    expect(annotationSchema.safeParse({ version: 1, shapes: [validShape] }).success).toBe(true);
  });

  it("accepts an empty shape list", () => {
    expect(annotationSchema.safeParse({ version: 1, shapes: [] }).success).toBe(true);
  });

  it("rejects coordinates outside the unit interval", () => {
    const shape = { ...validShape, end: { x: 1.5, y: 0.5 } };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("rejects non-finite coordinates", () => {
    const shape = { ...validShape, end: { x: Number.NaN, y: 0.5 } };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("rejects colours outside the palette", () => {
    const shape = { ...validShape, color: "#123456" };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("bounds the stroke width", () => {
    expect(
      annotationSchema.safeParse({ version: 1, shapes: [{ ...validShape, strokeWidth: 0 }] })
        .success,
    ).toBe(false);
    expect(
      annotationSchema.safeParse({ version: 1, shapes: [{ ...validShape, strokeWidth: 25 }] })
        .success,
    ).toBe(false);
  });

  it("rejects more than the maximum number of shapes", () => {
    const shapes = Array.from({ length: ANNOTATION_LIMITS.maxShapes + 1 }, (_, index) => ({
      ...validShape,
      id: `shape-${index}`,
    }));
    expect(annotationSchema.safeParse({ version: 1, shapes }).success).toBe(false);
  });

  it("rejects a freehand stroke with too many points", () => {
    const points = Array.from({ length: ANNOTATION_LIMITS.maxTotalPoints + 1 }, () => ({
      x: 0.5,
      y: 0.5,
    }));
    const shape = { id: "f", type: "freehand", points, color: "#ffd23f", strokeWidth: 2 };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("rejects a total point budget spread across many shapes", () => {
    const shapes = Array.from({ length: 20 }, (_, index) => ({
      id: `f-${index}`,
      type: "freehand" as const,
      points: Array.from({ length: 300 }, () => ({ x: 0.5, y: 0.5 })),
      color: "#ffd23f",
      strokeWidth: 2,
    }));
    expect(annotationSchema.safeParse({ version: 1, shapes }).success).toBe(false);
  });

  it("rejects unknown keys and raw markup smuggled into a shape", () => {
    const shape = { ...validShape, svg: "<script>alert(1)</script>" };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("rejects an unknown version", () => {
    expect(annotationSchema.safeParse({ version: 2, shapes: [] }).success).toBe(false);
  });

  it("rejects an unknown shape type", () => {
    const shape = { ...validShape, type: "polygon" };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });

  it("rejects a shape id with path characters", () => {
    const shape = { ...validShape, id: "../../etc" };
    expect(annotationSchema.safeParse({ version: 1, shapes: [shape] }).success).toBe(false);
  });
});

describe("normalizeAnnotationInput", () => {
  it("treats an empty annotation as absent", () => {
    expect(normalizeAnnotationInput({ version: 1, shapes: [] })).toBeNull();
    expect(normalizeAnnotationInput(null)).toBeNull();
    expect(normalizeAnnotationInput(undefined)).toBeNull();
  });

  it("keeps an annotation that has shapes", () => {
    const annotation = { version: 1 as const, shapes: [validShape] };
    expect(normalizeAnnotationInput(annotation)).toBe(annotation);
  });
});
