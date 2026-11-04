"use client";

import { useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Check,
  CloudOff,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  MoveRight,
  Plus,
  Tag as TagIcon,
  Pencil,
  Upload,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { VideoSettingsDialog } from "@/components/workflow/video-settings-dialog";
import { LinkDialog } from "@/components/workflow/link-dialog";
import { NewTagForm } from "@/components/workflow/new-tag-form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { VideoStatusPanel } from "@/components/workflow/video-status-panel";
import { useCardUpload } from "@/components/upload/uploads-here";
import { DragPreview } from "@/components/workflow/drag-preview";
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatAbsoluteDate, formatBytes, formatDuration, initialsOf } from "@/lib/format";
import { RelativeTime } from "@/components/common/relative-time";
import { ASSET_COLUMNS, NotApplicable } from "@/components/workflow/asset-columns";
import { RatingStars } from "@/components/workflow/rating-stars";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { KIND_ICON, KindTag } from "@/components/media/kind-icon";
import { stageProgressFor } from "@/lib/workflow-stage";
import { mayDeleteVideo } from "@/lib/video-deletion";
import { versionRefusalHint } from "@/lib/video-versioning";
import { ASPECT_CLASS, TITLE_CLAMP, type BoardAppearance } from "@/lib/board-appearance";
import { cn } from "@/lib/utils";
import type { TagSummaryDto, VideoSummaryDto } from "@/types/workflow-dto";

const TAG_CLASS: Record<string, string> = {
  violet: "bg-chart-1/15 text-chart-1",
  blue: "bg-chart-2/15 text-chart-2",
  emerald: "bg-success/15 text-success",
  amber: "bg-warning/15 text-warning",
  rose: "bg-chart-5/15 text-chart-5",
  cyan: "bg-chart-2/15 text-chart-2",
  slate: "bg-muted text-muted-foreground",
};

interface VideoCardProps {
  video: VideoSummaryDto;
  tags: TagSummaryDto[];
  href: string;
  projectId: string;
  /** The signed-in user, so the card can say a stage is waiting on them. */
  viewerId: string | null;
  /** Title, description and tags. */
  canEdit: boolean;
  /** Reviewer assignment, and archiving or deleting anybody's video. */
  canAdminister: boolean;
  /** Deleting your own work, while it is still yours to change. */
  canDeleteOwnDraft: boolean;
  /** Whether this viewer may score it. Read-only stars for everybody else. */
  canRate: boolean;
  /** Moving between folders. */
  canManageFolders: boolean;
  /**
   * Filing it under a tag, which everybody in the project may do — including
   * making the tag. It is not the same right as editing the asset: the person
   * who needs to find something again is not always the one who may rename it.
   */
  canAssignTags: boolean;
  onMove: () => void;
  /** Writes what this drag carries. */
  onDragStart: (dataTransfer: DataTransfer) => void;
  /** Opens the upload dialog aimed at this video. Absent without the right. */
  onUploadVersion?: () => void;
  /** Starts a new asset from this one. Only a script offers it. */
  onStartAsset?: () => void;
  appearance: BoardAppearance;
}

/**
 * The facts drawn over a thumbnail — version, kind, open comments, length.
 *
 * 12px: they are read over a picture, at a glance, and at 10px they were the
 * smallest words on the board. One height for all of them, so the corners line
 * up whichever are showing.
 */
const THUMBNAIL_BADGE = "rounded bg-background/85 px-1.5 py-0.5 text-xs";

/** One card per logical video, whatever its version count. */
/** Length for anything that plays, pixel size for anything that does not. */
function captionFor(video: VideoSummaryDto): string | null {
  if (video.durationMs) return formatDuration(video.durationMs);
  if (video.width && video.height) return `${video.width} × ${video.height}`;
  return null;
}

