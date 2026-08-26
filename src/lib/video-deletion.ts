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
 * creator may only delete their own work, and only while it is still theirs to
 * change. Once something is in front of a reviewer or a client, removing it
 * takes the discussion and the decisions with it, and that is an admin's call.
 */

/**
 * Statuses a creator may still delete their own video at.
 *
 * Draft only. A version that came back with changes requested has been *looked
 * at*: somebody wrote down what was wrong with it, and deleting the file takes
 * their note down with it. Draft is the only state where nothing outside the
 * card depends on the file being there.
 */
const CREATOR_DELETABLE: readonly (WorkflowStatusDto | null)[] = [
  // No version at all: an upload that never finished. Nobody has seen it.
  null,
  "draft",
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
    return "Only an admin can delete something somebody else uploaded";
  }
  if (facts.canDeleteOwnDraft) {
    return "This version is with a reviewer. Only an admin can delete it now.";
  }
  return "You do not have permission to delete this asset";
}
