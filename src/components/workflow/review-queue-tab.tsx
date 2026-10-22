"use client";

import Link from "next/link";
import { Check, MessageSquare, RotateCcw, Send, TriangleAlert, Users } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { WorkflowStageTrack } from "@/components/workflow/workflow-stage-track";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { KindTag } from "@/components/media/kind-icon";
import { useNow } from "@/hooks/use-now";
import { formatRemaining } from "@/lib/format";
import { RelativeTime } from "@/components/common/relative-time";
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
    label: "Duyệt nội bộ",
    icon: Users,
    statuses: ["pending_internal_review"],
  },
  {
    key: "client",
    label: "Khách duyệt",
    icon: Send,
    statuses: ["pending_client_review"],
  },
  {
    key: "changes",
    label: "Yêu cầu sửa",
    icon: RotateCcw,
    statuses: ["internal_changes_requested", "client_changes_requested"],
  },
  {
    key: "approved",
    label: "Đã duyệt",
    icon: Check,
    statuses: ["approved"],
  },
];

interface ReviewQueueTabProps {
  projectId: string;
  videos: VideoSummaryDto[];
}

/**
 * Where a row sits in the queue. For a client, a video being revised is still
 * their request for changes, waiting on its fix (D148); its own status — the
 * version they see was replaced — belongs to no group of theirs.
 */
function shownStatus(video: VideoSummaryDto): WorkflowStatusDto | null {
  return video.isBeingRevised ? "client_changes_requested" : video.workflowStatus;
}

export function ReviewQueueTab({ projectId, videos }: ReviewQueueTabProps) {
  // Null until the browser has a clock of its own, which is what keeps the
  // server-rendered row and the first client render identical.
  const now = useNow();
  const inFlight = videos.filter((video) => video.workflowStatus != null);

  if (inFlight.length === 0) {
    return (
      <EmptyState
        title="Không có gì đang duyệt"
        description="Nội dung sẽ hiện ở đây khi được gửi đi duyệt nội bộ."
      />
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
      {GROUPS.map((group) => {
        const items = inFlight.filter((video) => {
          const shown = shownStatus(video);
          return shown != null && group.statuses.includes(shown);
        });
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
                const clock = video.reviewClock;
                // Both stages, not just the client's: this is the screen that
                // exists to say what is about to happen on its own, and
                // internal review passes on its own too.
                const remaining = clock
                  ? now == null
                    ? clock.msRemaining
                    : new Date(clock.dueAt).getTime() - now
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
                        v{video.currentVersionNumber} · {video.createdByName ?? "Không rõ"} ·{" "}
                        <RelativeTime value={video.updatedAt} />
                        {video.waitingOnNames.length > 0 ? (
                          <>
                            {" · "}
                            <span className={cn(isWaitingOnViewer && "font-medium text-primary")}>
                              đang chờ {isWaitingOnViewer ? "bạn" : video.waitingOnNames[0]}
                            </span>
                          </>
                        ) : null}
                      </span>
                    </span>

                    <WorkflowStageTrack
                      status={shownStatus(video)}
                      className="hidden w-24 shrink-0 lg:flex"
                    />

                    {remaining != null ? (
                      <span
                        className={cn(
                          "hidden shrink-0 items-center gap-1 text-xs tabular-nums sm:flex",
                          remaining <= 0 ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        <TriangleAlert
                          className={cn("size-3", remaining > 0 && "hidden")}
                          aria-hidden
                        />
                        {formatRemaining(remaining)}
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
                        isBeingRevised={video.isBeingRevised}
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
