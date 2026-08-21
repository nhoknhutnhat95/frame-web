import { rm } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { MongoClient } from "mongodb";

const execFileAsync = promisify(execFile);

/**
 * Starts every E2E run from an empty database and an empty media root.
 *
 * Without this the suite is not deterministic across days. The RBAC flow leaves
 * a Standard client review pending, and a Standard deadline is 24 hours: run
 * the suite tomorrow and yesterday's request is overdue, so the deadline worker
 * the auto-approval flow invokes sweeps up two requests instead of one and the
 * count assertion fails. Nothing was wrong with the code — the fixture had aged.
 *
 * The indexes are then rebuilt, because a few rules — no two folders sharing a
 * name beside each other, for one — are enforced by a unique index rather than
 * by application code. A database without them accepts things production would
 * refuse, which makes the suite agree with a schema nobody runs.
 *
 * Deliberately scoped to the E2E names. It refuses to touch anything else, so a
 * misconfigured MONGODB_DB cannot wipe development data.
 */

const E2E_DB = process.env.E2E_MONGODB_DB ?? "frame_review_e2e";
const E2E_STORAGE = "./storage-e2e";

export default async function globalSetup() {
  if (!E2E_DB.includes("e2e")) {
    throw new Error(`Refusing to reset "${E2E_DB}": an E2E database name must contain "e2e"`);
  }

  const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://localhost:27017");
  await client.connect();
  try {
    await client.db(E2E_DB).dropDatabase();
  } finally {
    await client.close();
  }

  // A dropped database has no indexes, and some rules are enforced by one.
  // Run the same script a deployment runs, as a subprocess: the module behind
  // it is server-only and cannot be imported into Playwright's process.
  await execFileAsync("pnpm", ["run", "db:indexes"], {
    env: { ...process.env, MONGODB_DB: E2E_DB },
    shell: process.platform === "win32",
    timeout: 120_000,
  });

  await rm(path.resolve(E2E_STORAGE), { recursive: true, force: true });
  console.log(`[e2e] reset ${E2E_DB} and ${E2E_STORAGE}, and rebuilt its indexes`);
}
