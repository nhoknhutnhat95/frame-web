"use client";

import Image from "next/image";
import { Film, Folder } from "lucide-react";

/**
 * What the cursor carries while something is being dragged.
 *
 * Left alone, the browser drags a translucent snapshot of the whole element —
 * here that is the thumbnail, the title, the byline and the status panel, a
 * slab tall enough to cover the folder you are aiming at. A small chip of the
 * poster says the same thing and leaves the target visible.
 *
 * It has to be a real, laid-out node: `setDragImage` snapshots synchronously at
 * `dragstart`, so nothing hidden with `display:none` or `opacity:0` will do.
 * Parking it off-screen is what keeps it out of the page while still rendered.
 */

export const DRAG_PREVIEW_SIZE = 96;

export function DragPreview({
  posterUrl,
  badge,
  caption,
  count,
  isFolder,
  ref,
}: {
  posterUrl: string | null;
  /** Version number, or the folder's item count. */
  badge?: string | null;
  /** Duration, or the folder name. */
  caption?: string | null;
  /** Shown instead of the badge when a whole selection is moving. */
  count?: number;
  isFolder?: boolean;
  ref: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      aria-hidden
      // Off-screen rather than hidden: the browser has to be able to paint it.
      className="pointer-events-none fixed -top-[9999px] -left-[9999px] overflow-hidden rounded-lg bg-panel shadow-lg ring-1 ring-foreground/20"
      style={{ width: DRAG_PREVIEW_SIZE, height: DRAG_PREVIEW_SIZE }}
    >
      {posterUrl ? (
        <Image
          src={posterUrl}
          alt=""
          fill
          sizes="96px"
          className="object-cover"
          unoptimized
          draggable={false}
        />
      ) : (
        <span className="flex size-full items-center justify-center">
          {isFolder ? (
            <Folder className="size-8 text-muted-foreground" aria-hidden />
          ) : (
            <Film className="size-8 text-muted-foreground" aria-hidden />
          )}
        </span>
      )}

      {count && count > 1 ? (
        <span className="absolute inset-0 flex items-center justify-center bg-background/70 text-sm font-semibold">
          {count} items
        </span>
      ) : (
        <>
          {badge ? (
            <span className="absolute top-1 right-1 rounded bg-background/85 px-1 py-0.5 font-mono text-[10px] leading-none">
              {badge}
            </span>
          ) : null}
          {caption ? (
            <span className="absolute right-1 bottom-1 left-1 truncate rounded bg-background/85 px-1 py-0.5 text-center font-mono text-[10px] leading-none">
              {caption}
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}
