/**
 * How the project board is drawn.
 *
 * Personal display preference, not part of the view: filters and the folder you
 * are standing in live in the URL so a link opens the same way for a colleague,
 * while card size and shape follow the person rather than the link. Flattening
 * folders is the exception and stays in the URL, because it changes which
 * videos are fetched rather than how they look.
 */

export type BoardLayout = "grid" | "list";
export type CardSize = "s" | "m" | "l";
export type CardAspect = "wide" | "square" | "portrait";
/** Whether a thumbnail is letterboxed inside its box or cropped to fill it. */
export type ThumbnailScale = "fit" | "fill";
export type TitleLines = 1 | 2;

export interface BoardAppearance {
  layout: BoardLayout;
  cardSize: CardSize;
  aspect: CardAspect;
  scale: ThumbnailScale;
  showInfo: boolean;
  titleLines: TitleLines;
}

export const DEFAULT_APPEARANCE: BoardAppearance = {
  layout: "grid",
  cardSize: "m",
  aspect: "wide",
  // Fit by default: a thumbnail that crops is lying about the framing, which is
  // the point of D025. Cropping is offered because a wall of letterboxed
  // verticals is hard to scan, but it is the choice, not the default.
  scale: "fit",
  showInfo: true,
  titleLines: 1,
};

const LAYOUTS: BoardLayout[] = ["grid", "list"];
const SIZES: CardSize[] = ["s", "m", "l"];
const ASPECTS: CardAspect[] = ["wide", "square", "portrait"];
const SCALES: ThumbnailScale[] = ["fit", "fill"];

/**
 * Reads whatever is in storage back into a usable shape.
 *
 * localStorage holds anything: a value from an older release, something
 * hand-edited, a half-written object. Every field falls back on its own, so one
 * bad entry costs that setting rather than the whole board.
 */
export function normalizeAppearance(raw: unknown): BoardAppearance {
  if (typeof raw !== "object" || raw === null) return DEFAULT_APPEARANCE;
  const value = raw as Partial<Record<keyof BoardAppearance, unknown>>;

  const pick = <T extends string>(candidate: unknown, allowed: T[], fallback: T): T =>
    allowed.includes(candidate as T) ? (candidate as T) : fallback;

  return {
    layout: pick(value.layout, LAYOUTS, DEFAULT_APPEARANCE.layout),
    cardSize: pick(value.cardSize, SIZES, DEFAULT_APPEARANCE.cardSize),
    aspect: pick(value.aspect, ASPECTS, DEFAULT_APPEARANCE.aspect),
    scale: pick(value.scale, SCALES, DEFAULT_APPEARANCE.scale),
    showInfo: typeof value.showInfo === "boolean" ? value.showInfo : DEFAULT_APPEARANCE.showInfo,
    titleLines: value.titleLines === 2 ? 2 : DEFAULT_APPEARANCE.titleLines,
  };
}

/**
 * Static class maps, never composed at runtime: Tailwind reads the source for
 * literal class names and would not emit anything built from a variable.
 */
export const GRID_COLUMNS: Record<CardSize, string> = {
  s: "grid-cols-[repeat(auto-fill,minmax(172px,1fr))]",
  m: "grid-cols-[repeat(auto-fill,minmax(248px,1fr))]",
  l: "grid-cols-[repeat(auto-fill,minmax(360px,1fr))]",
};

export const ASPECT_CLASS: Record<CardAspect, string> = {
  wide: "aspect-video",
  square: "aspect-square",
  portrait: "aspect-[9/16]",
};

/** The width of the thumbnail on a list row, at each card size. */
export const ROW_MEDIA_WIDTH: Record<CardSize, string> = {
  s: "w-28",
  m: "w-40",
  l: "w-56",
};

export const TITLE_CLAMP: Record<TitleLines, string> = {
  1: "truncate",
  2: "line-clamp-2",
};

export const ASPECT_RATIO: Record<CardAspect, number> = {
  wide: 16 / 9,
  square: 1,
  portrait: 9 / 16,
};
