import { requireSession } from "@/server/auth/session";
import { listPendingInvitationsForEmail } from "@/server/projects/project-member-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Invitations waiting for the signed-in account.
 *
 * Scoped to the session's own address and nothing else, so this cannot be used
 * to ask what somebody else has been invited to.
 */
export async function GET() {
  try {
    const user = await requireSession();
    return jsonOk({ items: await listPendingInvitationsForEmail(user.email) });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.pending.list" });
  }
}
