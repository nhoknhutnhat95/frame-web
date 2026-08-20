import { createProjectSchema, listProjectsQuerySchema } from "@/schemas/project";
import { requireWorkspaceAction } from "@/server/permissions/access";
import { listAccessibleProjectIds } from "@/server/permissions/permission-service";
import { createProject, listProjects } from "@/server/projects/project-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = listProjectsQuerySchema.parse({
      workspaceId: url.searchParams.get("workspaceId") ?? "",
      status: url.searchParams.get("status") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });

    const { workspace, user, role } = await requireWorkspaceAction(
      query.workspaceId,
      "project.view",
    );
    const page = await listProjects({
      workspaceId: workspace._id,
      visibleProjectIds: await listAccessibleProjectIds(workspace._id, user.id, role),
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
    const { workspace, user } = await requireWorkspaceAction(input.workspaceId, "project.create");

    const project = await createProject({
      workspaceId: workspace._id,
      name: input.name,
      description: input.description,
      accent: input.accent,
      createdBy: user.id,
    });

    return jsonCreated(project);
  } catch (error) {
    return handleRouteError(error, { action: "project.create" });
  }
}
