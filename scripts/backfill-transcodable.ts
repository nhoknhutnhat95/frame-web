import { config } from "dotenv";
import { getDb, closeMongoClient } from "@/server/db/mongodb";
import { readyTranscodableUploads } from "@/server/migrations/ready-transcodable-uploads";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Readies the uploads that were refused for a codec the worker can now read.
 *
 * The work is in `ready-transcodable-uploads`, which has its own test; this is
 * the environment, the flag, and the summary.
 *
 *   pnpm backfill:transcodable            # every refused version it can rescue
 *   pnpm backfill:transcodable --limit 5  # a first batch, to see the cost
 */
async function main() {
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag > -1 ? Number(process.argv[limitFlag + 1]) : undefined;

  const report = await readyTranscodableUploads(await getDb(), { limit });

  // The module returns data and says nothing; the words live here, with the
  // other scripts, where the language guard leaves operator output alone.
  for (const row of report.outcomes) {
    const label = `${row.displayName} (${row.id})`;
    if (row.outcome === "readied") console.log(`  ready ${label}: queued for the worker`);
    else if (row.outcome === "missing-file")
      console.log(`  skip  ${label}: source file is missing`);
    else console.log(`  skip  ${label}: ${row.error}`);
  }

  console.log(
    `${report.found} version${report.found === 1 ? "" : "s"} refused for a codec the worker reads. ` +
      `Readied ${report.readied}, skipped ${report.skipped}. The transcode worker makes the copies.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
