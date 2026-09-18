import { config } from "dotenv";
import { closeMongoClient, getDb } from "@/server/db/mongodb";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Removes sign-in rows belonging to accounts that no longer exist.
 *
 * Better Auth splits a person across three collections: `user` is who they are,
 * `account` is each way they can sign in, and `session` is each time they did.
 * Deleting from `user` leaves the other two behind — nothing joins them back,
 * so they are unreachable rather than dangerous, but they accumulate.
 *
 * Sessions are pruned alongside, because a session pointing at a deleted user
 * is the same leftover for the same reason. Both are counted separately so the
 * output says what actually went.
 *
 * Pass `--apply` to delete. Without it this only reports: a script that removes
 * rows should have to be asked twice.
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const db = await getDb();

  const users = await db
    .collection("user")
    .find({}, { projection: { _id: 1 } })
    .toArray();
  const ids = users.map((user) => user._id);

  const accounts = await db.collection("account").countDocuments({ userId: { $nin: ids } });
  const sessions = await db.collection("session").countDocuments({ userId: { $nin: ids } });

  console.log(`Accounts with no user: ${accounts}`);
  console.log(`Sessions with no user: ${sessions}`);

  if (!apply) {
    console.log("\nNothing removed. Run again with --apply to delete them.");
    return;
  }

  const removedAccounts = await db.collection("account").deleteMany({ userId: { $nin: ids } });
  const removedSessions = await db.collection("session").deleteMany({ userId: { $nin: ids } });

  console.log(
    `\nRemoved ${removedAccounts.deletedCount} accounts and ${removedSessions.deletedCount} sessions.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
