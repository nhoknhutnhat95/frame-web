import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * Who may delete a video.
 *
 * Deliberately one function, imported by both the route that enforces it and
 * the card that decides whether to draw the button. The last time a rule like
 * this lived in two places they drifted, and the screen offered an action the
 * server then refused — which reads as a broken app rather than a rule.
 *
 * Role alone cannot answer this. A project admin may delete anything; a content
 * creator may only delete their own work, and only until a reviewer has decided
 * something about it. After that, removing it takes the discussion and the
 * decisions with it, and that is an admin's call.
 */

/**
 * Statuses a creator may still delete their own video at.
 *
 * Until somebody has decided anything about it. A version that came back with
 * changes requested has been *looked at*: somebody wrote down what was wrong
 * with it, and deleting the file takes their note down with it.
 *
 * Internal review is here because uploading sends a version straight there
 * (D143), so it is the nearest thing to a draft that is left — and without it
 * a creator could never take back a file uploaded by mistake. A reviewer may
 * already have commented; deleting takes those comments too, which is the
 * price of not needing an administrator for every wrong file.
 */
const CREATOR_DELETABLE: readonly (WorkflowStatusDto | null)[] = [
  // No version at all: an upload that never finished. Nobody has seen it.
  null,
  "draft",
  "pending_internal_review",
];

export interface DeleteVideoFacts {
  /** Holds `video.archive`: a project admin, who may delete anything here. */
  canArchiveAny: boolean;
  /** Holds `video.deleteOwnDraft`: a content creator. */
  canDeleteOwnDraft: boolean;
  /** The signed-in user, or null when nobody is. */
  actorUserId: string | null;
  /** Who created the video. */
  createdById: string | null;
  /** Workflow status of the current version, or null when there is none. */
  status: WorkflowStatusDto | null;
}

/**
 * What deleting takes with it.
 *
 * A card with an earlier version to fall back on loses only its newest one.
 * Somebody who uploads v2 over a rejected v1 and then thinks better of v2 is
 * undoing their own upload — not throwing away the review that asked for it.
 * Taking the whole card would take v1's comments and decisions down too, which
 * is what this used to do, and nobody reading “delete” expected that.
 *
 * The count is every version on the line, whatever state it is in: a v2 still
 * processing is as much a thing to peel off as a finished one.
 *
 * Read by the menu that words the action, the dialog that says what will go,
 * and the route that carries it out.
 */
export function deleteRemoves(versionCount: number): "version" | "asset" {
  return versionCount > 1 ? "version" : "asset";
}

export function mayDeleteVideo(facts: DeleteVideoFacts): boolean {
  if (facts.canArchiveAny) return true;
  if (!facts.canDeleteOwnDraft) return false;

  // Own work only. A missing id on either side is not a match.
  if (!facts.actorUserId || !facts.createdById) return false;
  if (facts.actorUserId !== facts.createdById) return false;

  return CREATOR_DELETABLE.includes(facts.status);
}

/** Why the delete was refused, in words a person can act on. */
export function deleteRefusalReason(facts: DeleteVideoFacts): string {
  if (facts.canDeleteOwnDraft && facts.actorUserId !== facts.createdById) {
    return "Chỉ quản trị mới xoá được thứ do người khác tải lên";
  }
  if (facts.canDeleteOwnDraft) {
    return "Bản này đã qua tay người duyệt. Giờ chỉ quản trị mới xoá được.";
  }
  return "Bạn không có quyền xoá nội dung này";
}
