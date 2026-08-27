"use client";

import { AlarmClock, TriangleAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNow } from "@/hooks/use-now";
import { formatAbsoluteDate, formatRemaining } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ClientReviewRequestSummaryDto } from "@/types/workflow-dto";

/**
 * Client review deadline, with a live countdown.
 *
 * The countdown is presentation only. Whether a version is actually overdue is
 * decided by the server against `dueAt`, and every decision request re-reads
 * server state, so a fast or slow browser clock cannot change the outcome.
 */

export const REQUEST_TYPE_LABEL: Record<"standard" | "urgent", string> = {
  standard: "Standard · 24h",
  urgent: "Urgent · 5h",
};

interface ReviewDeadlineProps {
  request: ClientReviewRequestSummaryDto;
  /** Adds the sentence explaining what happens when the deadline passes. */
  showAutoApprovalWarning?: boolean;
  className?: string;
}

export function ReviewDeadline({
  request,
  showAutoApprovalWarning,
  className,
}: ReviewDeadlineProps) {
  const now = useNow();
  // The server already worked out what was left when it answered, and that is
  // what both it and the first client render draw. Swapping to the reader's
  // own clock afterwards is what keeps a stale page ticking.
  const remaining = now == null ? request.msRemaining : new Date(request.dueAt).getTime() - now;

  const isPast = remaining <= 0;
  const isUrgent = request.requestType === "urgent";
  const hasResponded = request.firstClientResponseAt != null;

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
            isUrgent ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary",
          )}
        >
          <AlarmClock className="size-3" aria-hidden />
          {REQUEST_TYPE_LABEL[request.requestType]}
        </span>

        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                "cursor-help text-xs",
                isPast ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {hasResponded ? "Client responded" : formatRemaining(remaining)}
            </span>
          </TooltipTrigger>
          <TooltipContent>Due {formatAbsoluteDate(request.dueAt)}</TooltipContent>
        </Tooltip>
      </div>

      {showAutoApprovalWarning && !hasResponded ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warning" aria-hidden />
          <span>
            This version will be automatically approved if no response is received before the
            deadline.
          </span>
        </p>
      ) : null}

      {hasResponded ? (
        <p className="text-xs text-muted-foreground">
          Automatic approval is stopped. A decision is still needed to finish the review.
        </p>
      ) : null}
    </div>
  );
}

/**
 * How long is left on an internal review.
 *
 * It counts down like the client's, and reaching zero does the same thing a
 * reviewer clicking approve would: the version goes to the client, and the
 * client's own deadline starts. Said in the tooltip, because "approved without
 * anybody looking" is the consequence somebody should be able to see coming.
 */
export function InternalReviewClock({ dueAt, className }: { dueAt: string; className?: string }) {
  const now = useNow();
  // Nothing to fall back on here: this deadline is derived from when the
  // version was submitted rather than carried on a request, so until the
  // browser has a clock the screen says the deadline exists and no more.
  const remaining = now == null ? null : new Date(dueAt).getTime() - now;

  const isPast = remaining != null && remaining <= 0;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "inline-flex cursor-help items-center gap-1 text-xs",
            isPast ? "text-destructive" : "text-muted-foreground",
            className,
          )}
        >
          <AlarmClock className="size-3" aria-hidden />
          {remaining == null ? "In review" : isPast ? "Review overdue" : formatRemaining(remaining)}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Due {formatAbsoluteDate(dueAt)}. If nobody decides by then it is approved automatically and
        goes to the client.
      </TooltipContent>
    </Tooltip>
  );
}
