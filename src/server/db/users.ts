import "server-only";
import { ObjectId } from "mongodb";
import { authUsersCollection } from "@/server/db/collections";
import { normalizeLoginName } from "@/schemas/auth";

/**
 * Display-name lookup for Better Auth users.
 *
 * Better Auth stores `_id` as an ObjectId while our documents reference users
 * by their hex string, so a lookup has to match on both shapes.
 */
export async function resolveUserNames(userIds: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return new Map();

  const objectIds = unique
    .filter((id) => ObjectId.isValid(id))
    .map((id) => ObjectId.createFromHexString(id));

  const users = await authUsersCollection();
  const documents = await users
    .find(
      { $or: [{ id: { $in: unique } }, { _id: { $in: objectIds } }] },
      { projection: { id: 1, name: 1, username: 1 } },
    )
    .toArray();

  const names = new Map<string, string>();
  for (const user of documents) {
    const key = user.id ?? String(user._id);
    names.set(key, user.name || user.username || "Unknown user");
  }
  return names;
}

/**
 * One person, by the name a reader would recognise.
 *
 * The activity log is read by people, and half its lines used to be about
 * "a member" — which is the one thing a reader of "Changed a member's roles"
 * needs and cannot get anywhere else, because the log stores no more than the
 * sentence it was given.
 */
export async function displayNameFor(userId: string): Promise<string> {
  const names = await resolveUserNames([userId]);
  return names.get(userId) ?? "Unknown user";
}

/**
 * Matches an account by whichever id it carries.
 *
 * Better Auth writes `id` on accounts it creates and Mongo writes `_id`; which
 * one a session carries depends on how the account was made.
 */
export function accountFilter(userId: string) {
  return {
    $or: [{ id: userId }, ...(ObjectId.isValid(userId) ? [{ _id: new ObjectId(userId) }] : [])],
  };
}

/**
 * Whether an administrator deleted this account (D157).
 *
 * Asked by every session, so that a deleted account is signed out at once
 * rather than when its session's cached copy next goes back to the database.
 */
export async function isAccountDeleted(userId: string): Promise<boolean> {
  const users = await authUsersCollection();
  const record = await users.findOne(accountFilter(userId), { projection: { deletedAt: 1 } });
  return record?.deletedAt != null;
}

/** Whether an administrator marked this account as a client's (D160). */
export async function isClientAccount(userId: string): Promise<boolean> {
  const users = await authUsersCollection();
  const record = await users.findOne(accountFilter(userId), { projection: { isClient: 1 } });
  return record?.isClient === true;
}

/**
 * Every client account, by each id a project may have recorded as its creator.
 *
 * Both of an account's ids, because a project stores whichever one the session
 * that made it carried (see `accountFilter`).
 */
export async function clientAccountIds(): Promise<string[]> {
  const users = await authUsersCollection();
  const records = await users.find({ isClient: true }, { projection: { id: 1, _id: 1 } }).toArray();
  return [
    ...new Set(records.flatMap((record) => [record.id, String(record._id)].filter(Boolean))),
  ] as string[];
}

/**
 * The account id behind a login name, if one exists.
 *
 * Invitations are made out to a login name, which may belong to nobody yet.
 * That is the whole reason a notification cannot be the only way in: there is
 * no account to notify until they sign up.
 */
export async function findUserIdByUsername(username: string): Promise<string | null> {
  const normalized = normalizeLoginName(username);
  if (!normalized) return null;

  const users = await authUsersCollection();
  const user = await users.findOne({ username: normalized }, { projection: { id: 1, _id: 1 } });
  if (!user) return null;

  return user.id ?? String(user._id);
}
