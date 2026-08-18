import { deleteProjectSchema, updateProjectSchema } from "@/schemas/project";
import { requireProjectAccess } from "@/server/permissions/access";
import {
  deleteProjectCascade,
  getProjectDto,
  updateProject,
} from "@/server/projects/project-service";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    const { project } = await requireProjectAccess(projectId, "project.view");
    return jsonOk(await getProjectDto(project));
  } catch (error) {
    return handleRouteError(error, { action: "project.get" });
  }
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    const changes = updateProjectSchema.parse(await readJsonBody(request));

    // Changing status is archive/restore; everything else is a plain edit.
    const action = changes.status ? "project.archive" : "project.update";
    const { project, user } = await requireProjectAccess(projectId, action);

    return jsonOk(await updateProject(project._id, changes, user.id));
  } catch (error) {
    return handleRouteError(error, { action: "project.update" });
  }
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/projects/[projectId]">) {
  try {
    const { projectId } = await ctx.params;
    // Hard delete requires an explicit confirmation flag from the dialog.
    deleteProjectSchema.parse(await readJsonBody(request));

    const { project, user } = await requireProjectAccess(projectId, "project.delete");
    await deleteProjectCascade(project, user.id);

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "project.delete" });
  }
}
