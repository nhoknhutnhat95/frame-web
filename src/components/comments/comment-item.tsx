"use client";

import { useRef, useState } from "react";
import {
  Check,
  Globe,
  Lock,
  MoreHorizontal,
  Pencil,
  PenLine,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { COMMENT_MAX_LENGTH, type TimeFormat } from "@/lib/constants";
import { initialsOf } from "@/lib/format";
import { RelativeTime } from "@/components/common/relative-time";
import { formatTimeByFormat, normalizeFps } from "@/lib/timecode";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";
import { cn } from "@/lib/utils";
import type { AssetDto, CommentDto } from "@/types/dto";

interface CommentItemProps {
  comment: CommentDto;
  asset: AssetDto;
  timeFormat: TimeFormat;
  isSelected: boolean;
  isReadOnly?: boolean;
  /**
   * Whether to say who can read it. For the team, who read all three
   * audiences; a client or a guest only ever reads what is meant for them.
   */
  showAudience?: boolean;
  onSelect: (comment: CommentDto) => void;
  onEdit: (comment: CommentDto, body: string) => Promise<void>;
  onDelete: (comment: CommentDto) => void;
  onToggleResolve: (comment: CommentDto) => void;
}

/**
 * Who can read a comment, said on it (D153).
 *
 * The composer's own words and icons for the two it offers the team, and the
 * client's conversation as the third: a client always writes there, and it
 * is neither internal nor shown on a public link.
 */
const AUDIENCE_TAG: Record<
  CommentDto["audience"],
  { label: string; hint: string; icon: LucideIcon; className: string }
> = {
  internal: {
    label: "Nội bộ",
    hint: "Chỉ đội nội bộ nhìn thấy",
    icon: Lock,
    className: "bg-muted text-muted-foreground",
  },
  client: {
    label: "Khách",
    hint: "Khách duyệt nhìn thấy, không hiện trên link chia sẻ",
    icon: Users,
    className: "bg-success/15 text-success",
  },
  public: {
    label: "Công khai",
    hint: "Hiện cả trên các link chia sẻ công khai",
    icon: Globe,
    className: "bg-primary/15 text-primary",
  },
};

function AudienceTag({ audience }: { audience: CommentDto["audience"] }) {
  const tag = AUDIENCE_TAG[audience];
  const Icon = tag.icon;
  return (
    <span
      data-audience={audience}
      title={tag.hint}
      className={cn("flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]", tag.className)}
    >
      <Icon className="size-3" aria-hidden />
      {tag.label}
    </span>
  );
}

/**
 * Whether a click landed on something that handles its own clicks.
 *
 * The card as a whole seeks to the comment's moment, but it holds a menu, an
 * editor and its own buttons; those have to keep working rather than also
 * moving the playhead underneath the person using them.
 */
function landedOnAControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button, a, input, textarea, select") != null;
}

