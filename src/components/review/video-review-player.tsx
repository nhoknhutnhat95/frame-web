"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { MessageSquare, PanelRightClose, PanelRightOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VideoStage } from "@/components/review/video-stage";
import { CopiesPendingStage } from "@/components/review/copies-pending-stage";
import { AudioStage } from "@/components/review/audio-stage";
import type { TextAnchorDto } from "@/types/dto";
import { ScriptStage } from "@/components/review/script-stage";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";
import { VideoControls } from "@/components/review/video-controls";
import { FieldsPanel } from "@/components/review/fields-panel";
import { CommentsPanel } from "@/components/comments/comments-panel";
import { CommentComposer, type ComposerHandle } from "@/components/comments/comment-composer";
import { DrawingToolbar } from "@/components/annotations/drawing-toolbar";
import { useDrawing } from "@/hooks/use-drawing";
import { useVideoClock } from "@/hooks/use-video-clock";
import { ACTUAL_SIZE, FILL, FIT, scaleOf, zoomIn, zoomOut, type Zoom } from "@/lib/player-zoom";
import type { GuideMode } from "@/components/review/stage-guides";
import { useRenditionWatch } from "@/hooks/use-rendition-watch";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { apiFetch, messageFor } from "@/lib/api-client";
import { STORAGE_KEYS, type TimeFormat } from "@/lib/constants";
import { formatStandardTime, msAtFrame, normalizeFps } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import type { CommentAudience, CommentFilter, CommentSort } from "@/schemas/comment";
import type { AssetDto, CommentDto } from "@/types/dto";

/**
 * The review screen: video stage, custom controls, comments and drawing.
 *
 * Playback state is read from the video element through `useVideoClock` at
 * ~10Hz, so scrubbing does not re-render the comment list on every frame.
 */

export interface ReviewApi {
  /** Endpoints differ between the authenticated app and a public share link. */
  listComments: string;
  createComment: string;
  streamUrl: string;
  posterUrl: string | null;
  /** Polled while a worker is still making the smaller copies. */
  renditionsUrl: string;
}

interface VideoReviewPlayerProps {
  asset: AssetDto;
  initialComments: CommentDto[];
  api: ReviewApi;
  pollIntervalMs: number;
  canComment: boolean;
  /** May replace the video's thumbnail with the frame on screen. */
  canSetThumbnail?: boolean;
  /** Public guests choose a display name; team members are already known. */
  guestMode?: boolean;
  showVisibilitySelector?: boolean;
  /** Audience new comments are created with. */
  defaultAudience?: CommentAudience;
  /** Optional: the Phase 2 screen supplies its own header above the player. */
  header?: React.ReactNode;
  onPreviousAsset?: () => void;
  onNextAsset?: () => void;
}

/**
 * How far the playhead may sit from a comment's timestamp while its drawing
 * stays on screen.
 *
 * The tolerance covers a seek landing a fraction off the requested moment and
 * the clock sampling shortly after; it is deliberately far smaller than a
 * scrub, so moving away hides the drawing. The grace only applies while
 * playing, where snapping it off the instant playback starts would make it
 * impossible to see the drawing in motion.
 */
const ANNOTATION_SEEK_TOLERANCE_MS = 250;
const ANNOTATION_PLAYING_GRACE_MS = 1500;

