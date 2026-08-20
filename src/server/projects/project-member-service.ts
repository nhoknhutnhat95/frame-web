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
  workspaceMembersCollection,
  workspacesCollection,
  type ProjectDocument,
  type ProjectInvitationDocument,
  type ProjectMemberDocument,
  type ProjectRole,
  type WorkspaceRole,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { resolveUserNames } from "@/server/db/users";
import { isWorkspaceAdminRole, PROJECT_ROLES } from "@/server/permissions/role-definitions";

/**
 * Project membership and invitations.
 *
 * Invitation tokens are handled exactly like share tokens: 32 random bytes,
 * only the SHA-256 stored, compared in constant time, never logged. Accepting
 * one requires the signed-in account to match the invited address, so a
 * forwarded link cannot be redeemed by someone else.
 */

const INVITATION_TTL_DAYS = 7;

export interface ProjectMemberDto {
  id: string;
  userId: string;
  name: string;
  email: string | null;
  roles: ProjectRole[];
  status: "active" | "suspended";
  isWorkspaceAdmin: boolean;
  createdAt: string;
}

export interface ProjectInvitationDto {
  id: string;
  email: string;
  roles: ProjectRole[];
  status: "invited" | "expired" | "accepted" | "revoked";
  expiresAt: string;
  createdAt: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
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
  if (unique.length === 0) throw validationFailed("Choose at least one role");

  for (const role of unique) {
    if (!PROJECT_ROLES.includes(role as ProjectRole)) {
      throw validationFailed(`Unknown role: ${role}`);
    }
  }

  // Mixing client reviewer with internal roles would let internal material
  // reach someone the project treats as a client.
  const asRoles = unique as ProjectRole[];
  if (asRoles.includes("client_reviewer") && asRoles.length > 1) {
    throw validationFailed(
      "A client reviewer cannot also hold an internal role on the same project",
    );
  }

  return asRoles;
}

export async function listProjectMembers(project: ProjectDocument): Promise<ProjectMemberDto[]> {
  const members = await projectMembersCollection();
  const workspaceMembers = await workspaceMembersCollection();
  const users = await authUsersCollection();

  const documents = await members
    .find({ projectId: project._id })
    .sort({ createdAt: 1 })
    .limit(500)
    .toArray();

  // Workspace admins have implicit access, so they belong in the list even
  // without a project_members row.
  const admins = await workspaceMembers
    .find({
      workspaceId: project.workspaceId,
      role: { $in: ["workspace_owner", "workspace_admin", "owner"] },
    })
    .toArray();

  const explicitIds = new Set(documents.map((member) => member.userId));
  const allIds = [...new Set([...explicitIds, ...admins.map((admin) => admin.userId)])];
  const names = await resolveUserNames(allIds);

  const emails = new Map<string, string>();
  const objectIds = allIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const userDocs = await users
    .find({ $or: [{ id: { $in: allIds } }, { _id: { $in: objectIds } }] })
    .toArray();
  for (const user of userDocs) {
    const key = user.id ?? String(user._id);
    if (user.email) emails.set(key, user.email);
  }

  const adminIds = new Set(admins.map((admin) => admin.userId));

  const explicit: ProjectMemberDto[] = documents.map((member) => ({
    id: idToString(member._id),
    userId: member.userId,
    name: names.get(member.userId) ?? "Unknown user",
    email: emails.get(member.userId) ?? null,
    roles: member.roles,
    status: member.status,
    isWorkspaceAdmin: adminIds.has(member.userId),
    createdAt: member.createdAt.toISOString(),
  }));

  const implicitAdmins: ProjectMemberDto[] = admins
    .filter((admin) => !explicitIds.has(admin.userId))
    .map((admin) => ({
      id: `workspace-${admin.userId}`,
      userId: admin.userId,
      name: names.get(admin.userId) ?? "Unknown user",
      email: emails.get(admin.userId) ?? null,
      roles: [],
      status: "active" as const,
      isWorkspaceAdmin: true,
      createdAt: admin.createdAt.toISOString(),
    }));

  return [...implicitAdmins, ...explicit];
}

export interface AddMemberInput {
  project: ProjectDocument;
  userId: string;
  roles: ProjectRole[];
  invitedBy: string;
}

