import "server-only";
import type { ObjectId } from "mongodb";
import { listMemberIdsWithCapability } from "@/server/permissions/permission-service";
import type { Capability } from "@/server/permissions/role-definitions";

/**
 * Who to tell that a stage is waiting on them.
 *
 * A video's reviewer lists narrow the field, they do not create it: an empty
 * list means the video names nobody, so anyone holding the role may act. The
 * card says exactly that — "any internal reviewer" — and `mayDecideAtStage`
 * enforces it. The notifications did not: they were addressed to the list
 * itself, and an empty list is nobody. So on every project that had not set
 * reviewers, which is every project until somebody does, a version could be
 * submitted for internal review and the reviewers were never told, while the
 * person who uploaded it heard about their own action through another line of
 * the same function. Admins seemed to be the only ones who ever got anything,
 * because an admin is usually the one who uploaded.
 *
 * The capability is the one that decides at that stage rather than a
 * notification-shaped one, so the people told are exactly the people who can
 * act. Naming reviewers still narrows it to them.
 */
export async function reviewersToNotify(
  projectId: ObjectId,
  assigned: readonly string[],
  capability: Capability,
): Promise<string[]> {
  if (assigned.length > 0) return [...assigned];
  return listMemberIdsWithCapability(projectId, capability);
}
