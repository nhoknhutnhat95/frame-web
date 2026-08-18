import type { AnnotationShape, NormalizedPoint } from "@/schemas/annotation";

/**
 * Geometry for the annotation overlay.
 *
 * All stored coordinates are normalised 0..1 against the *rendered video
 * rectangle* -- the letterboxed area where pixels actually appear -- not the
 * container. That is what keeps drawings pinned to the same picture content
 * when the window resizes or the player goes fullscreen.
 */

export interface Size {
  width: number;
  height: number;
}

export interface RenderedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Computes the `object-fit: contain` rectangle of a video inside its container.
 * Falls back to filling the container when the intrinsic size is unknown.
 */
export function computeRenderedRect(container: Size, intrinsic: Size): RenderedRect {
  const containerWidth = Math.max(0, container.width);
  const containerHeight = Math.max(0, container.height);

  if (
    !Number.isFinite(intrinsic.width) ||
    !Number.isFinite(intrinsic.height) ||
    intrinsic.width <= 0 ||
    intrinsic.height <= 0
  ) {
    return { left: 0, top: 0, width: containerWidth, height: containerHeight };
  }

  const intrinsicRatio = intrinsic.width / intrinsic.height;
  const containerRatio = containerHeight === 0 ? intrinsicRatio : containerWidth / containerHeight;

  // Wider than the box -> pillarbox top/bottom is zero, bars appear left/right.
  if (intrinsicRatio > containerRatio) {
    const width = containerWidth;
    const height = width / intrinsicRatio;
    return { left: 0, top: (containerHeight - height) / 2, width, height };
  }

  const height = containerHeight;
  const width = height * intrinsicRatio;
  return { left: (containerWidth - width) / 2, top: 0, width, height };
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Container-relative pixels -> normalised point inside the rendered rect. */
export function toNormalizedPoint(
  point: { x: number; y: number },
  rect: RenderedRect,
): NormalizedPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp01((point.x - rect.left) / rect.width),
    y: clamp01((point.y - rect.top) / rect.height),
  };
}

/** Normalised point -> container-relative pixels for the current layout. */
export function toRenderedPoint(
  point: NormalizedPoint,
  rect: RenderedRect,
): { x: number; y: number } {
  return { x: rect.left + point.x * rect.width, y: rect.top + point.y * rect.height };
}

export function isPointInsideRect(point: { x: number; y: number }, rect: RenderedRect): boolean {
  return (
    point.x >= rect.left &&
    point.x <= rect.left + rect.width &&
    point.y >= rect.top &&
    point.y <= rect.top + rect.height
  );
}

/** Axis-aligned bounds of a rect shape, normalised, regardless of drag direction. */
export function normalizeRectPoints(start: NormalizedPoint, end: NormalizedPoint) {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  return { x, y, width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Drops freehand samples that are closer than `minDistance` (in normalised
 * units) to the previously kept point, so payloads stay small on fast strokes.
 */
export function shouldSamplePoint(
  previous: NormalizedPoint | undefined,
  next: NormalizedPoint,
  minDistance = 0.004,
): boolean {
  if (!previous) return true;
  return distance(previous, next) >= minDistance;
}

export function countAnnotationPoints(shapes: AnnotationShape[]): number {
  return shapes.reduce(
    (total, shape) => total + (shape.type === "freehand" ? shape.points.length : 2),
    0,
  );
}

/** Renders a freehand stroke as an SVG path in container pixel space. */
export function freehandToPath(points: NormalizedPoint[], rect: RenderedRect): string {
  if (points.length === 0) return "";
  const mapped = points.map((point) => toRenderedPoint(point, rect));
  if (mapped.length === 1) {
    const [only] = mapped;
    // A dot: a zero-length path still paints with round line caps.
    return `M ${only.x} ${only.y} L ${only.x} ${only.y}`;
  }
  return mapped
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(" ");
}
