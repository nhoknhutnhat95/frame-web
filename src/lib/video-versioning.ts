import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * When a video can take a new version.
 *
 * One function, read by the server that enforces it, the dialog that lists what
 * can be picked, and the card menu that decides whether to offer the action at
 * all. Three readers is exactly the situation where a rule drifts and the
 * screen starts offering something the request refuses.
 *
 * Approved is deliberately not among them. A version the client signed off is a
 * finished deliverable, and quietly uploading over it would move the video on
 * without anyone deciding to start another round. That decision has a name and
 * a gate already: an admin reopens it, with a written reason, which is exactly
 * the record you want when work resumes on something that was signed off.
 */
export function mayUploadNewVersion(status: WorkflowStatusDto | null): boolean {
  // No version at all: the first upload is what creates one.
  if (status == null) return true;
  return (
    status === "draft" ||
    status === "internal_changes_requested" ||
    status === "client_changes_requested"
  );
}

/**
 * The same refusal in two words, for a disabled menu row.
 *
 * A greyed-out item with no reason is worse than no item: the reader is left
 * to guess whether it is broken or forbidden.
 */
export function versionRefusalHint(status: WorkflowStatusDto | null): string | null {
  if (mayUploadNewVersion(status)) return null;
  if (status === "approved") return "Approved";
  if (status === "pending_internal_review" || status === "pending_client_review") {
    return "In review";
  }
  return "Not now";
}

/** Why a new version cannot be uploaded, in words a person can act on. */
export function versionRefusalReason(status: WorkflowStatusDto | null): string | null {
  if (mayUploadNewVersion(status)) return null;
  if (status === "approved") {
    return "This version is approved. An admin has to reopen the video before a new version can be uploaded.";
  }
  if (status === "pending_internal_review" || status === "pending_client_review") {
    return "This version is with a reviewer. Wait for their decision, or ask an admin to cancel the request.";
  }
  // Everything reaching here has a status; the null case is always allowed.
  return `A new version cannot be created while the current one is ${status?.replace(/_/g, " ") ?? "in this state"}`;
}
