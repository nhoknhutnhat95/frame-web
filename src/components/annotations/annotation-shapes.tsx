"use client";

import {
  freehandToPath,
  normalizeRectPoints,
  toRenderedPoint,
  type RenderedRect,
} from "@/lib/annotation";
import type { AnnotationShape } from "@/schemas/annotation";

/**
 * Renders stored vector shapes into the current rendered-video rectangle.
 *
 * Nothing here interprets markup: shapes are plain geometry, and every SVG
 * element is constructed from numbers.
 */

interface AnnotationShapesProps {
  shapes: AnnotationShape[];
  rect: RenderedRect;
  /** Suffix keeps marker ids unique when several overlays are mounted. */
  idPrefix: string;
  opacity?: number;
}

export function AnnotationShapes({ shapes, rect, idPrefix, opacity = 1 }: AnnotationShapesProps) {
  if (rect.width <= 0 || rect.height <= 0) return null;
  // Nothing to draw means nothing in the document, rather than an empty group
  // that reads as "a drawing is on screen" to anything inspecting it.
  if (shapes.length === 0) return null;

  // Arrow heads need one marker per colour, so collect the colours in use.
  const arrowColors = [
    ...new Set(shapes.filter((shape) => shape.type === "arrow").map((shape) => shape.color)),
  ];

  return (
    <g opacity={opacity} data-testid={`annotation-${idPrefix}`}>
      <defs>
        {arrowColors.map((color) => (
          <marker
            key={color}
            id={`${idPrefix}-arrow-${color.replace("#", "")}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
          </marker>
        ))}
      </defs>

      {shapes.map((shape) => {
        const common = {
          stroke: shape.color,
          strokeWidth: shape.strokeWidth,
          strokeLinecap: "round" as const,
          strokeLinejoin: "round" as const,
          fill: "none",
          vectorEffect: "non-scaling-stroke" as const,
        };

        if (shape.type === "freehand") {
          return <path key={shape.id} d={freehandToPath(shape.points, rect)} {...common} />;
        }

        if (shape.type === "rect") {
          const bounds = normalizeRectPoints(shape.start, shape.end);
          const origin = toRenderedPoint({ x: bounds.x, y: bounds.y }, rect);
          return (
            <rect
              key={shape.id}
              x={origin.x}
              y={origin.y}
              width={bounds.width * rect.width}
              height={bounds.height * rect.height}
              {...common}
            />
          );
        }

        const start = toRenderedPoint(shape.start, rect);
        const end = toRenderedPoint(shape.end, rect);
        return (
          <line
            key={shape.id}
            x1={start.x}
            y1={start.y}
            x2={end.x}
            y2={end.y}
            markerEnd={
              shape.type === "arrow"
                ? `url(#${idPrefix}-arrow-${shape.color.replace("#", "")})`
                : undefined
            }
            {...common}
          />
        );
      })}
    </g>
  );
}
