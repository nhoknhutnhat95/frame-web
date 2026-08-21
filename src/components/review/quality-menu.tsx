"use client";

import { Check, Loader2, Settings2, TriangleAlert } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatBytes } from "@/lib/format";
import { renditionProgress } from "@/lib/rendition-progress";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";

/**
 * Picking which copy of the video to play.
 *
 * The master is always offered and always first to exist; the smaller copies
 * appear once a worker has made them. While that is still running the menu says
 * so rather than showing nothing, because a version that has no alternatives
 * yet and one that will never have any look identical otherwise.
 */
export function QualityMenu({
  asset,
  quality,
  onChange,
  className,
}: {
  asset: AssetDto;
  /** Height being played, or null for the master. */
  quality: number | null;
  onChange: (height: number | null) => void;
  className?: string;
}) {
  const renditions = asset.renditions;
  const progress = renditionProgress(asset);
  const isWorking = progress === "working";

  // Nothing to choose between and nothing coming: the control would be a
  // dead end, so it is not drawn at all.
  if (progress === "none") return null;

  const current = renditions.find((rendition) => rendition.height === quality);
  const label = current ? `${current.height}p` : "Original";

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            className={cn(
              "flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium",
              className,
            )}
            aria-label={`Quality: ${label}`}
            data-testid="quality-menu"
          >
            {isWorking ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : progress === "stalled" ? (
              <TriangleAlert className="size-3 text-warning" aria-hidden />
            ) : (
              <Settings2 className="size-3" aria-hidden />
            )}
            {label}
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>
          {isWorking
            ? "Smaller versions are still being made"
            : progress === "stalled"
              ? "Smaller versions have not been made for this video"
              : "Playback quality"}
        </TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>Quality</DropdownMenuLabel>
        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={() => onChange(null)}>
          <Check
            className={cn("size-4", quality == null ? "opacity-100" : "opacity-0")}
            aria-hidden
          />
          Original
          {asset.height ? (
            <span className="ml-auto pl-2 text-xs text-muted-foreground">{asset.height}p</span>
          ) : null}
        </DropdownMenuItem>

        {renditions.map((rendition) => (
          <DropdownMenuItem key={rendition.height} onSelect={() => onChange(rendition.height)}>
            <Check
              className={cn("size-4", quality === rendition.height ? "opacity-100" : "opacity-0")}
              aria-hidden
            />
            {rendition.height}p
            <span className="ml-auto pl-2 text-xs text-muted-foreground">
              {formatBytes(rendition.byteSize)}
            </span>
          </DropdownMenuItem>
        ))}

        {isWorking ? (
          <DropdownMenuItem disabled>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Making smaller versions…
          </DropdownMenuItem>
        ) : null}

        {/* Long past when the encode would have finished, so the spinner would
            be promising something that is not coming. */}
        {progress === "stalled" ? (
          <DropdownMenuItem disabled>
            <TriangleAlert className="size-4" aria-hidden />
            No smaller versions yet
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
