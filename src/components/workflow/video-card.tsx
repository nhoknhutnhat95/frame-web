"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Check,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  MoveRight,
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
import { Checkbox } from "@/components/ui/checkbox";
import { CardActionList, type CardAction } from "@/components/workflow/card-actions";
import { VideoSettingsDialog } from "@/components/workflow/video-settings-dialog";
import { VideoStatusPanel } from "@/components/workflow/video-status-panel";
import { DragPreview } from "@/components/workflow/drag-preview";
import { ThumbnailScrubber } from "@/components/workflow/thumbnail-scrubber";
import { apiFetch, messageFor } from "@/lib/api-client";
import {
  formatAbsoluteDate,
  formatBytes,
  formatDuration,
  formatRelativeTime,
  initialsOf,
} from "@/lib/format";
import { ASSET_COLUMNS, NotApplicable } from "@/components/workflow/asset-columns";
import { RatingStars } from "@/components/workflow/rating-stars";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { KIND_ICON, KIND_LABEL, KindTag } from "@/components/media/kind-icon";
import { stageProgressFor } from "@/lib/workflow-stage";
import { mayDeleteVideo } from "@/lib/video-deletion";
import { versionRefusalHint } from "@/lib/video-versioning";
import {
  ASPECT_CLASS,
  ASPECT_RATIO,
  TITLE_CLAMP,
  type BoardAppearance,
} from "@/lib/board-appearance";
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
  selected: boolean;
  /** False in a grouped or filtered view, where a selection has no folder to
   *  move into and the checkboxes would only be noise. */
  selectable: boolean;
  onSelectedChange: (selected: boolean) => void;
  onMove: () => void;
  /** Writes what this drag carries — this card, or the whole selection. */
  onDragStart: (dataTransfer: DataTransfer) => void;
  /** How many things are selected, so a group drag says so on the chip. */
  selectedCount: number;
  /** Opens the upload dialog aimed at this video. Absent without the right. */
  onUploadVersion?: () => void;
  appearance: BoardAppearance;
}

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
  selected,
  selectable,
  onSelectedChange,
  onMove,
  onDragStart,
  selectedCount,
  onUploadVersion,
  appearance,
}: VideoCardProps) {
  const isList = appearance.layout === "list";
  const showInfo = appearance.showInfo;
  const router = useRouter();
  const [showSettings, setShowSettings] = useState(false);
  const [confirming, setConfirming] = useState<"archive" | "delete" | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const preview = useRef<HTMLDivElement>(null);
  const videoTags = tags.filter((tag) => video.tagIds.includes(tag.id));

  // A card links out only once the file is playable. Until ffprobe and the
  // poster job finish there is nothing to review, so the card says so
  // instead of opening a player that cannot start.
  const processing = video.processingStatus;
  const isReady = processing === "ready";
  const hasFailed = processing === "error";
  // No version at all: the upload never got far enough to create one. Left as
  // "Processing…" this waits forever for something that is not coming.
  const isEmpty = processing == null;

  const KindIcon = KIND_ICON[video.kind];
  const sizeCaption = captionFor(video);

  const isApproved = stageProgressFor(video.workflowStatus).isComplete;
  // Whether any line on this card is open, which is not the same as whether the
  // version being shown happens to be a draft.
  const canRevise = video.acceptsKinds.length > 0;

  // What the menu should offer, said in the words of the thing being added.
  // A card whose script is approved and which has nothing else on it yet is
  // waiting for the work, not for a revision — and "Upload v2" was doubly
  // wrong there: it named a number that only the file being picked decides,
  // and it described making a cut as revising the script it came from.
  const openMediaKinds = video.acceptsKinds.filter((kind) => kind !== "script");
  // Whether any line that is *open* already has something on it. Asking whether
  // the card has media at all was wrong while a cut sat in review: the video
  // line is shut, sound and stills are not, and "Upload a new version" named
  // the one thing that could not be uploaded.
  const addingToAnExistingLine = openMediaKinds.some((kind) =>
    video.versions.some((version) => version.kind === kind),
  );
  const uploadLabel =
    openMediaKinds.length > 0 && !addingToAnExistingLine
      ? `Add ${openMediaKinds.map((kind) => KIND_LABEL[kind].toLowerCase()).join(", ")}`
      : "Upload a new version";

  const canDelete = mayDeleteVideo({
    canArchiveAny: canAdminister,
    canDeleteOwnDraft,
    actorUserId: viewerId,
    createdById: video.createdById,
    status: video.workflowStatus,
  });

  async function rate(value: number | null) {
    try {
      await apiFetch(`/api/videos/${video.id}/rating`, { method: "PUT", body: { value } });
      // The row shows the average across everybody, so it cannot be worked out
      // from what was just sent; the server's answer comes back through here.
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, "Could not save that rating"));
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
        toast.success(`"${video.title}" archived`);
      } else {
        await apiFetch(`/api/videos/${video.id}`, { method: "DELETE" });
        toast.success(`"${video.title}" deleted`);
      }
      setConfirming(null);
      router.refresh();
    } catch (error) {
      toast.error(messageFor(error, `Could not ${kind} that video`));
    } finally {
      setIsBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).toString());
      toast.success("Link copied");
    } catch {
      // Clipboard access is refused in some browsers and every insecure
      // context. Saying so beats a menu item that silently does nothing.
      toast.error("Your browser would not let the page copy that");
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
    label: "Download",
    icon: Download,
    separatorBefore: true,
    ...(video.versions.length > 1
      ? {
          items: video.versions.map((version) => ({
            key: version.id,
            // The kind leads, because the numbers no longer separate these
            // rows: a card's script and its first cut are both v1, and a menu
            // offering "v1" twice is a menu that cannot be used.
            label: `${KIND_LABEL[version.kind]} v${version.versionNumber}${
              version.isApproved ? " · Approved" : version.isCurrent ? " · Current" : ""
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
    ...(isReady
      ? ([
          { key: "open", label: "Open", icon: Play, onSelect: () => router.push(href) },
          {
            key: "new-tab",
            label: "Open in new tab",
            icon: ExternalLink,
            onSelect: () => window.open(href, "_blank", "noopener,noreferrer"),
          },
          { key: "copy", label: "Copy link", icon: Link2, onSelect: () => void copyLink() },
        ] as CardAction[])
      : []),
    // Not gated on the current version being playable: when a re-upload fails
    // processing, the older versions are still there and still worth saving.
    ...(video.versions.length > 0 ? [downloadAction] : []),
    ...(onUploadVersion
      ? ([
          {
            key: "new-version",
            label: uploadLabel,
            icon: Upload,
            separatorBefore: true,
            // Offered only when the card can actually take one, by the rule
            // the server enforces — and when it cannot, the reason is on the
            // item rather than left to be discovered by trying.
            disabled: !canRevise,
            hint: canRevise
              ? undefined
              : (versionRefusalHint(video.workflowStatus) ??
                "Every version here is approved or waiting on a decision."),
            onSelect: onUploadVersion,
          },
        ] as CardAction[])
      : []),
    ...(canEdit
      ? [
          {
            key: "edit",
            label: "Edit details",
            icon: Pencil,
            separatorBefore: !onUploadVersion,
            onSelect: () => setShowSettings(true),
          } as CardAction,
        ]
      : []),
    ...(canManageFolders
      ? [{ key: "move", label: "Move to…", icon: MoveRight, onSelect: onMove } as CardAction]
      : []),
    ...(canAdminister
      ? ([
          {
            key: "archive",
            label: "Archive",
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
            label: "Delete",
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
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={className}
            aria-label={`Actions for ${video.title}`}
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
      href={isReady ? href : null}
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
      >
        {selectable ? (
          <span
            className={cn(
              "absolute top-1.5 left-1.5 z-10 transition-opacity duration-150",
              selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
            // The thumbnail is a link; the checkbox inside it is not.
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <Checkbox
              checked={selected}
              onCheckedChange={(next) => onSelectedChange(next === true)}
              aria-label={`Select ${video.title}`}
              className="bg-background/90"
            />
          </span>
        ) : null}

        {video.posterUrl ? (
          <ThumbnailScrubber
            posterUrl={video.posterUrl}
            // Only once it is playable: a version still processing has a
            // poster but nothing to scrub through yet.
            storyboard={isReady ? video.storyboard : null}
            alt=""
            cardAspect={isList ? 16 / 9 : ASPECT_RATIO[appearance.aspect]}
            scale={appearance.scale}
            disabled={isDragging}
          />
        ) : (
          <div className="flex size-full items-center justify-center">
            {/* Audio never has a poster, so this is not a missing thumbnail
                    but the card's normal state for a sound — it should look
                    chosen rather than broken. */}
            <KindIcon className="size-6 text-muted-foreground" aria-hidden />
          </div>
        )}

        {/* Yields the corner to the checkbox rather than sitting under it. In a
            row these facts each have a column of their own, and none of them
            survives being drawn over a 56-pixel picture. */}
        <span
          hidden={isList}
          className={cn(
            "absolute top-1.5 left-1.5 rounded bg-background/85 px-1.5 py-0.5 font-mono text-[10px] transition-opacity duration-150",
            selectable && "group-hover:opacity-0",
            selectable && selected && "opacity-0",
          )}
        >
          v{video.currentVersionNumber}
        </span>

        {/* What it is, and whether it is signed off, sharing a corner. The kind
            is not limited to cards without a poster: a photograph and a frame
            grabbed from a cut are the same picture to look at, so the cards
            that most need telling apart are exactly the ones that have one. */}
        {isList ? null : (
          <span className="absolute top-1.5 right-1.5 flex items-center gap-1">
            <KindTag kind={video.kind} />
            {isApproved ? (
              <span
                className="flex size-5 items-center justify-center rounded bg-success text-[var(--background)]"
                title={video.isAutoApproved ? "Approved automatically at the deadline" : "Approved"}
                aria-label={video.isAutoApproved ? "Approved automatically" : "Approved"}
              >
                {video.isAutoApproved ? (
                  <Sparkles className="size-3" aria-hidden />
                ) : (
                  <Check className="size-3" aria-hidden />
                )}
              </span>
            ) : null}
          </span>
        )}

        {video.unresolvedFeedbackCount > 0 && !isList ? (
          <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium">
            <MessageSquare className="size-3 text-warning" aria-hidden />
            {video.unresolvedFeedbackCount}
          </span>
        ) : null}

        {/* Length for anything that plays; pixel size for anything that does
                not. A photograph has no duration, and an empty corner where every
                other card has a badge reads as missing data. */}
        {sizeCaption && !isList ? (
          <span className="absolute right-1.5 bottom-1.5 rounded bg-background/85 px-1.5 py-0.5 font-mono text-[10px]">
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

        {isReady ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-background/70 px-3 text-center text-xs">
            {hasFailed || isEmpty ? (
              <>
                <AlertTriangle className="size-5 text-destructive" aria-hidden />
                <span className="font-medium text-destructive">
                  {isEmpty ? "Upload did not finish" : "Cannot be played"}
                </span>
              </>
            ) : (
              <>
                <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
                <span className="font-medium text-muted-foreground">Processing…</span>
              </>
            )}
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
        // drag, the selection and the dialogs, so neither can drift from the
        // other as actions come and go.
        isList ? cn("grid items-center gap-3 px-1", ASSET_COLUMNS) : "flex flex-col gap-2",
        (selected || menuOpen) && "bg-panel-elevated",
        canManageFolders && "cursor-grab active:cursor-grabbing",
        // Faded while it is in flight, so the board shows where it came from.
        isDragging && "opacity-40",
      )}
      data-testid="video-card"
      data-selected={selected ? "true" : "false"}
      data-processing={processing ?? "unknown"}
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
            <KindTag kind={video.kind} className="shrink-0 bg-transparent" />
          </div>

          <span className="min-w-0">
            {video.workflowStatus ? (
              <WorkflowStatusBadge
                status={video.workflowStatus}
                isAutoApproved={video.isAutoApproved}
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
              {video.createdByName ?? "Unknown"}
            </span>
          </span>

          <span className="text-xs text-muted-foreground">{video.unresolvedFeedbackCount}</span>

          <RatingStars
            rating={video.rating}
            canRate={canRate}
            onRate={(value) => void rate(value)}
          />

          <span className="text-xs text-muted-foreground">{formatBytes(video.byteSize)}</span>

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
              <span className="truncate">{video.createdByName ?? "Unknown"}</span>
              <span>·</span>
              <span className="shrink-0">{formatRelativeTime(video.updatedAt)}</span>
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

          {showInfo ? (
            <VideoStatusPanel video={video} className={isList ? "w-56 shrink-0" : "mt-auto"} />
          ) : null}
        </>
      )}

      {canEdit ? (
        <VideoSettingsDialog
          open={showSettings}
          onOpenChange={setShowSettings}
          projectId={projectId}
          video={video}
          tags={tags}
          canAssignReviewers={canAdminister}
        />
      ) : null}

      <AlertDialog open={confirming != null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === "delete" ? "Delete this asset?" : "Archive this asset?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === "delete"
                ? `"${video.title}" and all of its versions, comments and decisions stop being reachable. The activity log keeps the record.`
                : `"${video.title}" moves out of the active list. Nothing is lost, and an admin can restore it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isBusy}
              onClick={(event) => {
                // Keep the dialog up until the request settles.
                event.preventDefault();
                if (confirming) void runAction(confirming);
              }}
            >
              {isBusy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {confirming === "delete" ? "Delete" : "Archive"}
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
      badge={`v${video.currentVersionNumber}`}
      caption={sizeCaption}
      count={selected ? selectedCount : 1}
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
  className,
  children,
}: {
  href: string | null;
  className?: string;
  children: ReactNode;
}) {
  if (href == null) {
    return <div className={cn("cursor-default", className)}>{children}</div>;
  }

  return (
    <Link
      href={href}
      // The card owns the drag. Left to itself the browser would start a link
      // drag from here, which carries a URL nobody on this page can use.
      draggable={false}
      className={cn(
        "rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none",
        className,
      )}
    >
      {children}
    </Link>
  );
}
