"use client";

import { useCallback, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatStandardTime } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import type { CommentDto } from "@/types/dto";

interface TimelineProps {
  currentTimeMs: number;
  durationMs: number;
  bufferedEndMs: number;
  comments: CommentDto[];
  selectedCommentId: string | null;
  onSeek: (timeMs: number) => void;
  onSelectComment: (comment: CommentDto) => void;
}

/**
 * Scrubber with buffered range and comment markers.
 *
 * The bar itself is a real slider for keyboard users; markers sit above it as
 * separate buttons so each has its own hit target and accessible name.
 */
export function Timeline({
  currentTimeMs,
  durationMs,
  bufferedEndMs,
  comments,
  selectedCommentId,
  onSeek,
  onSelectComment,
}: TimelineProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const percentOf = (ms: number) =>
    durationMs > 0 ? Math.min(100, Math.max(0, (ms / durationMs) * 100)) : 0;

  const timeAtClientX = useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track || durationMs <= 0) return 0;
      const rect = track.getBoundingClientRect();
      const ratio = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
      return Math.min(durationMs, Math.max(0, ratio * durationMs));
    },
    [durationMs],
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsScrubbing(true);
    onSeek(timeAtClientX(event.clientX));
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const ms = timeAtClientX(event.clientX);
    setHoverMs(ms);
    if (isScrubbing) onSeek(ms);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setIsScrubbing(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    const step = event.shiftKey ? 1000 : 5000;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onSeek(Math.max(0, currentTimeMs - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onSeek(Math.min(durationMs, currentTimeMs + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      onSeek(0);
    } else if (event.key === "End") {
      event.preventDefault();
      onSeek(durationMs);
    }
  };

  return (
    <div className="relative w-full select-none">
      {/* Markers sit in their own 16px band above the bar so their hit targets
          never fight with scrubbing. */}
      <div className="relative h-4">
        {durationMs > 0
          ? comments.map((comment) => {
              const isSelected = comment.id === selectedCommentId;
              const label = `${comment.author.name} at ${formatStandardTime(comment.timeMs)}${
                comment.body ? `: ${comment.body.slice(0, 60)}` : ""
              }`;
              return (
                <Tooltip key={comment.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => onSelectComment(comment)}
                      aria-label={label}
                      style={{ left: `${percentOf(comment.timeMs)}%` }}
                      className="absolute bottom-0 flex h-4 w-4 -translate-x-1/2 items-end justify-center focus-visible:outline-none"
                    >
                      <span
                        className={cn(
                          "size-2 rounded-full border transition-all duration-150",
                          comment.status === "resolved"
                            ? "border-success bg-success/70"
                            : "border-white/70 bg-white",
                          isSelected && "size-2.5 ring-2 ring-primary",
                        )}
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-64">
                    <p className="text-xs font-medium">
                      {comment.author.name} · {formatStandardTime(comment.timeMs)}
                    </p>
                    {comment.body ? (
                      <p className="mt-0.5 line-clamp-2 text-xs">{comment.body}</p>
                    ) : (
                      <p className="mt-0.5 text-xs text-muted-foreground">Nét vẽ</p>
                    )}
                  </TooltipContent>
                </Tooltip>
              );
            })
          : null}
      </div>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Tua"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs)}
        aria-valuenow={Math.round(currentTimeMs)}
        aria-valuetext={`${formatStandardTime(currentTimeMs)} trên ${formatStandardTime(durationMs)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => setHoverMs(null)}
        onKeyDown={handleKeyDown}
        className="group relative h-4 cursor-pointer touch-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/15">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-white/25"
            style={{ width: `${percentOf(bufferedEndMs)}%` }}
          />
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-primary"
            style={{ width: `${percentOf(currentTimeMs)}%` }}
          />
        </div>

        <span
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ left: `${percentOf(currentTimeMs)}%` }}
          aria-hidden
        />

        {hoverMs != null && durationMs > 0 ? (
          <HoverTime hoverMs={hoverMs} leftPercent={percentOf(hoverMs)} />
        ) : null}
      </div>
    </div>
  );
}

/**
 * The time under the cursor, above the bar.
 *
 * It used to sit beneath a frame from the storyboard; that strip is gone (see
 * D137), and this is what a version without one always showed. Centred on the
 * cursor it hung half off the player at either end, over the sidebar on one
 * side and the comment panel on the other, so it is slid back by as much of
 * its own width as the cursor is along the bar: centred in the middle, flush
 * with the bar's ends at its ends, without having to measure itself.
 */
function HoverTime({ hoverMs, leftPercent }: { hoverMs: number; leftPercent: number }) {
  return (
    <span
      className="pointer-events-none absolute bottom-full mb-2 rounded border border-border bg-popover px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap text-popover-foreground"
      style={{ left: `${leftPercent}%`, transform: `translateX(-${leftPercent}%)` }}
      data-testid="hover-time"
      aria-hidden
    >
      {formatStandardTime(hoverMs)}
    </span>
  );
}