export function CommentItem({
  comment,
  asset,
  timeFormat,
  isSelected,
  isReadOnly = false,
  showAudience = false,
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

  // Defined once, offered by the ⋯ button and by a right-click on the comment,
  // so the two cannot come to hold different things.
  const actions: CardAction[] = isReadOnly
    ? []
    : [
        ...(comment.canResolve
          ? [
              {
                key: "resolve",
                label: isResolved ? "Mở lại" : "Đánh dấu đã xử lý",
                icon: Check,
                onSelect: () => onToggleResolve(comment),
              },
            ]
          : []),
        ...(comment.canEdit && comment.body
          ? [{ key: "edit", label: "Sửa", icon: Pencil, onSelect: () => setIsEditing(true) }]
          : []),
        ...(comment.canDelete
          ? [
              {
                key: "delete",
                label: "Xoá",
                icon: Trash2,
                variant: "destructive" as const,
                separatorBefore: true,
                onSelect: () => onDelete(comment),
              },
            ]
          : []),
      ];
  const hasMenu = actions.length > 0;

  // A right-click with words of this comment selected is somebody about to copy
  // them, and the browser's own menu is the one with "Copy" in it.
  const articleRef = useRef<HTMLElement>(null);
  const [keepsBrowserMenu, setKeepsBrowserMenu] = useState(false);

  async function save() {
    setIsSaving(true);
    try {
      await onEdit(comment, draft.trim());
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  }

  const article = (
    <article
      ref={articleRef}
      data-comment-id={comment.id}
      onPointerDown={(event) => {
        if (event.button !== 2) return;
        const selection = window.getSelection();
        setKeepsBrowserMenu(
          selection != null &&
            !selection.isCollapsed &&
            articleRef.current?.contains(selection.anchorNode) === true,
        );
      }}
      onClick={(event) => {
        // Not while editing: the textarea and its buttons own the card then.
        if (isEditing) return;
        if (landedOnAControl(event.target)) return;
        // Somebody highlighting the text to copy it has not asked to go
        // anywhere; the click that ends a drag would otherwise seek.
        if (window.getSelection()?.isCollapsed === false) return;
        onSelect(comment);
      }}
      className={cn(
        "border-b border-border px-3 py-3 transition-colors duration-150",
        !isEditing && "cursor-pointer",
        isSelected ? "border-l-2 border-l-primary bg-panel-elevated pl-[10px]" : "hover:bg-panel",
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
              <span className="text-[10px] text-muted-foreground uppercase">Khách</span>
            ) : null}
            <span className="text-xs text-muted-foreground">
              <RelativeTime value={comment.createdAt} />
            </span>
            {comment.editedAt ? (
              <span className="text-xs text-muted-foreground">(đã sửa)</span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2">
            {/* A real button, so keyboard users can seek from the list. Absent
                on a still, where every comment would read 0:00 and the button
                would seek to a moment that does not exist. */}
            {capabilitiesOf(mediaKindOf(asset)).hasTimeline ? (
              <button
                type="button"
                onClick={() => onSelect(comment)}
                className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-panel-elevated focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={`Nhảy tới ${formatTimeByFormat(timeFormat, comment.timeMs, fps, asset.durationMs)}`}
              >
                {formatTimeByFormat(timeFormat, comment.timeMs, fps, asset.durationMs)}
              </button>
            ) : null}

            {showAudience ? <AudienceTag audience={comment.audience} /> : null}

            {comment.textAnchor ? (
              // What was highlighted, stored with the comment. On a later
              // version the words may have changed underneath it, and this is
              // then the only record of what was actually being talked about.
              <button
                type="button"
                onClick={() => onSelect(comment)}
                className="max-w-[16rem] truncate rounded border-l-2 border-warning/60 bg-warning/10 px-1.5 py-0.5 text-left text-[11px] text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                title={comment.textAnchor.quote}
                aria-label={`Xem đoạn đã bôi: ${comment.textAnchor.quote}`}
              >
                “{comment.textAnchor.quote}”
              </button>
            ) : null}

            {comment.annotation ? (
              // A real button, and for a still the only way back to the
              // drawing: an image has no timecode chip to click, because it
              // has no moment to jump to.
              <button
                type="button"
                onClick={() => onSelect(comment)}
                aria-label={`Xem nét vẽ trong bình luận của ${comment.author.name}`}
                className="flex items-center gap-1 rounded px-1 text-[11px] text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <PenLine className="size-3" aria-hidden />
                Nét vẽ
              </button>
            ) : null}

            {isResolved ? (
              <span className="flex items-center gap-1 text-[11px] text-success">
                <Check className="size-3" aria-hidden />
                Đã xử lý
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
                aria-label="Sửa bình luận"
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
                  Huỷ
                </Button>
                <Button
                  size="sm"
                  onClick={save}
                  disabled={isSaving || (draft.trim().length === 0 && !comment.annotation)}
                >
                  Lưu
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
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-panel-elevated hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Thao tác với bình luận của ${comment.author.name}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <CardActionList actions={actions} surface="dropdown" />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </article>
  );

  if (!hasMenu) return article;

  return (
    // Not while it is being edited, where a right-click belongs to the text
    // field, and not over a selection, which is about to be copied.
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={isEditing || keepsBrowserMenu}>
        {article}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <CardActionList
          actions={actions}
          surface="context"
          heading={`Bình luận của ${comment.author.name}`}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}
