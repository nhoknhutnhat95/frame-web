import "server-only";
import { ObjectId } from "mongodb";
import { getAuth } from "@/server/auth/auth";
import { authUsersCollection, projectMembersCollection } from "@/server/db/collections";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { userFilter } from "@/server/admin/admin-role";
import {
  reactivateAccountMemberships,
  suspendAccountMemberships,
} from "@/server/projects/project-member-service";
import { resolveUserNames } from "@/server/db/users";
import { logger } from "@/lib/logger";
import { recordActivity } from "@/server/activity/activity-service";
import { placeholderAddress } from "@/server/auth/placeholder-address";
import { LOGIN_NAME_SHAPE, isLoginName, normalizeLoginName } from "@/schemas/auth";

/**
 * Administration of the installation, as opposed to of a project.
 *
 * Creating an account and reading the audit log do not happen inside a project,
 * so no project role can grant them. This is the only role that is not a
 * project role: one flag on the account, with nothing above it.
 */

export interface AdminUser {
  id: string;
  name: string;
  /** What they sign in with. */
  username: string;
  isAdmin: boolean;
  /** A client's account: what it starts is open to everybody else (D160). */
  isClient: boolean;
  createdAt: string | null;
  /** Which projects they are in, and as what. */
  memberships: Array<{ projectId: string; roles: string[]; status: string }>;
}

function idOf(record: { id?: string; _id: ObjectId | string }): string {
  return record.id ?? String(record._id);
}

export async function listUsers(): Promise<AdminUser[]> {
  const users = await authUsersCollection();
  const members = await projectMembersCollection();

  // A deleted account is hidden, not gone (D157): null matches the field
  // missing too, which is every account made before deleting was possible.
  const records = await users.find({ deletedAt: null }).sort({ createdAt: 1 }).limit(500).toArray();
  const ids = records.map(idOf);

  const memberships = await members.find({ userId: { $in: ids } }).toArray();
  const byUser = new Map<string, AdminUser["memberships"]>();
  for (const membership of memberships) {
    const list = byUser.get(membership.userId) ?? [];
    list.push({
      projectId: String(membership.projectId),
      roles: membership.roles,
      status: membership.status,
    });
    byUser.set(membership.userId, list);
  }

  return records.map((record) => ({
    id: idOf(record),
    name: record.name ?? "Unnamed",
    username: record.username ?? "",
    isAdmin: record.isAdmin === true,
    isClient: record.isClient === true,
    createdAt: record.createdAt?.toISOString() ?? null,
    memberships: byUser.get(idOf(record)) ?? [],
  }));
}

/** An account an administrator deleted, as the list to restore it from shows it. */
export interface DeletedAdminUser {
  id: string;
  name: string;
  username: string;
  isAdmin: boolean;
  deletedAt: string;
  /** Who deleted it, by name; null if that account is unknown. */
  deletedByName: string | null;
}

/** The deleted accounts, most recently deleted first (D158). */
export async function listDeletedUsers(): Promise<DeletedAdminUser[]> {
  const users = await authUsersCollection();
  const records = await users
    .find({ deletedAt: { $ne: null } })
    .sort({ deletedAt: -1 })
    .limit(500)
    .toArray();
  const deleters = await resolveUserNames(
    records.map((record) => record.deletedBy ?? "").filter(Boolean),
  );

  return records.map((record) => ({
    id: idOf(record),
    name: record.name ?? "Unnamed",
    username: record.username ?? "",
    isAdmin: record.isAdmin === true,
    deletedAt: record.deletedAt!.toISOString(),
    deletedByName: record.deletedBy ? (deleters.get(record.deletedBy) ?? null) : null,
  }));
}

export interface CreateUserInput {
  name: string;
  username: string;
  password: string;
  isAdmin: boolean;
  /** Made as a client's account (D160). */
  isClient?: boolean;
  createdBy: string;
}

/**
 * Creates an account that can sign in.
 *
 * Through Better Auth's own adapter and hasher, so the password verifies the
 * way any other one does. Sign-up is bypassed rather than called: this is an
 * administrator creating somebody else's account, and the flow that exists is
 * for a person creating their own.
 */
