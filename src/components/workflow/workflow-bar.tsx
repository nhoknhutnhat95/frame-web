"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, History, Loader2, RotateCcw, Send, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WorkflowStatusBadge } from "@/components/workflow/workflow-status-badge";
import {
  InternalReviewClock,
  ReviewDeadline,
  REQUEST_TYPE_LABEL,
} from "@/components/workflow/review-deadline";
import { apiFetch, messageFor } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type {
  ClientReviewRequestSummaryDto,
  ClientReviewTypeDto,
  VersionSummaryDto,
  WorkflowCapabilitiesDto,
  WorkflowStatusDto,
} from "@/types/workflow-dto";

/**
 * The workflow header: current status, the deadline when one applies, and the
 * actions this viewer may take on this version.
 *
 * An old version shows a banner and no actions at all: decisions belong to the
 * version the reviewer is actually looking at.
 */

/**
 * Why there is nothing to press.
 *
 * A stage waiting on a decision with no buttons on it looks like the screen is
 * broken. Most of the time the reason is one the reader can act on — hand it to
 * a colleague, or wait — and saying so costs one line.
 */
function NoActions({
  status,
  capabilities,
}: {
  status: WorkflowStatusDto;
  capabilities: WorkflowCapabilitiesDto;
}) {
  const message = (() => {
    if (capabilities.isViewingOldVersion) return null;

    if (status === "pending_internal_review") {
      // Whether they uploaded it is the fact; holding the upload capability is
      // merely correlated with it, and told every creator the same wrong thing.
      return capabilities.isUploader
        ? "You uploaded this version, so somebody else has to review it."
        : "Waiting on an internal reviewer.";
    }

    if (status === "pending_client_review") {
      return capabilities.isClientReviewer
        ? null
        : "With the client. Internal review is finished for this version.";
    }

    if (status === "draft" || status === "internal_changes_requested") {
      return "Waiting on a new version from whoever is making it.";
    }

    return null;
  })();

  if (!message) return null;
  return <span className="text-xs text-muted-foreground">{message}</span>;
}

type PendingAction =
  | { kind: "submit" }
  | { kind: "internal"; decision: "approve" | "request_changes" }
  | { kind: "client"; decision: "approve" | "request_changes" }
  | { kind: "reopen" };

interface WorkflowBarProps {
  version: VersionSummaryDto;
  request: ClientReviewRequestSummaryDto | null;
  capabilities: WorkflowCapabilitiesDto;
  videoTitle: string;
}

