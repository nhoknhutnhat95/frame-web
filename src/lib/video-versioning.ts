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
 *
 * Internal review is among them (D143). Uploading a version sends it straight
 * to the internal reviewers, so there is no draft left in which to catch a
 * mistake before anybody sees it; a corrected file uploaded while the first is
 * still waiting takes its place there, and the first is superseded. Once the
 * work is with the client it stays locked: what they are reviewing does not
 * change under them.
 */
export function mayUploadNewVersion(status: WorkflowStatusDto | null): boolean {
  // No version at all: the first upload is what creates one.
  if (status == null) return true;

  // Approved is finished, whatever it is. An approved script does not open a
  // slot for a video *on the same line*: a video is its own line of versions,
  // and starting one is a different question, asked in `version-upload`. This
  // once made an exception for scripts, which was the same rule said in the
  // wrong place — it let an approved script be overwritten instead of built on.
  return (
    status === "draft" ||
    status === "pending_internal_review" ||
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
  if (status === "approved") return "Đã duyệt";
  if (status === "pending_client_review") return "Khách đang duyệt";
  return "Chưa được";
}

/** Why a new version cannot be uploaded, in words a person can act on. */
export function versionRefusalReason(status: WorkflowStatusDto | null): string | null {
  if (mayUploadNewVersion(status)) return null;
  if (status === "approved") {
    return "Bản này đã được duyệt. Quản trị phải mở lại thì mới tải bản mới lên được.";
  }
  if (status === "pending_client_review") {
    return "Bản này đang ở chỗ khách. Chờ quyết định của họ, hoặc nhờ quản trị huỷ yêu cầu.";
  }
  // Everything reaching here has a status; the null case is always allowed.
  return "Không tạo được bản mới khi bản hiện tại đang ở trạng thái này.";
}