export async function createUser(input: CreateUserInput): Promise<AdminUser> {
  const username = normalizeLoginName(input.username);
  const name = input.name.trim();

  // The rule sign-in holds a name to, or the account could be made and never
  // signed in to.
  if (!isLoginName(username)) throw validationFailed(LOGIN_NAME_SHAPE);
  if (name.length === 0) throw validationFailed("Cần có tên");
  if (input.password.length === 0) throw validationFailed("Cần có mật khẩu");

  const users = await authUsersCollection();
  if (await users.findOne({ username }, { projection: { _id: 1 } })) {
    throw conflict(ERROR_CODES.CONFLICT, "Đã có người dùng tên đăng nhập đó");
  }

  const context = await (await getAuth()).$context;
  const created = await context.internalAdapter.createUser({
    name,
    username,
    displayUsername: username,
    email: placeholderAddress(),
    emailVerified: true,
  });
  const userId = String(created.id);

  await context.internalAdapter.createAccount({
    userId,
    providerId: "credential",
    accountId: userId,
    password: await context.password.hash(input.password),
  });

  if (input.isAdmin) await setAdmin(userId, true, input.createdBy);
  // Said once, in the line below, rather than as a second line of its own.
  if (input.isClient) {
    await users.updateOne(userFilter(userId), { $set: { isClient: true } });
  }

  logger.info({ action: "admin.user.create", resourceId: userId, userId: input.createdBy });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: input.createdBy },
    action: "user.created",
    entityType: "member",
    entityId: userId,
    summary: `Tạo tài khoản ${input.isClient ? "khách hàng " : ""}${username}${
      input.isAdmin ? " với quyền quản trị" : ""
    }`,
  });

  return {
    id: userId,
    name,
    username,
    isAdmin: input.isAdmin,
    isClient: input.isClient === true,
    createdAt: new Date().toISOString(),
    memberships: [],
  };
}

/**
 * Makes somebody an administrator, or stops them being one.
 *
 * The last one cannot be removed. There is nobody above an administrator to
 * put it back, so an installation with none is one where no account can ever
 * be created again.
 */
export async function setAdmin(userId: string, next: boolean, actorId: string): Promise<void> {
  const users = await authUsersCollection();
  const filter = userFilter(userId);
  const record = await users.findOne(filter);
  if (!record) throw notFound(ERROR_CODES.NOT_FOUND, "Không có người dùng đó");

  if (!next) {
    // A deleted administrator administers nothing, so is not one who remains.
    const remaining = await users.countDocuments({
      isAdmin: true,
      deletedAt: null,
      _id: { $ne: record._id },
    });
    if (remaining === 0) {
      throw conflict(
        ERROR_CODES.CONFLICT,
        "Đây là quản trị viên cuối cùng. Hãy cho người khác quyền quản trị trước.",
      );
    }
  }

  await users.updateOne(filter, { $set: { isAdmin: next, updatedAt: new Date() } });
  logger.info({
    action: "admin.user.role",
    resourceId: userId,
    userId: actorId,
    resultCode: next ? "granted" : "revoked",
  });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: actorId },
    action: "user.role_changed",
    entityType: "member",
    entityId: userId,
    summary: next
      ? `Cho ${record.username ?? userId} quyền quản trị`
      : `Gỡ quyền quản trị của ${record.username ?? userId}`,
  });
}

/**
 * Marks an account as a client's, or stops it being one (D160).
 *
 * What it changes is whose projects these are: everything the account has
 * started, before the mark as well as after, opens to every account that is
 * not a client's — and closes again when the mark comes off. A deleted account
 * can be marked too, since what it started is still there.
 *
 * Nothing is written, nor logged, when the account already is what was asked:
 * a second click is not a second thing to answer for.
 */
export async function setClient(userId: string, next: boolean, actorId: string): Promise<void> {
  const users = await authUsersCollection();
  const filter = userFilter(userId);
  const record = await users.findOne(filter);
  if (!record) throw notFound(ERROR_CODES.NOT_FOUND, "Không có người dùng đó");
  if ((record.isClient === true) === next) return;

  await users.updateOne(filter, { $set: { isClient: next, updatedAt: new Date() } });
  logger.info({
    action: "admin.user.client",
    resourceId: userId,
    userId: actorId,
    resultCode: next ? "marked" : "unmarked",
  });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: actorId },
    action: "user.client_changed",
    entityType: "member",
    entityId: userId,
    summary: next
      ? `Đánh dấu ${record.username ?? userId} là khách hàng`
      : `Bỏ đánh dấu khách hàng của ${record.username ?? userId}`,
  });
}

