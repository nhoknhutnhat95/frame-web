import { access, constants, mkdir } from "node:fs/promises";
import { execa } from "execa";
import { env } from "@/lib/env";
import { pingDatabase } from "@/server/db/mongodb";
import { storageRoot } from "@/server/storage/local-media-storage";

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
    await execa(env().FFPROBE_PATH, ["-version"], { timeout: 5_000 });
    return "ok";
  } catch {
    return "error";
  }
}

/** Liveness/readiness probe. Reports states only -- never paths or URIs. */
export async function GET() {
  const [mongodb, storage, ffprobe] = await Promise.all([
    pingDatabase().then((ok): CheckState => (ok ? "ok" : "error")),
    checkStorage(),
    checkFfprobe(),
  ]);

  const checks = { mongodb, storage, ffprobe };
  const healthy = mongodb === "ok" && storage === "ok";

  return Response.json(
    { status: healthy ? "ok" : "degraded", checks },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
