"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Five stars showing what the team thought, and taking what you think.
 *
 * The stars are drawn to the *average*, not to your own score — that is the
 * number the column is for, and one person's opinion of a cut is less useful
 * than four people's. Your own score lives in the tooltip and in what clicking
 * does, so the two never fight over the same pixels.
 *
 * Clicking the star you already gave clears your score rather than setting it
 * again. Without that there is no way to take back a rating, and a wrong one
 * drags the average for good.
 *
 * The summary is a plain `title` rather than a styled tooltip on purpose. A
 * Radix tooltip trigger wrapping five buttons puts one interactive element
 * inside another, which reads badly to assistive technology and — measurably —
 * made the stars unclickable to anything driving the page: every attempt came
 * back "element is not enabled" against a button whose `disabled` was false.
 */

const STARS = [1, 2, 3, 4, 5];

export interface RatingValue {
  average: number | null;
  count: number;
  mine: number | null;
}

export function RatingStars({
  rating,
  canRate,
  onRate,
  className,
}: {
  rating: RatingValue;
  canRate: boolean;
  /** `null` withdraws the viewer's own score. */
  onRate: (value: number | null) => void;
  className?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Hovering previews what you are about to give; otherwise the average stands.
  const shown = hovered ?? (rating.average == null ? 0 : Math.round(rating.average));

  const label =
    rating.count === 0
      ? "Not rated yet"
      : `${rating.average!.toFixed(1)} from ${rating.count} ${rating.count === 1 ? "rating" : "ratings"}` +
        (rating.mine == null ? "" : ` · you gave ${rating.mine}`);

  return (
    <span
      className={cn("flex items-center", className)}
      title={label}
      aria-label={`Rating: ${label}`}
      data-testid="rating-stars"
      data-average={rating.average == null ? "" : String(rating.average)}
      data-mine={rating.mine == null ? "" : String(rating.mine)}
      onMouseLeave={() => setHovered(null)}
    >
      {STARS.map((value) => {
        const filled = value <= shown;
        const star = (
          <Star
            className={cn(
              "size-3.5 transition-colors duration-100",
              filled ? "fill-warning text-warning" : "text-muted-foreground/40",
              hovered != null && "fill-warning text-warning",
              hovered != null && value > hovered && "fill-none text-muted-foreground/40",
            )}
            aria-hidden
          />
        );

        if (!canRate) return <span key={value}>{star}</span>;

        return (
          <button
            key={value}
            type="button"
            disabled={isSaving}
            aria-label={
              rating.mine === value ? `Clear your rating of ${value}` : `Rate ${value} out of 5`
            }
            aria-pressed={rating.mine != null && value <= rating.mine}
            onMouseEnter={() => setHovered(value)}
            onFocus={() => setHovered(value)}
            onBlur={() => setHovered(null)}
            onClick={(event) => {
              // The row is a link and the group may sit inside a card that
              // takes its own clicks; neither should fire because somebody
              // scored something.
              event.preventDefault();
              event.stopPropagation();
              setIsSaving(true);
              try {
                onRate(rating.mine === value ? null : value);
              } finally {
                setIsSaving(false);
              }
            }}
            // A box around the icon rather than the icon itself. Wrapped tight,
            // the target was fourteen pixels square and its centre landed on
            // the star's own path — fine to click while the star was hollow,
            // and not once it had a fill.
            className="flex size-5 items-center justify-center rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
          >
            {star}
          </button>
        );
      })}
    </span>
  );
}
