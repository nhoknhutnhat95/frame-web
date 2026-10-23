import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  AppError,
  conflict,
  ERROR_CODES,
  forbidden,
  notFound,
  validationFailed,
} from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  authUsersCollection,
  projectInvitationsCollection,
  projectMembersCollection,
  projectsCollection,
  videosCollection,
  type ProjectDocument,
  type ProjectInvitationDocument,
  type ProjectMemberDocument,
  type ProjectRole,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { findUserIdByUsername, isAccountDeleted, resolveUserNames } from "@/server/db/users";
import { PROJECT_ROLES } from "@/server/permissions/role-definitions";
import { LOGIN_NAME_SHAPE, isLoginName, normalizeLoginName } from "@/schemas/auth";
import type { InviteCandidateDto } from "@/types/workflow-dto";

/**
 * Project membership and invitations.
 *
 * Invitation tokens are handled exactly like share tokens: 32 random bytes,
 * only the SHA-256 stored, compared in constant time, never logged. Accepting
 * one requires the signed-in account to be the one it is made out to, so a
 * forwarded link cannot be redeemed by someone else.
 */

const INVITATION_TTL_DAYS = 7;

export interface ProjectMemberDto {
  id: string;
  userId: string;
  name: string;
  /** What they sign in with; null only for an account that has none yet. */
  username: string | null;
  roles: ProjectRole[];
  status: "active" | "suspended";
  isProjectAdmin: boolean;
  createdAt: string;
}

export interface ProjectInvitationDto {
  id: string;
  /** The login name it is made out to. */
  username: string;
  roles: ProjectRole[];
  status: "invited" | "expired" | "accepted" | "revoked" | "declined";
  expiresAt: string;
  createdAt: string;
}

/**
 * Whether an invitation made out to `invited` is this account's.
 *
 * An account with no login name matches nothing. It should not happen — every
 * account is given one — but the session of somebody signed in across the
 * arrival of login names carries none for a few minutes, and an empty name
 * must never be the thing two sides agree on.
 */
function isInvitedAccount(invited: string, username: string): boolean {
  const own = normalizeLoginName(username);
  return own.length > 0 && own === invited;
}

export function generateInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function invitationTokenMatches(token: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashInvitationToken(token), "hex");
  let stored: Buffer;
  try {
    stored = Buffer.from(storedHash, "hex");
  } catch {
    return false;
  }
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

export function assertValidRoles(roles: string[]): ProjectRole[] {
  const unique = [...new Set(roles)];
  if (unique.length === 0) throw validationFailed("Chọn ít nhất một vai trò");

  for (const role of unique) {
    if (!PROJECT_ROLES.includes(role as ProjectRole)) {
      throw validationFailed(`Không có vai trò "${role}"`);
    }
  }

  // Mixing client reviewer with internal roles would let internal material
  // reach someone the project treats as a client.
  const asRoles = unique as ProjectRole[];
  if (asRoles.includes("client_reviewer") && asRoles.length > 1) {
    throw validationFailed(
      "Một khách duyệt không thể đồng thời giữ vai trò nội bộ trong cùng dự án",
    );
  }

  return asRoles;
}

/**
 * Everyone on the project.
 *
 * There is no implicit membership any more. Workspace administrators used to
 * appear here without a `project_members` row, because they held the project
 * by virtue of holding the workspace; with the project as the top of the tree,
 * a person is on it because a row says so.
 */
export async function listProjectMembers(project: ProjectDocument): Promise<ProjectMemberDto[]> {
  const members = await projectMembersCollection();
  const users = await authUsersCollection();

  const documents = await members
    .find({ projectId: project._id })
    .sort({ createdAt: 1 })
    .limit(500)
    .toArray();
  if (documents.length === 0) return [];

  const allIds = [...new Set(documents.map((member) => member.userId))];
  const names = await resolveUserNames(allIds);

  const usernames = new Map<string, string>();
  const deleted = new Set<string>();
  const objectIds = allIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const userDocs = await users
    .find({ $or: [{ id: { $in: allIds } }, { _id: { $in: objectIds } }] })
    .toArray();
  for (const user of userDocs) {
    const key = user.id ?? String(user._id);
    if (user.username) usernames.set(key, user.username);
    if (user.deletedAt) deleted.add(key);
  }

  // A deleted account is hidden from every roster (D157); its membership stays,
  // suspended, in case the account is ever given back.
  return documents
    .filter((member) => !deleted.has(member.userId))
    .map((member) => ({
      id: idToString(member._id),
      userId: member.userId,
      name: names.get(member.userId) ?? "Unknown user",
      username: usernames.get(member.userId) ?? null,
      roles: member.roles,
      status: member.status,
      isProjectAdmin: member.roles.includes("project_admin"),
      createdAt: member.createdAt.toISOString(),
    }));
}

