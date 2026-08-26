"use client";

import { useEffect, useState } from "react";
import { AlarmClock, TriangleAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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

function formatRemaining(ms: number): string {
  if (ms <= 0) return "Deadline passed";
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

function formatAbsolute(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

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
  const dueAtMs = new Date(request.dueAt).getTime();
  const [remaining, setRemaining] = useState(() => dueAtMs - Date.now());

  useEffect(() => {
    // A minute is enough resolution for a 5 or 24 hour window.
    const timer = setInterval(() => setRemaining(dueAtMs - Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [dueAtMs]);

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
          <TooltipContent>Due {formatAbsolute(request.dueAt)}</TooltipContent>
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
export function InternalReviewClock({
  dueAt,
  className,
}: {
  dueAt: string;
  className?: string;
}) {
  const dueAtMs = new Date(dueAt).getTime();
  const [remaining, setRemaining] = useState(() => dueAtMs - Date.now());

  useEffect(() => {
    const timer = setInterval(() => setRemaining(dueAtMs - Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [dueAtMs]);

  const isPast = remaining <= 0;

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
          {isPast ? "Review overdue" : formatRemaining(remaining)}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Due {formatAbsolute(dueAt)}. If nobody decides by then it is approved automatically and
        goes to the client.
      </TooltipContent>
    </Tooltip>
  );
}
