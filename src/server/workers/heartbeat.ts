import "server-only";
import { workerHeartbeatsCollection } from "@/server/db/collections";

/**
 * What a worker leaves behind so somebody can see it is doing its job.
 *
 * Liveness alone is not enough, and we found that out the expensive way: a
 * review sat overdue for hours while the worker's heartbeat read "ok, scanned
 * 0" every forty-five seconds. It was alive. It was also running the code it
 * had loaded before the deadline rule changed, so it was sweeping for a
 * twenty-four hour timeout that no longer existed — and the screen, running the
 * new rule, called the same version overdue.
 *
 * Nothing about "is it running" could have shown that. So a heartbeat carries
 * the rules the process actually loaded, and the admin page compares them
 * against the rules the server is running. A worker that needs restarting says
 * so itself.
 */

/**
 * When this process started.
 *
 * Read once at import: the point is the age of the *process*, so it must not
 * move when the module is used again.
 */
const STARTED_AT = new Date();

export interface HeartbeatInput {
  /** Stable id for the worker, one per kind. */
  workerId: string;
  now: Date;
  /** "ok" when the pass did everything it set out to; "partial" if some failed. */
  result: string;
  /** How many rows the pass looked at, and what it did with them. */
  counters: Record<string, number>;
  /**
   * The product rules this process is enforcing.
   *
   * Values, not names: `internalUrgentHours: 5` is comparable across processes,
   * where "the urgent rule" is not.
   */
  rules: Record<string, number | string>;
  /** How often the loop wakes, so a gap can be told from a stall. */
  intervalSeconds: number | null;
}

/**
 * Records one pass.
 *
 * Failure here is swallowed on purpose: a heartbeat that cannot be written is
 * a worse report, never a worse outcome, and a worker that stopped doing its
 * work because it could not say so would be the wrong trade.
 */
export async function recordHeartbeat(input: HeartbeatInput): Promise<void> {
  try {
    const heartbeats = await workerHeartbeatsCollection();
    await heartbeats.updateOne(
      { _id: input.workerId },
      {
        $set: {
          lastRunAt: input.now,
          lastResult: input.result,
          counters: input.counters,
          rules: input.rules,
          intervalSeconds: input.intervalSeconds,
          startedAt: STARTED_AT,
        },
      },
      { upsert: true },
    );
  } catch {
    // Reported, not enforced.
  }
}
