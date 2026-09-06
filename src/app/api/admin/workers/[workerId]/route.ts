import { z } from "@/schemas/zod";
import { validationFailed } from "@/lib/errors";
import { recordActivity } from "@/server/activity/activity-service";
import { requireAdmin } from "@/server/admin/admin-role";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";
import { setPaused } from "@/server/workers/worker-control";
import { KNOWN_WORKER_IDS, workerTitle } from "@/server/workers/worker-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pauseSchema = z.object({ paused: z.boolean() });

/**
 * Turns one worker's pass on or off.
 *
 * Pausing is a flag the worker reads, not a signal to a process: the web server
 * does not own those processes, and an HTTP handler that spawned or killed one
 * would be both unreliable and a way in. What this does is real — the worker
 * keeps running and stops acting — and what it cannot do is reload its code.
 *
 * Recorded in the activity log, because a paused deadline worker means nothing
 * is auto-approved and that is exactly the kind of quiet that wants a name
 * against it.
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/workers/[workerId]">) {
  try {
    const user = await requireAdmin();
    const { workerId } = await ctx.params;

    // Only the workers this installation has. An unknown id would write a
    // control row nothing ever reads, which looks like it worked.
    if (!KNOWN_WORKER_IDS.includes(workerId)) {
      throw validationFailed("Không có worker nào mang mã đó");
    }

    const { paused } = pauseSchema.parse(await readJsonBody(request));
    const control = await setPaused(workerId, paused, user.id);

    await recordActivity({
      projectId: null,
      actor: { type: "user", userId: user.id },
      action: paused ? "worker.paused" : "worker.resumed",
      entityType: "worker",
      entityId: workerId,
      summary: paused
        ? `Tạm dừng worker "${workerTitle(workerId)}"`
        : `Cho worker "${workerTitle(workerId)}" chạy lại`,
    });

    return jsonOk(control);
  } catch (error) {
    return handleRouteError(error, { action: "admin.worker.pause" });
  }
}