export function WorkflowBar({ version, request, capabilities, videoTitle }: WorkflowBarProps) {
  const router = useRouter();
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const status = version.workflowStatus;
  const isAutoApproved = request?.status === "auto_approved";

  async function run(path: string, body: unknown) {
    setIsSubmitting(true);
    try {
      await apiFetch(path, { method: "POST", body });
      setPending(null);
      // Re-read from the server rather than guessing the new state.
      router.refresh();
      toast.success("Done");
    } catch (error) {
      toast.error(messageFor(error, "Could not complete that action"));
    } finally {
      setIsSubmitting(false);
    }
  }

  const actions: React.ReactNode[] = [];

  if (!capabilities.isViewingOldVersion) {
    if (
      capabilities.canSubmitInternal &&
      ["draft", "internal_changes_requested", "client_changes_requested"].includes(status)
    ) {
      actions.push(
        <Button key="submit" size="sm" onClick={() => setPending({ kind: "submit" })}>
          <Send aria-hidden />
          Submit for internal review
        </Button>,
      );
    }

    if (capabilities.canDecideInternal && status === "pending_internal_review") {
      actions.push(
        <Button
          key="internal-changes"
          size="sm"
          variant="outline"
          onClick={() => setPending({ kind: "internal", decision: "request_changes" })}
        >
          <RotateCcw aria-hidden />
          Request changes
        </Button>,
        <Button
          key="internal-approve"
          size="sm"
          onClick={() => setPending({ kind: "internal", decision: "approve" })}
        >
          <Check aria-hidden />
          Approve internal
        </Button>,
      );
    }

    if (capabilities.canDecideClient && status === "pending_client_review") {
      actions.push(
        <Button
          key="client-changes"
          size="sm"
          variant="outline"
          onClick={() => setPending({ kind: "client", decision: "request_changes" })}
        >
          <RotateCcw aria-hidden />
          Request changes
        </Button>,
        <Button
          key="client-approve"
          size="sm"
          onClick={() => setPending({ kind: "client", decision: "approve" })}
        >
          <Check aria-hidden />
          Approve version
        </Button>,
      );
    }

    if (capabilities.canOverride && status === "approved") {
      actions.push(
        <Button
          key="reopen"
          size="sm"
          variant="ghost"
          onClick={() => setPending({ kind: "reopen" })}
        >
          <History aria-hidden />
          Reopen
        </Button>,
      );
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">v{version.versionNumber}</span>
          <WorkflowStatusBadge status={status} isAutoApproved={isAutoApproved} size="md" />
          {version.isApproved ? (
            <span className="text-[11px] font-medium text-success">Approved version</span>
          ) : null}
        </div>

        {/* A countdown whenever the version is waiting on somebody. Both pass
            the version on when they run out — the internal one to the client,
            the client's to approved — so each tooltip says what happens. */}
        {request && status === "pending_client_review" ? (
          <ReviewDeadline
            request={request}
            showAutoApprovalWarning={capabilities.isClientReviewer}
          />
        ) : status === "pending_internal_review" && version.internalDueAt ? (
          <InternalReviewClock dueAt={version.internalDueAt} />
        ) : null}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {actions.length > 0 ? actions : <NoActions status={status} capabilities={capabilities} />}
        </div>
      </div>

      {capabilities.isViewingOldVersion ? (
        <div className="flex items-center gap-2 border-b border-warning/20 bg-warning/10 px-4 py-2 text-xs text-warning">
          <History className="size-3.5 shrink-0" aria-hidden />
          You are viewing a previous version. Switch to the current version to take any action.
        </div>
      ) : null}

      <WorkflowDialog
        pending={pending}
        version={version}
        videoTitle={videoTitle}
        isSubmitting={isSubmitting}
        canOverride={capabilities.canOverride}
        onCancel={() => setPending(null)}
        onConfirm={(payload) => {
          if (!pending) return;
          const base = `/api/versions/${version.id}`;
          if (pending.kind === "submit") {
            void run(`${base}/submit-internal`, {
              clientReviewType: payload.clientReviewType ?? "standard",
              expectedRevision: version.workflowRevision,
            });
          } else if (pending.kind === "internal") {
            void run(`${base}/internal-decision`, {
              decision: pending.decision,
              note: payload.note || undefined,
              clientReviewType: payload.clientReviewType,
              expectedRevision: version.workflowRevision,
            });
          } else if (pending.kind === "client") {
            void run(`${base}/client-decision`, {
              decision: pending.decision,
              note: payload.note || undefined,
              expectedRevision: version.workflowRevision,
            });
          } else {
            void run(`${base}/reopen`, {
              reason: payload.note,
              expectedRevision: version.workflowRevision,
            });
          }
        }}
      />
    </>
  );
}

interface DialogPayload {
  note: string;
  clientReviewType?: ClientReviewTypeDto;
}

interface WorkflowDialogProps {
  pending: PendingAction | null;
  version: VersionSummaryDto;
  videoTitle: string;
  isSubmitting: boolean;
  canOverride: boolean;
  onCancel: () => void;
  onConfirm: (payload: DialogPayload) => void;
}

function WorkflowDialog({
  pending,
  version,
  videoTitle,
  isSubmitting,
  onCancel,
  onConfirm,
}: WorkflowDialogProps) {
  const [note, setNote] = useState("");
  // Seeded from the creator choice, so approving does not silently reset an
  // urgent request back to standard.
  const [reviewType, setReviewType] = useState<ClientReviewTypeDto>(
    version.requestedClientReviewType ?? "standard",
  );
  const [error, setError] = useState<string | null>(null);

  if (!pending) return null;

  // Captured after the guard so the narrowing survives into the callbacks.
  const action = pending;

  const isRequestChanges =
    (pending.kind === "internal" || pending.kind === "client") &&
    pending.decision === "request_changes";
  const isReopen = pending.kind === "reopen";
  const requiresNote = isRequestChanges || isReopen;

  const copy = (() => {
    switch (pending.kind) {
      case "submit":
        return {
          title: "Submit for internal review",
          description: `v${version.versionNumber} of "${videoTitle}" goes to the internal reviewers. Choose how quickly the client will need to respond once it reaches them.`,
          confirm: "Submit",
        };
      case "internal":
        return pending.decision === "approve"
          ? {
              title: "Approve and send to the client",
              description: `This sends v${version.versionNumber} of "${videoTitle}" to the client and starts their review deadline.`,
              confirm: "Approve and send",
            }
          : {
              title: "Request internal changes",
              description: `The creator will be asked to revise v${version.versionNumber}. Say what needs to change.`,
              confirm: "Request changes",
            };
      case "client":
        return pending.decision === "approve"
          ? {
              title: `Approve v${version.versionNumber}?`,
              description: `You are approving v${version.versionNumber} of "${videoTitle}". This is the version that will be marked as approved.`,
              confirm: "Approve version",
            }
          : {
              title: "Request changes",
              description: `The team will be asked to produce a new version of "${videoTitle}". Say what needs to change.`,
              confirm: "Request changes",
            };
      default:
        return {
          title: "Reopen this version",
          description:
            "Reopening returns an approved version to draft. This is recorded in the activity log with your reason.",
          confirm: "Reopen",
        };
    }
  })();

  function confirm() {
    if (requiresNote && note.trim().length < (isReopen ? 10 : 1)) {
      setError(isReopen ? "Give a reason of at least 10 characters" : "Say what needs to change");
      return;
    }
    setError(null);
    onConfirm({
      note: note.trim(),
      clientReviewType:
        action.kind === "submit" || action.kind === "internal" ? reviewType : undefined,
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {pending.kind === "submit" ||
          (pending.kind === "internal" && pending.decision === "approve") ? (
            <div className="flex flex-col gap-2">
              {/* At submit this sets both stages; approving internal review is
                  already past the first, so there only the client's is left to
                  choose. */}
              <Label htmlFor="review-type">
                {pending.kind === "submit" ? "Review deadline" : "Client review deadline"}
              </Label>
              <Select
                value={reviewType}
                onValueChange={(value) => setReviewType(value as ClientReviewTypeDto)}
              >
                <SelectTrigger id="review-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">{REQUEST_TYPE_LABEL.standard}</SelectItem>
                  <SelectItem value="urgent">{REQUEST_TYPE_LABEL.urgent}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {pending.kind === "submit"
                  ? "Each review stage gets this long — internal review, then the client. A stage nobody decides in time approves itself and passes the version on."
                  : "If the client does not respond before the deadline, the version is approved automatically."}
              </p>
            </div>
          ) : null}

          {(requiresNote || pending.kind !== "submit") && !isReopen ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="decision-note">
                {requiresNote ? "What needs to change" : "Note (optional)"}
              </Label>
              <Textarea
                id="decision-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                maxLength={2000}
                autoFocus
                aria-invalid={Boolean(error)}
              />
            </div>
          ) : null}

          {isReopen ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="reopen-reason">Reason</Label>
              <Textarea
                id="reopen-reason"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Why is this being reopened?"
                aria-invalid={Boolean(error)}
              />
            </div>
          ) : null}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            <X aria-hidden />
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={isSubmitting}
            className={cn(isRequestChanges && "bg-warning text-background hover:bg-warning/90")}
          >
            {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Compact banner used when an admin is acting outside their normal role. */
export function OverrideNotice() {
  return (
    <div className="flex items-center gap-2 rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">
      <ShieldAlert className="size-3.5" aria-hidden />
      Acting as an admin override. This is recorded with your reason.
    </div>
  );
}
