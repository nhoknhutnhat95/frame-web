"use client";

import Link from "next/link";
import { AlarmClock, Check, RotateCcw, Send, Users } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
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

interface ReviewQueueTabProps {
  workspaceSlug: string;
  projectId: string;
  videos: VideoSummaryDto[];
}

export function ReviewQueueTab({ workspaceSlug, projectId, videos }: ReviewQueueTabProps) {
  const inFlight = videos.filter((video) => video.workflowStatus != null);

  if (inFlight.length === 0) {
    return (
      <EmptyState
        title="Nothing in review"
        description="Videos appear here once they are submitted for internal review."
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
              <Icon className="text-muted-foreground size-3.5" aria-hidden />
              {group.label}
              <span className="text-muted-foreground">{items.length}</span>
            </h3>

            <div className="border-border divide-border overflow-hidden rounded-xl border divide-y">
              {items.map((video) => (
                <Link
                  key={video.id}
                  href={`/w/${workspaceSlug}/projects/${projectId}/videos/${video.id}`}
                  className={cn(
                    "hover:bg-panel flex items-center gap-3 px-4 py-3 transition-colors duration-150",
                    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{video.title}</span>
                    <span className="text-muted-foreground block text-xs">
                      v{video.currentVersionNumber} · {video.createdByName ?? "Unknown"} ·{" "}
                      {formatRelativeTime(video.updatedAt)}
                    </span>
                  </span>

                  {video.unresolvedFeedbackCount > 0 ? (
                    <span className="text-warning hidden shrink-0 items-center gap-1 text-xs sm:flex">
                      <AlarmClock className="size-3" aria-hidden />
                      {video.unresolvedFeedbackCount} open
                    </span>
                  ) : null}

                  {video.workflowStatus ? (
                    <WorkflowStatusBadge status={video.workflowStatus} />
                  ) : null}
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
