"use client";

import {
  AlarmClock,
  Check,
  CloudOff,
  Loader2,
  MessageSquare,
  Sparkles,
  TriangleAlert,
  User,
  Wrench,
} from "lucide-react";
import { useCardUpload, type CardUpload } from "@/components/upload/uploads-here";
import { WorkflowStageTrack } from "@/components/workflow/workflow-stage-track";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { useNow } from "@/hooks/use-now";
import { formatAbsoluteDate, formatRemaining } from "@/lib/format";
import { stageProgressFor } from "@/lib/workflow-stage";
import { cn } from "@/lib/utils";
import type { VideoSummaryDto } from "@/types/workflow-dto";

type ReviewClock = NonNullable<VideoSummaryDto["reviewClock"]>;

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

/**
 * What each stage does when its clock runs out.
 *
 * Both run out on their own, which is the part worth saying: a review deadline
 * here is not a target somebody is aiming at, it is a decision that gets taken
 * without them.
 */
const STAGE_CONSEQUENCE: Record<ReviewClock["stage"], string> = {
  internal: "Duyệt nội bộ. Quá hạn mà không ai quyết thì tự duyệt và chuyển sang khách.",
  client: "Khách duyệt. Quá hạn mà khách không trả lời thì tự duyệt luôn.",
};

/** Live countdown to whichever review deadline is running. */
function Countdown({ clock }: { clock: ReviewClock }) {
  const now = useNow();
  // Before there is a browser clock to read — on the server, and again on the
  // first pass of hydration — what the server had left is the honest number,
  // and it is the clock the worker acts on anyway.
  const remaining = now == null ? clock.msRemaining : new Date(clock.dueAt).getTime() - now;

  // Written in the reader's locale and timezone, so only once there is a
  // reader: formatted on the server it carries the server's, and the two do
  // not match.
  const due =
    now == null
      ? undefined
      : `${STAGE_CONSEQUENCE[clock.stage]} Hạn ${formatAbsoluteDate(clock.dueAt)}`;

  // A client who has already said something has stopped the automatic
  // approval, so counting down to it would be counting down to nothing.
  if (clock.hasResponded) {
    return (
      <span
        className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"
        title={due}
      >
        <Check className="size-3" aria-hidden />
        Khách đã trả lời
      </span>
    );
  }

  const isOverdue = remaining <= 0;
  const isSoon = !isOverdue && remaining < 60 * 60 * 1000;

  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums",
        isOverdue || isSoon ? "text-destructive" : "text-muted-foreground",
      )}
      title={due}
      data-testid="review-countdown"
      data-stage={clock.stage}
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
  className?: string;
}

