import "server-only";
import { workerControlsCollection } from "@/server/db/collections";

/**
 * The switch that stops a worker doing anything, without stopping the process.
 *
 * What an administrator actually wants is not "kill that process" — the web
 * server does not own those processes and should not be spawning or signalling
 * them from an HTTP handler. What they want is for it to stop acting: while a
 * rule is being changed, while a migration runs, while somebody works out why
 * it approved something it should not have.
 *
 * So pausing is a flag each worker reads at the top of every pass. It keeps
 * running, keeps reporting, and does nothing. That is honest about what it is,
 * and it is reversible from the same screen.
 *
 * It does not fix stale code. A paused worker resumed is the same process with
 * the same rules it started with, and the page says so beside the switch —
 * otherwise the button becomes a trap for exactly the problem that led here.
 */

export interface WorkerControl {
  paused: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
}

const RUNNING: WorkerControl = { paused: false, pausedAt: null, pausedBy: null };

/**
 * Whether this worker should skip its pass.
 *
 * Read once per pass rather than cached: the point of the switch is that it
 * takes effect on the next turn, and a worker that had to be restarted to
 * notice would be no better than restarting it in the first place.
 *
 * A database that cannot be reached answers "not paused". The alternative is a
 * worker that quietly stops working whenever the switch is unreadable, which
 * is the failure this whole area exists to prevent.
 */
export async function isPaused(workerId: string): Promise<boolean> {
  try {
    const controls = await workerControlsCollection();
    const row = await controls.findOne({ _id: workerId });
    return row?.paused === true;
  } catch {
    return false;
  }
}

export async function setPaused(
  workerId: string,
  paused: boolean,
  actorId: string,
  now: Date = new Date(),
): Promise<WorkerControl> {
  const controls = await workerControlsCollection();
  await controls.updateOne(
    { _id: workerId },
    {
      $set: paused
        ? { paused: true, pausedAt: now, pausedBy: actorId }
        : { paused: false, pausedAt: null, pausedBy: null },
    },
    { upsert: true },
  );

  return paused ? { paused: true, pausedAt: now.toISOString(), pausedBy: actorId } : RUNNING;
}

/** Every worker's switch at once, for the page that draws them together. */
export async function listControls(workerIds: string[]): Promise<Map<string, WorkerControl>> {
  const controls = await workerControlsCollection();
  const rows = await controls.find({ _id: { $in: workerIds } }).toArray();

  return new Map(
    rows.map((row) => [
      row._id,
      row.paused
        ? {
            paused: true,
            pausedAt: row.pausedAt ? row.pausedAt.toISOString() : null,
            pausedBy: row.pausedBy ?? null,
          }
        : RUNNING,
    ]),
  );
}
