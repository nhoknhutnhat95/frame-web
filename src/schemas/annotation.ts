import { z } from "@/schemas/zod";
import { ANNOTATION_COLOR_VALUES, ANNOTATION_LIMITS } from "@/lib/constants";

/**
 * Vector annotation payload. Only plain geometry crosses the wire -- never raw
 * SVG/XML/HTML -- so nothing user-supplied is ever interpreted as markup.
 */

const finiteNumber = z.number().refine(Number.isFinite, "Phải là một số hữu hạn");

const normalizedCoordinate = finiteNumber.min(0).max(1);

export const normalizedPointSchema = z
  .object({ x: normalizedCoordinate, y: normalizedCoordinate })
  .strict();

const colorSchema = z.enum(ANNOTATION_COLOR_VALUES as [string, ...string[]]);

const strokeWidthSchema = finiteNumber
  .min(ANNOTATION_LIMITS.minStrokeWidth)
  .max(ANNOTATION_LIMITS.maxStrokeWidth);

const shapeIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Mã hình vẽ chỉ được gồm chữ, số, gạch ngang và gạch dưới");

export const freehandShapeSchema = z
  .object({
    id: shapeIdSchema,
    type: z.literal("freehand"),
    points: z.array(normalizedPointSchema).min(1).max(ANNOTATION_LIMITS.maxTotalPoints),
    color: colorSchema,
    strokeWidth: strokeWidthSchema,
  })
  .strict();

export const segmentShapeSchema = z
  .object({
    id: shapeIdSchema,
    type: z.enum(["line", "arrow"]),
    start: normalizedPointSchema,
    end: normalizedPointSchema,
    color: colorSchema,
    strokeWidth: strokeWidthSchema,
  })
  .strict();

export const rectShapeSchema = z
  .object({
    id: shapeIdSchema,
    type: z.literal("rect"),
    start: normalizedPointSchema,
    end: normalizedPointSchema,
    color: colorSchema,
    strokeWidth: strokeWidthSchema,
  })
  .strict();

export const annotationShapeSchema = z.discriminatedUnion("type", [
  freehandShapeSchema,
  segmentShapeSchema,
  rectShapeSchema,
]);

export const annotationSchema = z
  .object({
    version: z.literal(1),
    shapes: z.array(annotationShapeSchema).max(ANNOTATION_LIMITS.maxShapes),
  })
  .strict()
  .refine(
    (annotation) =>
      annotation.shapes.reduce(
        (total, shape) => total + (shape.type === "freehand" ? shape.points.length : 2),
        0,
      ) <= ANNOTATION_LIMITS.maxTotalPoints,
    { message: `Một nét vẽ không được quá ${ANNOTATION_LIMITS.maxTotalPoints} điểm` },
  );

export type NormalizedPoint = z.infer<typeof normalizedPointSchema>;
export type AnnotationShape = z.infer<typeof annotationShapeSchema>;
export type Annotation = z.infer<typeof annotationSchema>;

export const EMPTY_ANNOTATION: Annotation = { version: 1, shapes: [] };

/** Treats an annotation with no shapes as "absent" so we never store noise. */
export function normalizeAnnotationInput(value: Annotation | null | undefined): Annotation | null {
  if (!value || value.shapes.length === 0) return null;
  return value;
}
