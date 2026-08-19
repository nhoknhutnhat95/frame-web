"use client";

import { Bot, Check, CircleDashed, MinusCircle, ShieldAlert, Sparkles, User } from "lucide-react";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  DecisionSummaryDto,
  FeedbackResolutionDto,
  VersionSummaryDto,
} from "@/types/workflow-dto";
import type { CommentDto } from "@/types/dto";

/**
 * "Changes in this version": the summary the creator wrote, how each piece of
 * previous feedback was handled, and the decision history.
 *
 * This is what an internal reviewer reads before deciding, so it deliberately
 * shows the source comment next to its resolution rather than a bare count.
 */

const RESOLUTION_META = {
  addressed: { label: "Addressed", icon: Check, className: "text-success" },
  not_addressed: { label: "Not addressed", icon: CircleDashed, className: "text-warning" },
  not_applicable: {
    label: "Not applicable",
    icon: MinusCircle,
    className: "text-muted-foreground",
  },
} as const;

const DECISION_META = {
  approved: { label: "Approved", icon: Check, className: "text-success" },
  auto_approved: { label: "Auto-approved", icon: Sparkles, className: "text-success" },
  changes_requested: { label: "Changes requested", icon: CircleDashed, className: "text-warning" },
  admin_override: { label: "Admin override", icon: ShieldAlert, className: "text-destructive" },
} as const;

interface ChangesPanelProps {
  version: VersionSummaryDto;
  resolutions: FeedbackResolutionDto[];
  /** Comments from the version this one was based on. */
  sourceComments: CommentDto[];
  decisions: DecisionSummaryDto[];
}

export function ChangesPanel({
  version,
  resolutions,
  sourceComments,
  decisions,
}: ChangesPanelProps) {
  const resolutionByComment = new Map(
    resolutions.map((resolution) => [resolution.sourceCommentId, resolution]),
  );

  return (
    <div className="min-h-0 flex-1 scrollbar-thin space-y-5 overflow-y-auto p-3">
      <section>
        <h3 className="mb-1.5 text-xs font-medium">Changes in this version</h3>
        <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
          {version.changeSummary || "No summary was provided."}
        </p>
      </section>

      {sourceComments.length > 0 ? (
        <section>
          <h3 className="mb-2 text-xs font-medium">
            Feedback from v{version.versionNumber - 1}
            <span className="ml-1.5 font-normal text-muted-foreground">
              {resolutions.length} of {sourceComments.length} handled
            </span>
          </h3>

          <ul className="flex flex-col gap-2">
            {sourceComments.map((comment) => {
              const resolution = resolutionByComment.get(comment.id);
              const meta = resolution ? RESOLUTION_META[resolution.resolution] : null;
              const Icon = meta?.icon ?? CircleDashed;

              return (
                <li
                  key={comment.id}
                  className="rounded-lg border border-border bg-panel-elevated p-2.5"
                >
                  <div className="flex items-start gap-2">
                    <Icon
                      className={cn(
                        "mt-0.5 size-3.5 shrink-0",
                        meta?.className ?? "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-muted-foreground">
                        {comment.author.name} · {meta?.label ?? "Not reviewed yet"}
                      </p>
                      <p className="mt-0.5 text-xs break-words">
                        {comment.body || "(drawing only)"}
                      </p>
                      {resolution?.note ? (
                        <p className="mt-1 border-l pl-2 text-xs text-muted-foreground italic">
                          {resolution.note}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section>
        <h3 className="mb-2 text-xs font-medium">Decision history</h3>
        {decisions.length === 0 ? (
          <p className="text-xs text-muted-foreground">No decisions on this version yet.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {decisions.map((decision) => {
              const meta = DECISION_META[decision.decision];
              const Icon = meta.icon;
              return (
                <li key={decision.id} className="flex items-start gap-2">
                  <Icon className={cn("mt-0.5 size-3.5 shrink-0", meta.className)} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs">
                      <span className="font-medium">{meta.label}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {decision.stage === "internal" ? "Internal" : "Client"} ·{" "}
                        {formatRelativeTime(decision.createdAt)}
                      </span>
                    </p>
                    <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      {decision.decisionSource === "system" ? (
                        <>
                          <Bot className="size-3" aria-hidden />
                          System
                          {decision.autoApprovalDelayMs != null
                            ? ` · ${Math.max(0, Math.round(decision.autoApprovalDelayMs / 1000))}s after the deadline`
                            : ""}
                        </>
                      ) : (
                        <>
                          <User className="size-3" aria-hidden />
                          {decision.decidedByName ?? "Unknown user"}
                        </>
                      )}
                    </p>
                    {decision.note ? (
                      <p className="mt-1 text-xs break-words whitespace-pre-wrap">
                        {decision.note}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
