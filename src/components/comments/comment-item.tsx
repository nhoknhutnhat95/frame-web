"use client";

import { useState } from "react";
import { Check, MoreHorizontal, Pencil, PenLine, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { COMMENT_MAX_LENGTH, type TimeFormat } from "@/lib/constants";
import { formatRelativeTime, initialsOf } from "@/lib/format";
import { formatTimeByFormat, normalizeFps } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import type { AssetDto, CommentDto } from "@/types/dto";

interface CommentItemProps {
  comment: CommentDto;
  asset: AssetDto;
  timeFormat: TimeFormat;
  isSelected: boolean;
  isReadOnly?: boolean;
  onSelect: (comment: CommentDto) => void;
  onEdit: (comment: CommentDto, body: string) => Promise<void>;
  onDelete: (comment: CommentDto) => void;
  onToggleResolve: (comment: CommentDto) => void;
}

export function CommentItem({
  comment,
  asset,
  timeFormat,
  isSelected,
  isReadOnly = false,
  onSelect,
  onEdit,
  onDelete,
  onToggleResolve,
}: CommentItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [isSaving, setIsSaving] = useState(false);

  const fps = normalizeFps(asset.fps);
  const isResolved = comment.status === "resolved";
  const hasMenu = !isReadOnly && (comment.canEdit || comment.canDelete);

  async function save() {
    setIsSaving(true);
    try {
      await onEdit(comment, draft.trim());
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <article
      data-comment-id={comment.id}
      className={cn(
        "border-border border-b px-3 py-3 transition-colors duration-150",
        isSelected ? "bg-panel-elevated border-l-primary border-l-2 pl-[10px]" : "hover:bg-panel",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
            comment.author.type === "guest"
              ? "bg-muted text-muted-foreground"
              : "bg-primary text-primary-foreground",
          )}
          aria-hidden
        >
          {initialsOf(comment.author.name)}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-medium">{comment.author.name}</span>
            {comment.author.type === "guest" ? (
              <span className="text-muted-foreground text-[10px] uppercase">Guest</span>
            ) : null}
            <span className="text-muted-foreground text-xs">
              {formatRelativeTime(comment.createdAt)}
            </span>
            {comment.editedAt ? (
              <span className="text-muted-foreground text-xs">(edited)</span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2">
            {/* A real button, so keyboard users can seek from the list. */}
            <button
              type="button"
              onClick={() => onSelect(comment)}
              className="bg-muted text-foreground hover:bg-panel-elevated focus-visible:ring-ring rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
              aria-label={`Jump to ${formatTimeByFormat(timeFormat, comment.timeMs, fps, asset.durationMs)}`}
            >
              {formatTimeByFormat(timeFormat, comment.timeMs, fps, asset.durationMs)}
            </button>

            {comment.annotation ? (
              <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                <PenLine className="size-3" aria-hidden />
                Drawing
              </span>
            ) : null}

            {isResolved ? (
              <span className="text-success flex items-center gap-1 text-[11px]">
                <Check className="size-3" aria-hidden />
                Resolved
              </span>
            ) : null}
          </div>

          {isEditing ? (
            <div className="mt-2 flex flex-col gap-2">
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={COMMENT_MAX_LENGTH}
                rows={3}
                autoFocus
                aria-label="Edit comment"
              />
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraft(comment.body);
                    setIsEditing(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={save}
                  disabled={isSaving || (draft.trim().length === 0 && !comment.annotation)}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : comment.body ? (
            // Rendered as text content: user input is never treated as HTML.
            <p
              className={cn(
                "mt-1.5 text-sm break-words whitespace-pre-wrap",
                isResolved && "text-muted-foreground line-through decoration-1",
              )}
            >
              {comment.body}
            </p>
          ) : null}
        </div>

        {hasMenu ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="text-muted-foreground hover:text-foreground hover:bg-panel-elevated focus-visible:ring-ring flex size-6 shrink-0 items-center justify-center rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none"
              aria-label={`Actions for comment by ${comment.author.name}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {comment.canResolve ? (
                <DropdownMenuItem onSelect={() => onToggleResolve(comment)}>
                  <Check aria-hidden />
                  {isResolved ? "Reopen" : "Mark resolved"}
                </DropdownMenuItem>
              ) : null}
              {comment.canEdit && comment.body ? (
                <DropdownMenuItem onSelect={() => setIsEditing(true)}>
                  <Pencil aria-hidden />
                  Edit
                </DropdownMenuItem>
              ) : null}
              {comment.canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => onDelete(comment)}>
                    <Trash2 aria-hidden />
                    Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </article>
  );
}
