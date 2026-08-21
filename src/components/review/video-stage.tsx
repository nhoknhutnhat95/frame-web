"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, Play, TriangleAlert } from "lucide-react";
import { AnnotationShapes } from "@/components/annotations/annotation-shapes";
import { useElementSize } from "@/hooks/use-element-size";
import { computeRenderedRect } from "@/lib/annotation";
import { cn } from "@/lib/utils";
import { assessCodec } from "@/lib/media-probe";
import { RISKY_CODEC_WARNING } from "@/lib/constants";
import type { DrawingState } from "@/hooks/use-drawing";
import type { AnnotationShape } from "@/schemas/annotation";
import type { AssetDto } from "@/types/dto";

interface VideoStageProps {
  asset: AssetDto;
  streamUrl: string;
  posterUrl: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  isDrawing: boolean;
  drawing: DrawingState;
  /** Shapes of the currently selected comment, shown read-only. */
  selectedShapes: AnnotationShape[];
  onTogglePlay: () => void;
  onVideoError: () => void;
  /** Fired whenever a source is ready, including after a quality change. */
  onLoadedMetadata?: () => void;
  hasError: boolean;
}

/**
 * The video and its annotation overlay.
 *
 * The overlay is an SVG sized to the container, but every coordinate is mapped
 * through the *rendered video rectangle* so drawings stay pinned to the picture
 * rather than the box, whatever the window size or fullscreen state.
 */
export function VideoStage({
  asset,
  streamUrl,
  posterUrl,
  videoRef,
  isPlaying,
  isDrawing,
  drawing,
  selectedShapes,
  onTogglePlay,
  onVideoError,
  onLoadedMetadata,
  hasError,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(containerRef);

  // ffprobe usually gives us the dimensions up front. When it could not (an
  // asset still processing, or a probe that reported no size) the element
  // reports its own once metadata loads.
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);

  const intrinsic = useMemo(
    () => ({
      width: asset.width ?? measured?.width ?? 16,
      height: asset.height ?? measured?.height ?? 9,
    }),
    [asset.width, asset.height, measured],
  );

  const rect = useMemo(() => computeRenderedRect(size, intrinsic), [size, intrinsic]);

  const pointFromEvent = (event: React.PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const overlayShapes = isDrawing ? drawing.shapes : selectedShapes;

  return (
    <div
      ref={containerRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-stage"
      data-testid="video-stage"
    >
      <video
        ref={videoRef}
        src={streamUrl}
        poster={posterUrl ?? undefined}
        preload="metadata"
        playsInline
        controls={false}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            setMeasured({ width: video.videoWidth, height: video.videoHeight });
          }
          onLoadedMetadata?.();
        }}
        onError={onVideoError}
        className="absolute inset-0 size-full object-contain"
        data-testid="review-video"
      />

      {/* Click-to-play only when not drawing, so a stroke never toggles playback. */}
      {!isDrawing && !hasError ? (
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? "Pause" : "Play"}
          className="absolute inset-0 flex items-center justify-center focus-visible:outline-none"
        >
          {!isPlaying ? (
            <span className="flex size-16 items-center justify-center rounded-full bg-background/70 backdrop-blur-sm transition-transform duration-150 hover:scale-105">
              <Play className="size-6 translate-x-0.5 fill-current" aria-hidden />
            </span>
          ) : null}
        </button>
      ) : null}

      <svg
        className={cn(
          "absolute inset-0 size-full",
          isDrawing ? "cursor-crosshair touch-none" : "pointer-events-none",
        )}
        width={size.width}
        height={size.height}
        viewBox={`0 0 ${Math.max(1, size.width)} ${Math.max(1, size.height)}`}
        role={isDrawing ? "application" : "presentation"}
        aria-label={isDrawing ? "Drawing canvas" : undefined}
        onPointerDown={
          isDrawing
            ? (event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                drawing.beginStroke(pointFromEvent(event), rect);
              }
            : undefined
        }
        onPointerMove={
          isDrawing ? (event) => drawing.extendStroke(pointFromEvent(event), rect) : undefined
        }
        onPointerUp={
          isDrawing
            ? (event) => {
                event.currentTarget.releasePointerCapture(event.pointerId);
                drawing.endStroke();
              }
            : undefined
        }
        onPointerCancel={isDrawing ? () => drawing.endStroke() : undefined}
      >
        <AnnotationShapes shapes={overlayShapes} rect={rect} idPrefix="stage" />
        {isDrawing && drawing.draft ? (
          <AnnotationShapes shapes={[drawing.draft]} rect={rect} idPrefix="draft" opacity={0.85} />
        ) : null}
      </svg>

      {hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95 px-6 text-center">
          <TriangleAlert className="size-7 text-destructive" aria-hidden />
          <p className="text-base font-medium">This video could not be played</p>
          <p className="max-w-md text-sm text-muted-foreground">
            {asset.errorMessage ??
              // A codec this app accepts but this device cannot decode is the
              // likeliest cause, and the reviewer can do nothing about it
              // except tell whoever uploaded it.
              (assessCodec(asset.videoCodec) === "risky"
                ? `This video is ${asset.videoCodec?.toUpperCase()}. ${RISKY_CODEC_WARNING}`
                : "The file may have been removed from the server, or its format is not supported by this browser.")}
          </p>
        </div>
      ) : null}

      {asset.status !== "ready" && !hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">Preparing this video…</p>
        </div>
      ) : null}
    </div>
  );
}