export async function addProjectMember(input: AddMemberInput): Promise<ProjectMemberDocument> {
  const roles = assertValidRoles(input.roles);

  // The person must already belong to the workspace; project membership never
  // grants workspace access on its own.
  const workspaceMembers = await workspaceMembersCollection();
  const existing = await workspaceMembers.findOne({
    workspaceId: input.project.workspaceId,
    userId: input.userId,
  });
  if (!existing) {
    throw validationFailed("That person is not a member of this workspace yet");
  }

  const members = await projectMembersCollection();
  const now = new Date();

  const result = await members.findOneAndUpdate(
    { projectId: input.project._id, userId: input.userId },
    {
      $set: { roles, status: "active" as const, updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        workspaceId: input.project.workspaceId,
        projectId: input.project._id,
        userId: input.userId,
        invitedBy: input.invitedBy,
        createdAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  if (!result) throw new AppError(ERROR_CODES.INTERNAL_ERROR, "Could not add the member", 500);

  logger.info({
    action: "project.member.add",
    resourceId: idToString(input.project._id),
    userId: input.invitedBy,
    roles: roles.join(","),
  });

  return result;
}

export async function updateMemberRoles(
  project: ProjectDocument,
  memberId: ObjectId,
  roles: ProjectRole[],
  actorId: string,
): Promise<ProjectMemberDocument> {
  const validated = assertValidRoles(roles);
  const members = await projectMembersCollection();

  const updated = await members.findOneAndUpdate(
    { _id: memberId, projectId: project._id },
    { $set: { roles: validated, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Member not found");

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
): Promise<void> {
  const members = await projectMembersCollection();
  const updated = await members.findOneAndUpdate(
    { _id: memberId, projectId: project._id },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw notFound(ERROR_CODES.NOT_FOUND, "Member not found");

  // A suspended member must stop being a named reviewer immediately, or a
  // version could sit waiting on someone who cannot open it.
  if (status === "suspended") await detachFromReviewerLists(project._id, updated.userId, []);

  logger.info({
    action: "project.member.status",
    resourceId: idToString(memberId),
    userId: actorId,
    resultCode: status,
  });
}

export async function removeProjectMember(
  project: ProjectDocument,
  memberId: ObjectId,
  actorId: string,
): Promise<void> {
  const members = await projectMembersCollection();
  const member = await members.findOne({ _id: memberId, projectId: project._id });
  if (!member) throw notFound(ERROR_CODES.NOT_FOUND, "Member not found");

  await members.deleteOne({ _id: memberId });
  await detachFromReviewerLists(project._id, member.userId, []);

  logger.info({
    action: "project.member.remove",
    resourceId: idToString(memberId),
    userId: actorId,
  });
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

/* --- Workspace-level guards ---------------------------------------------- */

/**
 * Changes a workspace role, refusing anything that would leave the workspace
 * without an owner.
 */
export async function changeWorkspaceRole(
  workspaceId: ObjectId,
  targetUserId: string,
  nextRole: WorkspaceRole,
  actor: { userId: string; role: WorkspaceRole },
): Promise<void> {
  if (!isWorkspaceAdminRole(actor.role)) {
    throw forbidden("Only a workspace owner or admin can change roles");
  }
  // Handing over ownership is the owner's decision alone.
  if (nextRole === "workspace_owner" && actor.role !== "workspace_owner") {
    throw forbidden("Only the workspace owner can appoint another owner");
  }

  const members = await workspaceMembersCollection();
  const current = await members.findOne({ workspaceId, userId: targetUserId });
  if (!current) throw notFound(ERROR_CODES.NOT_FOUND, "Member not found");

  if (current.role === "workspace_owner" && nextRole !== "workspace_owner") {
    const owners = await members.countDocuments({
      workspaceId,
      role: { $in: ["workspace_owner", "owner"] },
    });
    if (owners <= 1) {
      throw conflict(
        ERROR_CODES.CONFLICT,
        "This is the last owner. Appoint another owner before changing this role.",
      );
    }
  }

  await members.updateOne(
    { workspaceId, userId: targetUserId },
    { $set: { role: nextRole, updatedAt: new Date() } },
  );

  logger.info({
    action: "workspace.member.role",
    resourceId: idToString(workspaceId),
    userId: actor.userId,
    resultCode: nextRole,
  });
}

/* --- Invitations ---------------------------------------------------------- */

export interface CreateInvitationResult {
  invitation: ProjectInvitationDocument;
  /** Returned once, so it can be put in a link. Never stored or logged. */
  token: string;
}

export async function createInvitation(input: {
  project: ProjectDocument;
  email: string;
  roles: ProjectRole[];
  invitedBy: string;
}): Promise<CreateInvitationResult> {
  const roles = assertValidRoles(input.roles);
  const emailNormalized = normalizeEmail(input.email);
  if (!emailNormalized.includes("@")) throw validationFailed("Enter a valid email address");

  const invitations = await projectInvitationsCollection();
  const token = generateInvitationToken();
  const now = new Date();

  const document: ProjectInvitationDocument = {
    _id: new ObjectId(),
    workspaceId: input.project.workspaceId,
    projectId: input.project._id,
    emailNormalized,
    roles,
    tokenHash: hashInvitationToken(token),
    invitedBy: input.invitedBy,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000),
    acceptedAt: null,
    revokedAt: null,
    createdAt: now,
  };

  await invitations.insertOne(document);

  // Logs the invitation id, never the token or the full address.
  logger.info({
    action: "project.invitation.create",
    resourceId: idToString(document._id),
    userId: input.invitedBy,
    roles: roles.join(","),
  });

  return { invitation: document, token };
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
    email: invitation.emailNormalized,
    roles: invitation.roles,
    status: invitation.revokedAt
      ? "revoked"
      : invitation.acceptedAt
        ? "accepted"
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
): Promise<void> {
  const invitations = await projectInvitationsCollection();
  const result = await invitations.updateOne(
    { _id: invitationId, projectId, acceptedAt: null, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  if (result.matchedCount === 0) throw notFound(ERROR_CODES.NOT_FOUND, "Invitation not found");

  logger.info({
    action: "project.invitation.revoke",
    resourceId: idToString(invitationId),
    userId: actorId,
  });
}

export interface AcceptInvitationInput {
  token: string;
  userId: string;
  userEmail: string;
}

/**
 * Redeems an invitation.
 *
 * The signed-in account must match the invited address, so forwarding the link
 * does not transfer the invitation. Accepting also creates the workspace
 * membership, because project access implies belonging to the workspace — but
 * only as a plain member, never as an admin.
 */
export async function acceptInvitation(
  input: AcceptInvitationInput,
): Promise<{ projectId: ObjectId; workspaceId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ tokenHash: hashInvitationToken(input.token) });

  if (!invitation || !invitationTokenMatches(input.token, invitation.tokenHash)) {
    throw notFound(ERROR_CODES.NOT_FOUND, "This invitation is not valid");
  }
  if (invitation.revokedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation was revoked", 410);
  }
  if (invitation.acceptedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation has already been used", 410);
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation has expired", 410);
  }
  if (normalizeEmail(input.userEmail) !== invitation.emailNormalized) {
    throw forbidden("This invitation was sent to a different email address");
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
): Promise<{ projectId: ObjectId; workspaceId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const workspaceMembers = await workspaceMembersCollection();
  const now = new Date();

  await workspaceMembers.updateOne(
    { workspaceId: invitation.workspaceId, userId },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        workspaceId: invitation.workspaceId,
        userId,
        // Plain membership only: an invitation never grants administration.
        role: "workspace_member" as const,
        createdAt: now,
      },
      $set: { updatedAt: now },
    },
    { upsert: true },
  );

  const members = await projectMembersCollection();
  await members.updateOne(
    { projectId: invitation.projectId, userId },
    {
      $set: { roles: invitation.roles, status: "active" as const, updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        workspaceId: invitation.workspaceId,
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

  return { projectId: invitation.projectId, workspaceId: invitation.workspaceId };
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
  "invalid" | "revoked" | "accepted" | "expired" | "signed_out" | "wrong_account" | "ready";

export interface InvitationPreview {
  state: InvitationState;
  /** Present for every state except `invalid`. */
  detail: {
    email: string;
    roles: ProjectRole[];
    expiresAt: string;
    projectId: string;
    projectName: string;
    workspaceSlug: string;
    workspaceName: string;
    invitedByName: string | null;
  } | null;
}

export async function previewInvitation(
  token: string,
  viewer: { id: string; email: string } | null,
): Promise<InvitationPreview> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ tokenHash: hashInvitationToken(token) });

  if (!invitation || !invitationTokenMatches(token, invitation.tokenHash)) {
    return { state: "invalid", detail: null };
  }

  const [projects, workspaces] = await Promise.all([projectsCollection(), workspacesCollection()]);
  const project = await projects.findOne({ _id: invitation.projectId });
  const workspace = await workspaces.findOne({ _id: invitation.workspaceId });

  // The project or workspace being gone makes the invitation meaningless, and
  // is indistinguishable from a bad token as far as the reader is concerned.
  if (!project || !workspace) return { state: "invalid", detail: null };

  const names = await resolveUserNames([invitation.invitedBy]);
  const detail = {
    email: invitation.emailNormalized,
    roles: invitation.roles,
    expiresAt: invitation.expiresAt.toISOString(),
    projectId: idToString(project._id),
    projectName: project.name,
    workspaceSlug: workspace.slug,
    workspaceName: workspace.name,
    invitedByName: names.get(invitation.invitedBy) ?? null,
  };

  // Order matters: a revoked or spent invitation is not worth signing in for.
  if (invitation.revokedAt) return { state: "revoked", detail };
  if (invitation.acceptedAt) return { state: "accepted", detail };
  if (invitation.expiresAt.getTime() <= Date.now()) return { state: "expired", detail };
  if (!viewer) return { state: "signed_out", detail };
  if (normalizeEmail(viewer.email) !== invitation.emailNormalized) {
    return { state: "wrong_account", detail };
  }

  return { state: "ready", detail };
}

export interface PendingInvitationDto {
  id: string;
  projectId: string;
  projectName: string;
  workspaceName: string;
  roles: ProjectRole[];
  invitedByName: string | null;
  expiresAt: string;
}

/**
 * Invitations waiting for this address, newest first.
 *
 * Keyed on the email rather than on an account id, because the invitation is
 * addressed to an address: someone invited before they signed up must still
 * find it waiting once they do.
 */
export async function listPendingInvitationsForEmail(
  email: string,
): Promise<PendingInvitationDto[]> {
  const invitations = await projectInvitationsCollection();
  const rows = await invitations
    .find({
      emailNormalized: normalizeEmail(email),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();

  if (rows.length === 0) return [];

  const [projects, workspaces] = await Promise.all([projectsCollection(), workspacesCollection()]);
  const [projectDocs, workspaceDocs, names] = await Promise.all([
    projects.find({ _id: { $in: rows.map((row) => row.projectId) } }).toArray(),
    workspaces.find({ _id: { $in: rows.map((row) => row.workspaceId) } }).toArray(),
    resolveUserNames(rows.map((row) => row.invitedBy)),
  ]);

  const projectById = new Map(projectDocs.map((doc) => [idToString(doc._id), doc]));
  const workspaceById = new Map(workspaceDocs.map((doc) => [idToString(doc._id), doc]));

  return rows.flatMap((row) => {
    const project = projectById.get(idToString(row.projectId));
    const workspace = workspaceById.get(idToString(row.workspaceId));
    // A deleted project makes the invitation meaningless rather than broken.
    if (!project || !workspace) return [];

    return [
      {
        id: idToString(row._id),
        projectId: idToString(project._id),
        projectName: project.name,
        workspaceName: workspace.name,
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
 * {@link acceptInvitation} still applies, above all that the signed-in address
 * matches the invited one: an id is not a secret, and being able to name one
 * must not be enough to join.
 */
export async function acceptInvitationById(input: {
  invitationId: ObjectId;
  userId: string;
  userEmail: string;
}): Promise<{ projectId: ObjectId; workspaceId: ObjectId }> {
  const invitations = await projectInvitationsCollection();
  const invitation = await invitations.findOne({ _id: input.invitationId });

  if (!invitation) throw notFound(ERROR_CODES.NOT_FOUND, "This invitation is not valid");
  if (normalizeEmail(input.userEmail) !== invitation.emailNormalized) {
    // Deliberately the same answer as a missing one: naming somebody else's
    // invitation id should not confirm that it exists.
    throw notFound(ERROR_CODES.NOT_FOUND, "This invitation is not valid");
  }
  if (invitation.revokedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation was revoked", 410);
  }
  if (invitation.acceptedAt) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation has already been used", 410);
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(ERROR_CODES.CONFLICT, "This invitation has expired", 410);
  }

  return redeem(invitation, input.userId);
}
