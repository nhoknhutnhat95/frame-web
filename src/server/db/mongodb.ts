import "server-only";
import { MongoClient, type Db } from "mongodb";
import { env } from "@/lib/env";

/**
 * A single MongoClient per process.
 *
 * Next's dev server re-evaluates modules on every hot reload, which would leak
 * a new connection pool each time, so in development the client is parked on
 * globalThis and reused across reloads.
 */

declare global {
  var __frameReviewMongo: Promise<MongoClient> | undefined;
}

function createClient(): Promise<MongoClient> {
  const client = new MongoClient(env().MONGODB_URI, {
    maxPoolSize: 20,
    minPoolSize: 1,
    // Fail a request rather than hang the whole page when Mongo is unreachable.
    serverSelectionTimeoutMS: 5_000,
    retryWrites: true,
    retryReads: true,
  });
  return client.connect();
}

export function getMongoClient(): Promise<MongoClient> {
  if (env().NODE_ENV === "production") {
    globalThis.__frameReviewMongo ??= createClient();
    return globalThis.__frameReviewMongo;
  }
  globalThis.__frameReviewMongo ??= createClient();
  return globalThis.__frameReviewMongo;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(env().MONGODB_DB);
}

/** Used by the health route; never leaks the connection string. */
export async function pingDatabase(): Promise<boolean> {
  try {
    const db = await getDb();
    await db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

/** Test and script teardown. Not used by the running server. */
export async function closeMongoClient(): Promise<void> {
  const pending = globalThis.__frameReviewMongo;
  if (!pending) return;
  globalThis.__frameReviewMongo = undefined;
  const client = await pending;
  await client.close();
}
