"use client";

import Link from "next/link";
import { Check, MessageSquare, RotateCcw, Send, TriangleAlert, Users } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { WorkflowStageTrack } from "@/components/workflow/workflow-stage-track";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { KindTag } from "@/components/media/kind-icon";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { VideoSummaryDto, WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * The review queue: everything in flight, grouped by the stage it is waiting at.
 *
 * Ordered so the things that need a decision come first, and the things that
 * are simply done come last.
 */

const GROUPS: Array<{
  key: string;
  label: string;
  icon: typeof Users;
  statuses: WorkflowStatusDto[];
}> = [
  {
    key: "internal",
    label: "Internal review",
    icon: Users,
    statuses: ["pending_internal_review"],
  },
  {
    key: "client",
    label: "Client review",
    icon: Send,
    statuses: ["pending_client_review"],
  },
  {
    key: "changes",
    label: "Changes requested",
    icon: RotateCcw,
    statuses: ["internal_changes_requested", "client_changes_requested"],
  },
  {
    key: "approved",
    label: "Approved",
    icon: Check,
    statuses: ["approved"],
  },
];

/** Hours and minutes left, or how overdue it is. */
function remainingLabel(dueAt: string): { text: string; isOverdue: boolean } {
  const ms = new Date(dueAt).getTime() - Date.now();
  if (ms <= 0) return { text: "Deadline passed", isOverdue: true };

  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  if (days > 0) return { text: `${days}d ${hours}h left`, isOverdue: false };
  if (hours > 0) return { text: `${hours}h ${minutes % 60}m left`, isOverdue: false };
  return { text: `${minutes}m left`, isOverdue: false };
}

interface ReviewQueueTabProps {
  projectId: string;
  videos: VideoSummaryDto[];
}

export function ReviewQueueTab({
  projectId,
  videos,
}: ReviewQueueTabProps) {
  const inFlight = videos.filter((video) => video.workflowStatus != null);

  if (inFlight.length === 0) {
    return (
      <EmptyState
        title="Nothing in review"
        description="Assets appear here once they are submitted for internal review."
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
      {GROUPS.map((group) => {
        const items = inFlight.filter(
          (video) => video.workflowStatus && group.statuses.includes(video.workflowStatus),
        );
        if (items.length === 0) return null;
        const Icon = group.icon;

        return (
          <section key={group.key}>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium">
              <Icon className="size-3.5 text-muted-foreground" aria-hidden />
              {group.label}
              <span className="text-muted-foreground">{items.length}</span>
            </h3>

            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {items.map((video) => {
                const isWaitingOnViewer = video.isWaitingOnViewer;
                const deadline = video.clientReview
                  ? remainingLabel(video.clientReview.dueAt)
                  : null;

                return (
                  <Link
                    key={video.id}
                    href={`/projects/${projectId}/videos/${video.id}`}
                    data-testid="queue-row"
                    data-waiting-on-viewer={isWaitingOnViewer ? "true" : "false"}
                    className={cn(
                      "flex items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-panel",
                      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      // A row this person has to act on earns a marked edge.
                      isWaitingOnViewer && "border-l-2 border-l-primary bg-primary/5",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      {/* Beside the name, because a queue mixes kinds: what to
                          open a row expecting is not something the title says,
                          and cards are named after the file that made them. */}
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-medium">{video.title}</span>
                        <KindTag kind={video.kind} className="shrink-0 bg-transparent" />
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        v{video.currentVersionNumber} · {video.createdByName ?? "Unknown"} ·{" "}
                        {formatRelativeTime(video.updatedAt)}
                        {video.waitingOnNames.length > 0 ? (
                          <>
                            {" · "}
                            <span className={cn(isWaitingOnViewer && "font-medium text-primary")}>
                              waiting on {isWaitingOnViewer ? "you" : video.waitingOnNames[0]}
                            </span>
                          </>
                        ) : null}
                      </span>
                    </span>

                    <WorkflowStageTrack
                      status={video.workflowStatus}
                      className="hidden w-24 shrink-0 lg:flex"
                    />

                    {deadline ? (
                      <span
                        className={cn(
                          "hidden shrink-0 items-center gap-1 text-xs tabular-nums sm:flex",
                          deadline.isOverdue ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        <TriangleAlert
                          className={cn("size-3", !deadline.isOverdue && "hidden")}
                          aria-hidden
                        />
                        {deadline.text}
                      </span>
                    ) : null}

                    {video.unresolvedFeedbackCount > 0 ? (
                      <span className="hidden shrink-0 items-center gap-1 text-xs text-warning sm:flex">
                        <MessageSquare className="size-3" aria-hidden />
                        {video.unresolvedFeedbackCount}
                      </span>
                    ) : null}

                    {video.workflowStatus ? (
                      <WorkflowStatusBadge
                        status={video.workflowStatus}
                        isAutoApproved={video.isAutoApproved}
                      />
                    ) : null}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
