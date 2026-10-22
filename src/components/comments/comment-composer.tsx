"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Globe, Loader2, Lock, PenLine, SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { COMMENT_MAX_LENGTH, GUEST_NAME_MAX_LENGTH, type TimeFormat } from "@/lib/constants";
import { formatTimeByFormat, normalizeFps } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";
import type { CommentAudience } from "@/schemas/comment";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";

export interface ComposerHandle {
  focus: () => void;
}

/** What sends a comment. Cmd + Enter does too, on a Mac. */
export const SEND_SHORTCUT = "Ctrl + Enter";

interface CommentComposerProps {
  asset: AssetDto;
  timeFormat: TimeFormat;
  /** The timestamp the comment will attach to. */
  lockedTimeMs: number;
  isDrawing: boolean;
  /**
   * Whether there is a picture to draw on. False for audio, where the tool
   * would open a canvas over nothing.
   */
  canDraw?: boolean;
  hasDrawing: boolean;
  isSubmitting: boolean;
  audience: CommentAudience;
  /** Public review guests must name themselves before their first comment. */
  guestName?: string;
  onGuestNameChange?: (name: string) => void;
  showVisibility: boolean;
  onAudienceChange: (audience: CommentAudience) => void;
  onToggleDrawing: () => void;
  onSubmit: (body: string) => void;
  onFocus: () => void;
}

export const CommentComposer = forwardRef<ComposerHandle, CommentComposerProps>(
  function CommentComposer(
    {
      asset,
      timeFormat,
      lockedTimeMs,
      isDrawing,
      canDraw = true,
      hasDrawing,
      isSubmitting,
      audience,
      guestName,
      onGuestNameChange,
      showVisibility,
      onAudienceChange,
      onToggleDrawing,
      onSubmit,
      onFocus,
    },
    ref,
  ) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [body, setBody] = useState("");

    useImperativeHandle(ref, () => ({
      focus: () => textareaRef.current?.focus(),
    }));

    const isGuest = onGuestNameChange != null;
    const canSend =
      (body.trim().length > 0 || hasDrawing) &&
      !isSubmitting &&
      (!isGuest || (guestName ?? "").trim().length > 0);

    function submit() {
      if (!canSend) return;
      onSubmit(body.trim());
      setBody("");
    }

    function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        submit();
      }
    }

    const fps = normalizeFps(asset.fps);

    return (
      <div className="shrink-0 border-t border-border bg-panel p-3">
        {isGuest ? (
          <div className="mb-2">
            <label htmlFor="guest-name" className="mb-1 block text-xs text-muted-foreground">
              Tên bạn
            </label>
            <Input
              id="guest-name"
              value={guestName ?? ""}
              onChange={(event) => onGuestNameChange?.(event.target.value)}
              maxLength={GUEST_NAME_MAX_LENGTH}
              placeholder="Ghi tên bạn thế nào dưới góp ý này?"
              className="h-8 text-sm"
            />
          </div>
        ) : null}

        <div className="flex items-start gap-2">
          {/* Where the comment will land. A still has only one place it can
              go, so the chip would read 00:00 on every note and mean nothing. */}
          {capabilitiesOf(mediaKindOf(asset)).hasTimeline ? (
            <span
              // 20px tall and 8px down: centred on the field's first line,
              // which is 20px tall below 8px of padding.
              className="mt-2 shrink-0 rounded bg-warning/20 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-warning"
              aria-label={`Bình luận sẽ được đặt tại ${formatTimeByFormat(timeFormat, lockedTimeMs, fps, asset.durationMs)}`}
            >
              {formatTimeByFormat(timeFormat, lockedTimeMs, fps, asset.durationMs)}
            </span>
          ) : null}

          <Textarea
            ref={textareaRef}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={onFocus}
            maxLength={COMMENT_MAX_LENGTH}
            rows={2}
            // The shortcut is said where the eye already is. Enter alone makes
            // a new line, so without this nobody learns how to send but by
            // reaching for the button.
            placeholder={
              hasDrawing
                ? `Mô tả nét vẽ, không bắt buộc (${SEND_SHORTCUT} để gửi)`
                : `Viết bình luận (${SEND_SHORTCUT} để gửi)`
            }
            aria-label="Bình luận"
            // Padded like any field: the app is always dark, and the dark
            // fill the base textarea draws made a box whose text sat on its
            // left edge. One line is exactly its 20px and 8px either side, so
            // the text sits in the middle; a taller minimum left the spare at
            // the bottom.
            className="max-h-40 min-h-9 resize-none border-0 bg-transparent px-2.5 py-2 text-sm shadow-none focus-visible:ring-0"
          />
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {canDraw ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleDrawing}
                    aria-pressed={isDrawing}
                    aria-label={isDrawing ? "Đóng bộ công cụ vẽ" : "Vẽ lên nội dung này"}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      isDrawing || hasDrawing
                        ? "bg-primary/20 text-primary"
                        : "text-muted-foreground hover:bg-panel-elevated hover:text-foreground",
                    )}
                  >
                    <PenLine className="size-4" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Vẽ lên nội dung này (D)</TooltipContent>
              </Tooltip>
            ) : null}

            {showVisibility ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  {audience === "public" ? (
                    <Globe className="size-3.5" aria-hidden />
                  ) : (
                    <Lock className="size-3.5" aria-hidden />
                  )}
                  {audience === "public" ? "Công khai" : "Chỉ nội bộ"}
                </DropdownMenuTrigger>
                {/* As wide as its longest line, so nothing is cut off at the
                    edge; a menu item never wraps, and at a fixed 224px the
                    public option's description lost its last letters. Capped
                    to the screen, where the lines wrap instead. */}
                <DropdownMenuContent
                  align="start"
                  className="w-max max-w-[calc(100vw-2rem)] min-w-56"
                >
                  <DropdownMenuItem onSelect={() => onAudienceChange("internal")}>
                    <Lock aria-hidden />
                    <div className="flex min-w-0 flex-col whitespace-normal">
                      <span>Chỉ nội bộ</span>
                      <span className="text-xs text-muted-foreground">
                        Chỉ đội nội bộ nhìn thấy
                      </span>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onAudienceChange("public")}>
                    <Globe aria-hidden />
                    <div className="flex min-w-0 flex-col whitespace-normal">
                      <span>Công khai</span>
                      <span className="text-xs text-muted-foreground">
                        Hiện trên các link chia sẻ công khai
                      </span>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>

          <Button size="sm" onClick={submit} disabled={!canSend} aria-label="Gửi bình luận">
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <SendHorizontal className="size-4" aria-hidden />
            )}
          </Button>
        </div>
      </div>
    );
  },
);