export interface AddMemberInput {
  project: ProjectDocument;
  userId: string;
  roles: ProjectRole[];
  invitedBy: string;
}

export async function addProjectMember(input: AddMemberInput): Promise<ProjectMemberDocument> {
  const roles = assertValidRoles(input.roles);

  const members = await projectMembersCollection();
  const now = new Date();

  const result = await members.findOneAndUpdate(
    { projectId: input.project._id, userId: input.userId },
    {
      $set: { roles, status: "active" as const, updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        projectId: input.project._id,
        userId: input.userId,
        invitedBy: input.invitedBy,
        createdAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  if (!result) throw new AppError(ERROR_CODES.INTERNAL_ERROR, "Không thêm được thành viên", 500);

  logger.info({
    action: "project.member.add",
    resourceId: idToString(input.project._id),
    userId: input.invitedBy,
    roles: roles.join(","),
  });

  return result;
}

/**
 * Refuses a change that would leave the project with nobody to run it.
 *
 * There used to be a workspace administrator above every project who could
 * always step in, so losing the last project admin was recoverable. It is not
 * any more: a project with no admin can never again have a member added, a
 * role changed, or itself deleted. The check runs before the write, not after.
 */
async function assertKeepsAnAdmin(
  projectId: ObjectId,
  memberId: ObjectId,
  nextRoles: ProjectRole[],
): Promise<void> {
  if (nextRoles.includes("project_admin")) return;

  const members = await projectMembersCollection();
  const remaining = await members.countDocuments({
    projectId,
    _id: { $ne: memberId },
    roles: "project_admin",
    status: "active",
  });
  if (remaining > 0) return;

  throw conflict(
    ERROR_CODES.CONFLICT,
    "Đây là quản trị viên cuối cùng của dự án. Hãy cho người khác quyền quản trị trước.",
  );
}

/**
 * The roles a member holds right now.
 *
 * Read before a change so the log can say both sides of it: nothing stores the
 * old set, so a line that omits it can never be made to carry it later.
 */
export async function memberRoles(projectId: ObjectId, memberId: ObjectId): Promise<ProjectRole[]> {
  const members = await projectMembersCollection();
  const member = await members.findOne({ _id: memberId, projectId });
  return member?.roles ?? [];
}

export async function updateMemberRoles(
  project: ProjectDocument,
  memberId: ObjectId,
  roles: ProjectRole[],
  actorId: string,
): Promise<ProjectMemberDocument> {
  const validated = assertValidRoles(roles);
  await assertKeepsAnAdmin(project._id, memberId, validated);
  const members = await projectMembersCollection();

  const updated = await members.findOneAndUpdate(
    { _id: memberId, projectId: project._id },
    { $set: { roles: validated, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Không tìm thấy thành viên");

  await detachFromReviewerLists(project._id, updated.userId, validated);

  logger.info({
    action: "project.member.roles",
    resourceId: idToString(memberId),
    userId: actorId,
    roles: validated.join(","),
  });
  return updated;
}

export async function setMemberStatus(
  project: ProjectDocument,
  memberId: ObjectId,
  status: "active" | "suspended",
  actorId: string,
): Promise<ProjectMemberDocument> {
  // Suspending the last admin locks the project just as surely as demoting them.
  if (status === "suspended") await assertKeepsAnAdmin(project._id, memberId, []);
  const members = await projectMembersCollection();
  const updated = await members.findOneAndUpdate(
    { _id: memberId, projectId: project._id },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Không tìm thấy thành viên");

  // A suspended member must stop being a named reviewer immediately, or a
  // version could sit waiting on someone who cannot open it.
  if (status === "suspended") await detachFromReviewerLists(project._id, updated.userId, []);

  logger.info({
    action: "project.member.status",
    resourceId: idToString(memberId),
    userId: actorId,
    resultCode: status,
  });

  // Handed back so the caller can say whose status changed: the log is read by
  // people, and "a member" is the one thing they cannot look up afterwards.
  return updated;
}

export async function removeProjectMember(
  project: ProjectDocument,
  memberId: ObjectId,
  actorId: string,
): Promise<ProjectMemberDocument> {
  const members = await projectMembersCollection();
  const member = await members.findOne({ _id: memberId, projectId: project._id });
  if (!member) throw notFound(ERROR_CODES.NOT_FOUND, "Không tìm thấy thành viên");
  await assertKeepsAnAdmin(project._id, memberId, []);

  await members.deleteOne({ _id: memberId });
  await detachFromReviewerLists(project._id, member.userId, []);

  logger.info({
    action: "project.member.remove",
    resourceId: idToString(memberId),
    userId: actorId,
  });

  return member;
}

/**
 * Suspends every membership an account holds, as deleting it does (D157).
 *
 * Suspended rather than removed, so the roles are there to give back; and like
 * any suspension it takes the account off every card's reviewer list. No
 * project's last-admin rule is asked: an installation administrator runs every
 * project anyway (D147). Invitations still open to the account's name go too,
 * since nobody can accept them.
 */
export async function suspendAccountMemberships(
  userId: string,
  username: string | null,
): Promise<void> {
  const members = await projectMembersCollection();
  const active = await members.find({ userId, status: "active" }).toArray();
  const now = new Date();
  for (const member of active) {
    await members.updateOne(
      { _id: member._id },
      // Marked, so that restoring the account gives back these and only these.
      { $set: { status: "suspended", suspendedWithAccount: true, updatedAt: now } },
    );
    await detachFromReviewerLists(member.projectId, userId, []);
  }

  if (username) {
    const invitations = await projectInvitationsCollection();
    await invitations.updateMany(
      { username, acceptedAt: null, revokedAt: null },
      { $set: { revokedAt: now } },
    );
  }
}

/**
 * Sets active again the memberships deleting the account suspended (D158).
 *
 * Only those: a membership a project's admin had suspended before the account
 * went stays as they left it. Reviewer assignments are not given back — which
 * cards named the account was not kept, and the work has moved on since.
 */
export async function reactivateAccountMemberships(userId: string): Promise<number> {
  const members = await projectMembersCollection();
  const result = await members.updateMany(
    { userId, status: "suspended", suspendedWithAccount: true },
    { $set: { status: "active", updatedAt: new Date() }, $unset: { suspendedWithAccount: "" } },
  );
  return result.modifiedCount;
}

/** Drops a user from reviewer lists once they no longer hold the matching role. */
async function detachFromReviewerLists(
  projectId: ObjectId,
  userId: string,
  roles: ProjectRole[],
): Promise<void> {
  const videos = await videosCollection();
  const now = new Date();

  if (!roles.includes("internal_reviewer")) {
    await videos.updateMany(
      { projectId, internalReviewerIds: userId },
      { $pull: { internalReviewerIds: userId }, $set: { updatedAt: now } },
    );
  }
  if (!roles.includes("client_reviewer")) {
    await videos.updateMany(
      { projectId, clientReviewerIds: userId },
      { $pull: { clientReviewerIds: userId }, $set: { updatedAt: now } },
    );
  }
}

/* --- Invitations ---------------------------------------------------------- */

export interface CreateInvitationResult {
  invitation: ProjectInvitationDocument;
  /** Returned once, so it can be put in a link. Never stored or logged. */
  token: string;
}

export async function createInvitation(input: {
  project: ProjectDocument;
  username: string;
  roles: ProjectRole[];
  invitedBy: string;
}): Promise<CreateInvitationResult> {
  const roles = assertValidRoles(input.roles);
  const username = normalizeLoginName(input.username);
  // The rule an account's own name is held to: an invitation made out to a
  // name nobody can have is one nobody can accept.
  if (!isLoginName(username)) throw validationFailed(LOGIN_NAME_SHAPE);

  // Somebody already here is changed from the roster, not invited again (D145).
  // Accepting replaces the roles it finds, so a second invitation was a way to
  // change a member's roles past every check the roster makes — the one that
  // keeps a project from losing its last admin included. The picker lists
  // members without offering them; this is the same answer for a typed name.
  const existingId = await findUserIdByUsername(username);
  if (existingId) {
    const members = await projectMembersCollection();
    // Nobody can accept on behalf of an account that can no longer sign in.
    if (await isAccountDeleted(existingId)) {
      throw conflict(ERROR_CODES.CONFLICT, "Tài khoản này đã bị xoá");
    }
    const member = await members.findOne({
      projectId: input.project._id,
      userId: existingId,
      status: "active",
    });
    if (member) {
      throw conflict(
        ERROR_CODES.CONFLICT,
        "Người này đã ở trong dự án. Đổi vai trò của họ ở danh sách thành viên.",
      );
    }
  }

  const invitations = await projectInvitationsCollection();
  const token = generateInvitationToken();
  const now = new Date();

  const document: ProjectInvitationDocument = {
    _id: new ObjectId(),
    projectId: input.project._id,
    username,
    roles,
    tokenHash: hashInvitationToken(token),
    invitedBy: input.invitedBy,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000),
    acceptedAt: null,
    revokedAt: null,
    createdAt: now,
  };

  await invitations.insertOne(document);

  // Logs the invitation id, never the token or who it is for.
  logger.info({
    action: "project.invitation.create",
    resourceId: idToString(document._id),
    userId: input.invitedBy,
    roles: roles.join(","),
  });

  return { invitation: document, token };
}

/** As many accounts as the picker lists; the admin page reads the same number. */
const INVITE_CANDIDATE_LIMIT = 500;

/**
 * The accounts a project's admin can pick from when inviting (D145).
 *
 * Every account on the installation, by name and login name, with whether it
 * is already in this project or already has an invitation waiting here. The
 * name was all an admin could type before, and they had to know it by heart.
 *
 * Nothing else about an account goes out: not its roles in other projects, not
 * which projects those are. Who is on the installation at all is still more
 * than a project's roster says, which is why only someone who may change who
 * is in the project is asked — see the route.
 */
export async function listInviteCandidates(projectId: ObjectId): Promise<InviteCandidateDto[]> {
  const users = await authUsersCollection();
  const accounts = await users
    // An account with no login name cannot be invited by one; there are none
    // since login names arrived, but a half-migrated row is not offered.
    .find(
      // Nor a deleted one, which is not anybody's to invite (D157).
      { username: { $type: "string", $ne: "" }, deletedAt: null },
      { projection: { id: 1, name: 1, username: 1 } },
    )
    .limit(INVITE_CANDIDATE_LIMIT)
    .toArray();

  const members = await projectMembersCollection();
  const memberships = await members
    .find({ projectId, status: "active" }, { projection: { userId: 1 } })
    .toArray();
  const memberIds = new Set(memberships.map((membership) => membership.userId));

  const invitations = await projectInvitationsCollection();
  const open = await invitations
    .find(
      {
        projectId,
        acceptedAt: null,
        revokedAt: null,
        // Null matches a missing field too, which is what older rows have.
        declinedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { projection: { username: 1 } },
    )
    .toArray();
  const invited = new Set(open.map((invitation) => invitation.username));

  return accounts
    .map((account) => {
      const id = account.id ?? String(account._id);
      const username = account.username!;
      return {
        id,
        name: account.name || username,
        username,
        isMember: memberIds.has(id),
        isInvited: invited.has(username),
      };
    })
    .sort(
      (a, b) => a.name.localeCompare(b.name, "vi") || a.username.localeCompare(b.username, "vi"),
    );
}

export async function listInvitations(projectId: ObjectId): Promise<ProjectInvitationDto[]> {
  const invitations = await projectInvitationsCollection();
  const documents = await invitations
    .find({ projectId })
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();

  const now = Date.now();
  return documents.map((invitation) => ({
    id: idToString(invitation._id),
    username: invitation.username,
    roles: invitation.roles,
    status: invitation.revokedAt
      ? "revoked"
      : invitation.acceptedAt
        ? "accepted"
        : invitation.declinedAt
          ? "declined"
          : invitation.expiresAt.getTime() <= now
            ? "expired"
            : "invited",
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  }));
}

export async function revokeInvitation(
  projectId: ObjectId,
  invitationId: ObjectId,
  actorId: string,
): Promise<ProjectInvitationDocument> {
  const invitations = await projectInvitationsCollection();
  // Returned rather than matched, so the caller can name who it was made out
  // to: nothing else records who an invitation was for once it is gone.
  const revoked = await invitations.findOneAndUpdate(
    { _id: invitationId, projectId, acceptedAt: null, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!revoked) throw notFound(ERROR_CODES.NOT_FOUND, "Không tìm thấy lời mời");

  logger.info({
    action: "project.invitation.revoke",
    resourceId: idToString(invitationId),
    userId: actorId,
  });

  return revoked;
}

export interface AcceptInvitationInput {
  token: string;
  userId: string;
  username: string;
}

/**
 * Redeems an invitation.
 *
 * The signed-in account must be the one it is made out to, so forwarding the link
 * does not transfer the invitation. Accepting also creates the workspace
 * membership, because project access implies belonging to the workspace — but
 * only as a plain member, never as an admin.
 */
export async function acceptInvitation(
  input: AcceptInvitationInput,
): Promise<{ projectId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ tokenHash: hashInvitationToken(input.token) });

  if (!invitation || !invitationTokenMatches(input.token, invitation.tokenHash)) {
    throw notFound(ERROR_CODES.NOT_FOUND, "Lời mời này không hợp lệ");
  }
  if (invitation.revokedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã bị thu hồi", 410);
  }
  if (invitation.acceptedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã được dùng rồi", 410);
  }
  if (invitation.declinedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã bị từ chối", 410);
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã hết hạn", 410);
  }
  if (!isInvitedAccount(invitation.username, input.username)) {
    throw forbidden("Lời mời này dành cho một tên đăng nhập khác");
  }

  return redeem(invitation, input.userId);
}

/**
 * The write half of accepting, shared by the link and the in-app path.
 *
 * Every caller must have checked the guards first. Kept in one place so the two
 * paths cannot drift into granting different things — the workspace membership
 * this creates is what makes the project reachable at all.
 */
async function redeem(
  invitation: ProjectInvitationDocument,
  userId: string,
): Promise<{ projectId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const now = new Date();

  // An invitation used to have to enrol the person in the workspace first,
  // because the project sat inside one. The project row below is the whole of
  // it now.
  const members = await projectMembersCollection();
  await members.updateOne(
    { projectId: invitation.projectId, userId },
    {
      $set: { roles: invitation.roles, status: "active" as const, updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        projectId: invitation.projectId,
        userId,
        invitedBy: invitation.invitedBy,
        createdAt: now,
      },
    },
    { upsert: true },
  );

  // Conditional on it still being unspent, so two clicks cannot both "win".
  await invitations.updateOne(
    { _id: invitation._id, acceptedAt: null },
    { $set: { acceptedAt: now } },
  );

  logger.info({
    action: "project.invitation.accept",
    resourceId: idToString(invitation._id),
    userId,
  });

  return { projectId: invitation.projectId };
}

/**
 * What an invitation link should show, without redeeming it.
 *
 * Every refusal `acceptInvitation` can make has to be describable here too, or
 * the page would offer an Accept button that is guaranteed to fail. The states
 * are deliberately distinct: "expired" and "revoked" call for different things
 * from the person reading them, and "signed in as somebody else" is the one
 * people actually hit.
 */
export type InvitationState =
  | "invalid"
  | "revoked"
  | "accepted"
  | "declined"
  | "expired"
  | "signed_out"
  | "wrong_account"
  | "ready";

export interface InvitationPreview {
  state: InvitationState;
  /** Present for every state except `invalid`. */
  detail: {
    username: string;
    roles: ProjectRole[];
    expiresAt: string;
    projectId: string;
    projectName: string;
    invitedByName: string | null;
  } | null;
}

export async function previewInvitation(
  token: string,
  viewer: { id: string; username: string } | null,
): Promise<InvitationPreview> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ tokenHash: hashInvitationToken(token) });

  if (!invitation || !invitationTokenMatches(token, invitation.tokenHash)) {
    return { state: "invalid", detail: null };
  }

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: invitation.projectId });

  // The project being gone makes the invitation meaningless, and is
  // indistinguishable from a bad token as far as the reader is concerned.
  if (!project) return { state: "invalid", detail: null };

  const names = await resolveUserNames([invitation.invitedBy]);
  const detail = {
    username: invitation.username,
    roles: invitation.roles,
    expiresAt: invitation.expiresAt.toISOString(),
    projectId: idToString(project._id),
    projectName: project.name,
    invitedByName: names.get(invitation.invitedBy) ?? null,
  };

  // Order matters: a revoked or spent invitation is not worth signing in for.
  if (invitation.revokedAt) return { state: "revoked", detail };
  if (invitation.acceptedAt) return { state: "accepted", detail };
  if (invitation.declinedAt) return { state: "declined", detail };
  if (invitation.expiresAt.getTime() <= Date.now()) return { state: "expired", detail };
  if (!viewer) return { state: "signed_out", detail };
  if (!isInvitedAccount(invitation.username, viewer.username)) {
    return { state: "wrong_account", detail };
  }

  return { state: "ready", detail };
}

export interface PendingInvitationDto {
  id: string;
  projectId: string;
  projectName: string;
  roles: ProjectRole[];
  invitedByName: string | null;
  expiresAt: string;
}

/**
 * Invitations waiting for this login name, newest first.
 *
 * Keyed on the name rather than on an account id, because the invitation is
 * made out to a name: someone invited before they signed up must still find it
 * waiting once they do.
 */
export async function listPendingInvitationsFor(username: string): Promise<PendingInvitationDto[]> {
  const own = normalizeLoginName(username);
  // See `isInvitedAccount`: no name, no invitations.
  if (!own) return [];

  const invitations = await projectInvitationsCollection();
  const rows = await invitations
    .find({
      username: own,
      acceptedAt: null,
      revokedAt: null,
      declinedAt: null,
      expiresAt: { $gt: new Date() },
    })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();

  if (rows.length === 0) return [];

  const projects = await projectsCollection();
  const [projectDocs, names] = await Promise.all([
    projects.find({ _id: { $in: rows.map((row) => row.projectId) } }).toArray(),
    resolveUserNames(rows.map((row) => row.invitedBy)),
  ]);

  const projectById = new Map(projectDocs.map((doc) => [idToString(doc._id), doc]));

  return rows.flatMap((row) => {
    const project = projectById.get(idToString(row.projectId));
    // A deleted project makes the invitation meaningless rather than broken.
    if (!project) return [];

    return [
      {
        id: idToString(row._id),
        projectId: idToString(project._id),
        projectName: project.name,
        roles: row.roles,
        invitedByName: names.get(row.invitedBy) ?? null,
        expiresAt: row.expiresAt.toISOString(),
      },
    ];
  });
}

/**
 * Redeems an invitation the person found inside the app rather than by link.
 *
 * Only the SHA-256 of the token is stored, so an in-app path cannot present the
 * token back — it has to work from the invitation's own id. Every guard from
 * {@link acceptInvitation} still applies, above all that the signed-in account
 * is the invited one: an id is not a secret, and being able to name one must
 * not be enough to join.
 */
export async function acceptInvitationById(input: {
  invitationId: ObjectId;
  userId: string;
  username: string;
}): Promise<{ projectId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ _id: input.invitationId });

  if (!invitation) throw notFound(ERROR_CODES.NOT_FOUND, "Lời mời này không hợp lệ");
  if (!isInvitedAccount(invitation.username, input.username)) {
    // Deliberately the same answer as a missing one: naming somebody else's
    // invitation id should not confirm that it exists.
    throw notFound(ERROR_CODES.NOT_FOUND, "Lời mời này không hợp lệ");
  }
  if (invitation.revokedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã bị thu hồi", 410);
  }
  if (invitation.acceptedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã được dùng rồi", 410);
  }
  if (invitation.declinedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Bạn đã từ chối lời mời này", 410);
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã hết hạn", 410);
  }

  return redeem(invitation, input.userId);
}

/**
 * Turns down an invitation found in the app.
 *
 * The same checks as accepting, for the same reasons; a declined invitation
 * simply stops being listed and cannot be accepted afterwards. The person who
 * sent it can always send another.
 */
export async function declineInvitationById(input: {
  invitationId: ObjectId;
  username: string;
}): Promise<{ projectId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ _id: input.invitationId });

  if (!invitation) throw notFound(ERROR_CODES.NOT_FOUND, "Lời mời này không hợp lệ");
  if (!isInvitedAccount(invitation.username, input.username)) {
    throw notFound(ERROR_CODES.NOT_FOUND, "Lời mời này không hợp lệ");
  }
  if (invitation.acceptedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "Lời mời này đã được dùng rồi", 410);
  }

  // Revoked or expired ones are declined without complaint: the answer is the
  // same either way, and the row is gone from the list.
  if (!invitation.declinedAt) {
    await invitations.updateOne(
      { _id: invitation._id, acceptedAt: null },
      { $set: { declinedAt: new Date() } },
    );
  }

  return { projectId: invitation.projectId };
}
