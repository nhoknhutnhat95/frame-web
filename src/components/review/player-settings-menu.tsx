"use client";

import {
  Check,
  Download,
  Frame,
  Gauge,
  Grid2x2,
  ImageDown,
  Loader2,
  Maximize,
  Minimize,
  MonitorPlay,
  Settings,
  TriangleAlert,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GUIDE_LABELS, type GuideMode } from "@/components/review/stage-guides";
import { PLAYBACK_RATES } from "@/lib/constants";
import { formatBytes } from "@/lib/format";
import { renditionProgress } from "@/lib/rendition-progress";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";
import { ACTUAL_SIZE, FILL, FIT, zoomIn, zoomLabel, zoomOut, type Zoom } from "@/lib/player-zoom";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";

/**
 * Everything about how the video is shown, in one place.
 *
 * Quality, speed, zoom and guides were either separate buttons on the bar or
 * did not exist. Collected here they read as one question — "how am I watching
 * this" — and the bar keeps the controls that are about the playing itself.
 *
 * Every row does something; nothing is listed to look complete. Where a choice
 * has no options — a video with no smaller copies — the row says why rather
 * than opening onto nothing.
 */
export function PlayerSettingsMenu({
  asset,
  quality,
  onQualityChange,
  playbackRate,
  onRateChange,
  zoom,
  onZoomChange,
  guides,
  onGuidesChange,
  onDownloadStill,
  onSetThumbnail,
  isSavingThumbnail,
  canSetThumbnail,
  className,
}: {
  asset: AssetDto;
  quality: number | null;
  onQualityChange: (height: number | null) => void;
  playbackRate: number;
  onRateChange: (rate: number) => void;
  zoom: Zoom;
  onZoomChange: (zoom: Zoom) => void;
  guides: GuideMode;
  onGuidesChange: (mode: GuideMode) => void;
  onDownloadStill: () => void;
  onSetThumbnail: () => void;
  isSavingThumbnail: boolean;
  /** Only for somebody who may change the video's details. */
  canSetThumbnail: boolean;
  className?: string;
}) {
  // Which rows apply at all. Quality and speed belong to something that
  // plays; zoom, guides and grabbing a frame belong to something with a
  // picture. Sound has the first pair and none of the second; a still has the
  // second and none of the first.
  const capabilities = capabilitiesOf(mediaKindOf(asset));
  const canGrabFrame = capabilities.hasPicture && capabilities.hasTimeline;
  const progress = renditionProgress(asset);
  const current = asset.renditions.find((rendition) => rendition.height === quality);
  // A master no browser plays is never on offer and never the answer to
  // "what is playing"; until a copy exists this menu is not shown at all.
  const qualityLabel = current ? `${current.height}p` : asset.originalPlayable ? "Gốc" : "—";

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            className={className}
            aria-label="Cài đặt trình phát"
            data-testid="player-settings"
          >
            <Settings className="size-4" aria-hidden />
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Cài đặt</TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="end" side="top" className="min-w-56">
        {/* --- Quality ------------------------------------------------- */}
        {capabilities.hasRenditions ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <MonitorPlay aria-hidden />
              Chất lượng
              <span className="ml-auto flex items-center gap-1 pl-3 text-xs text-muted-foreground">
                {progress === "working" ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                ) : progress === "stalled" ? (
                  <TriangleAlert className="size-3 text-warning" aria-hidden />
                ) : null}
                {qualityLabel}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {asset.originalPlayable ? (
                <DropdownMenuItem onSelect={() => onQualityChange(null)}>
                  <Check
                    className={cn("size-4", quality == null ? "opacity-100" : "opacity-0")}
                    aria-hidden
                  />
                  Gốc
                  {asset.height ? (
                    <span className="ml-auto pl-3 text-xs text-muted-foreground">
                      {asset.height}p
                    </span>
                  ) : null}
                </DropdownMenuItem>
              ) : null}

              {asset.renditions.map((rendition) => (
                <DropdownMenuItem
                  key={rendition.height}
                  onSelect={() => onQualityChange(rendition.height)}
                >
                  <Check
                    className={cn(
                      "size-4",
                      quality === rendition.height ? "opacity-100" : "opacity-0",
                    )}
                    aria-hidden
                  />
                  {rendition.height}p
                  <span className="ml-auto pl-3 text-xs text-muted-foreground">
                    {formatBytes(rendition.byteSize)}
                  </span>
                </DropdownMenuItem>
              ))}

              {progress === "working" ? (
                <DropdownMenuItem disabled>
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Đang tạo các bản nhẹ hơn…
                </DropdownMenuItem>
              ) : null}
              {progress === "stalled" ? (
                <DropdownMenuItem disabled>
                  <TriangleAlert className="size-4" aria-hidden />
                  Chưa có bản nhẹ hơn nào
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        {/* --- Speed --------------------------------------------------- */}
        {capabilities.hasTimeline ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Gauge aria-hidden />
              Tốc độ
              <span className="ml-auto pl-3 text-xs text-muted-foreground">{playbackRate}×</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {PLAYBACK_RATES.map((rate) => (
                <DropdownMenuItem key={rate} onSelect={() => onRateChange(rate)}>
                  <Check
                    className={cn("size-4", playbackRate === rate ? "opacity-100" : "opacity-0")}
                    aria-hidden
                  />
                  {rate}×
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        {/* --- Guides -------------------------------------------------- */}
        {capabilities.hasPicture ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Grid2x2 aria-hidden />
              Đường dẫn hướng
              <span className="ml-auto pl-3 text-xs text-muted-foreground">
                {GUIDE_LABELS[guides]}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(Object.keys(GUIDE_LABELS) as GuideMode[]).map((mode) => (
                <DropdownMenuItem key={mode} onSelect={() => onGuidesChange(mode)}>
                  <Check
                    className={cn("size-4", guides === mode ? "opacity-100" : "opacity-0")}
                    aria-hidden
                  />
                  {GUIDE_LABELS[mode]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        {/* --- Zoom ---------------------------------------------------- */}
        {capabilities.hasPicture ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ZoomIn aria-hidden />
              Thu phóng
              <span className="ml-auto pl-3 text-xs text-muted-foreground">{zoomLabel(zoom)}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem aria-keyshortcuts="t" onSelect={() => onZoomChange(FIT)}>
                <Minimize aria-hidden />
                Vừa khung
                <DropdownMenuShortcut>T</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts="y" onSelect={() => onZoomChange(FILL)}>
                <Maximize aria-hidden />
                Lấp đầy
                <DropdownMenuShortcut>Y</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem aria-keyshortcuts="+" onSelect={() => onZoomChange(zoomIn(zoom))}>
                <ZoomIn aria-hidden />
                Phóng to
                <DropdownMenuShortcut>+</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts="-" onSelect={() => onZoomChange(zoomOut(zoom))}>
                <ZoomOut aria-hidden />
                Thu nhỏ
                <DropdownMenuShortcut>−</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem aria-keyshortcuts="0" onSelect={() => onZoomChange(ACTUAL_SIZE)}>
                <Frame aria-hidden />
                Về 100%
                <DropdownMenuShortcut>0</DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        {/* Both of these lift a single moment out of something that plays. A
            photograph has no moment to lift — it already is the frame, and the
            card menu's Download hands over the original file — so neither row
            is offered rather than offered and failing. */}
        {canGrabFrame ? <DropdownMenuSeparator /> : null}

        {canGrabFrame && canSetThumbnail ? (
          <DropdownMenuItem disabled={isSavingThumbnail} onSelect={onSetThumbnail}>
            {isSavingThumbnail ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <ImageDown aria-hidden />
            )}
            Đặt khung làm ảnh đại diện
          </DropdownMenuItem>
        ) : null}

        {canGrabFrame ? (
          <DropdownMenuItem onSelect={onDownloadStill}>
            <Download aria-hidden />
            Tải khung hình về
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
