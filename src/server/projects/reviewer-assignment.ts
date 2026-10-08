import "server-only";
import { compareNames } from "@/lib/name-order";
import type { ObjectId } from "mongodb";
import { validationFailed } from "@/lib/errors";
import { projectMembersCollection } from "@/server/db/collections";
import { resolveUserNames } from "@/server/db/users";

/**
 * Who may be named as a reviewer.
 *
 * Assignment is not a permission grant: it decides who gets notified and whose
 * comment counts as the client's response. The gate is still the role. What
 * this module enforces is that a name written into `internalReviewerIds` or
 * `clientReviewerIds` belongs to someone who could act on it — an active
 * member of that project holding the matching role.
 */

export type ReviewerRole = "internal_reviewer" | "client_reviewer";

export interface AssignableReviewerDto {
  userId: string;
  name: string;
}

/**
 * Rejects the whole change unless every named user is an active project member
 * with the role in question. Silently dropping the invalid ones would leave the
 * caller believing an assignment happened.
 */
export async function assertReviewersAreMembers(
  projectId: ObjectId,
  userIds: string[],
  role: ReviewerRole,
): Promise<void> {
  if (userIds.length === 0) return;

  const members = await projectMembersCollection();
  const found = await members
    .find({ projectId, userId: { $in: userIds }, status: "active", roles: role })
    .toArray();

  if (found.length !== new Set(userIds).size) {
    throw validationFailed(
      role === "internal_reviewer"
        ? "Mỗi người duyệt nội bộ phải là thành viên đang hoạt động của dự án và giữ đúng vai trò đó"
        : "Mỗi khách duyệt phải là thành viên đang hoạt động của dự án và giữ đúng vai trò đó",
    );
  }
}

/**
 * The pickable reviewers for a project, by role.
 *
 * Deliberately narrower than the member roster: no login name, no role list, no
 * invitations. A content creator needs to know who can review their video
 * without being handed the project's address book.
 */
export async function listAssignableReviewers(
  projectId: ObjectId,
): Promise<Record<ReviewerRole, AssignableReviewerDto[]>> {
  const members = await projectMembersCollection();
  const rows = await members
    .find({
      projectId,
      status: "active",
      roles: { $in: ["internal_reviewer", "client_reviewer"] },
    })
    .toArray();

  const names = await resolveUserNames(rows.map((row) => row.userId));
  const build = (role: ReviewerRole) =>
    rows
      .filter((row) => row.roles.includes(role))
      .map((row) => ({ userId: row.userId, name: names.get(row.userId) ?? "Unknown user" }))
      .sort((a, b) => compareNames(a.name, b.name));

  return {
    internal_reviewer: build("internal_reviewer"),
    client_reviewer: build("client_reviewer"),
  };
}

/**
 * Reviewers who are no longer eligible — role removed, membership suspended, or
 * the account gone. Assignments are not rewritten behind the user's back, so a
 * settings screen has to be able to point at the stale ones.
 */
export async function findStaleReviewers(
  projectId: ObjectId,
  userIds: string[],
  role: ReviewerRole,
): Promise<string[]> {
  if (userIds.length === 0) return [];

  const members = await projectMembersCollection();
  const valid = await members
    .find({ projectId, userId: { $in: userIds }, status: "active", roles: role })
    .map((row) => row.userId)
    .toArray();

  const validSet = new Set(valid);
  return userIds.filter((userId) => !validSet.has(userId));
}
