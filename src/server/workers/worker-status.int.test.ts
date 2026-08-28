import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { workerControlsCollection, workerHeartbeatsCollection } from "@/server/db/collections";
import { listWorkerStatus } from "@/server/workers/worker-status";
import { setPaused } from "@/server/workers/worker-control";
import { runDeadlinePass } from "@/server/workers/review-deadline-worker";
import {
  CLIENT_REVIEW_TIMEOUT_HOURS,
  INTERNAL_REVIEW_TIMEOUT_HOURS,
} from "@/server/workflow/transition-policy";

/**
 * What the admin page is able to say about a worker.
 *
 * The case worth the most here is a worker that is running perfectly and doing
 * the wrong thing: it holds the code it started with, so a rule change leaves
 * it sweeping for a deadline the app no longer has. Its heartbeat says "ok" and
 * everything about liveness looks right — which is exactly how a review sat
 * hours past its deadline with nothing happening.
 */

const DEADLINE = "review-deadline-worker";
const NOW = new Date("2026-08-28T09:00:00.000Z");

/** The rules a worker started on this build would report. */
function currentRules() {
  return {
    internalStandardHours: INTERNAL_REVIEW_TIMEOUT_HOURS.standard,
    internalUrgentHours: INTERNAL_REVIEW_TIMEOUT_HOURS.urgent,
    clientStandardHours: CLIENT_REVIEW_TIMEOUT_HOURS.standard,
    clientUrgentHours: CLIENT_REVIEW_TIMEOUT_HOURS.urgent,
  };
}

async function beat(overrides: Record<string, unknown> = {}) {
  const heartbeats = await workerHeartbeatsCollection();
  await heartbeats.updateOne(
    { _id: DEADLINE },
    {
      $set: {
        lastRunAt: new Date(NOW.getTime() - 10_000),
        lastResult: "ok",
        counters: { scanned: 0, autoApproved: 0, failed: 0 },
        rules: currentRules(),
        intervalSeconds: 45,
        startedAt: new Date(NOW.getTime() - 3_600_000),
        ...overrides,
      },
    },
    { upsert: true },
  );
}

async function deadlineWorker() {
  const workers = await listWorkerStatus(NOW);
  return workers.find((worker) => worker.id === DEADLINE)!;
}

