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
        ? "Bạn tải bản này lên, nên người khác phải duyệt nó."
        : "Đang chờ một người duyệt nội bộ.";
    }

    if (status === "pending_client_review") {
      return capabilities.isClientReviewer
        ? null
        : "Đang ở chỗ khách. Vòng duyệt nội bộ của bản này đã xong.";
    }

    if (status === "draft" || status === "internal_changes_requested") {
      return "Đang chờ bản mới từ người làm.";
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
      toast.success("Xong");
    } catch (error) {
      toast.error(messageFor(error, "Không thực hiện được thao tác đó"));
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
          Gửi duyệt nội bộ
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
          Yêu cầu sửa
        </Button>,
        <Button
          key="internal-approve"
          size="sm"
          onClick={() => setPending({ kind: "internal", decision: "approve" })}
        >
          <Check aria-hidden />
          Duyệt nội bộ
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
          Yêu cầu sửa
        </Button>,
        <Button
          key="client-approve"
          size="sm"
          onClick={() => setPending({ kind: "client", decision: "approve" })}
        >
          <Check aria-hidden />
          Duyệt bản này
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
          Mở lại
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
            <span className="text-[11px] font-medium text-success">Bản đã duyệt</span>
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
          Bạn đang xem một bản cũ. Chuyển về bản hiện tại để thao tác.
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
          title: "Gửi duyệt nội bộ",
          description: `v${version.versionNumber} của "${videoTitle}" sẽ tới tay những người duyệt nội bộ. Chọn thời hạn cho mỗi vòng duyệt.`,
          confirm: "Gửi",
        };
      case "internal":
        return pending.decision === "approve"
          ? {
              title: "Duyệt và gửi cho khách",
              description: `Việc này gửi v${version.versionNumber} của "${videoTitle}" cho khách và bắt đầu tính hạn duyệt của họ.`,
              confirm: "Duyệt và gửi",
            }
          : {
              title: "Yêu cầu sửa nội bộ",
              description: `Người làm sẽ được yêu cầu sửa lại v${version.versionNumber}. Nói rõ cần sửa gì.`,
              confirm: "Yêu cầu sửa",
            };
      case "client":
        return pending.decision === "approve"
          ? {
              title: `Duyệt v${version.versionNumber}?`,
              description: `Bạn đang duyệt v${version.versionNumber} của "${videoTitle}". Đây là bản sẽ được đánh dấu đã duyệt.`,
              confirm: "Duyệt bản này",
            }
          : {
              title: "Yêu cầu sửa",
              description: `Đội làm sẽ được yêu cầu ra một bản mới của "${videoTitle}". Nói rõ cần sửa gì.`,
              confirm: "Yêu cầu sửa",
            };
      default:
        return {
          title: "Mở lại bản này",
          description:
            "Mở lại sẽ đưa một bản đã duyệt trở về nháp. Việc này được ghi vào nhật ký hoạt động kèm lý do của bạn.",
          confirm: "Mở lại",
        };
    }
  })();

  function confirm() {
    if (requiresNote && note.trim().length < (isReopen ? 10 : 1)) {
      setError(isReopen ? "Cho một lý do dài ít nhất 10 ký tự" : "Nói rõ cần sửa gì");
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
                {pending.kind === "submit" ? "Hạn duyệt" : "Hạn khách duyệt"}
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
                  ? "Mỗi vòng duyệt được chừng này thời gian — nội bộ trước, rồi tới khách. Vòng nào quá hạn mà không ai quyết thì tự duyệt và chuyển tiếp."
                  : "Nếu khách không trả lời trước hạn, bản này sẽ tự động được duyệt."}
              </p>
            </div>
          ) : null}

          {(requiresNote || pending.kind !== "submit") && !isReopen ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="decision-note">
                {requiresNote ? "Cần sửa gì" : "Ghi chú (không bắt buộc)"}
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
              <Label htmlFor="reopen-reason">Lý do</Label>
              <Textarea
                id="reopen-reason"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Vì sao mở lại bản này?"
                aria-invalid={Boolean(error)}
              />
            </div>
          ) : null}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            <X aria-hidden />
            Huỷ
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
      Đang can thiệp với quyền quản trị. Việc này được ghi lại kèm lý do của bạn.
    </div>
  );
}
