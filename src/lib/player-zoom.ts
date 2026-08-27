/**
 * How the picture sits in the stage.
 *
 * Two of these are framings rather than magnifications — fit letterboxes the
 * whole frame, fill crops it to the box — and the rest are a scale the person
 * chose. Keeping them in one value means the menu, the keyboard and the stage
 * all read the same state instead of each holding a piece of it.
 */

export type Zoom = { kind: "fit" } | { kind: "fill" } | { kind: "scale"; value: number };

export const FIT: Zoom = { kind: "fit" };
export const FILL: Zoom = { kind: "fill" };
export const ACTUAL_SIZE: Zoom = { kind: "scale", value: 1 };

/** Steps a person moves through, rather than a smooth multiplier. */
const STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

export const MIN_SCALE = STEPS[0];
export const MAX_SCALE = STEPS[STEPS.length - 1];

/** The scale a framing is currently drawn at; fit and fill are both 1. */
export function scaleOf(zoom: Zoom): number {
  return zoom.kind === "scale" ? zoom.value : 1;
}

export function isZoomed(zoom: Zoom): boolean {
  return zoom.kind === "scale" && zoom.value !== 1;
}

/**
 * The next step up.
 *
 * Zooming in from a framing starts at the step above 100%, because fit and
 * fill are already drawn at what the box allows — stepping to 100% first would
 * look like nothing happened.
 */
export function zoomIn(zoom: Zoom): Zoom {
  const current = scaleOf(zoom);
  const next = STEPS.find((step) => step > current + 1e-6);
  return next == null ? { kind: "scale", value: MAX_SCALE } : { kind: "scale", value: next };
}

export function zoomOut(zoom: Zoom): Zoom {
  const current = scaleOf(zoom);
  const next = [...STEPS].reverse().find((step) => step < current - 1e-6);
  return next == null ? { kind: "scale", value: MIN_SCALE } : { kind: "scale", value: next };
}

/** What the menu shows beside "Zoom". */
export function zoomLabel(zoom: Zoom): string {
  if (zoom.kind === "fit") return "Vừa khung";
  if (zoom.kind === "fill") return "Lấp đầy";
  return `${Math.round(zoom.value * 100)}%`;
}

/**
 * Where the picture has been dragged to, clamped so it cannot be pulled off
 * the stage entirely.
 *
 * At or below the box size there is nowhere to go, so the offset collapses to
 * the middle — which is also what makes leaving a zoom put the frame back
 * where it was rather than somewhere the person has to hunt for.
 */
export function clampPan(
  pan: { x: number; y: number },
  zoom: Zoom,
  box: { width: number; height: number },
): { x: number; y: number } {
  const scale = scaleOf(zoom);
  if (scale <= 1) return { x: 0, y: 0 };

  const limitX = (box.width * (scale - 1)) / 2;
  const limitY = (box.height * (scale - 1)) / 2;
  return {
    x: Math.min(limitX, Math.max(-limitX, pan.x)),
    y: Math.min(limitY, Math.max(-limitY, pan.y)),
  };
}
