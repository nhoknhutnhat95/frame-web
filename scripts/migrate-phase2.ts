import { config } from "dotenv";
import { closeMongoClient } from "@/server/db/mongodb";
import { reconcilePhase2, runPhase2Migration } from "@/server/migrations/phase2-migration";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * MVP to Phase 2 migration CLI.
 *
 *   pnpm migrate:phase2            dry run, prints what would change
 *   pnpm migrate:phase2 --apply    performs the migration
 *   pnpm migrate:phase2 --verify   consistency check only
 *
 * Back up the database first: `mongodump --db frame_review`. Media files are
 * never touched, so only the database needs a rollback plan.
 */

const APPLY = process.argv.includes("--apply");
const VERIFY_ONLY = process.argv.includes("--verify");

async function verify(): Promise<number> {
  const report = await reconcilePhase2();

  console.log("");
  console.log("Consistency check");
  console.log(`  Assets with no parent video:     ${report.assetsWithoutVideo.length}`);
  console.log(`  Active videos with no version:   ${report.videosWithoutCurrentAsset.length}`);
  console.log(`  Duplicate version numbers:       ${report.duplicateVersionNumbers.length}`);
  console.log(`  Comments with no audience:       ${report.commentsWithoutAudience}`);

  for (const id of report.assetsWithoutVideo.slice(0, 10)) console.log(`    orphan asset ${id}`);
  for (const entry of report.duplicateVersionNumbers.slice(0, 10)) {
    console.log(`    video ${entry.videoId} has v${entry.versionNumber} ${entry.count} times`);
  }

  const problems =
    report.assetsWithoutVideo.length +
    report.duplicateVersionNumbers.length +
    report.commentsWithoutAudience;

  console.log(problems === 0 ? "\n  Everything is consistent." : "\n  Issues found, see above.");
  return problems;
}

async function main() {
  if (VERIFY_ONLY) {
    const problems = await verify();
    await closeMongoClient();
    process.exit(problems === 0 ? 0 : 1);
  }

  const report = await runPhase2Migration({
    dryRun: !APPLY,
    onProgress: (message) => console.log(`  ${message}`),
  });

  console.log("");
  console.log(APPLY ? "Migration applied" : "Dry run — nothing was written");
  console.log("");
  console.log(`  Workspace members scanned:  ${report.workspaceMembers.scanned}`);
  console.log(`  Workspace roles remapped:   ${report.workspaceMembers.remapped}`);
  for (const [role, count] of Object.entries(report.workspaceMembers.byRole)) {
    console.log(`    ${role.padEnd(12)} ${count}`);
  }
  console.log(`  Project memberships created: ${report.projectMembers.created}`);
  console.log(`  Project memberships skipped: ${report.projectMembers.skipped}`);
  console.log(`  Projects backfilled:         ${report.projects.backfilled}`);
  console.log(`  Videos created:              ${report.videos.created}`);
  console.log(`  Assets already linked:       ${report.videos.alreadyLinked}`);
  console.log(`  Comments backfilled:         ${report.comments.backfilled}`);
  if (report.comments.withoutVisibility > 0) {
    console.log(
      `    of which had no visibility flag and became internal: ${report.comments.withoutVisibility}`,
    );
  }

  if (report.warnings.length > 0) {
    console.log("");
    console.log("  Warnings:");
    for (const warning of report.warnings) console.log(`    - ${warning}`);
  }

  console.log("");
  console.log("  Review the mapped roles: no user is made a client reviewer automatically,");
  console.log("  because nothing in the MVP data distinguishes a client from a colleague.");

  if (APPLY) await verify();
  else console.log("\n  Re-run with --apply to perform the migration.");

  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Migration failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
