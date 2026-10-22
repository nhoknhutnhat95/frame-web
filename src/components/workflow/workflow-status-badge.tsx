import { Check, Clock, FileEdit, RotateCcw, Send, Sparkles, Users, Wrench } from "lucide-react";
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
    label: "Nháp",
    icon: FileEdit,
    className: "bg-muted text-muted-foreground",
  },
  pending_internal_review: {
    label: "Duyệt nội bộ",
    icon: Users,
    className: "bg-primary/15 text-primary",
  },
  internal_changes_requested: {
    label: "Nội bộ yêu cầu sửa",
    icon: RotateCcw,
    className: "bg-warning/15 text-warning",
  },
  pending_client_review: {
    label: "Khách duyệt",
    icon: Send,
    className: "bg-chart-2/15 text-chart-2",
  },
  client_changes_requested: {
    label: "Khách yêu cầu sửa",
    icon: RotateCcw,
    className: "bg-warning/15 text-warning",
  },
  approved: {
    label: "Đã duyệt",
    icon: Check,
    className: "bg-success/15 text-success",
  },
  superseded: {
    label: "Đã thay thế",
    icon: Clock,
    className: "bg-muted text-muted-foreground",
  },
  archived: {
    label: "Đã lưu trữ",
    icon: Clock,
    className: "bg-muted text-muted-foreground",
  },
};

/**
 * What a client is shown while the team works on a newer version of what they
 * asked changes on (D148). Not a workflow status of its own: the version they
 * see is superseded, or reopened, and saying either would tell them less.
 */
const BEING_REVISED = {
  label: "Đang sửa",
  icon: Wrench,
  className: "bg-warning/15 text-warning",
};

interface WorkflowStatusBadgeProps {
  status: WorkflowStatusDto;
  /** Set when the approval came from the deadline worker rather than a person. */
  isAutoApproved?: boolean;
  /** Set for a client while the team revises the version they are shown. */
  isBeingRevised?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function WorkflowStatusBadge({
  status,
  isAutoApproved,
  isBeingRevised,
  size = "sm",
  className,
}: WorkflowStatusBadgeProps) {
  const meta = isBeingRevised ? BEING_REVISED : STATUS_META[status];
  const isAuto = isAutoApproved && !isBeingRevised;
  const Icon = isAuto ? Sparkles : meta.icon;

  return (
    <span
      data-testid="workflow-status"
      data-status={isBeingRevised ? "being_revised" : isAuto ? "auto_approved" : status}
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-medium whitespace-nowrap",
        size === "sm" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs",
        meta.className,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} aria-hidden />
      {isAuto ? "Tự động duyệt" : meta.label}
    </span>
  );
}

export function workflowStatusLabel(status: WorkflowStatusDto): string {
  return STATUS_META[status].label;
}