export function VideoCard({
  video,
  tags,
  href,
  projectId,
  viewerId,
  canEdit,
  canAdminister,
  canDeleteOwnDraft,
  canRate,
  canManageFolders,
  canAssignTags,
  onMove,
  onDragStart,
  onUploadVersion,
  onStartAsset,
  appearance,
}: VideoCardProps) {
  const isList = appearance.layout === "list";
  const showInfo = appearance.showInfo;
  const router = useRouter();
  const [showSettings, setShowSettings] = useState(false);
  const [confirming, setConfirming] = useState<"archive" | "delete" | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * The tags as this card believes them while a menu is open.
   *
   * Each toggle sends the whole list, and the props behind it only catch up
   * after the server answers and the route refreshes. Computing every toggle
   * from the props meant a second one in the same open menu was worked out
   * from the state before the first — so adding one tag and removing another
   * sent the removal as if the addition had never happened.
   */
  const [pendingTagIds, setPendingTagIds] = useState<string[] | null>(null);
  const [makingTag, setMakingTag] = useState(false);
  const shownTagIds = pendingTagIds ?? video.tagIds;
  const [isDragging, setIsDragging] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  const videoTags = tags.filter((tag) => video.tagIds.includes(tag.id));

  // A card links out only once the file is playable. Until ffprobe and the
  // poster job finish there is nothing to review, so the card says so
  // instead of opening a player that cannot start.
  const processing = video.processingStatus;
  // By whether it plays, not by whether it was processed: a processed HEVC
  // master with no copies yet is not ready, and not broken either.
  const isReady = video.playback === "ready";
  const hasFailed = video.playback === "unplayable";
  const isMakingCopies = video.playback === "preparing" && processing === "ready";
  // No version yet. While its upload is on its way that is a wait, said as one
  // — with how far it has got to the person sending it — and not the failed
  // upload it used to look like (D163). Only an upload that stopped leaves the
  // card empty for good, and even that is no fault in the file.
  const isEmpty = processing == null;
  const upload = useCardUpload(video);
  const isStopped = isEmpty && (upload == null || upload.state === "interrupted");
  // Or a card that is only an address (D154): nothing to process, play or
  // review, and opened in a new tab rather than here.
  const link = video.link;

  const KindIcon = link ? Link2 : KIND_ICON[video.kind];
  const sizeCaption = link ? link.host : captionFor(video);

  const isApproved = stageProgressFor(video.workflowStatus).isComplete;
  // One kind per card, so this is one question. It used to be a list of kinds,
  // and every screen that read it had to work out which of them was meant.
  const canRevise = video.acceptsVersion;

  const canDelete = mayDeleteVideo({
    canArchiveAny: canAdminister,
    canDeleteOwnDraft,
    actorUserId: viewerId,
    createdById: video.createdById,
    status: video.workflowStatus,
  });

  // Whether this is an undo of the last upload or the end of the card. The
  // server works it out from the versions that exist; saying it in the menu and
  // again in the dialog is what stops the second one being a surprise.
  const removesVersion = video.deleteRemoves === "version";

  /**
   * Puts a tag on this asset, or takes it off.
   *
   * The same change `Sửa thông tin` makes, one row at a time. That dialog is
   * where a name and a description are edited too, and reaching for it to add
   * one tag meant opening a form, finding the tag, and saving — for something
   * that is one click on the menu already open.
   */
  async function toggleTag(tagId: string) {
    const next = shownTagIds.includes(tagId)
      ? shownTagIds.filter((id) => id !== tagId)
      : [...shownTagIds, tagId];

    setPendingTagIds(next);
    try {
      await apiFetch(`/api/videos/${video.id}`, { method: "PATCH", body: { tagIds: next } });
      router.refresh();
    } catch (error) {
      // Back to whatever the card actually carries, rather than leaving a tick
      // beside a tag the server never took.
      setPendingTagIds(null);
      toast.error(messageFor(error, "Không đổi được thẻ"));
    }
  }

  async function rate(value: number | null) {
    try {
      await apiFetch(`/api/videos/${video.id}/rating`, { method: "PUT", body: { value } });
      // The row shows the average across everybody, so it cannot be worked out
      // from what was just sent; the server's answer comes back through here.
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Không lưu được điểm chấm"));
    }
  }

  async function runAction(kind: "archive" | "delete") {
    setIsBusy(true);
    try {
      if (kind === "archive") {
        await apiFetch(`/api/videos/${video.id}`, {
          method: "PATCH",
          body: { lifecycleStatus: "archived" },
        });
        toast.success(`Đã lưu trữ "${video.title}"`);
      } else {
        // The version this page is showing, so an upload that landed since it
        // loaded is refused rather than deleted in place of the one meant.
        const query = video.currentVersionId ? `?versionId=${video.currentVersionId}` : "";
        const result = await apiFetch<{
          removed: "version" | "asset";
          versionNumber?: number;
          currentVersionNumber?: number;
        }>(`/api/videos/${video.id}${query}`, { method: "DELETE" });

        // What the server did, not what the menu offered: the two can differ if
        // somebody uploaded or deleted while this card sat on screen.
        toast.success(
          result.removed === "version"
            ? `Đã xoá v${result.versionNumber} — "${video.title}" quay về v${result.currentVersionNumber}`
            : `Đã xoá "${video.title}"`,
        );
      }
      setConfirming(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, kind === "archive" ? "Không lưu trữ được" : "Không xoá được"));
    } finally {
      setIsBusy(false);
    }
  }

  async function copyLink() {
    try {
      // A link card's own address: that is what anybody copying its link means.
      await navigator.clipboard.writeText(
        link ? link.url : new URL(href, window.location.origin).toString(),
      );
      toast.success("Đã chép link");
    } catch {
      // Clipboard access is refused in some browsers and every insecure
      // context. Saying so beats a menu item that silently does nothing.
      toast.error("Trình duyệt không cho trang chép nội dung đó");
    }
  }

  /**
   * An anchor click, not a fetch and not the router: the response is a file, so
   * the browser saves it straight to disk without the page holding it in memory
   * or trying to render it as a route. An empty `download` says "save this" and
   * leaves the name to the server.
   */
  function downloadVersion(versionId: string) {
    const link = document.createElement("a");
    link.href = `/api/assets/${versionId}/download`;
    link.download = "";
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
  }

  /**
   * One version is one click. Several become a submenu, because picking is
   * only a question when there is something to pick between — and a card that
   * always asked would put a step in front of the common case.
   */
  const downloadAction: CardAction = {
    key: "download",
    label: "Tải xuống",
    icon: Download,
    separatorBefore: true,
    ...(video.versions.length > 1
      ? {
          items: video.versions.map((version) => ({
            key: version.id,
            // Every row here is the same kind, because a card holds one asset.
            // The kind used to lead, back when a card's script and its first
            // cut were both v1 and the number named two different rows.
            label: `v${version.versionNumber}${
              version.isApproved ? " · Đã duyệt" : version.isCurrent ? " · Hiện tại" : ""
            }`,
            icon: version.isApproved ? Check : KIND_ICON[version.kind],
            hint: formatBytes(version.byteSize),
            onSelect: () => downloadVersion(version.id),
          })),
        }
      : {
          onSelect: () => {
            const only = video.versions[0]?.id ?? video.currentVersionId;
            if (only) downloadVersion(only);
          },
        }),
  };

  // Defined once, rendered by both the ⋯ button and the right-click menu.
  const actions: CardAction[] = [
    // A link opens its address, and has no file to download, revise or make
    // anything from (D154).
    ...(link
      ? ([
          {
            key: "open-link",
            label: "Mở link",
            icon: ExternalLink,
            onSelect: () => window.open(link.url, "_blank", "noopener,noreferrer"),
          },
          { key: "copy", label: "Chép link", icon: Link2, onSelect: () => void copyLink() },
        ] as CardAction[])
      : []),
    ...(isReady && !link
      ? ([
          { key: "open", label: "Mở", icon: Play, onSelect: () => router.push(href) },
          {
            key: "new-tab",
            label: "Mở ở tab mới",
            icon: ExternalLink,
            onSelect: () => window.open(href, "_blank", "noopener,noreferrer"),
          },
          { key: "copy", label: "Chép link", icon: Link2, onSelect: () => void copyLink() },
        ] as CardAction[])
      : []),
    // Not gated on the current version being playable: when a re-upload fails
    // processing, the older versions are still there and still worth saving.
    ...(video.versions.length > 0 ? [downloadAction] : []),
    // Two different things, which used to be one row that changed its name.
    // Revising this asset is not the same act as making something new from it,
    // and a script can do the second while being closed to the first.
    ...(onUploadVersion && !link
      ? ([
          {
            key: "new-version",
            label: "Tải lên bản mới",
            icon: Upload,
            separatorBefore: true,
            // Offered only when the card can actually take one, by the rule
            // the server enforces — and when it cannot, the reason is on the
            // item rather than left to be discovered by trying.
            disabled: !canRevise,
            hint: canRevise
              ? undefined
              : (versionRefusalHint(video.workflowStatus) ??
                "Bản này đã duyệt hoặc đang chờ quyết định."),
            onSelect: onUploadVersion,
          },
        ] as CardAction[])
      : []),
    ...(onStartAsset && video.canStartAssets
      ? ([
          {
            key: "start-asset",
            label: "Tạo nội dung từ cái này",
            icon: Sparkles,
            onSelect: onStartAsset,
          },
        ] as CardAction[])
      : []),
    ...(canEdit
      ? [
          {
            key: "edit",
            label: link ? "Sửa link" : "Sửa thông tin",
            icon: Pencil,
            separatorBefore: link != null || !onUploadVersion,
            onSelect: () => setShowSettings(true),
          } as CardAction,
        ]
      : []),
    // Only where there are tags to put on: a submenu opening onto nothing is
    // worse than no submenu, because it reads as something being broken.
    ...(canAssignTags
      ? ([
          {
            key: "tags",
            label: "Thẻ",
            icon: TagIcon,
            items: [
              ...tags.map((tag) => ({
                key: tag.id,
                label: tag.name,
                icon: TagIcon,
                checked: shownTagIds.includes(tag.id),
                onSelect: () => void toggleTag(tag.id),
              })),
              // Last, and always there: a project with no tags yet still has to
              // offer the way to make the first one.
              {
                key: "new-tag",
                label: "Thẻ mới…",
                icon: Plus,
                separatorBefore: tags.length > 0,
                onSelect: () => setMakingTag(true),
              },
            ],
          },
        ] as CardAction[])
      : []),
    ...(canManageFolders
      ? [{ key: "move", label: "Chuyển tới…", icon: MoveRight, onSelect: onMove } as CardAction]
      : []),
    ...(canAdminister
      ? ([
          {
            key: "archive",
            label: "Lưu trữ",
            icon: Archive,
            separatorBefore: true,
            onSelect: () => setConfirming("archive"),
          },
        ] as CardAction[])
      : []),
    // Read from the same function the server enforces, so the button is never
    // offered for something the request would then refuse.
    ...(canDelete
      ? ([
          {
            key: "delete",
            label: removesVersion ? `Xoá v${video.currentVersionNumber}` : "Xoá",
            icon: Trash2,
            variant: "destructive",
            separatorBefore: !canAdminister,
            onSelect: () => setConfirming("delete"),
          },
        ] as CardAction[])
      : []),
  ];

  /**
   * The ⋯ button, wherever there is room for it.
   *
   * It normally sits beside the title, but the title can be turned off — and a
   * card whose menu disappears with its text has quietly lost half its actions
   * to anyone who does not think to right-click. So it moves onto the picture
   * instead of going away.
   */
  function dotsMenu(className: string) {
    if (actions.length === 0) return null;
    return (
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          // Closed: the props are the truth again, including any change made
          // from somewhere else while this menu was open.
          if (!open) setPendingTagIds(null);
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={className}
            aria-label={`Thao tác với ${video.title}`}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <CardActionList actions={actions} surface="dropdown" />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const media = (
    <CardMedia
      href={link ? link.url : isReady ? href : null}
      external={link != null}
      label={link ? `Mở ${video.title} ở tab mới` : undefined}
      // Small enough that the name gets the column. The row widths that suit a
      // list of cards leave a table with pictures and no titles.
      className={isList ? "w-14 shrink-0" : undefined}
    >
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-lg bg-panel ring-offset-2 ring-offset-[var(--background)] transition-shadow duration-150",
          isList ? "aspect-video" : ASPECT_CLASS[appearance.aspect],
          // Approved work reads as finished before anything has been read.
          isApproved && "ring-2 ring-success/60",
        )}
        data-testid="card-thumbnail"
      >
        {video.posterUrl ? (
          <Image
            src={video.posterUrl}
            alt=""
            fill
            sizes="320px"
            // Contained by default: a thumbnail that crops is lying about the
            // framing, and for anything not 16:9 it crops savagely — a vertical
            // cut would show a sliver of its middle. Cropping is available, but
            // only because somebody asked for it.
            className={appearance.scale === "fill" ? "object-cover" : "object-contain"}
            loading="lazy"
            unoptimized
            // Chrome turns a dragged image into a file, which the page's upload
            // dropzone then reports as a skipped upload. The card starts its own
            // drag instead.
            draggable={false}
          />
        ) : (
          <div className="flex size-full items-center justify-center">
            {/* Audio never has a poster, so this is not a missing thumbnail
                    but the card's normal state for a sound — it should look
                    chosen rather than broken. */}
            <KindIcon className="size-6 text-muted-foreground" aria-hidden />
          </div>
        )}

        {/* In a row these facts each have a column of their own, and none of
            them survives being drawn over a 56-pixel picture. A link has no
            version to number. */}
        {link ? null : (
          <span
            hidden={isList}
            className={cn("absolute top-1.5 left-1.5 font-mono", THUMBNAIL_BADGE)}
          >
            v{video.currentVersionNumber}
          </span>
        )}

        {/* What it is, and whether it is signed off, sharing a corner. The kind
            is not limited to cards without a poster: a photograph and a frame
            grabbed from a cut are the same picture to look at, so the cards
            that most need telling apart are exactly the ones that have one. */}
        {isList ? null : (
          <span className="absolute top-1.5 right-1.5 flex items-center gap-1">
            <KindTag kind={link ? "link" : video.kind} size="md" />
            {isApproved ? (
              <span
                className="flex size-5 items-center justify-center rounded bg-success text-[var(--background)]"
                title={video.isAutoApproved ? "Tự động duyệt khi hết hạn" : "Đã duyệt"}
                aria-label={video.isAutoApproved ? "Tự động duyệt" : "Đã duyệt"}
              >
                {video.isAutoApproved ? (
                  <Sparkles className="size-3.5" aria-hidden />
                ) : (
                  <Check className="size-3.5" aria-hidden />
                )}
              </span>
            ) : null}
          </span>
        )}

        {video.unresolvedFeedbackCount > 0 && !isList ? (
          <span
            className={cn(
              "absolute bottom-1.5 left-1.5 flex items-center gap-1 font-medium",
              THUMBNAIL_BADGE,
            )}
          >
            <MessageSquare className="size-3.5 text-warning" aria-hidden />
            {video.unresolvedFeedbackCount}
          </span>
        ) : null}

        {/* Length for anything that plays; pixel size for anything that does
                not. A photograph has no duration, and an empty corner where every
                other card has a badge reads as missing data. */}
        {sizeCaption && !isList ? (
          <span className={cn("absolute right-1.5 bottom-1.5 font-mono", THUMBNAIL_BADGE)}>
            {sizeCaption}
          </span>
        ) : null}

        {showInfo || isList ? null : (
          <span
            className="absolute right-1.5 bottom-1.5 z-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
            onClick={(event) => {
              // The thumbnail is a link; the button on top of it is not.
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            {dotsMenu("size-6 bg-background/85 hover:bg-background")}
          </span>
        )}

        {isReady || link ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-background/70 px-3 text-center text-xs">
            {isStopped ? (
              <>
                <CloudOff className="size-5 text-warning" aria-hidden />
                <span className="font-medium text-muted-foreground">
                  {upload ? "Tải lên bị gián đoạn" : "Chưa có tệp"}
                </span>
              </>
            ) : hasFailed && !isEmpty ? (
              <>
                <AlertTriangle className="size-5 text-destructive" aria-hidden />
                <span className="font-medium text-destructive">Không phát được</span>
              </>
            ) : (
              <>
                <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
                <span className="font-medium text-muted-foreground">
                  {upload?.state === "uploading"
                    ? upload.percent != null
                      ? `Đang tải lên ${upload.percent}%`
                      : "Đang tải lên…"
                    : isMakingCopies
                      ? "Đang dựng bản phát được…"
                      : "Đang xử lý…"}
                </span>
              </>
            )}

            {/* How far it has got, to the person sending it and nobody else. */}
            {upload?.state === "uploading" && upload.percent != null ? (
              <span
                className="absolute inset-x-0 bottom-0 h-1 bg-border"
                data-testid="card-upload-progress"
                aria-hidden
              >
                <span
                  className="block h-full bg-primary transition-[width] duration-300"
                  style={{ width: `${upload.percent}%` }}
                />
              </span>
            ) : null}
          </div>
        )}
      </div>
    </CardMedia>
  );

  const card = (
    <article
      draggable={canManageFolders}
      data-dragging={isDragging ? "true" : "false"}
      onDragStart={(event) => {
        if (!canManageFolders || !event.dataTransfer) return;
        onDragStart(event.dataTransfer);
        if (preview.current) {
          // Grabbed near the cursor, so the chip sits under the pointer rather
          // than trailing off to one side.
          event.dataTransfer.setDragImage(preview.current, 24, 24);
        }
        setIsDragging(true);
      }}
      onDragEnd={() => setIsDragging(false)}
      className={cn(
        "group rounded-xl p-1 transition-[background-color,opacity] duration-150",
        // One component, two shapes: a row and a tile share every menu, the
        // drag and the dialogs, so neither can drift from the other as actions
        // come and go.
        isList ? cn("grid items-center gap-3 px-1", ASSET_COLUMNS) : "flex flex-col gap-2",
        menuOpen && "bg-panel-elevated",
        canManageFolders && "cursor-grab active:cursor-grabbing",
        // Faded while it is in flight, so the board shows where it came from.
        isDragging && "opacity-40",
      )}
      data-testid="video-card"
      // A link has nothing to process: it is ready the moment it exists.
      data-processing={link ? "ready" : (processing ?? "unknown")}
      data-playback={video.playback}
      data-upload={upload?.state}
      data-kind={link ? "link" : video.kind}
      data-video-id={video.id}
      data-approved={isApproved ? "true" : "false"}
    >
      {isList ? (
        <>
          {/* Name: the picture and the title are one cell, so a long name
              truncates against the column and not against the thumbnail. */}
          <div className="flex min-w-0 items-center gap-2.5">
            {media}
            <p className="min-w-0 truncate text-sm font-medium" title={video.title}>
              {video.title}
            </p>
            {/* Beside the name rather than on the thumbnail: the row's picture
                is 56 pixels wide and a pill drawn over it would cover it. */}
            <KindTag kind={link ? "link" : video.kind} className="shrink-0 bg-transparent" />
          </div>

          <span className="min-w-0">
            {video.workflowStatus ? (
              <WorkflowStatusBadge
                status={video.workflowStatus}
                isAutoApproved={video.isAutoApproved}
                isBeingRevised={video.isBeingRevised}
              />
            ) : (
              <NotApplicable />
            )}
          </span>

          <span className="truncate text-xs text-muted-foreground">
            {formatAbsoluteDate(video.createdAt)}
          </span>

          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground"
              aria-hidden
            >
              {initialsOf(video.createdByName ?? "?")}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {video.createdByName ?? "Không rõ"}
            </span>
          </span>

          {/* A link has no comments, no score and no size: it is somewhere else. */}
          <span className="text-xs text-muted-foreground">
            {link ? <NotApplicable /> : video.unresolvedFeedbackCount}
          </span>

          {link ? (
            <NotApplicable />
          ) : (
            <RatingStars
              rating={video.rating}
              canRate={canRate}
              onRate={(value) => void rate(value)}
            />
          )}

          <span className="text-xs text-muted-foreground">
            {link ? <NotApplicable /> : formatBytes(video.byteSize)}
          </span>

          <span className="truncate text-xs text-muted-foreground" title={video.description}>
            {video.description || <NotApplicable />}
          </span>

          {dotsMenu("size-7")}
        </>
      ) : (
        <>
          {media}

          <div
            className={cn(
              "flex flex-col gap-1.5",
              isList && "min-w-0 flex-1",
              !showInfo && "hidden",
            )}
          >
            <div className="flex items-start justify-between gap-1">
              <p
                className={cn(
                  "min-w-0 flex-1 text-sm font-medium",
                  TITLE_CLAMP[appearance.titleLines],
                )}
                title={video.title}
              >
                {video.title}
              </p>

              {showInfo ? dotsMenu("-mt-1 -mr-1 size-6 shrink-0") : null}
            </div>

            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="truncate">{video.createdByName ?? "Không rõ"}</span>
              <span>·</span>
              <RelativeTime value={video.updatedAt} className="shrink-0" />
            </p>

            {videoTags.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {videoTags.slice(0, 4).map((tag) => (
                  <span
                    key={tag.id}
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-medium",
                      TAG_CLASS[tag.color] ?? TAG_CLASS.slate,
                    )}
                  >
                    {tag.name}
                  </span>
                ))}
                {videoTags.length > 4 ? (
                  <span className="text-[10px] text-muted-foreground">+{videoTags.length - 4}</span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* No review for a link to be at a stage of. */}
          {showInfo && !link ? (
            <VideoStatusPanel video={video} className={isList ? "w-56 shrink-0" : "mt-auto"} />
          ) : null}
        </>
      )}

      {canEdit && link && showSettings ? (
        <LinkDialog
          onOpenChange={setShowSettings}
          projectId={projectId}
          folderId={video.folderId}
          editing={{ id: video.id, title: video.title, url: link.url }}
        />
      ) : null}

      {canEdit && !link ? (
        <VideoSettingsDialog
          open={showSettings}
          onOpenChange={setShowSettings}
          projectId={projectId}
          video={video}
          tags={tags}
          canAssignReviewers={canAdminister}
        />
      ) : null}

      {/* Making a tag from the menu that was about to put one on. A dialog
          rather than a row that turns into a field, because a menu closes the
          moment focus leaves it and a field inside one cannot be typed in. */}
      <Dialog open={makingTag} onOpenChange={setMakingTag}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Thẻ mới</DialogTitle>
            <DialogDescription>
              Thẻ được gắn vào “{video.title}” ngay khi tạo xong, và sau đó ai trong dự án cũng dùng
              được.
            </DialogDescription>
          </DialogHeader>
          <NewTagForm
            projectId={projectId}
            onCancel={() => setMakingTag(false)}
            onCreated={(tag) => {
              setMakingTag(false);
              void toggleTag(tag.id);
            }}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirming != null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === "archive"
                ? "Lưu trữ nội dung này?"
                : link
                  ? "Xoá link này?"
                  : removesVersion
                    ? `Xoá v${video.currentVersionNumber}?`
                    : "Xoá nội dung này?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === "archive"
                ? `"${video.title}" rời khỏi danh sách đang chạy. Không mất gì cả, và quản trị có thể khôi phục.`
                : link
                  ? `"${video.title}" rời khỏi dự án. Trang mà link trỏ tới vẫn nguyên, và nhật ký hoạt động vẫn giữ lại dấu vết.`
                  : removesVersion
                    ? `v${video.currentVersionNumber} và các bình luận trên nó sẽ không còn truy cập được. "${video.title}" quay về bản trước đó, giữ nguyên bình luận và quyết định của bản ấy.`
                    : `"${video.title}" cùng toàn bộ phiên bản, bình luận và quyết định sẽ không còn truy cập được. Nhật ký hoạt động vẫn giữ lại dấu vết.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBusy}>Huỷ</AlertDialogCancel>
            <AlertDialogAction
              disabled={isBusy}
              onClick={(event) => {
                // Keep the dialog up until the request settles.
                event.preventDefault();
                if (confirming) void runAction(confirming);
              }}
            >
              {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {confirming === "delete" ? "Xoá" : "Lưu trữ"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );

  // Outside the card, so its text does not double up in the card's own.
  const chip = canManageFolders ? (
    <DragPreview
      ref={preview}
      posterUrl={video.posterUrl}
      badge={link ? "Link" : `v${video.currentVersionNumber}`}
      caption={sizeCaption}
    />
  ) : null;

  if (actions.length === 0) {
    return (
      <>
        {card}
        {chip}
      </>
    );
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
        <ContextMenuContent>
          <CardActionList actions={actions} surface="context" heading={video.title} />
        </ContextMenuContent>
      </ContextMenu>
      {chip}
    </>
  );
}

/** Wraps the thumbnail in a link only when there is something to open. */
function CardMedia({
  href,
  external = false,
  label,
  className,
  children,
}: {
  href: string | null;
  /** Somewhere else on the web, opened in a tab of its own (D154). */
  external?: boolean;
  /** Its name, where the picture alone does not say where it goes. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  if (href == null) {
    return <div className={cn("cursor-default", className)}>{children}</div>;
  }

  const classes = cn(
    "rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none",
    className,
  );

  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        // Nothing of this page handed to the other one: no `window.opener`
        // to reach back through, and no address it was opened from.
        rel="noopener noreferrer"
        draggable={false}
        aria-label={label}
        className={classes}
      >
        {children}
      </a>
    );
  }

  return (
    <Link
      href={href}
      // The card owns the drag. Left to itself the browser would start a link
      // drag from here, which carries a URL nobody on this page can use.
      draggable={false}
      aria-label={label}
      className={classes}
    >
      {children}
    </Link>
  );
}
