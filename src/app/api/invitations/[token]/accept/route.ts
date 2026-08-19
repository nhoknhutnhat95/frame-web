import { rateLimited } from "@/lib/errors";
import { requireSession } from "@/server/auth/session";
import { acceptInvitation } from "@/server/projects/project-member-service";
import { recordActivity } from "@/server/activity/activity-service";
import { projectsCollection } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Redeems an invitation for the signed-in account.
 *
 * Rate limited per address, because the token is the only secret and a
 * brute-force attempt should be expensive.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 10;

function checkRateLimit(request: Request): void {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key = forwarded || request.headers.get("x-real-ip") || "unknown";
  const now = Date.now();
  const entry = attempts.get(key);

  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  if (entry.count >= MAX_ATTEMPTS) throw rateLimited("Too many attempts. Wait a moment.");
  entry.count += 1;
}

export async function POST(request: Request, ctx: RouteContext<"/api/invitations/[token]/accept">) {
  try {
    checkRateLimit(request);
    const { token } = await ctx.params;
    const user = await requireSession();

    const { projectId, workspaceId } = await acceptInvitation({
      token,
      userId: user.id,
      userEmail: user.email,
    });

    const projects = await projectsCollection();
    const project = await projects.findOne({ _id: projectId });

    await recordActivity({
      workspaceId,
      projectId,
      actor: { type: "user", userId: user.id },
      action: "member.joined",
      entityType: "member",
      entityId: user.id,
      summary: `Joined "${project?.name ?? "a project"}" by invitation`,
    });

    return jsonOk({ projectId: idToString(projectId), workspaceId: idToString(workspaceId) });
  } catch (error) {
    return handleRouteError(error, { action: "invitation.accept" });
  }
}
