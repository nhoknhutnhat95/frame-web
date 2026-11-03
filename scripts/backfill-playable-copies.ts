import { config } from "dotenv";
import { env } from "@/lib/env";
import { getDb, closeMongoClient } from "@/server/db/mongodb";
import { queuePlayableCopies } from "@/server/migrations/queue-playable-copies";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Queues an H.264 copy for the versions uploaded before D138 that are still
 * streamed from an AV1, VP9 or VP8 original, or from a WebM.
 *
 * The work is in `queue-playable-copies`, which has its own test; this is the
 * environment, the flag, and the summary.
 *
 *   pnpm backfill:playable-copies            # every version that needs one
 *   pnpm backfill:playable-copies --limit 5  # a first batch, to see the cost
 *
 * Also what gives their copies to the versions uploaded while transcoding was
 * off (D162), once it is on again.
 */
async function main() {
  // Nothing would make the copies, and a worker with transcoding off puts each
  // version queued here straight back to its original.
  if (!env().TRANSCODE) {
    console.error(
      "TRANSCODE is off, so nothing would make these copies. Turn it on, restart the web process and the transcode worker, then run this again.",
    );
    process.exitCode = 1;
    return;
  }

  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag > -1 ? Number(process.argv[limitFlag + 1]) : undefined;

  const report = await queuePlayableCopies(await getDb(), { limit });

  // The module returns data and says nothing; the words live here, with the
  // other scripts, where the language guard leaves operator output alone.
  for (const row of report.outcomes) {
    const label = `${row.displayName} (${row.id}, ${row.source})`;
    if (row.outcome === "queued") console.log(`  queue ${label}: the worker makes its copy`);
    else if (row.outcome === "missing-file")
      console.log(`  skip  ${label}: source file is missing`);
    else console.log(`  skip  ${label}: a worker is encoding it now; run again later`);
  }

  console.log(
    `${report.found} version${report.found === 1 ? "" : "s"} streamed from an original not every player plays. ` +
      `Queued ${report.queued}, skipped ${report.skipped}. ` +
      "A queued version with no copies of its own cannot be watched until the worker makes one.",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
