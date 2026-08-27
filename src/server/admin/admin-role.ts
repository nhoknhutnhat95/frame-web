import "server-only";
import { ObjectId } from "mongodb";
import { forbidden } from "@/lib/errors";
import { requireSession, type SessionUser } from "@/server/auth/session";
import { authUsersCollection } from "@/server/db/collections";

/**
 * Who administers the installation.
 *
 * Kept apart from the rest of administration because every permission check
 * asks this, and the things an administrator *does* — creating accounts,
 * setting passwords — need Better Auth's whole machinery loaded to do them.
 */

/**
 * Matches an account by whichever id it carries.
 *
 * Better Auth writes `id` on accounts it creates and Mongo writes `_id`; which
 * one a session carries depends on how the account was made. Guessing wrong
 * here refuses a real administrator, so both are tried.
 */
export function userFilter(userId: string) {
  return {
    $or: [{ id: userId }, ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : [])],
  };
}

export async function isAdmin(userId: string): Promise<boolean> {
  const users = await authUsersCollection();
  const record = await users.findOne(userFilter(userId), { projection: { isAdmin: 1 } });
  return record?.isAdmin === true;
}

/** The signed-in user, refused unless they administer the installation. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireSession();
  if (!(await isAdmin(user.id))) throw forbidden("Chỉ quản trị viên mới làm được việc đó");
  return user;
}