describe("what the admin page can say about a worker", () => {
  beforeAll(async () => {
    await ensureTestDatabase();
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterAll(async () => {
    await closeMongoClient();
  });

  it("lists a worker that has never run, rather than leaving it out", async () => {
    // Built from the list of workers this installation has, not from whatever
    // wrote a heartbeat — a table of what has reported can never show the one
    // that never started, which is the state most worth seeing.
    const workers = await listWorkerStatus(NOW);

    expect(workers.map((worker) => worker.id)).toContain(DEADLINE);
    expect((await deadlineWorker()).state).toBe("never-seen");
  });

  it("calls a worker running while it is keeping to its own interval", async () => {
    await beat();
    expect((await deadlineWorker()).state).toBe("running");
  });

  /**
   * Late is measured against the worker's own interval, in real numbers rather
   * than by asking the code where its own boundary is — a test written that way
   * moves with the implementation and cannot fail.
   *
   * A worker on a 45-second loop is quiet for two minutes between passes often
   * enough; three minutes means it has missed four turns and is not coming
   * back on its own.
   */
  it("calls it late only after it has missed several turns of its own loop", async () => {
    const silentFor = async (seconds: number, intervalSeconds: number) => {
      await beat({ lastRunAt: new Date(NOW.getTime() - seconds * 1000), intervalSeconds });
      return (await deadlineWorker()).state;
    };

    expect(await silentFor(120, 45)).toBe("running");
    expect(await silentFor(200, 45)).toBe("late");

    // The transcode worker wakes four times as often, so the same silence means
    // something different. A single fixed threshold could not say both.
    expect(await silentFor(120, 15)).toBe("late");
    expect(await silentFor(45, 15)).toBe("running");
  });

  it("assumes a loop for a worker that never said how often it wakes", async () => {
    await beat({ intervalSeconds: null, lastRunAt: new Date(NOW.getTime() - 60_000) });
    expect((await deadlineWorker()).state).toBe("running");

    await beat({ intervalSeconds: null, lastRunAt: new Date(NOW.getTime() - 600_000) });
    expect((await deadlineWorker()).state).toBe("late");
  });

  /**
   * The finding this screen exists for: alive, on time, reporting "ok", and
   * enforcing a rule the app has since changed.
   */
  it("says so when a running worker is enforcing an old rule", async () => {
    await beat({ rules: { ...currentRules(), internalUrgentHours: 24 } });

    const worker = await deadlineWorker();
    expect(worker.state).toBe("running");
    expect(worker.lastResult).toBe("ok");
    expect(worker.rules.matches).toBe(false);
    expect(worker.rules.differences).toEqual([
      {
        rule: "internalUrgentHours",
        worker: String(24),
        server: String(INTERNAL_REVIEW_TIMEOUT_HOURS.urgent),
      },
    ]);
  });

  /**
   * A worker old enough to predate a rule never reported it at all. Absent is
   * a difference, not a match — reading it as agreement is how a worker from
   * before the rule existed would look current.
   */
  it("counts a rule the worker never reported as a difference", async () => {
    const withoutOne: Record<string, number> = { ...currentRules() };
    delete withoutOne.internalUrgentHours;
    await beat({ rules: withoutOne });

    const worker = await deadlineWorker();
    expect(worker.rules.matches).toBe(false);
    expect(worker.rules.differences).toEqual([
      {
        rule: "internalUrgentHours",
        worker: "—",
        server: String(INTERNAL_REVIEW_TIMEOUT_HOURS.urgent),
      },
    ]);
  });

  it("reads a heartbeat written before counters were general", async () => {
    // The old shape wrote three named fields and no rules at all.
    const heartbeats = await workerHeartbeatsCollection();
    await heartbeats.insertOne({
      _id: DEADLINE,
      lastRunAt: new Date(NOW.getTime() - 10_000),
      lastResult: "ok",
      scanned: 7,
      autoApproved: 2,
      failed: 0,
    });

    const worker = await deadlineWorker();
    expect(worker.counters).toEqual({ scanned: 7, autoApproved: 2, failed: 0 });
    // No rules reported is not a clean bill of health.
    expect(worker.rules.worker).toBeNull();
  });
});

describe("the switch an administrator has", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("reports a paused worker as paused and still running", async () => {
    await beat();
    await setPaused(DEADLINE, true, "admin-1", NOW);

    const worker = await deadlineWorker();
    // Two different facts, deliberately not collapsed: somebody turned it off,
    // and it is still answering. A worker that had stopped answering would be
    // "late", and the difference is what tells you which one to go and fix.
    expect(worker.control.paused).toBe(true);
    expect(worker.state).toBe("running");
  });

  /**
   * Checked against the stored row, not the DTO.
   *
   * `listControls` answers "running" for anything not paused whatever else the
   * row holds, so reading it back through the DTO cannot see a stale name left
   * behind — the first version of this test passed with the clear removed.
   */
  it("clears who paused it when it is let go again", async () => {
    await beat();
    await setPaused(DEADLINE, true, "admin-1", NOW);
    await setPaused(DEADLINE, false, "admin-2", NOW);

    const controls = await workerControlsCollection();
    const row = await controls.findOne({ _id: DEADLINE });
    expect(row).toMatchObject({ paused: false, pausedAt: null, pausedBy: null });

    expect((await deadlineWorker()).control.paused).toBe(false);
  });

  it("leaves a worker running until somebody says otherwise", async () => {
    await beat();
    expect((await deadlineWorker()).control.paused).toBe(false);
  });
});

describe("a paused worker's pass", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  /**
   * The pass reads the switch before it claims anything, and still reports.
   *
   * A paused worker that went quiet would be indistinguishable from one that
   * died, on the very page whose job is telling those apart.
   */
  it("does nothing, and says so rather than going quiet", async () => {
    await setPaused(DEADLINE, true, "admin-1", NOW);

    const result = await runDeadlinePass(NOW);
    expect(result).toEqual({
      scanned: 0,
      autoApproved: 0,
      internalAutoApproved: 0,
      skipped: 0,
      remindersSent: 0,
      reconciled: 0,
      failed: 0,
      maxDelayMs: 0,
    });

    const worker = await deadlineWorker();
    expect(worker.lastResult).toBe("paused");
    expect(worker.state).toBe("running");
  });
});
