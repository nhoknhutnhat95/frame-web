import "server-only";
import { ObjectId } from "mongodb";
import { authUsersCollection } from "@/server/db/collections";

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
      { projection: { id: 1, name: 1, email: 1 } },
    )
    .toArray();

  const names = new Map<string, string>();
  for (const user of documents) {
    const key = user.id ?? String(user._id);
    names.set(key, user.name || user.email || "Unknown user");
  }
  return names;
}
