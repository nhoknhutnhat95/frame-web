"use client";

import { useState } from "react";
import {
  Check,
  ChevronUp,
  Clapperboard,
  Clock,
  Film,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  Volume1,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Timeline } from "@/components/review/timeline";
import { PlayerSettingsMenu } from "@/components/review/player-settings-menu";
import type { Zoom } from "@/lib/player-zoom";
import type { GuideMode } from "@/components/review/stage-guides";
import { TIME_FORMATS, type TimeFormat } from "@/lib/constants";
import { formatTimeByFormat, normalizeFps } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";
import type { AssetDto, CommentDto } from "@/types/dto";

const CONTROL_BUTTON =
  "flex size-8 items-center justify-center rounded-md text-white/70 transition-colors duration-150 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

const TIME_FORMAT_LABEL: Record<TimeFormat, string> = {
  frames: "Khung hình",
  standard: "Thường",
  timecode: "Timecode",
};

/** A picture for each way of reading the time, beside its name. */
export const TIME_FORMAT_ICON: Record<TimeFormat, LucideIcon> = {
  // A count of frames: the strip they come on.
  frames: Film,
  standard: Clock,
  // What a slate shows, and where timecode comes from on a shoot.
  timecode: Clapperboard,
};

interface VideoControlsProps {
  /** Height being played, or null for the master. */
  quality: number | null;
  onQualityChange: (height: number | null) => void;
  zoom: Zoom;
  onZoomChange: (zoom: Zoom) => void;
  guides: GuideMode;
  onGuidesChange: (mode: GuideMode) => void;
  onDownloadStill: () => void;
  onSetThumbnail: () => void;
  isSavingThumbnail: boolean;
  canSetThumbnail: boolean;
  asset: AssetDto;
  currentTimeMs: number;
  durationMs: number;
  bufferedEndMs: number;
  isPlaying: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  isLooping: boolean;
  isFullscreen: boolean;
  timeFormat: TimeFormat;
  comments: CommentDto[];
  selectedCommentId: string | null;
  onTogglePlay: () => void;
  onSeek: (timeMs: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onRateChange: (rate: number) => void;
  onToggleLoop: () => void;
  onToggleFullscreen: () => void;
  onTimeFormatChange: (format: TimeFormat) => void;
  onSelectComment: (comment: CommentDto) => void;
}

export function VideoControls({
  quality,
  onQualityChange,
  zoom,
  onZoomChange,
  guides,
  onGuidesChange,
  onDownloadStill,
  onSetThumbnail,
  isSavingThumbnail,
  canSetThumbnail,
  asset,
  currentTimeMs,
  durationMs,
  bufferedEndMs,
  isPlaying,
  volume,
  isMuted,
  playbackRate,
  isLooping,
  isFullscreen,
  timeFormat,
  comments,
  selectedCommentId,
  onTogglePlay,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onRateChange,
  onToggleLoop,
  onToggleFullscreen,
  onTimeFormatChange,
  onSelectComment,
}: VideoControlsProps) {
  const [volumeOpen, setVolumeOpen] = useState(false);
  const fps = normalizeFps(asset.fps);
  const effectiveDuration = durationMs > 0 ? durationMs : (asset.durationMs ?? 0);

  const VolumeIcon = isMuted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  // A still has no length, so everything about moving through it — the
  // timeline, the transport, the volume, the clock — is not disabled but
  // absent. A row of dead buttons would only invite people to press them.
  const capabilities = capabilitiesOf(mediaKindOf(asset));

  return (
    <div className="flex shrink-0 flex-col gap-1 bg-stage px-3 pt-1 pb-2">
      {capabilities.hasTimeline ? (
        <Timeline
          currentTimeMs={currentTimeMs}
          durationMs={effectiveDuration}
          bufferedEndMs={bufferedEndMs}
          comments={comments}
          selectedCommentId={selectedCommentId}
          onSeek={onSeek}
          onSelectComment={onSelectComment}
        />
      ) : null}

      <div className="flex items-center gap-1">
        {capabilities.hasTimeline ? (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  className={CONTROL_BUTTON}
                  aria-label={isPlaying ? "Tạm dừng" : "Phát"}
                >
                  {isPlaying ? (
                    <Pause className="size-4 fill-current" aria-hidden />
                  ) : (
                    <Play className="size-4 fill-current" aria-hidden />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>{isPlaying ? "Tạm dừng" : "Phát"} (Space)</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleLoop}
                  aria-pressed={isLooping}
                  className={cn(CONTROL_BUTTON, isLooping && "text-primary hover:text-primary")}
                  aria-label="Phát lặp"
                >
                  <Repeat className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>Lặp</TooltipContent>
            </Tooltip>

            <Popover open={volumeOpen} onOpenChange={setVolumeOpen}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger
                    className={CONTROL_BUTTON}
                    aria-label={isMuted ? "Bật tiếng" : "Tắt tiếng hoặc chỉnh âm lượng"}
                  >
                    <VolumeIcon className="size-4" aria-hidden />
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>Âm lượng (M để tắt tiếng)</TooltipContent>
              </Tooltip>
              <PopoverContent side="top" className="w-44">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-label={isMuted ? "Bật tiếng" : "Tắt tiếng"}
                    className="rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <VolumeIcon className="size-4" aria-hidden />
                  </button>
                  <Slider
                    value={[isMuted ? 0 : Math.round(volume * 100)]}
                    max={100}
                    step={1}
                    aria-label="Âm lượng"
                    onValueChange={([next]) => onVolumeChange(next / 100)}
                    className="flex-1"
                  />
                  <span className="w-8 text-right font-mono text-xs text-muted-foreground">
                    {isMuted ? 0 : Math.round(volume * 100)}
                  </span>
                </div>
              </PopoverContent>
            </Popover>
          </>
        ) : null}

        <div className="flex flex-1 items-center justify-center">
          {capabilities.hasTimeline ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-xs text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  aria-label={`Định dạng thời gian: ${TIME_FORMAT_LABEL[timeFormat]}. Đổi định dạng`}
                >
                  <span>
                    {formatTimeByFormat(timeFormat, currentTimeMs, fps, effectiveDuration)}
                  </span>
                  <ChevronUp className="size-3 opacity-60" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="center" side="top">
                  <DropdownMenuLabel>Kiểu hiển thị thời gian</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {TIME_FORMATS.map((format) => {
                    const Icon = TIME_FORMAT_ICON[format];
                    return (
                      <DropdownMenuItem key={format} onSelect={() => onTimeFormatChange(format)}>
                        <Icon aria-hidden />
                        {TIME_FORMAT_LABEL[format]}
                        {/* At the end, so the pictures keep one column. */}
                        <Check
                          className={cn(
                            "ml-auto size-4",
                            timeFormat === format ? "opacity-100" : "opacity-0",
                          )}
                          aria-hidden
                        />
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>

              {asset.isVariableFrameRate ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="ml-2 cursor-help rounded bg-white/10 px-1 py-0.5 text-[10px] text-white/70">
                      VFR
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-64">
                    Video này có tốc độ khung hình thay đổi. Số khung và timecode chỉ là xấp xỉ,
                    tính theo mức trung bình {fps.toFixed(3)} fps.
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </>
          ) : null}
        </div>

        {/* Every row in the gear belongs to a picture, a timeline or a
            rendition ladder. A script has none of the three, so the menu would
            open on nothing — and a control that does nothing is worse than one
            that is not there. */}
        {capabilities.hasPicture || capabilities.hasTimeline || capabilities.hasRenditions ? (
          <PlayerSettingsMenu
            asset={asset}
            quality={quality}
            onQualityChange={onQualityChange}
            playbackRate={playbackRate}
            onRateChange={onRateChange}
            zoom={zoom}
            onZoomChange={onZoomChange}
            guides={guides}
            onGuidesChange={onGuidesChange}
            onDownloadStill={onDownloadStill}
            onSetThumbnail={onSetThumbnail}
            isSavingThumbnail={isSavingThumbnail}
            canSetThumbnail={canSetThumbnail}
            className={CONTROL_BUTTON}
          />
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={CONTROL_BUTTON}
              aria-label={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
            >
              {isFullscreen ? (
                <Minimize className="size-4" aria-hidden />
              ) : (
                <Maximize className="size-4" aria-hidden />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent>Toàn màn hình (F)</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
