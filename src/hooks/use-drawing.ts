"use client";

import { useCallback, useMemo, useState } from "react";
import {
  isPointInsideRect,
  shouldSamplePoint,
  toNormalizedPoint,
  type RenderedRect,
} from "@/lib/annotation";
import { ANNOTATION_LIMITS, DEFAULT_ANNOTATION_COLOR } from "@/lib/constants";
import { newShapeId } from "@/lib/ids";
import type { AnnotationShape, NormalizedPoint } from "@/schemas/annotation";

/**
 * Drawing state for the annotation overlay.
 *
 * History is a simple stack of shape-list snapshots: every committed action
 * (add, clear) pushes a new entry, so undo and redo are index moves. Shape
 * lists are small, and this keeps clear undoable for free.
 */

export type DrawingTool = "arrow" | "line" | "rect" | "freehand";

interface DraftShape {
  tool: DrawingTool;
  start: NormalizedPoint;
  current: NormalizedPoint;
  points: NormalizedPoint[];
}

export interface DrawingState {
  shapes: AnnotationShape[];
  draft: AnnotationShape | null;
  tool: DrawingTool;
  color: string;
  canUndo: boolean;
  canRedo: boolean;
  isEmpty: boolean;
  setTool: (tool: DrawingTool) => void;
  setColor: (color: string) => void;
  beginStroke: (point: { x: number; y: number }, rect: RenderedRect) => void;
  extendStroke: (point: { x: number; y: number }, rect: RenderedRect) => void;
  endStroke: () => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
  reset: () => void;
}

function draftToShape(draft: DraftShape, color: string, strokeWidth: number): AnnotationShape | null {
  const id = newShapeId();

  if (draft.tool === "freehand") {
    if (draft.points.length === 0) return null;
    return { id, type: "freehand", points: draft.points, color, strokeWidth };
  }

  // A click without a drag produces a zero-length shape; drop it.
  const dx = Math.abs(draft.current.x - draft.start.x);
  const dy = Math.abs(draft.current.y - draft.start.y);
  if (dx < 0.005 && dy < 0.005) return null;

  if (draft.tool === "rect") {
    return { id, type: "rect", start: draft.start, end: draft.current, color, strokeWidth };
  }
  return { id, type: draft.tool, start: draft.start, end: draft.current, color, strokeWidth };
}

export function useDrawing(): DrawingState {
  const [history, setHistory] = useState<AnnotationShape[][]>([[]]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<DraftShape | null>(null);
  const [tool, setTool] = useState<DrawingTool>("freehand");
  const [color, setColor] = useState<string>(DEFAULT_ANNOTATION_COLOR);

  const shapes = useMemo(() => history[index] ?? [], [history, index]);

  const commit = useCallback(
    (next: AnnotationShape[]) => {
      setHistory((current) => [...current.slice(0, index + 1), next]);
      setIndex((current) => current + 1);
    },
    [index],
  );

  const beginStroke = useCallback(
    (point: { x: number; y: number }, rect: RenderedRect) => {
      // Pointer events outside the picture would map to clamped, misleading
      // coordinates, so strokes may only start on the video itself.
      if (!isPointInsideRect(point, rect)) return;
      const normalized = toNormalizedPoint(point, rect);
      setDraft({
        tool,
        start: normalized,
        current: normalized,
        points: tool === "freehand" ? [normalized] : [],
      });
    },
    [tool],
  );

  const extendStroke = useCallback(
    (point: { x: number; y: number }, rect: RenderedRect) => {
      setDraft((current) => {
        if (!current) return current;
        const normalized = toNormalizedPoint(point, rect);
        if (current.tool !== "freehand") return { ...current, current: normalized };

        const previous = current.points[current.points.length - 1];
        if (!shouldSamplePoint(previous, normalized)) return { ...current, current: normalized };
        if (current.points.length >= ANNOTATION_LIMITS.maxTotalPoints) {
          return { ...current, current: normalized };
        }
        return { ...current, current: normalized, points: [...current.points, normalized] };
      });
    },
    [],
  );

  const endStroke = useCallback(() => {
    // Committing inside a setState updater would make the updater impure --
    // React may run it twice, and the commit would be lost or duplicated.
    if (!draft) return;
    const shape = draftToShape(draft, color, ANNOTATION_LIMITS.defaultStrokeWidth);
    if (shape && shapes.length < ANNOTATION_LIMITS.maxShapes) {
      commit([...shapes, shape]);
    }
    setDraft(null);
  }, [draft, color, commit, shapes]);

  const draftShape = useMemo<AnnotationShape | null>(() => {
    if (!draft) return null;
    return draftToShape(
      draft,
      color,
      ANNOTATION_LIMITS.defaultStrokeWidth,
    ) ?? {
      // Show a single-point dot while a freehand stroke is still starting.
      id: "draft",
      type: "freehand",
      points: draft.points.length > 0 ? draft.points : [draft.start],
      color,
      strokeWidth: ANNOTATION_LIMITS.defaultStrokeWidth,
    };
  }, [draft, color]);

  return {
    shapes,
    draft: draftShape,
    tool,
    color,
    canUndo: index > 0,
    canRedo: index < history.length - 1,
    isEmpty: shapes.length === 0,
    setTool,
    setColor,
    beginStroke,
    extendStroke,
    endStroke,
    undo: () => setIndex((current) => Math.max(0, current - 1)),
    redo: () => setIndex((current) => Math.min(history.length - 1, current + 1)),
    // Clear pushes a state so it can be undone like any other action.
    clear: () => {
      if (shapes.length > 0) commit([]);
    },
    reset: () => {
      setHistory([[]]);
      setIndex(0);
      setDraft(null);
    },
  };
}
