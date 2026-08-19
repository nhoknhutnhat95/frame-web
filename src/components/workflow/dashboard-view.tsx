"use client";

import Link from "next/link";
import Image from "next/image";
import {
  AlarmClock,
  Check,
  FileEdit,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Users,
} from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import { REQUEST_TYPE_LABEL } from "@/components/workflow/review-deadline";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The role-aware dashboard: what needs this person's attention, and the numbers. */

export interface DashboardSummary {
  videoId: string;
  projectId: string;
  projectName: string;
  title: string;
  versionId: string;
  versionNumber: number;
  workflowStatus:
    | "draft"
    | "pending_internal_review"
    | "internal_changes_requested"
    | "pending_client_review"
    | "client_changes_requested"
    | "approved"
    | "superseded"
    | "archived";
  posterUrl: string | null;
  updatedAt: string;
  dueAt: string | null;
  requestType: "standard" | "urgent" | null;
  isOverdue: boolean;
}

export interface DashboardData {
  draftsToSubmit: DashboardSummary[];
  internalReview: DashboardSummary[];
  clientReview: DashboardSummary[];
  clientReviewDueSoon: DashboardSummary[];
  clientResponded: DashboardSummary[];
  changesRequested: DashboardSummary[];
  recentlyApproved: DashboardSummary[];
  autoApproved: DashboardSummary[];
}

export interface AdminOverviewData {
  projects: { active: number; onHold: number; completed: number; archived: number };
  videosByStatus: Record<string, number>;
  stuckInInternalReview: number;
  stuckInClientReview: number;
  clientReviewPending: { standard: number; urgent: number };
  clientReviewDueSoon: number;
  clientReviewOverdue: number;
  changesRequested: number;
  autoApprovedLast7Days: number;
  autoApprovedLast30Days: number;
  approvedLast7Days: number;
  approvedLast30Days: number;
}

interface DashboardViewProps {
  workspaceSlug: string;
  data: DashboardData;
  overview: AdminOverviewData | null;
}

export function DashboardView({ workspaceSlug, data, overview }: DashboardViewProps) {
  const cards: Array<{
    key: keyof DashboardData;
    title: string;
    icon: typeof Check;
    emphasis?: boolean;
  }> = [
    {
      key: "clientReviewDueSoon",
      title: "Client review due soon",
      icon: AlarmClock,
      emphasis: true,
    },
    { key: "internalReview", title: "Waiting for your internal review", icon: Users },
    { key: "clientReview", title: "Waiting for your client review", icon: Send },
    { key: "changesRequested", title: "Changes requested", icon: RotateCcw },
    { key: "draftsToSubmit", title: "Drafts to submit", icon: FileEdit },
    { key: "clientResponded", title: "Client responded", icon: MessageSquare },
    { key: "recentlyApproved", title: "Recently approved", icon: Check },
    { key: "autoApproved", title: "Auto-approved", icon: Sparkles },
  ];

  const hasAnything = cards.some((card) => data[card.key].length > 0);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <h1 className="mb-5 text-2xl font-semibold tracking-tight">My work</h1>

      {overview ? <AdminOverview overview={overview} /> : null}

      {!hasAnything ? (
        <EmptyState
          title="Nothing needs you right now"
          description="Work assigned to you, and anything waiting on a decision, appears here."
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {cards.map((card) => {
            const items = data[card.key];
            if (items.length === 0) return null;
            const Icon = card.icon;

            return (
              <section
                key={card.key}
                className={cn(
                  "rounded-xl border border-border bg-panel",
                  card.emphasis && items.length > 0 && "border-warning/40",
                )}
              >
                <h2 className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm font-medium">
                  <Icon className="size-4 text-muted-foreground" aria-hidden />
                  {card.title}
                  <span className="ml-auto text-xs text-muted-foreground">{items.length}</span>
                </h2>

                <ul className="divide-y divide-border">
                  {items.slice(0, 6).map((item) => (
                    <li key={`${card.key}-${item.versionId}`}>
                      <Link
                        href={`/w/${workspaceSlug}/projects/${item.projectId}/videos/${item.videoId}?version=${item.versionId}`}
                        className="flex items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-panel-elevated focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="relative h-9 w-16 shrink-0 overflow-hidden rounded bg-panel-elevated">
                          {item.posterUrl ? (
                            <Image
                              src={item.posterUrl}
                              alt=""
                              fill
                              sizes="64px"
                              className="object-cover"
                              loading="lazy"
                              unoptimized
                            />
                          ) : null}
                        </span>

                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{item.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.projectName} · v{item.versionNumber} ·{" "}
                            {formatRelativeTime(item.updatedAt)}
                          </span>
                        </span>

                        {item.dueAt && item.requestType ? (
                          <span
                            className={cn(
                              "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                              item.isOverdue
                                ? "bg-destructive/15 text-destructive"
                                : item.requestType === "urgent"
                                  ? "bg-destructive/10 text-destructive"
                                  : "bg-primary/15 text-primary",
                            )}
                          >
                            {item.isOverdue ? "Overdue" : REQUEST_TYPE_LABEL[item.requestType]}
                          </span>
                        ) : (
                          <WorkflowStatusBadge status={item.workflowStatus} />
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AdminOverview({ overview }: { overview: AdminOverviewData }) {
  const stats: Array<{ label: string; value: number; tone?: "warning" | "danger" }> = [
    { label: "Active projects", value: overview.projects.active },
    { label: "Internal review", value: overview.videosByStatus.pending_internal_review ?? 0 },
    { label: "Client review", value: overview.videosByStatus.pending_client_review ?? 0 },
    { label: "Changes requested", value: overview.changesRequested },
    {
      label: "Due soon",
      value: overview.clientReviewDueSoon,
      tone: overview.clientReviewDueSoon > 0 ? "warning" : undefined,
    },
    {
      label: "Overdue",
      value: overview.clientReviewOverdue,
      tone: overview.clientReviewOverdue > 0 ? "danger" : undefined,
    },
    { label: "Urgent pending", value: overview.clientReviewPending.urgent },
    { label: "Approved (7d)", value: overview.approvedLast7Days },
    { label: "Auto-approved (7d)", value: overview.autoApprovedLast7Days },
    {
      label: "Stuck in internal",
      value: overview.stuckInInternalReview,
      tone: overview.stuckInInternalReview > 0 ? "warning" : undefined,
    },
  ];

  return (
    <section className="mb-6">
      <h2 className="mb-2 text-xs font-medium text-muted-foreground">Workspace overview</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((stat) => (
          <div
            key={stat.label}
            data-testid="overview-stat"
            data-label={stat.label}
            className={cn(
              "rounded-lg border border-border bg-panel px-3 py-2.5",
              stat.tone === "danger" && "border-destructive/40",
              stat.tone === "warning" && "border-warning/40",
            )}
          >
            <p
              className={cn(
                "text-xl font-semibold tabular-nums",
                stat.tone === "danger" && "text-destructive",
                stat.tone === "warning" && "text-warning",
              )}
            >
              {stat.value}
            </p>
            <p className="text-xs text-muted-foreground">{stat.label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
