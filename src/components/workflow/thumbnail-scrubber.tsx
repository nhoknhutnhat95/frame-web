"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import type { StoryboardDto } from "@/types/dto";
import type { ThumbnailScale } from "@/lib/board-appearance";

/**
 * Scrubbing a card's thumbnail by moving across it.
 *
 * The same sheet of frames the timeline previews, indexed by how far along the
 * thumbnail the pointer is — so a grid of cards can be searched by sweeping
 * over them rather than opening each one.
 *
 * Two things are deliberately not React state. The playhead moves with the
 * pointer, and re-rendering per pixel would repaint the sprite underneath it,
 * so its position is written straight to a CSS variable. The frame only
 * changes when the tile does, which is a few times across a card, so that one
 * is state.
 */
/**
 * Which side of the cell to pin, so it is fitted or filled rather than
 * stretched.
 *
 * `object-fit` is only available to replaced elements, and a cell of a sprite
 * sheet is a background — so the result CSS would work out for an image has to
 * be decided here. Both modes come from the same comparison, inverted: fitting
 * pins the side that leaves the cell inside the box, filling pins the other one
 * and lets the overflow be clipped.
 */
export function fitTile(
  tileWidth: number,
  tileHeight: number,
  cardAspect: number,
  mode: ThumbnailScale = "fit",
): { width: string; height: string } {
  const byWidth = { width: "100%", height: "auto" };
  const byHeight = { height: "100%", width: "auto" };

  if (!(tileWidth > 0) || !(tileHeight > 0) || !(cardAspect > 0)) return byWidth;

  const wider = tileWidth / tileHeight >= cardAspect;
  if (mode === "fill") return wider ? byHeight : byWidth;
  return wider ? byWidth : byHeight;
}

export function ThumbnailScrubber({
  posterUrl,
  storyboard,
  alt,
  cardAspect,
  scale = "fit",
  /** Suspended while the card is being dragged, where a pointer sweep is not a scrub. */
  disabled,
}: {
  posterUrl: string | null;
  storyboard: StoryboardDto | null;
  alt: string;
  /** The shape of the box this fills, which the person can change. */
  cardAspect: number;
  scale?: ThumbnailScale;
  disabled?: boolean;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [tile, setTile] = useState<number | null>(null);
  // Fetched on first approach rather than with the board: a grid of cards
  // would otherwise pull every sheet for videos nobody looked at.
  const [wantsSheet, setWantsSheet] = useState(false);
  const [sheetLoaded, setSheetLoaded] = useState(false);

  const canScrub = storyboard != null && !disabled;
  const isScrubbing = canScrub && sheetLoaded && tile != null;

  function track(event: React.PointerEvent<HTMLDivElement>) {
    if (!canScrub || !frameRef.current) return;
    if (!wantsSheet) setWantsSheet(true);

    const rect = frameRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));

    frameRef.current.style.setProperty("--playhead", `${ratio * 100}%`);

    const next = Math.min(storyboard!.count - 1, Math.floor(ratio * storyboard!.count));
    if (next !== tile) setTile(next);
  }

  return (
    <div
      ref={frameRef}
      className="absolute inset-0 overflow-hidden"
      onPointerMove={track}
      onPointerEnter={track}
      onPointerLeave={() => setTile(null)}
      data-scrubbing={isScrubbing ? "true" : "false"}
    >
      {isScrubbing ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <span
            className="block"
            data-testid="thumbnail-frame"
            data-tile={tile}
            style={{
              // Letterboxed, not stretched, for the same reason the poster is
              // contained: a thumbnail that reshapes the picture is lying about
              // the framing. The card's own aspect is known, so which side to
              // pin is a decision rather than a guess.
              ...fitTile(storyboard!.tileWidth, storyboard!.tileHeight, cardAspect, scale),
              aspectRatio: `${storyboard!.tileWidth} / ${storyboard!.tileHeight}`,
              backgroundImage: `url(${storyboard!.url})`,
              backgroundRepeat: "no-repeat",
              // Scaled so one cell fills this box, then offset to the cell.
              backgroundSize: `${storyboard!.columns * 100}% ${storyboard!.rows * 100}%`,
              backgroundPosition: `${
                storyboard!.columns > 1
                  ? ((tile % storyboard!.columns) / (storyboard!.columns - 1)) * 100
                  : 0
              }% ${
                storyboard!.rows > 1
                  ? (Math.floor(tile / storyboard!.columns) / (storyboard!.rows - 1)) * 100
                  : 0
              }%`,
            }}
            aria-hidden
          />
        </span>
      ) : posterUrl ? (
        <Image
          src={posterUrl}
          alt={alt}
          fill
          sizes="320px"
          // Contained by default: a thumbnail that crops is lying about the
          // framing, and for anything not 16:9 it crops savagely — a vertical
          // cut would show a sliver of its middle. Cropping is available, but
          // only because somebody asked for it.
          className={scale === "fill" ? "object-cover" : "object-contain"}
          loading="lazy"
          unoptimized
          // Chrome turns a dragged image into a file, which the page's upload
          // dropzone then reports as a skipped upload. The card starts its own
          // drag instead.
          draggable={false}
        />
      ) : null}

      {isScrubbing ? (
        <span
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-destructive"
          style={{ left: "var(--playhead, 0%)" }}
          aria-hidden
        />
      ) : null}

      {storyboard && wantsSheet ? (
        // eslint-disable-next-line @next/next/no-img-element -- preload only, never painted
        <img
          src={storyboard.url}
          alt=""
          hidden
          onLoad={() => setSheetLoaded(true)}
          onError={() => setSheetLoaded(false)}
        />
      ) : null}
    </div>
  );
}
