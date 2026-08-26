import { config } from "dotenv";
import { dropWorkspaces } from "@/server/migrations/drop-workspaces";
import { closeMongoClient } from "@/server/db/mongodb";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Takes a database that still has workspaces down to projects only.
 *
 * Safe to run twice: every step skips what is already done. Run it once per
 * environment, after deploying the code that no longer reads `workspaceId`.
 */
async function main() {
  const report = await dropWorkspaces();

  console.log(`Admins written down as project members: ${report.adminsMaterialised}`);
  console.log(`Files moved out of the workspace directory: ${report.filesMoved}`);
  for (const [collection, count] of Object.entries(report.fieldsUnset)) {
    console.log(`  ${collection}: workspaceId removed from ${count}`);
  }
  console.log(`Collections dropped: ${report.collectionsDropped.join(", ") || "none"}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
