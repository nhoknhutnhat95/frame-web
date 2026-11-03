"use client";

import { useMemo, useRef, useState } from "react";
import { Loader2, Play, TriangleAlert } from "lucide-react";
import { AnnotationShapes } from "@/components/annotations/annotation-shapes";
import { useElementSize } from "@/hooks/use-element-size";
import { computeRenderedRect } from "@/lib/annotation";
import { cn } from "@/lib/utils";
import { clampPan, isZoomed, scaleOf, type Zoom } from "@/lib/player-zoom";
import { StageGuides, type GuideMode } from "@/components/review/stage-guides";
import { assessCodec } from "@/lib/media-probe";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";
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
  zoom: Zoom;
  /** Dragging a magnified picture around. Ignored at fit, fill and 100%. */
  pan: { x: number; y: number };
  onPanChange: (pan: { x: number; y: number }) => void;
  /** Safe-area overlay, off by default. */
  guides: GuideMode;
}

/**
 * A picture and its annotation overlay.
 *
 * The overlay is an SVG sized to the container, but every coordinate is mapped
 * through the *rendered picture rectangle* so drawings stay pinned to the frame
 * rather than the box, whatever the window size or fullscreen state.
 *
 * Video and stills share all of that. The only thing that differs is which
 * element holds the picture — a `video` that can be played, or an `img` that
 * simply is — so the branch is one element wide and everything around it,
 * zoom, panning, guides and drawing, is the same code for both. Sound has no
 * picture at all and is a different component.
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
  zoom,
  pan,
  onPanChange,
  guides,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(containerRef);

  // A still has no timeline, so nothing about playing applies to it: no play
  // button, no poster, and its own pixels are its intrinsic size.
  const isStill = !capabilitiesOf(mediaKindOf(asset)).hasTimeline;

  // ffprobe usually gives us the dimensions up front. When it could not (an
  // asset still processing, or a probe that reported no size) the element
  // reports its own once metadata loads.
  //
  // A measurement is tagged with the source it was taken from, and one taken
  // from another source is ignored: a new rendition or another version is a
  // new picture, and its first strokes must not be mapped through the old one.
  const [measurement, setMeasurement] = useState<{
    width: number;
    height: number;
    source: string;
  } | null>(null);
  const measured = measurement?.source === streamUrl ? measurement : null;
  const setMeasured = (picture: { width: number; height: number }) =>
    setMeasurement({ ...picture, source: streamUrl });

  // The element's own measurement wins once it has one. It knows what it is
  // actually showing — the frame as turned by the file's display matrix, or a
  // rendition rather than the master — while the probe's numbers describe the
  // stored file, and for a phone's portrait clip described it sideways: the
  // overlay letterboxed a landscape frame over a portrait picture, and every
  // drawing was stored against the wrong rectangle. Until metadata loads the
  // probe stands in, and no probe at all falls back to 16:9.
  const intrinsic = useMemo(
    () =>
      measured
        ? { width: measured.width, height: measured.height }
        : { width: asset.width ?? 16, height: asset.height ?? 9 },
    [asset.width, asset.height, measured],
  );

  // Fill crops the picture to the box, so the overlay maps through the cropped
  // rectangle: one projection for the picture and for the drawing on it.
  const rect = useMemo(
    () => computeRenderedRect(size, intrinsic, zoom.kind === "fill" ? "cover" : "contain"),
    [size, intrinsic, zoom.kind],
  );

  /**
   * A pointer position in the overlay's own coordinates.
   *
   * The overlay is drawn inside the zoom transform, so its bounding box is the
   * scaled one while its viewBox is not. Dividing by that ratio is what keeps a
   * stroke landing under the cursor at any magnification — without it, drawing
   * while zoomed puts the line somewhere else entirely.
   */
  const pointFromEvent = (event: React.PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratioX = bounds.width > 0 ? size.width / bounds.width : 1;
    const ratioY = bounds.height > 0 ? size.height / bounds.height : 1;
    return {
      x: (event.clientX - bounds.left) * ratioX,
      y: (event.clientY - bounds.top) * ratioY,
    };
  };

  // Dragging the picture, only where there is somewhere to drag it to.
  const canPan = isZoomed(zoom) && scaleOf(zoom) > 1 && !isDrawing;
  const dragFrom = useRef<{ x: number; y: number; pan: { x: number; y: number } } | null>(null);

  const overlayShapes = isDrawing ? drawing.shapes : selectedShapes;

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden bg-stage",
        canPan && "cursor-grab active:cursor-grabbing",
      )}
      data-testid="video-stage"
      data-zoom={zoom.kind === "scale" ? String(zoom.value) : zoom.kind}
      onPointerDown={
        canPan
          ? (event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragFrom.current = { x: event.clientX, y: event.clientY, pan };
            }
          : undefined
      }
      onPointerMove={
        canPan
          ? (event) => {
              const from = dragFrom.current;
              if (!from) return;
              onPanChange(
                clampPan(
                  {
                    x: from.pan.x + (event.clientX - from.x),
                    y: from.pan.y + (event.clientY - from.y),
                  },
                  zoom,
                  size,
                ),
              );
            }
          : undefined
      }
      onPointerUp={
        canPan
          ? (event) => {
              event.currentTarget.releasePointerCapture(event.pointerId);
              dragFrom.current = null;
            }
          : undefined
      }
    >
      {/* One transform over both the picture and the overlay, so a drawing
          stays pinned to the frame it was made on rather than sliding off it
          the moment somebody zooms. */}
      <div
        className="absolute inset-0"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${scaleOf(zoom)})`,
          transformOrigin: "center",
        }}
      >
        {isStill ? (
          // A plain img, not next/image: the source is an authenticated API route
          // whose dimensions are unknown until it loads, and the stage does its
          // own fitting through the same zoom transform the video uses.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={streamUrl}
            alt={asset.displayName}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                setMeasured({ width: image.naturalWidth, height: image.naturalHeight });
              }
              onLoadedMetadata?.();
            }}
            onError={onVideoError}
            className={cn(
              "absolute inset-0 size-full",
              zoom.kind === "fill" ? "object-cover" : "object-contain",
            )}
            data-testid="review-image"
          />
        ) : (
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
            className={cn(
              "absolute inset-0 size-full",
              zoom.kind === "fill" ? "object-cover" : "object-contain",
            )}
            data-testid="review-video"
          />
        )}

        {/* Click-to-play only when not drawing, so a stroke never toggles playback. */}
        {!isDrawing && !hasError && !isStill ? (
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Tạm dừng" : "Phát"}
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
          aria-label={isDrawing ? "Khung vẽ" : undefined}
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
            <AnnotationShapes
              shapes={[drawing.draft]}
              rect={rect}
              idPrefix="draft"
              opacity={0.85}
            />
          ) : null}
        </svg>

        <StageGuides mode={guides} rect={rect} />
      </div>

      {hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95 px-6 text-center">
          <TriangleAlert className="size-7 text-destructive" aria-hidden />
          <p className="text-base font-medium">
            {isStill ? "Không hiển thị được ảnh này" : "Không phát được video này"}
          </p>
          <p className="max-w-md text-sm text-muted-foreground">
            {asset.errorMessage ??
              // An original in a codec that is copied when transcoding is on
              // but was streamed as it was when this version arrived — AV1,
              // VP9, VP8 before D138, or anything while transcoding was off
              // (D162). This device cannot decode it. Uploading it again gets
              // it a copy only while transcoding is on, which this screen
              // cannot know, so the advice is what works either way.
              (asset.originalPlayable && assessCodec(asset.videoCodec) === "transcode"
                ? `Video này là ${asset.videoCodec?.toUpperCase()}, trình duyệt này không phát được. Hãy tải tệp về để xem, hoặc xuất lại thành MP4 (H.264) rồi tải lên làm phiên bản mới.`
                : "Tệp có thể đã bị xoá khỏi máy chủ, hoặc trình duyệt này không hỗ trợ định dạng đó.")}
          </p>
        </div>
      ) : null}

      {asset.status !== "ready" && !hasError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {isStill ? "Đang chuẩn bị ảnh…" : "Đang chuẩn bị video…"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
