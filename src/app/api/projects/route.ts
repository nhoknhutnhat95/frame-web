import { createProjectSchema, listProjectsQuerySchema } from "@/schemas/project";
import { listAccessibleProjectIds, toObjectId } from "@/server/permissions/permission-service";
import { createProject, listProjects } from "@/server/projects/project-service";
import { requireSession } from "@/server/auth/session";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = listProjectsQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });

    // Membership is the gate. `listAccessibleProjectIds` is what scopes the
    // result — asking for a capability here would hide a member's own projects
    // behind a 403, since capabilities are per project and this list spans them.
    const user = await requireSession();
    const page = await listProjects({
      visibleProjectIds: await listAccessibleProjectIds(user.id),
      viewerId: user.id,
      status: query.status,
      sort: query.sort,
      limit: query.limit,
      cursor: query.cursor,
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "project.list" });
  }
}

export async function POST(request: Request) {
  try {
    const input = createProjectSchema.parse(await readJsonBody(request));
    // Anyone signed in may start a project: it is the top of the tree, so there
    // is nothing above it that could grant or withhold the right.
    const user = await requireSession();

    const project = await createProject({
      name: input.name,
      description: input.description,
      accent: input.accent,
      createdBy: user.id,
    });

    await recordActivity({
      projectId: toObjectId(project.id, "project id"),
      actor: { type: "user", userId: user.id },
      action: "project.created",
      entityType: "project",
      entityId: project.id,
      summary: `Created the project "${project.name}"`,
    });

    return jsonCreated(project);
  } catch (error) {
    return handleRouteError(error, { action: "project.create" });
  }
}