export function VideoReviewPlayer({
  asset,
  initialComments,
  api,
  pollIntervalMs,
  canComment,
  canSetThumbnail = false,
  guestMode = false,
  showVisibilitySelector = true,
  defaultAudience = "internal",
  header,
  onPreviousAsset,
  onNextAsset,
}: VideoReviewPlayerProps) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  const clock = useVideoClock(videoRef);
  const drawing = useDrawing();

  // What this version is, and therefore which parts of the screen apply. Every
  // branch below asks a capability rather than the kind, so the answer for a
  // fourth kind is inherited rather than forgotten.
  const capabilities = capabilitiesOf(mediaKindOf(asset));

  // What the reader has highlighted in a script but not yet said anything
  // about. It lives here rather than in the stage because the composer sends
  // it and the stage only draws it.
  const [pendingAnchor, setPendingAnchor] = useState<TextAnchorDto | null>(null);

  const [comments, setComments] = useState(initialComments);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sort, setSort] = useState<CommentSort>("timeline");
  const [filter, setFilter] = useState<CommentFilter>("all");
  const [tab, setTab] = useState<"comments" | "fields">("comments");

  const [timeFormat, setTimeFormat] = useLocalStorage<TimeFormat>(
    STORAGE_KEYS.timeFormat,
    "standard",
  );
  const [storedVolume, setStoredVolume] = useLocalStorage<number>(STORAGE_KEYS.volume, 1);
  const [guestName, setGuestName] = useLocalStorage<string>(STORAGE_KEYS.guestName, "");

  const [volume, setVolume] = useState(storedVolume);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isLooping, setIsLooping] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [lockedTimeMs, setLockedTimeMs] = useState(0);
  const [isTimeLocked, setIsTimeLocked] = useState(false);
  const [audience, setAudience] = useState<CommentAudience>(defaultAudience);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasVideoError, setHasVideoError] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  const fps = normalizeFps(asset.fps);
  const durationMs = clock.durationMs > 0 ? clock.durationMs : (asset.durationMs ?? 0);

  // --- Playback controls -------------------------------------------------

  const seekTo = useCallback((timeMs: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, timeMs / 1000);
    video.currentTime = Number.isFinite(video.duration)
      ? Math.min(clamped, video.duration)
      : clamped;
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setHasVideoError(true));
    else video.pause();
  }, []);

  const pause = useCallback(() => videoRef.current?.pause(), []);

  const stepFrames = useCallback(
    (frames: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.pause();
      const nextMs =
        video.currentTime * 1000 + msAtFrame(Math.abs(frames), fps) * Math.sign(frames);
      seekTo(Math.max(0, nextMs));
    },
    [fps, seekTo],
  );

  const skipSeconds = useCallback(
    (seconds: number) => seekTo(Math.max(0, clock.currentTimeMs + seconds * 1000)),
    [clock.currentTimeMs, seekTo],
  );

  const changeVolume = useCallback(
    (next: number) => {
      const video = videoRef.current;
      setVolume(next);
      setStoredVolume(next);
      if (next > 0) setIsMuted(false);
      if (video) {
        video.volume = next;
        video.muted = next === 0;
      }
    },
    [setStoredVolume],
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    setIsMuted((current) => {
      const next = !current;
      if (video) video.muted = next;
      return next;
    });
  }, []);

  const changeRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, []);

  const toggleLoop = useCallback(() => {
    setIsLooping((current) => {
      const next = !current;
      if (videoRef.current) videoRef.current.loop = next;
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.requestFullscreen().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Apply stored preferences once the element exists.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = storedVolume;
    video.playbackRate = playbackRate;
    video.loop = isLooping;
    // Only on mount: later changes flow through the handlers above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Comments ----------------------------------------------------------

  const fetchComments = useCallback(
    async (order: CommentSort) => {
      try {
        const data = await apiFetch<{ items: CommentDto[] }>(`${api.listComments}?sort=${order}`);
        // Replace wholesale: the server response is the source of truth, which
        // also means an optimistic entry can never be duplicated by a poll.
        setComments(data.items);
      } catch {
        // A failed poll is not worth interrupting the reviewer for.
      }
    },
    [api.listComments],
  );

  const refreshComments = useCallback(() => fetchComments(sort), [fetchComments, sort]);

  // The server already rendered the first page, so no fetch on mount: only a
  // sort change needs fresh data in a different order.
  const changeSort = useCallback(
    (next: CommentSort) => {
      setSort(next);
      void fetchComments(next);
    },
    [fetchComments],
  );

  // Poll only while the tab is visible.
  useEffect(() => {
    if (pollIntervalMs <= 0) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      timer ??= setInterval(() => void refreshComments(), pollIntervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pollIntervalMs, refreshComments]);

  const visibleComments = useMemo(
    () => (filter === "open" ? comments.filter((c) => c.status === "open") : comments),
    [comments, filter],
  );

  const selectedComment = useMemo(
    () => comments.find((comment) => comment.id === selectedId) ?? null,
    [comments, selectedId],
  );

  const selectComment = useCallback(
    (comment: CommentDto) => {
      setSelectedId(comment.id);
      seekTo(comment.timeMs);
      pause();
      if (window.innerWidth < 1024) setIsSheetOpen(true);
    },
    [seekTo, pause],
  );

  /**
   * The selected comment's drawing, shown only while the playhead is on the
   * moment it was made about.
   *
   * The old rule only hid it *while playing*, which meant it never went away
   * for somebody who was not: seeking elsewhere kept it on screen, and pausing
   * after playing past it brought it back. A drawing pinned to a frame that
   * nobody drew on is worse than none, because it reads as feedback about
   * whatever happens to be under it.
   *
   * Paused, the window is only wide enough to absorb the imprecision of a seek
   * — landing on the moment shows the drawing, moving off it does not. Playing,
   * it lingers a little so pressing play does not snap it away instantly.
   */
  const selectedShapes = useMemo(() => {
    if (!selectedComment?.annotation) return [];

    // A still has one place a comment can be about, so there is no moment to
    // be on or off: its drawing shows whenever the comment is selected.
    if (!capabilities.hasTimeline) return selectedComment.annotation.shapes;

    const offset = clock.currentTimeMs - selectedComment.timeMs;
    const ahead = clock.isPlaying ? ANNOTATION_PLAYING_GRACE_MS : ANNOTATION_SEEK_TOLERANCE_MS;
    if (offset < -ANNOTATION_SEEK_TOLERANCE_MS || offset > ahead) return [];

    return selectedComment.annotation.shapes;
  }, [selectedComment, clock.isPlaying, clock.currentTimeMs, capabilities.hasTimeline]);

  // --- Drawing -----------------------------------------------------------

  const startDrawing = useCallback(() => {
    pause();
    const video = videoRef.current;
    const now = video ? video.currentTime * 1000 : clock.currentTimeMs;
    setLockedTimeMs(now);
    setIsTimeLocked(true);
    setSelectedId(null);
    setIsDrawing(true);
  }, [pause, clock.currentTimeMs]);

  const exitDrawing = useCallback(() => {
    if (!drawing.isEmpty) {
      const confirmed = window.confirm("Bỏ nét vẽ này?");
      if (!confirmed) return;
    }
    drawing.reset();
    setIsDrawing(false);
    setIsTimeLocked(false);
  }, [drawing]);

  const toggleDrawing = useCallback(() => {
    if (isDrawing) exitDrawing();
    else startDrawing();
  }, [isDrawing, exitDrawing, startDrawing]);

  // Until the timestamp is locked by the composer or drawing, it tracks playback.
  const composerTimeMs = isTimeLocked ? lockedTimeMs : clock.currentTimeMs;

  const handleComposerFocus = useCallback(() => {
    if (isTimeLocked) return;
    const video = videoRef.current;
    video?.pause();
    setLockedTimeMs(video ? video.currentTime * 1000 : clock.currentTimeMs);
    setIsTimeLocked(true);
  }, [isTimeLocked, clock.currentTimeMs]);

  async function submitComment(body: string) {
    if (isSubmitting) return;
    setIsSubmitting(true);

    const annotation = drawing.isEmpty ? null : { version: 1 as const, shapes: drawing.shapes };
    // A script has no moment, so the anchor is what places the comment. Sending
    // zero for the time is honest here: there is one place it could be about.
    const textAnchor = capabilities.hasText ? pendingAnchor : null;
    const payload = guestMode
      ? {
          guestName: guestName.trim(),
          body,
          timeMs: Math.round(composerTimeMs),
          annotation,
          textAnchor,
        }
      : {
          body,
          timeMs: Math.round(composerTimeMs),
          audience,
          annotation,
          textAnchor,
        };

    try {
      const created = await apiFetch<CommentDto>(api.createComment, {
        method: "POST",
        body: payload,
      });

      setComments((current) =>
        current.some((comment) => comment.id === created.id) ? current : [...current, created],
      );
      setSelectedId(created.id);
      setPendingAnchor(null);
      drawing.reset();
      setIsDrawing(false);
      setIsTimeLocked(false);
      void refreshComments();
    } catch (error) {
      toast.error(messageFor(error, "Không gửi được bình luận"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function editComment(comment: CommentDto, body: string) {
    try {
      const updated = await apiFetch<CommentDto>(`/api/comments/${comment.id}`, {
        method: "PATCH",
        body: { body },
      });
      setComments((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (error) {
      toast.error(messageFor(error, "Không lưu được bình luận"));
    }
  }

  async function deleteComment(comment: CommentDto) {
    const previous = comments;
    setComments((current) => current.filter((entry) => entry.id !== comment.id));
    if (selectedId === comment.id) setSelectedId(null);
    try {
      await apiFetch<void>(`/api/comments/${comment.id}`, { method: "DELETE" });
    } catch (error) {
      setComments(previous);
      toast.error(messageFor(error, "Không xoá được bình luận"));
    }
  }

  async function toggleResolve(comment: CommentDto) {
    try {
      const updated = await apiFetch<CommentDto>(`/api/comments/${comment.id}/resolve`, {
        method: "POST",
      });
      setComments((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (error) {
      toast.error(messageFor(error, "Không cập nhật được bình luận"));
    }
  }

  const [zoom, setZoom] = useState<Zoom>(FIT);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [guides, setGuides] = useState<GuideMode>("off");
  const [isSavingThumbnail, setIsSavingThumbnail] = useState(false);

  function changeZoom(next: Zoom) {
    setZoom(next);
    // Leaving a magnification puts the frame back in the middle rather than
    // wherever it was dragged to, which would otherwise be off screen.
    if (scaleOf(next) <= 1) setPan({ x: 0, y: 0 });
  }

  // --- The frame on screen -----------------------------------------------

  /**
   * Saves the current frame as a picture.
   *
   * Drawn from the video element rather than fetched, so it is exactly what is
   * on screen — including the quality being played. Same-origin, so the canvas
   * is not tainted and can be read back.
   */
  function downloadStill() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      toast.error("Chưa có khung hình nào để lưu");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      toast.error("Trình duyệt này không cho trang đọc khung hình");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
      if (!blob) {
        toast.error("Trình duyệt này không cho trang đọc khung hình");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${asset.displayName.replace(/\.[^.]+$/, "")} ${formatStandardTime(
        clock.currentTimeMs,
      ).replace(/:/g, "-")}.png`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    }, "image/png");
  }

  /**
   * Makes the current frame the picture on the card.
   *
   * Only the timestamp is sent: the server cuts the frame from the master, so
   * the card gets it at full quality rather than a still lifted from whatever
   * copy happened to be streaming.
   */
  async function setFrameAsThumbnail() {
    const video = videoRef.current;
    if (!video) return;

    setIsSavingThumbnail(true);
    try {
      await apiFetch(`/api/assets/${asset.id}/thumbnail`, {
        method: "PATCH",
        body: { atSeconds: video.currentTime },
      });
      toast.success("Đã đổi ảnh đại diện");
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không đặt được khung đó làm ảnh đại diện"));
    } finally {
      setIsSavingThumbnail(false);
    }
  }

  // --- Keyboard shortcuts ------------------------------------------------

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTextEntry =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable === true;

      // A menu or dialog owns the keyboard while it is open. Without this,
      // arrowing through the settings menu also seeks the video, and typing a
      // number in a dialog changes the zoom behind it.
      if (target?.closest('[role="menu"], [role="dialog"], [role="listbox"]')) return;

      // Esc must work from anywhere, including while typing.
      if (event.key === "Escape") {
        if (isDrawing) {
          event.preventDefault();
          exitDrawing();
        } else if (selectedId) {
          setSelectedId(null);
        }
        return;
      }

      if (isTextEntry || event.metaKey || event.ctrlKey || event.altKey) return;

      switch (event.key) {
        case " ":
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
          event.preventDefault();
          if (event.shiftKey) stepFrames(-1);
          else skipSeconds(-5);
          break;
        case "ArrowRight":
          event.preventDefault();
          if (event.shiftKey) stepFrames(1);
          else skipSeconds(5);
          break;
        case "m":
        case "M":
          event.preventDefault();
          toggleMute();
          break;
        case "f":
        case "F":
          event.preventDefault();
          toggleFullscreen();
          break;
        case "c":
        case "C":
          if (!canComment) break;
          event.preventDefault();
          setTab("comments");
          setIsSheetOpen(window.innerWidth < 1024);
          composerRef.current?.focus();
          break;
        case "d":
        case "D":
          if (!canComment) break;
          event.preventDefault();
          toggleDrawing();
          break;
        case "t":
        case "T":
          event.preventDefault();
          changeZoom(FIT);
          break;
        case "y":
        case "Y":
          event.preventDefault();
          changeZoom(FILL);
          break;
        case "+":
        case "=":
          event.preventDefault();
          changeZoom(zoomIn(zoom));
          break;
        case "-":
        case "_":
          event.preventDefault();
          changeZoom(zoomOut(zoom));
          break;
        case "0":
          event.preventDefault();
          changeZoom(ACTUAL_SIZE);
          break;
        case "[":
          event.preventDefault();
          onPreviousAsset?.();
          break;
        case "]":
          event.preventDefault();
          onNextAsset?.();
          break;
        default:
          break;
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    zoom,
    isDrawing,
    selectedId,
    canComment,
    togglePlay,
    stepFrames,
    skipSeconds,
    toggleMute,
    toggleFullscreen,
    toggleDrawing,
    exitDrawing,
    onPreviousAsset,
    onNextAsset,
  ]);

  // --- Render ------------------------------------------------------------

  const panel = (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as "comments" | "fields")}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="shrink-0 border-b border-border p-2">
          <TabsList className="w-full">
            <TabsTrigger value="comments" className="flex-1">
              Bình luận
            </TabsTrigger>
            <TabsTrigger value="fields" className="flex-1">
              Thông tin
            </TabsTrigger>
          </TabsList>
        </div>

        {tab === "comments" ? (
          <CommentsPanel
            asset={asset}
            comments={visibleComments}
            timeFormat={timeFormat}
            selectedCommentId={selectedId}
            sort={sort}
            filter={filter}
            isReadOnly={!canComment}
            // The same people the audience picker is for: the team reads all
            // three audiences, a client or a guest only their own.
            showAudience={showVisibilitySelector}
            onSortChange={changeSort}
            onFilterChange={setFilter}
            onSelect={selectComment}
            onEdit={editComment}
            onDelete={deleteComment}
            onToggleResolve={toggleResolve}
          />
        ) : (
          <FieldsPanel asset={asset} />
        )}
      </Tabs>

      {canComment && tab === "comments" ? (
        <CommentComposer
          ref={composerRef}
          asset={asset}
          timeFormat={timeFormat}
          lockedTimeMs={composerTimeMs}
          isDrawing={isDrawing}
          canDraw={capabilities.hasPicture}
          hasDrawing={!drawing.isEmpty}
          isSubmitting={isSubmitting}
          audience={audience}
          showVisibility={showVisibilitySelector}
          onAudienceChange={setAudience}
          guestName={guestMode ? guestName : undefined}
          onGuestNameChange={guestMode ? setGuestName : undefined}
          onToggleDrawing={toggleDrawing}
          onSubmit={submitComment}
          onFocus={handleComposerFocus}
        />
      ) : null}
    </div>
  );

  /**
   * Which copy is playing. `null` is the master, which is what everything gets
   * until a worker has made the smaller ones.
   */
  const [quality, setQuality] = useState<number | null>(null);
  // Brings the smaller copies in when a worker finishes, instead of leaving
  // them behind a reload nobody thinks to do.
  useRenditionWatch(asset, api.renditionsUrl);
  const resume = useRef<{ timeMs: number; playing: boolean } | null>(null);

  // A master no browser plays is never the default. Derived rather than stored
  // so that when the copies arrive through the watch above, the first one is
  // picked without an effect that would have to notice the change.
  const largestCopy = asset.renditions[0]?.height ?? null;
  const effectiveQuality = quality ?? (asset.originalPlayable ? null : largestCopy);
  const hasPlayableSource = asset.originalPlayable || largestCopy != null;

  // Built from the base the page gave us rather than from the DTO, so a share
  // link keeps its own public endpoint and its own token.
  const streamUrl =
    effectiveQuality == null ? api.streamUrl : `${api.streamUrl}?height=${effectiveQuality}`;

  function changeQuality(height: number | null) {
    const video = videoRef.current;
    // Swapping the source reloads the element from zero, paused. Nobody asked
    // to go back to the beginning, so where they were is captured here and put
    // back once the new file has enough to seek in.
    resume.current = video ? { timeMs: video.currentTime * 1000, playing: !video.paused } : null;
    setQuality(height);
  }

  function resumeAfterQualityChange() {
    const pending = resume.current;
    const video = videoRef.current;
    if (!pending || !video) return;
    resume.current = null;

    video.currentTime = pending.timeMs / 1000;
    if (pending.playing) void video.play().catch(() => undefined);
  }

  return (
    <div ref={shellRef} className="flex min-h-0 flex-1 flex-col bg-background">
      {header ? (
        <div className="flex shrink-0 items-center">
          <div className="min-w-0 flex-1">{header}</div>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setIsPanelOpen((open) => !open)}
                aria-label={isPanelOpen ? "Ẩn bảng bình luận" : "Hiện bảng bình luận"}
                aria-expanded={isPanelOpen}
                className="mr-2 hidden size-8 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:flex"
              >
                {isPanelOpen ? (
                  <PanelRightClose className="size-4" aria-hidden />
                ) : (
                  <PanelRightOpen className="size-4" aria-hidden />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>{isPanelOpen ? "Ẩn bảng" : "Hiện bảng"}</TooltipContent>
          </Tooltip>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* Sound has no picture, so it gets its own stage rather than an
              empty one with zoom and drawing tools that cannot apply. Video
              and stills share theirs — the only difference between them is
              which element holds the picture. */}
          {capabilities.hasText ? (
            <ScriptStage
              asset={asset}
              comments={visibleComments}
              selectedCommentId={selectedId}
              pendingAnchor={pendingAnchor}
              onAnchorChange={setPendingAnchor}
              onSelectComment={selectComment}
              canComment={canComment}
            />
          ) : !hasPlayableSource ? (
            <CopiesPendingStage asset={asset} />
          ) : capabilities.hasPicture ? (
            <VideoStage
              asset={asset}
              zoom={zoom}
              pan={pan}
              onPanChange={setPan}
              guides={guides}
              streamUrl={streamUrl}
              onLoadedMetadata={resumeAfterQualityChange}
              posterUrl={api.posterUrl}
              videoRef={videoRef}
              isPlaying={clock.isPlaying}
              isDrawing={isDrawing}
              drawing={drawing}
              selectedShapes={selectedShapes}
              onTogglePlay={togglePlay}
              onVideoError={() => setHasVideoError(true)}
              hasError={hasVideoError}
            />
          ) : (
            <AudioStage
              asset={asset}
              streamUrl={streamUrl}
              videoRef={videoRef}
              currentTimeMs={clock.currentTimeMs}
              durationMs={durationMs}
              isPlaying={clock.isPlaying}
              onTogglePlay={togglePlay}
              onLoadedMetadata={resumeAfterQualityChange}
              onVideoError={() => setHasVideoError(true)}
              hasError={hasVideoError}
            />
          )}

          {isDrawing && capabilities.hasPicture ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex justify-center px-3">
              <div className="pointer-events-auto max-w-full">
                <DrawingToolbar
                  tool={drawing.tool}
                  color={drawing.color}
                  canUndo={drawing.canUndo}
                  canRedo={drawing.canRedo}
                  isEmpty={drawing.isEmpty}
                  onToolChange={drawing.setTool}
                  onColorChange={drawing.setColor}
                  onUndo={drawing.undo}
                  onRedo={drawing.redo}
                  onClear={drawing.clear}
                  onExit={exitDrawing}
                />
              </div>
            </div>
          ) : null}

          <VideoControls
            asset={asset}
            quality={effectiveQuality}
            onQualityChange={changeQuality}
            zoom={zoom}
            onZoomChange={changeZoom}
            guides={guides}
            onGuidesChange={setGuides}
            onDownloadStill={downloadStill}
            onSetThumbnail={() => void setFrameAsThumbnail()}
            isSavingThumbnail={isSavingThumbnail}
            canSetThumbnail={canSetThumbnail}
            currentTimeMs={clock.currentTimeMs}
            durationMs={durationMs}
            bufferedEndMs={clock.bufferedEndMs}
            isPlaying={clock.isPlaying}
            volume={volume}
            isMuted={isMuted}
            playbackRate={playbackRate}
            isLooping={isLooping}
            isFullscreen={isFullscreen}
            timeFormat={timeFormat}
            comments={visibleComments}
            selectedCommentId={selectedId}
            onTogglePlay={togglePlay}
            onSeek={seekTo}
            onVolumeChange={changeVolume}
            onToggleMute={toggleMute}
            onRateChange={changeRate}
            onToggleLoop={toggleLoop}
            onToggleFullscreen={toggleFullscreen}
            onTimeFormatChange={setTimeFormat}
            onSelectComment={selectComment}
          />
        </div>

        <aside
          className={cn(
            "hidden w-[360px] shrink-0 border-l border-border bg-panel lg:flex lg:flex-col",
            !isPanelOpen && "lg:hidden",
          )}
          aria-label="Bình luận và thông tin"
        >
          {panel}
        </aside>
      </div>

      {/* Below the desktop breakpoint the panel becomes a drawer. */}
      <Button
        onClick={() => setIsSheetOpen(true)}
        size="sm"
        className="fixed right-4 bottom-4 z-30 shadow-lg lg:hidden"
      >
        <MessageSquare aria-hidden />
        {comments.length > 0 ? comments.length : "Bình luận"}
      </Button>

      <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetTitle className="sr-only">Bình luận và thông tin</SheetTitle>
          <SheetDescription className="sr-only">
            Bình luận duyệt và thông tin của nội dung
          </SheetDescription>
          {panel}
        </SheetContent>
      </Sheet>
    </div>
  );
}
