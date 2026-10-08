import "server-only";
import { ObjectId } from "mongodb";
import { getAuth } from "@/server/auth/auth";
import { authUsersCollection, projectMembersCollection } from "@/server/db/collections";
import { conflict, ERROR_CODES, notFound, validationFailed } from "@/lib/errors";
import { userFilter } from "@/server/admin/admin-role";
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

  const records = await users.find({}).sort({ createdAt: 1 }).limit(500).toArray();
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
    createdAt: record.createdAt?.toISOString() ?? null,
    memberships: byUser.get(idOf(record)) ?? [],
  }));
}

export interface CreateUserInput {
  name: string;
  username: string;
  password: string;
  isAdmin: boolean;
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

  logger.info({ action: "admin.user.create", resourceId: userId, userId: input.createdBy });
  await recordActivity({
    projectId: null,
    actor: { type: "user", userId: input.createdBy },
    action: "user.created",
    entityType: "member",
    entityId: userId,
    summary: `Tạo tài khoản ${username}${input.isAdmin ? " với quyền quản trị" : ""}`,
  });

  return {
    id: userId,
    name,
    username,
    isAdmin: input.isAdmin,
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
    const remaining = await users.countDocuments({ isAdmin: true, _id: { $ne: record._id } });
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