export function VideoStatusPanel({ video, className }: VideoStatusPanelProps) {
  const status = video.workflowStatus;
  const progress = stageProgressFor(status);
  const upload = useCardUpload(video);

  const isWaitingOnViewer = video.isWaitingOnViewer;

  // No version yet: how its upload is going, which is a wait while it goes and
  // never a failure (D163).
  if (video.processingStatus == null) {
    return <FirstUploadPanel upload={upload} className={className} />;
  }

  // A version that cannot be played has no workflow to report, and the reason
  // it failed is the only thing worth the space. Judged by playback rather than
  // by processing status: a master whose copies failed to encode is fully
  // processed and still has nothing to show.
  if (video.playback === "unplayable") {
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
          Không phát được
        </p>
        <p className="text-[11px] text-muted-foreground">
          {video.processingError ?? "Tệp này không phát được. Hãy tải lại làm phiên bản mới."}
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
      data-status={
        video.isBeingRevised
          ? "being_revised"
          : video.isAutoApproved
            ? "auto_approved"
            : (status ?? "none")
      }
      data-waiting-on-viewer={isWaitingOnViewer ? "true" : "false"}
    >
      <div className="flex items-center justify-between gap-2">
        {status ? (
          <WorkflowStatusBadge
            status={status}
            isAutoApproved={video.isAutoApproved}
            isBeingRevised={video.isBeingRevised}
          />
        ) : (
          <span className="text-[11px] text-muted-foreground">Chưa gửi duyệt</span>
        )}

        <span className="flex shrink-0 items-center gap-1.5">
          {video.reviewClock ? (
            <Countdown clock={video.reviewClock} />
          ) : progress.isComplete && video.approvedVersionNumber != null ? (
            <span className="flex items-center gap-1 font-mono text-[11px] text-success">
              <Check className="size-3" aria-hidden />v{video.approvedVersionNumber}
            </span>
          ) : null}
        </span>
      </div>

      {/* Being revised, for a client, is the client's stage waiting on a fix:
          where the version they asked changes on still stands (D148). */}
      <WorkflowStageTrack status={video.isBeingRevised ? "client_changes_requested" : status} />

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

/**
 * A card with no version yet, under its picture (D163).
 *
 * Calm in every case. While the upload goes it is a wait, the same grey as any
 * other; the percentage stays on the picture, for the person sending it. One
 * that stopped is amber rather than red: nothing is wrong with the file, it
 * just never all arrived, and the card says how to go on.
 */
function FirstUploadPanel({
  upload,
  className,
}: {
  upload: CardUpload | null;
  className?: string;
}) {
  const state = upload?.state ?? "interrupted";

  if (state !== "interrupted") {
    return (
      <div
        className={cn(
          "flex flex-col gap-1 rounded-lg border border-border bg-panel px-2.5 py-2",
          className,
        )}
        data-testid="video-status-panel"
        data-status={state}
      >
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
          {state === "uploading" ? "Đang tải lên…" : "Đang xử lý tệp…"}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {state === "uploading"
            ? "Thẻ dùng được ngay khi tệp lên xong."
            : "Tệp đã lên xong và đang được đọc."}
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/5 px-2.5 py-2",
        className,
      )}
      data-testid="video-status-panel"
      data-status="interrupted"
    >
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
        <CloudOff className="size-3 shrink-0" aria-hidden />
        {upload ? "Tải lên bị gián đoạn" : "Chưa có tệp"}
      </p>
      <p className="text-[11px] text-muted-foreground">
        Chưa có phiên bản nào được lưu cho nội dung này. Tải lại, hoặc xoá nó đi.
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
            <span className="truncate">Không ai trả lời trước hạn</span>
          </>
        ) : (
          <>
            <Check className="size-3 shrink-0 text-success" aria-hidden />
            <span className="truncate">
              {video.approvedByName ? `${video.approvedByName} đã duyệt` : "Đã duyệt"}
            </span>
          </>
        )}
      </>
    );
  }

  if (video.isBeingRevised) {
    return (
      <>
        <Wrench className="size-3 shrink-0 text-warning" aria-hidden />
        <span className="truncate">Đội làm đang sửa theo góp ý</span>
      </>
    );
  }

  if (status === "superseded") {
    return <span className="truncate">Đã có bản mới thay thế</span>;
  }

  const unresolved = video.unresolvedFeedbackCount;
  const needsChanges =
    status === "internal_changes_requested" || status === "client_changes_requested";

  // Nobody named on a review stage means anyone with the role may act.
  const isReviewStage = status === "pending_internal_review" || status === "pending_client_review";
  const anyone =
    isReviewStage && video.waitingOnNames.length === 0
      ? status === "pending_internal_review"
        ? "bất kỳ người duyệt nội bộ nào"
        : "bất kỳ khách duyệt nào"
      : null;

  const who = isWaitingOnViewer
    ? "bạn"
    : (anyone ??
      (video.waitingOnNames.length > 1
        ? `${video.waitingOnNames[0]} +${video.waitingOnNames.length - 1}`
        : (video.waitingOnNames[0] ?? "chưa ai")));

  return (
    <>
      {needsChanges ? (
        <TriangleAlert className="size-3 shrink-0 text-warning" aria-hidden />
      ) : (
        <User className="size-3 shrink-0" aria-hidden />
      )}
      <span className={cn("truncate", isWaitingOnViewer && "font-medium text-foreground")}>
        {needsChanges ? "Cần sửa, chờ" : "Đang chờ"} {who}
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
