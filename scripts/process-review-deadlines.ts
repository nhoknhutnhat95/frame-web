import { config } from "dotenv";
import { closeMongoClient } from "@/server/db/mongodb";
import { runDeadlinePass } from "@/server/workers/review-deadline-worker";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Client review deadline worker.
 *
 *   pnpm review-deadlines:once      one pass, then exit (cron, CI, tests)
 *   pnpm worker:review-deadlines    stays running, sweeping on an interval
 *
 * The interval is operational tuning only. The 24h/5h timeouts are a product
 * rule and live in the transition policy, not here.
 */

const WATCH = process.argv.includes("--watch");
const intervalSeconds = Number(process.env.REVIEW_DEADLINE_INTERVAL_SECONDS ?? 45);

let shuttingDown = false;

async function pass(): Promise<void> {
  const result = await runDeadlinePass();
  const parts = [
    `scanned=${result.scanned}`,
    `auto-approved=${result.autoApproved}`,
    `skipped=${result.skipped}`,
    `reminders=${result.remindersSent}`,
    `reconciled=${result.reconciled}`,
    `failed=${result.failed}`,
  ];
  if (result.maxDelayMs > 0) {
    parts.push(`max-delay=${Math.round(result.maxDelayMs / 1000)}s`);
  }
  console.log(`[review-deadlines] ${parts.join(" ")}`);
}

async function main() {
  // Catch up immediately on start, so anything that fell due while the process
  // was down is handled before the first interval elapses.
  await pass();

  if (!WATCH) {
    await closeMongoClient();
    return;
  }

  console.log(`[review-deadlines] watching, every ${intervalSeconds}s`);

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[review-deadlines] ${signal} received, stopping`);
    await closeMongoClient().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  while (!shuttingDown) {
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
    if (shuttingDown) break;
    try {
      await pass();
    } catch (error) {
      // Keep the loop alive: a transient database error must not stop the
      // worker, or requests would silently stop being auto-approved.
      console.error(
        "[review-deadlines] pass failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

main().catch(async (error) => {
  console.error("[review-deadlines] fatal:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
