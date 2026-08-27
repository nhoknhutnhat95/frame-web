import { requireAdmin } from "@/server/admin/admin-role";
import { handleRouteError, jsonOk } from "@/server/http/respond";
import { listWorkerStatus } from "@/server/workers/worker-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What the background workers are doing.
 *
 * Behind the administrator check like the rest of `/api/admin`: it reports the
 * rules the installation is enforcing and how far behind its workers are,
 * which is operational detail rather than anything a project member needs.
 *
 * Its own route rather than part of the page load, so the screen can refresh
 * this on its own — a worker's state changes on its own schedule, and a page
 * that only knew it at render time would be answering a question about a
 * moment that has passed.
 */
export async function GET() {
  try {
    await requireAdmin();
    return jsonOk({ items: await listWorkerStatus() });
  } catch (error) {
    return handleRouteError(error, { action: "admin.worker.list" });
  }
}
