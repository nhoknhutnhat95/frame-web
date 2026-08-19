import { access, constants, mkdir } from "node:fs/promises";
import { env } from "@/lib/env";
import { pingDatabase } from "@/server/db/mongodb";
import { storageRoot } from "@/server/storage/local-media-storage";
import { runCommand } from "@/server/video/run-command";
import { getWorkerHealth } from "@/server/workers/review-deadline-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CheckState = "ok" | "error";

async function checkStorage(): Promise<CheckState> {
  try {
    const root = storageRoot();
    await mkdir(root, { recursive: true });
    await access(root, constants.W_OK);
    return "ok";
  } catch {
    return "error";
  }
}

async function checkFfprobe(): Promise<CheckState> {
  try {
    await runCommand(env().FFPROBE_PATH, ["-version"], { timeoutMs: 5_000 });
    return "ok";
  } catch {
    return "error";
  }
}

/** Liveness/readiness probe. Reports states only -- never paths or URIs. */
export async function GET() {
  const [mongodb, storage, ffprobe, worker] = await Promise.all([
    pingDatabase().then((ok): CheckState => (ok ? "ok" : "error")),
    checkStorage(),
    checkFfprobe(),
    getWorkerHealth(),
  ]);

  const checks = {
    mongodb,
    storage,
    ffprobe,
    // State only: never a hostname, a path or a connection string.
    reviewDeadlineWorker: worker.status,
  };

  // A stale worker degrades the report but does not fail the probe: the app
  // still serves, and flapping the container would not fix the worker.
  const healthy = mongodb === "ok" && storage === "ok";

  return Response.json(
    { status: healthy ? "ok" : "degraded", checks },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
