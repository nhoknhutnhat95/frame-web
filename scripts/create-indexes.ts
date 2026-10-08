import { config } from "dotenv";
import { createIndexes } from "@/server/db/indexes";
import { closeMongoClient } from "@/server/db/mongodb";
import type { LoginNamesReport } from "@/server/migrations/login-names";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Says which accounts were just given a login name, and what it is.
 *
 * Printed because nothing else will tell them: the address each of them typed
 * until now still signs them in, but the screens call them by the new name,
 * and it is the name somebody has to type to invite them.
 */
function reportLoginNames(report: LoginNamesReport) {
  const { named, invitations } = report;

  if (named.length > 0) {
    const width = Math.max(...named.map((account) => account.username.length));
    console.log(`Gave a login name to ${named.length} account(s) made before there were any:`);
    for (const account of named) {
      const was = account.address ? `was ${account.address}` : "had no address";
      console.log(`  ${account.username.padEnd(width)}  ${was}  (${account.name || "unnamed"})`);
    }
    console.log("  The old address still signs each of them in.");
  }

  if (invitations.matched + invitations.revoked + invitations.kept > 0) {
    console.log(
      `Invitations: ${invitations.matched} made out to their account's new name, ` +
        `${invitations.revoked} revoked because the address had no account ` +
        `(invite those people again, by login name), ${invitations.kept} already closed.`,
    );
  }
}

async function main() {
  const created = await createIndexes(undefined, { onLoginNames: reportLoginNames });
  console.log(`Created or verified ${created.length} indexes:`);
  for (const name of created) console.log(`  - ${name}`);
  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Failed to create indexes:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
