"use client";

import { Loader2, Music, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";

/**
 * The stage for something you listen to.
 *
 * There is no picture, so there is nothing to zoom, nothing to draw on and no
 * frame to grab. What replaces it is the waveform: the one thing about a sound
 * that can be seen, drawn across the whole duration with the played part
 * tinted, so a reviewer can see where they are and where the quiet stretch they
 * want to talk about begins.
 *
 * The element that actually plays is a `video` rather than an `audio` tag. That
 * looks odd and is deliberate: a video element plays an audio-only file
 * perfectly well, and using it means the clock, the seeking, the volume, the
 * playback rate and the keyboard shortcuts are the same code for both kinds
 * rather than two implementations that drift. It is invisible either way,
 * because our own controls drive it.
 */
export function AudioStage({
  asset,
  streamUrl,
  videoRef,
  currentTimeMs,
  durationMs,
  isPlaying,
  onTogglePlay,
  onLoadedMetadata,
  onVideoError,
  hasError,
}: {
  asset: AssetDto;
  streamUrl: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  currentTimeMs: number;
  durationMs: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onLoadedMetadata?: () => void;
  onVideoError: () => void;
  hasError: boolean;
}) {
  const progress = durationMs > 0 ? Math.min(1, Math.max(0, currentTimeMs / durationMs)) : 0;

  return (
    <div
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stage"
      data-testid="audio-stage"
      data-playing={isPlaying ? "true" : "false"}
    >
      <video
        ref={videoRef}
        src={streamUrl}
        preload="metadata"
        playsInline
        controls={false}
        onLoadedMetadata={() => onLoadedMetadata?.()}
        onError={onVideoError}
        className="sr-only"
        data-testid="review-video"
      />

      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="flex w-full max-w-3xl flex-col items-center gap-6 px-8 focus-visible:outline-none"
      >
        {asset.waveform ? (
          <span className="relative block w-full" data-testid="audio-waveform">
            {/* The waveform is a white-on-transparent PNG, used as a mask so it
                takes the theme's colour rather than carrying its own. Two
                copies: a dim one for the whole file, a bright one clipped to
                how far playback has got. */}
            <span
              aria-hidden
              className="block w-full bg-muted-foreground/35"
              style={{
                height: 120,
                maskImage: `url(${asset.waveform.url})`,
                WebkitMaskImage: `url(${asset.waveform.url})`,
                maskSize: "100% 100%",
                WebkitMaskSize: "100% 100%",
                maskRepeat: "no-repeat",
                WebkitMaskRepeat: "no-repeat",
              }}
            />
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 block overflow-hidden"
              style={{ width: `${progress * 100}%` }}
            >
              <span
                className="block bg-primary"
                style={{
                  height: 120,
                  width: `${progress > 0 ? 100 / progress : 100}%`,
                  maskImage: `url(${asset.waveform.url})`,
                  WebkitMaskImage: `url(${asset.waveform.url})`,
                  maskSize: "100% 100%",
                  WebkitMaskSize: "100% 100%",
                  maskRepeat: "no-repeat",
                  WebkitMaskRepeat: "no-repeat",
                }}
              />
            </span>
          </span>
        ) : (
          // No waveform: either it failed to render, or this version predates
          // them. Say nothing about it — the file still plays, and a broken
          // image would be the only thing wrong on the screen.
          <span className="flex h-[120px] w-full items-center justify-center">
            <Music className="size-8 text-muted-foreground" aria-hidden />
          </span>
        )}

        <span
          className={cn(
            "max-w-full truncate text-sm",
            isPlaying ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {asset.displayName}
        </span>
      </button>

      {hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95 px-6 text-center">
          <TriangleAlert className="size-7 text-destructive" aria-hidden />
          <p className="text-base font-medium">This audio could not be played</p>
          <p className="max-w-md text-sm text-muted-foreground">
            {asset.errorMessage ??
              "The file may have been removed from the server, or its format is not supported by this browser."}
          </p>
        </div>
      ) : null}

      {asset.status !== "ready" && !hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">Preparing this audio…</p>
        </div>
      ) : null}
    </div>
  );
}
