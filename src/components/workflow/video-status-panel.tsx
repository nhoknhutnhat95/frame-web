"use client";

import { useEffect, useState } from "react";
import { AlarmClock, Check, MessageSquare, Sparkles, TriangleAlert, User } from "lucide-react";
import { WorkflowStageTrack } from "@/components/workflow/workflow-stage-track";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { stageProgressFor } from "@/lib/workflow-stage";
import { cn } from "@/lib/utils";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * The state of a video's review, under its card.
 *
 * Three questions, in the order people ask them: what stage is this at, is it
 * moving or stuck, and who is holding it up. The status badge and the track
 * answer the first two; the line underneath answers the third, and says "you"
 * when the answer is the person reading it — that is the one case where a grid
 * of twelve cards needs to shout.
 *
 * Read-only by design. Status here is not a label someone picks, it is the
 * result of the approval state machine, so the panel links into the review
 * screen where the actual decisions live rather than offering a dropdown that
 * could not honestly change anything.
 */

function formatRemaining(ms: number): string {
  if (ms <= 0) return "Deadline passed";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes % 60}m left`;
  return `${minutes}m left`;
}

/** Live countdown to a client review deadline. */
function Countdown({ dueAt, urgent }: { dueAt: string; urgent: boolean }) {
  const dueAtMs = new Date(dueAt).getTime();
  const [remaining, setRemaining] = useState(() => dueAtMs - Date.now());

  useEffect(() => {
    // A minute of resolution is plenty for a 5 or 24 hour window.
    const timer = setInterval(() => setRemaining(dueAtMs - Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [dueAtMs]);

  const isOverdue = remaining <= 0;
  const isSoon = !isOverdue && remaining < 60 * 60 * 1000;

  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums",
        isOverdue || isSoon
          ? "text-destructive"
          : urgent
            ? "text-warning"
            : "text-muted-foreground",
      )}
      title={`Due ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(dueAt))}`}
    >
      {isOverdue ? (
        <TriangleAlert className="size-3" aria-hidden />
      ) : (
        <AlarmClock className="size-3" aria-hidden />
      )}
      {formatRemaining(remaining)}
    </span>
  );
}

interface VideoStatusPanelProps {
  video: VideoSummaryDto;
  /** The signed-in user, so the panel can say "you" instead of a name. */
  viewerId: string | null;
  className?: string;
}

export function VideoStatusPanel({ video, viewerId, className }: VideoStatusPanelProps) {
  const status = video.workflowStatus;
  const progress = stageProgressFor(status);

  const isWaitingOnViewer = viewerId != null && video.waitingOnIds.includes(viewerId);

  // A version that cannot be played has no workflow to report, and the reason
  // it failed is the only thing worth the space.
  if (video.processingStatus === "error" || video.processingStatus == null) {
    return (
      <div
        className={cn(
          "flex flex-col gap-1.5 rounded-lg border border-destructive/40 bg-destructive/5 px-2.5 py-2",
          className,
        )}
        data-testid="video-status-panel"
        data-status="failed"
      >
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-destructive">
          <TriangleAlert className="size-3 shrink-0" aria-hidden />
          {video.processingStatus == null ? "Upload did not finish" : "Cannot be played"}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {video.processingError ??
            "No version was ever stored for this video. Upload it again, or delete it."}
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-border bg-panel px-2.5 py-2",
        // A card that needs this person is worth finding across a grid.
        isWaitingOnViewer && "border-primary/50 bg-primary/5",
        className,
      )}
      data-testid="video-status-panel"
      data-status={video.isAutoApproved ? "auto_approved" : (status ?? "none")}
      data-waiting-on-viewer={isWaitingOnViewer ? "true" : "false"}
    >
      <div className="flex items-center justify-between gap-2">
        {status ? (
          <WorkflowStatusBadge status={status} isAutoApproved={video.isAutoApproved} />
        ) : (
          <span className="text-[11px] text-muted-foreground">Not submitted yet</span>
        )}

        {video.clientReview ? (
          <Countdown
            dueAt={video.clientReview.dueAt}
            urgent={video.clientReview.requestType === "urgent"}
          />
        ) : progress.isComplete && video.approvedVersionNumber != null ? (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-success">
            <Check className="size-3" aria-hidden />v{video.approvedVersionNumber}
          </span>
        ) : null}
      </div>

      <WorkflowStageTrack status={status} />

      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <WaitingLine
          video={video}
          isWaitingOnViewer={isWaitingOnViewer}
          isComplete={progress.isComplete}
        />
      </p>
    </div>
  );
}

function WaitingLine({
  video,
  isWaitingOnViewer,
  isComplete,
}: {
  video: VideoSummaryDto;
  isWaitingOnViewer: boolean;
  isComplete: boolean;
}) {
  const status = video.workflowStatus;

  if (isComplete) {
    return (
      <>
        {video.isAutoApproved ? (
          <>
            <Sparkles className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">Nobody responded before the deadline</span>
          </>
        ) : (
          <>
            <Check className="size-3 shrink-0 text-success" aria-hidden />
            <span className="truncate">
              {video.approvedByName ? `Approved by ${video.approvedByName}` : "Approved"}
            </span>
          </>
        )}
      </>
    );
  }

  if (status === "superseded") {
    return <span className="truncate">Replaced by a newer version</span>;
  }

  const unresolved = video.unresolvedFeedbackCount;
  const needsChanges =
    status === "internal_changes_requested" || status === "client_changes_requested";

  // Nobody named on a review stage means anyone with the role may act.
  const isReviewStage = status === "pending_internal_review" || status === "pending_client_review";
  const anyone =
    isReviewStage && video.waitingOnNames.length === 0
      ? status === "pending_internal_review"
        ? "any internal reviewer"
        : "any client reviewer"
      : null;

  const who = isWaitingOnViewer
    ? "you"
    : (anyone ??
      (video.waitingOnNames.length > 1
        ? `${video.waitingOnNames[0]} +${video.waitingOnNames.length - 1}`
        : (video.waitingOnNames[0] ?? "nobody yet")));

  return (
    <>
      {needsChanges ? (
        <TriangleAlert className="size-3 shrink-0 text-warning" aria-hidden />
      ) : (
        <User className="size-3 shrink-0" aria-hidden />
      )}
      <span className={cn("truncate", isWaitingOnViewer && "font-medium text-foreground")}>
        {needsChanges ? "Changes needed from" : "Waiting on"} {who}
      </span>
      {unresolved > 0 ? (
        <span className="ml-auto flex shrink-0 items-center gap-0.5 text-warning">
          <MessageSquare className="size-3" aria-hidden />
          {unresolved}
        </span>
      ) : null}
    </>
  );
}
