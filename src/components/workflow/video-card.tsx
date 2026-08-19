"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { AlertTriangle, Archive, Film, Loader2, MessageSquare, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { VideoSettingsDialog } from "@/components/workflow/video-settings-dialog";
import { apiFetch, messageFor } from "@/lib/api-client";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { formatDuration, formatRelativeTime } from "@/lib/format";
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
  /** Title, description and tags. */
  canEdit: boolean;
  /** Reviewer assignment, archive and delete. */
  canAdminister: boolean;
}

/** One card per logical video, whatever its version count. */
export function VideoCard({
  video,
  tags,
  href,
  projectId,
  canEdit,
  canAdminister,
}: VideoCardProps) {
  const router = useRouter();
  const [showSettings, setShowSettings] = useState(false);
  const [confirming, setConfirming] = useState<"archive" | "delete" | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const videoTags = tags.filter((tag) => video.tagIds.includes(tag.id));

  // A card links out only once the file is playable. Until ffprobe and the
  // poster job finish there is nothing to review, so the card says so
  // instead of opening a player that cannot start.
  const status = video.processingStatus;
  const isReady = status === "ready";
  const hasFailed = status === "error";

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

  return (
    <article
      className="group flex flex-col gap-2"
      data-testid="video-card"
      data-processing={status ?? "unknown"}
    >
      <CardMedia href={isReady ? href : null}>
        <div className="bg-panel relative aspect-video w-full overflow-hidden rounded-lg">
          {video.posterUrl ? (
            <Image
              src={video.posterUrl}
              alt=""
              fill
              sizes="320px"
              className="object-cover"
              loading="lazy"
              unoptimized
            />
          ) : (
            <div className="flex size-full items-center justify-center">
              <Film className="text-muted-foreground size-6" aria-hidden />
            </div>
          )}

          <span className="bg-background/85 absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]">
            v{video.currentVersionNumber}
          </span>

          {video.durationMs ? (
            <span className="bg-background/85 absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 font-mono text-[10px]">
              {formatDuration(video.durationMs)}
            </span>
          ) : null}

          {isReady ? null : (
            <div className="bg-background/70 absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs">
              {hasFailed ? (
                <>
                  <AlertTriangle className="text-destructive size-5" aria-hidden />
                  <span className="text-destructive font-medium">Processing failed</span>
                </>
              ) : (
                <>
                  <Loader2 className="text-muted-foreground size-5 animate-spin" aria-hidden />
                  <span className="text-muted-foreground font-medium">Processing…</span>
                </>
              )}
            </div>
          )}
        </div>
      </CardMedia>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium" title={video.title}>
            {video.title}
          </p>
          {video.workflowStatus ? <WorkflowStatusBadge status={video.workflowStatus} /> : null}

          {canEdit || canAdminister ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="-mt-1 -mr-1 size-6 shrink-0"
                  aria-label={`Actions for ${video.title}`}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit ? (
                  <DropdownMenuItem onSelect={() => setShowSettings(true)}>
                    <Pencil aria-hidden />
                    Edit details
                  </DropdownMenuItem>
                ) : null}
                {canAdminister ? (
                  <>
                    {canEdit ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuItem onSelect={() => setConfirming("archive")}>
                      <Archive aria-hidden />
                      Archive
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirming("delete")}>
                      <Trash2 aria-hidden />
                      Delete
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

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
              <span className="text-muted-foreground text-[10px]">
                +{videoTags.length - 4}
              </span>
            ) : null}
          </div>
        ) : null}

        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <span className="truncate">{video.createdByName ?? "Unknown"}</span>
          <span>·</span>
          <span className="shrink-0">{formatRelativeTime(video.updatedAt)}</span>
          {video.unresolvedFeedbackCount > 0 ? (
            <>
              <span>·</span>
              <span className="text-warning flex shrink-0 items-center gap-0.5">
                <MessageSquare className="size-3" aria-hidden />
                {video.unresolvedFeedbackCount}
              </span>
            </>
          ) : null}
        </p>
      </div>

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

      <AlertDialog
        open={confirming != null}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === "delete" ? "Delete this video?" : "Archive this video?"}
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
}

/** Wraps the thumbnail in a link only when there is something to open. */
function CardMedia({ href, children }: { href: string | null; children: ReactNode }) {
  if (href == null) {
    return <div className="cursor-default">{children}</div>;
  }

  return (
    <Link
      href={href}
      className="focus-visible:ring-ring rounded-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)] focus-visible:outline-none"
    >
      {children}
    </Link>
  );
}