/**
 * Deletes an account by hiding it (D157).
 *
 * Nothing is erased. The account is marked, signed out everywhere — browser
 * and app — and refused a session from then on; it drops out of the list
 * here, of every project's members and of the invitation picker. Its
 * memberships are suspended rather than removed, which also takes it off every
 * card's reviewer list, so nothing waits on somebody who is gone and its roles
 * are still there if the account is ever given back. What it did keeps its
 * name: its comments, its uploads and the log.
 *
 * An administrator cannot delete their own account, which would end the
 * session doing it, nor the last administrator, for the reason `setAdmin`
 * gives.
 */
export async function deleteUser(userId: string, actorId: string): Promise<void> {
  if (userId === actorId) {
    throw conflict(ERROR_CODES.CONFLICT, "Không tự xoá được tài khoản của chính mình");
  }

  const users = await authUsersCollection();
  const filter = userFilter(userId);
  const record = await users.findOne(filter);
  if (!record || record.deletedAt) throw notFound(ERROR_CODES.NOT_FOUND, "Không có người dùng đó");
  const accountId = idOf(record);

  if (record.isAdmin) {
    const remaining = await users.countDocuments({
      isAdmin: true,
      deletedAt: null,
      _id: { $ne: record._id },
    });
    if (remaining === 0) {
      throw conflict(
        ERROR_CODES.CONFLICT,
        "Đây là quản trị viên cuối cùng. Hãy cho người khác quyền quản trị trước.",
      );
    }
  }

  const now = new Date();
  await users.updateOne(filter, { $set: { deletedAt: now, deletedBy: actorId, updatedAt: now } });
  await suspendAccountMemberships(accountId, record.username ?? null);

  const context = await (await getAuth()).$context;
  await context.internalAdapter.deleteUserSessions(accountId);

  logger.info({ action: "admin.user.delete", resourceId: accountId, userId: actorId });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: actorId },
    action: "user.deleted",
    entityType: "member",
    entityId: accountId,
    summary: `Xoá tài khoản ${record.username ?? accountId}`,
  });
}

/**
 * Gives a deleted account back (D158).
 *
 * The mark comes off, so it signs in again — with its old password — and is
 * listed again; the memberships its deletion suspended are active again, with
 * the roles they had, and an administrator is one again. What deleting it
 * revoked outright stays revoked: its invitations, which can be sent again,
 * and its place on cards as a reviewer, which nobody kept a record of.
 */
export async function restoreUser(userId: string, actorId: string): Promise<void> {
  const users = await authUsersCollection();
  const filter = userFilter(userId);
  const record = await users.findOne(filter);
  if (!record?.deletedAt) throw notFound(ERROR_CODES.NOT_FOUND, "Không có tài khoản đã xoá đó");
  const accountId = idOf(record);

  await users.updateOne(filter, {
    $unset: { deletedAt: "", deletedBy: "" },
    $set: { updatedAt: new Date() },
  });
  await reactivateAccountMemberships(accountId);

  logger.info({ action: "admin.user.restore", resourceId: accountId, userId: actorId });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: actorId },
    action: "user.restored",
    entityType: "member",
    entityId: accountId,
    summary: `Khôi phục tài khoản ${record.username ?? accountId}`,
  });
}

/** Sets somebody's password, hashed the way sign-in expects to read it. */
export async function setPassword(
  userId: string,
  password: string,
  actorId: string,
): Promise<void> {
  if (password.length === 0) throw validationFailed("Cần có mật khẩu");

  const context = await (await getAuth()).$context;
  // Read before the change so the log can name the account rather than an id
  // the reader would have to go and look up.
  const users = await authUsersCollection();
  const record = await users.findOne(userFilter(userId), { projection: { username: 1 } });

  const hash = await context.password.hash(password);
  await context.internalAdapter.updatePassword(userId, hash);

  logger.info({ action: "admin.user.password", resourceId: userId, userId: actorId });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: actorId },
    action: "user.password_reset",
    entityType: "member",
    entityId: userId,
    // The password itself is never written anywhere but the hash.
    summary: `Đặt mật khẩu mới cho ${record?.username ?? userId}`,
  });
}
