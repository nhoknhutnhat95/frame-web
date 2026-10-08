import { config } from "dotenv";
import { getAuth } from "@/server/auth/auth";
import { authUsersCollection } from "@/server/db/collections";
import { closeMongoClient } from "@/server/db/mongodb";
import { env } from "@/lib/env";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Gives every existing account the same password, and makes sure somebody can
 * administer the installation.
 *
 * The password is hashed by Better Auth's own hasher and written straight to
 * the account, bypassing sign-up — which enforces a minimum length this
 * deliberately short one would not pass.
 *
 * It refuses to run in production. Handing every account in a live system the
 * same three characters is not a migration, it is an incident.
 */
const PASSWORD = process.env.DEFAULT_PASSWORD ?? "111";

async function main() {
  if (env().NODE_ENV === "production") {
    throw new Error("Refusing to set a shared password on every account in production");
  }

  const auth = await getAuth();
  const context = await auth.$context;
  const users = await authUsersCollection();

  const records = await users.find({}).sort({ createdAt: 1 }).toArray();
  if (records.length === 0) {
    console.log("No accounts to change.");
    return;
  }

  const hash = await context.password.hash(PASSWORD);
  let changed = 0;

  for (const record of records) {
    const id = record.id ?? String(record._id);
    try {
      await context.internalAdapter.updatePassword(id, hash);
      changed += 1;
    } catch (error) {
      console.error(`  could not set the password for ${record.username ?? id}:`, error);
    }
  }
  console.log(`Password set to "${PASSWORD}" on ${changed} of ${records.length} accounts.`);

  // Somebody has to be able to create the next account. Without this the first
  // run leaves an installation nobody can administer, and no way to fix it from
  // inside the app.
  const admins = await users.countDocuments({ isAdmin: true });
  if (admins === 0) {
    const first = records[0];
    await users.updateOne({ _id: first._id }, { $set: { isAdmin: true, updatedAt: new Date() } });
    console.log(`No administrator existed, so ${first.username ?? first._id} is now one.`);
  } else {
    console.log(`Administrators: ${admins}. Left alone.`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
