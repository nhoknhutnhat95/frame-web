import { config } from "dotenv";
import { closeMongoClient } from "@/server/db/mongodb";
import { runTranscodePass } from "@/server/workers/transcode-worker";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Rendition worker.
 *
 *   pnpm transcodes:once       one asset, then exit (cron, CI, tests)
 *   pnpm worker:transcodes     stays running, taking one at a time
 *
 * One at a time on purpose: an encode saturates the cores it is given, and two
 * at once on the same box finish no sooner while making everything else on it
 * slower. Run a second process if the machine has room.
 */

const WATCH = process.argv.includes("--watch");
const intervalSeconds = Number(process.env.TRANSCODE_INTERVAL_SECONDS ?? 15);
const batch = Number(process.env.TRANSCODE_BATCH ?? 1);

let shuttingDown = false;

async function pass(): Promise<number> {
  const result = await runTranscodePass(batch);
  if (result.claimed > 0) {
    console.log(
      `[transcodes] claimed=${result.claimed} encoded=${result.encoded} ` +
        `failed=${result.failed} skipped=${result.skipped}`,
    );
  }
  return result.claimed;
}

async function main() {
  if (!WATCH) {
    await pass();
    await closeMongoClient();
    return;
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      shuttingDown = true;
    });
  }

  console.log(`[transcodes] watching, every ${intervalSeconds}s`);
  while (!shuttingDown) {
    try {
      // Straight on to the next one while there is work; a queue that waits
      // out the interval between every file drains far too slowly.
      const claimed = await pass();
      if (claimed > 0) continue;
    } catch (error) {
      console.error("[transcodes] pass failed:", error instanceof Error ? error.message : error);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
  }

  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("[transcodes] failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
