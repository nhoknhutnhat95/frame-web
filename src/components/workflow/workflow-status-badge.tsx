import { Check, Clock, FileEdit, RotateCcw, Send, Sparkles, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * Workflow status, shown as icon + text.
 *
 * Never colour alone: the label and the icon both carry the meaning, so the
 * badge still reads for anyone who cannot distinguish the colours.
 */

const STATUS_META: Record<
  WorkflowStatusDto,
  { label: string; icon: typeof Check; className: string }
> = {
  draft: {
    label: "Draft",
    icon: FileEdit,
    className: "bg-muted text-muted-foreground",
  },
  pending_internal_review: {
    label: "Internal review",
    icon: Users,
    className: "bg-primary/15 text-primary",
  },
  internal_changes_requested: {
    label: "Internal changes",
    icon: RotateCcw,
    className: "bg-warning/15 text-warning",
  },
  pending_client_review: {
    label: "Client review",
    icon: Send,
    className: "bg-chart-2/15 text-chart-2",
  },
  client_changes_requested: {
    label: "Client changes",
    icon: RotateCcw,
    className: "bg-warning/15 text-warning",
  },
  approved: {
    label: "Approved",
    icon: Check,
    className: "bg-success/15 text-success",
  },
  superseded: {
    label: "Superseded",
    icon: Clock,
    className: "bg-muted text-muted-foreground",
  },
  archived: {
    label: "Archived",
    icon: Clock,
    className: "bg-muted text-muted-foreground",
  },
};

interface WorkflowStatusBadgeProps {
  status: WorkflowStatusDto;
  /** Set when the approval came from the deadline worker rather than a person. */
  isAutoApproved?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function WorkflowStatusBadge({
  status,
  isAutoApproved,
  size = "sm",
  className,
}: WorkflowStatusBadgeProps) {
  const meta = STATUS_META[status];
  const Icon = isAutoApproved ? Sparkles : meta.icon;

  return (
    <span
      data-testid="workflow-status"
      data-status={isAutoApproved ? "auto_approved" : status}
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-medium whitespace-nowrap",
        size === "sm" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs",
        meta.className,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} aria-hidden />
      {isAutoApproved ? "Auto-approved" : meta.label}
    </span>
  );
}

export function workflowStatusLabel(status: WorkflowStatusDto): string {
  return STATUS_META[status].label;
}
