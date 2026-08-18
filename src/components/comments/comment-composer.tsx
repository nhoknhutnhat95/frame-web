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
import type { CommentVisibility } from "@/schemas/comment";

export interface ComposerHandle {
  focus: () => void;
}

interface CommentComposerProps {
  asset: AssetDto;
  timeFormat: TimeFormat;
  /** The timestamp the comment will attach to. */
  lockedTimeMs: number;
  isDrawing: boolean;
  hasDrawing: boolean;
  isSubmitting: boolean;
  visibility: CommentVisibility;
  /** Public review guests must name themselves before their first comment. */
  guestName?: string;
  onGuestNameChange?: (name: string) => void;
  showVisibility: boolean;
  onVisibilityChange: (visibility: CommentVisibility) => void;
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
      hasDrawing,
      isSubmitting,
      visibility,
      guestName,
      onGuestNameChange,
      showVisibility,
      onVisibilityChange,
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
      <div className="border-border bg-panel shrink-0 border-t p-3">
        {isGuest ? (
          <div className="mb-2">
            <label htmlFor="guest-name" className="text-muted-foreground mb-1 block text-xs">
              Your name
            </label>
            <Input
              id="guest-name"
              value={guestName ?? ""}
              onChange={(event) => onGuestNameChange?.(event.target.value)}
              maxLength={GUEST_NAME_MAX_LENGTH}
              placeholder="How should we credit your feedback?"
              className="h-8 text-sm"
            />
          </div>
        ) : null}

        <div className="flex items-start gap-2">
          <span
            className="bg-warning/20 text-warning mt-1.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px]"
            aria-label={`Comment will be placed at ${formatTimeByFormat(timeFormat, lockedTimeMs, fps, asset.durationMs)}`}
          >
            {formatTimeByFormat(timeFormat, lockedTimeMs, fps, asset.durationMs)}
          </span>

          <Textarea
            ref={textareaRef}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={onFocus}
            maxLength={COMMENT_MAX_LENGTH}
            rows={2}
            placeholder={hasDrawing ? "Describe your drawing (optional)…" : "Leave your comment…"}
            aria-label="Comment"
            className="max-h-40 min-h-[38px] resize-none border-0 bg-transparent px-0 py-1.5 text-sm shadow-none focus-visible:ring-0"
          />
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleDrawing}
                  aria-pressed={isDrawing}
                  aria-label={isDrawing ? "Close drawing tools" : "Draw on the video"}
                  className={cn(
                    "focus-visible:ring-ring flex size-7 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none",
                    isDrawing || hasDrawing
                      ? "bg-primary/20 text-primary"
                      : "text-muted-foreground hover:text-foreground hover:bg-panel-elevated",
                  )}
                >
                  <PenLine className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>Draw on the video (D)</TooltipContent>
            </Tooltip>

            {showVisibility ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none">
                  {visibility === "public" ? (
                    <Globe className="size-3.5" aria-hidden />
                  ) : (
                    <Lock className="size-3.5" aria-hidden />
                  )}
                  {visibility === "public" ? "Public" : "Team only"}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuItem onSelect={() => onVisibilityChange("project")}>
                    <Lock aria-hidden />
                    <div className="flex flex-col">
                      <span>Team only</span>
                      <span className="text-muted-foreground text-xs">
                        Hidden from share links
                      </span>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onVisibilityChange("public")}>
                    <Globe aria-hidden />
                    <div className="flex flex-col">
                      <span>Public</span>
                      <span className="text-muted-foreground text-xs">
                        Visible on share links
                      </span>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>

          <Button size="sm" onClick={submit} disabled={!canSend} aria-label="Send comment">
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
