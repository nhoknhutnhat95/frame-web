"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, GripHorizontal, X, ZoomIn, ZoomOut } from "lucide-react";
import { ScriptStage } from "@/components/review/script-stage";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ScriptSourceDto } from "@/types/workflow-dto";

/**
 * The script, floating over whatever is being reviewed.
 *
 * Deliberately not a modal. The point of having the words on screen is to read
 * them *against* the cut — so the overlay that would grey out the player, and
 * the focus trap that would stop you scrubbing it, are exactly what must not be
 * here. It floats, it moves, and everything underneath keeps working.
 *
 * Read-only. Comments belong to the thing being reviewed, not to the script
 * being read against it; the script has its own page for that, and the header
 * links to it.
 *
 * The panel moves by writing `left`/`top` straight onto the node rather than
 * through state. A document is expensive to re-render, and `docx-preview` owns
 * that DOM — putting the position in React would re-run the render on every
 * pointer move and fight the renderer for the same paragraphs.
 */

const WIDTH = 720;

/**
 * What the zoom buttons step through.
 *
 * 1 is the page drawn to fit the panel, which is where it opens; the steps
 * below it are for skimming the shape of a long document, the ones above for
 * reading it at a comfortable size in a narrow window.
 */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Clear of the app's left rail, which is a strip of controls like any other. */
const OPENS_AT_X = 80;
/** Kept on screen, so a panel pushed to the edge can always be grabbed back. */
const HANDLE_VISIBLE = 140;

/**
 * Where it was last left.
 *
 * Module scope because there is one script panel per screen and the position is
 * a property of this session's window arrangement, not of any one asset: moving
 * it aside and opening it again on the next asset should find it where it was
 * put. Nothing outside this file reads it, and it resets with the tab.
 */
let lastPosition: { x: number; y: number } | null = null;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

export function ScriptWindow({
  script,
  projectId,
  onClose,
}: {
  script: ScriptSourceDto;
  projectId: string;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const panelRef = useRef<HTMLDivElement>(null);
  /** Pointer offset inside the handle, so the panel does not jump on grab. */
  const grabRef = useRef<{ dx: number; dy: number } | null>(null);

  const moveTo = useCallback((x: number, y: number) => {
    const panel = panelRef.current;
    if (!panel) return;
    const placed = {
      x: clamp(x, HANDLE_VISIBLE - panel.offsetWidth, window.innerWidth - HANDLE_VISIBLE),
      y: clamp(y, 0, window.innerHeight - 40),
    };
    lastPosition = placed;
    panel.style.left = `${placed.x}px`;
    panel.style.top = `${placed.y}px`;
  }, []);

  /**
   * Placed as it mounts, not in an effect.
   *
   * The first paint has to have a position already — a panel that appears at
   * the top left and hops somewhere else is worse than one that simply opens
   * where it belongs.
   *
   * It opens on the left. Somewhere has to be covered, and the right holds the
   * comment rail and its composer: covering a control somebody is reaching for
   * is worse than covering part of a picture they can still see around, and can
   * drag this off in one motion.
   */
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      panelRef.current = node;
      if (!node) return;

      const start = lastPosition ?? { x: OPENS_AT_X, y: 96 };
      moveTo(start.x, start.y);
    },
    [moveTo],
  );

  return (
    <div
      ref={attach}
      role="dialog"
      aria-label={`Script: ${script.title}`}
      data-testid="script-window"
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-2xl"
      style={{ width: `min(${WIDTH}px, calc(100vw - 32px))`, height: "min(70vh, 720px)" }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div
        // The whole strip drags, so there is no small target to find.
        data-testid="script-window-handle"
        className="flex shrink-0 cursor-grab items-center gap-2 border-b border-border bg-panel-elevated px-2 py-1.5 select-none active:cursor-grabbing"
        onPointerDown={(event) => {
          // Only the handle itself: the buttons sitting in it are not a grip.
          if (event.target !== event.currentTarget && !(event.target as HTMLElement).dataset.grip) {
            return;
          }
          const panel = panelRef.current;
          if (!panel) return;
          const box = panel.getBoundingClientRect();
          grabRef.current = { dx: event.clientX - box.left, dy: event.clientY - box.top };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const grab = grabRef.current;
          if (!grab) return;
          moveTo(event.clientX - grab.dx, event.clientY - grab.dy);
        }}
        onPointerUp={(event) => {
          grabRef.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          grabRef.current = null;
        }}
      >
        <GripHorizontal
          className="size-4 shrink-0 text-muted-foreground"
          data-grip="true"
          aria-hidden
        />

        <p className="min-w-0 flex-1 truncate text-xs font-medium" data-grip="true">
          {script.title}
          <span className="ml-1.5 font-normal text-muted-foreground">
            v{script.versionNumber}
            {script.isApproved ? " · Approved" : ""}
          </span>
        </p>

        {/* Moving it with the keyboard, for anybody who cannot drag. */}
        <button
          type="button"
          aria-label="Move the script panel with the arrow keys"
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onKeyDown={(event) => {
            const step = event.shiftKey ? 64 : 16;
            const nudge: Record<string, [number, number]> = {
              ArrowLeft: [-step, 0],
              ArrowRight: [step, 0],
              ArrowUp: [0, -step],
              ArrowDown: [0, step],
            };
            const delta = nudge[event.key];
            const panel = panelRef.current;
            if (!delta || !panel) return;
            event.preventDefault();
            const box = panel.getBoundingClientRect();
            moveTo(box.left + delta[0], box.top + delta[1]);
          }}
        >
          <GripHorizontal className="size-3.5" aria-hidden />
        </button>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => setZoom((at) => ZOOM_STEPS[Math.max(0, ZOOM_STEPS.indexOf(at) - 1)])}
            disabled={zoom === ZOOM_STEPS[0]}
            aria-label="Zoom out"
            className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35"
          >
            <ZoomOut className="size-3.5" aria-hidden />
          </button>

          {/* The number is the way back: a reader who has zoomed somewhere odd
              should not have to count clicks to undo it. */}
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Fit the script to the panel"
            className="min-w-11 rounded px-1 text-center font-mono text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() =>
              setZoom((at) =>
                ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, ZOOM_STEPS.indexOf(at) + 1)],
              )
            }
            disabled={zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            aria-label="Zoom in"
            className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35"
          >
            <ZoomIn className="size-3.5" aria-hidden />
          </button>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={`/projects/${projectId}/videos/${script.videoId}`}
              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label="Open the script's own page"
            >
              <ExternalLink className="size-3.5" aria-hidden />
            </Link>
          </TooltipTrigger>
          <TooltipContent>Open the script to comment on it</TooltipContent>
        </Tooltip>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close the script"
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-panel hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {/* Nothing to select, nothing to write: the reader is here to read.
            `ScriptStage` draws the document either way, so the read-only case
            is the same renderer with its interaction turned off rather than a
            second viewer that could drift from it. */}
        <ScriptStage
          asset={script.asset}
          comments={[]}
          selectedCommentId={null}
          pendingAnchor={null}
          onAnchorChange={() => {}}
          onSelectComment={() => {}}
          canComment={false}
          zoom={zoom}
          compact
        />
      </div>
    </div>
  );
}
