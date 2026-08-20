import { rm } from "node:fs/promises";
import path from "node:path";
import { MongoClient } from "mongodb";

/**
 * Starts every E2E run from an empty database and an empty media root.
 *
 * Without this the suite is not deterministic across days. The RBAC flow leaves
 * a Standard client review pending, and a Standard deadline is 24 hours: run
 * the suite tomorrow and yesterday's request is overdue, so the deadline worker
 * the auto-approval flow invokes sweeps up two requests instead of one and the
 * count assertion fails. Nothing was wrong with the code — the fixture had aged.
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

  await rm(path.resolve(E2E_STORAGE), { recursive: true, force: true });
  console.log(`[e2e] reset ${E2E_DB} and ${E2E_STORAGE}`);
}
