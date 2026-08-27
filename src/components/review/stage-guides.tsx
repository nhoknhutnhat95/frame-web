"use client";

import type { RenderedRect } from "@/lib/annotation";

/**
 * Framing guides over the picture.
 *
 * Drawn against the rendered video rectangle rather than the stage, for the
 * same reason the annotations are: a guide that follows the box instead of the
 * frame is worse than none, because it says a title is safe when it is not.
 *
 * The safe areas are the broadcast conventions — 90% for action, 80% for
 * titles — measured from the centre of the frame.
 */

export type GuideMode = "off" | "safe" | "thirds" | "center";

export const GUIDE_LABELS: Record<GuideMode, string> = {
  off: "Tắt",
  safe: "Vùng an toàn",
  thirds: "Quy tắc một phần ba",
  center: "Tâm khung",
};

export function StageGuides({ mode, rect }: { mode: GuideMode; rect: RenderedRect }) {
  if (mode === "off" || rect.width <= 0 || rect.height <= 0) return null;

  const inset = (fraction: number) => ({
    x: rect.left + (rect.width * (1 - fraction)) / 2,
    y: rect.top + (rect.height * (1 - fraction)) / 2,
    width: rect.width * fraction,
    height: rect.height * fraction,
  });

  return (
    <svg
      className="pointer-events-none absolute inset-0 size-full"
      aria-hidden
      data-testid="stage-guides"
      data-guides={mode}
    >
      {mode === "safe" ? (
        <>
          {/* Action safe, then title safe inside it. */}
          {[0.9, 0.8].map((fraction) => {
            const box = inset(fraction);
            return (
              <rect
                key={fraction}
                {...box}
                fill="none"
                stroke="white"
                strokeOpacity={0.55}
                strokeWidth={1}
                strokeDasharray={fraction === 0.8 ? "6 4" : undefined}
              />
            );
          })}
        </>
      ) : null}

      {mode === "thirds"
        ? [1 / 3, 2 / 3].flatMap((fraction) => [
            <line
              key={`v${fraction}`}
              x1={rect.left + rect.width * fraction}
              y1={rect.top}
              x2={rect.left + rect.width * fraction}
              y2={rect.top + rect.height}
              stroke="white"
              strokeOpacity={0.4}
              strokeWidth={1}
            />,
            <line
              key={`h${fraction}`}
              x1={rect.left}
              y1={rect.top + rect.height * fraction}
              x2={rect.left + rect.width}
              y2={rect.top + rect.height * fraction}
              stroke="white"
              strokeOpacity={0.4}
              strokeWidth={1}
            />,
          ])
        : null}

      {mode === "center" ? (
        <>
          <line
            x1={rect.left + rect.width / 2}
            y1={rect.top}
            x2={rect.left + rect.width / 2}
            y2={rect.top + rect.height}
            stroke="white"
            strokeOpacity={0.4}
            strokeWidth={1}
          />
          <line
            x1={rect.left}
            y1={rect.top + rect.height / 2}
            x2={rect.left + rect.width}
            y2={rect.top + rect.height / 2}
            stroke="white"
            strokeOpacity={0.4}
            strokeWidth={1}
          />
        </>
      ) : null}
    </svg>
  );
}
