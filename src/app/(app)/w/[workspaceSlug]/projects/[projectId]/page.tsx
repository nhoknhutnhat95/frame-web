import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectWorkspace } from "@/components/assets/project-workspace";
import { requireProjectAccess, requireWorkspaceBySlug } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { getProjectDto } from "@/server/projects/project-service";
import { listAssets } from "@/server/assets/asset-service";
import { roleCan } from "@/server/permissions/roles";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]">): Promise<Metadata> {
  try {
    const { projectId } = await params;
    const { project } = await requireProjectAccess(projectId, "project.view");
    return { title: project.name };
  } catch {
    return { title: "Project" };
  }
}

export default async function ProjectPage({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]">) {
  const { workspaceSlug, projectId } = await params;

  const { workspace, role } = await requireWorkspaceBySlug(workspaceSlug);
  const { project } = await requireProjectAccess(projectId, "project.view");

  // Guards against a project id from another workspace being pasted into a URL
  // that names this one.
  if (!project.workspaceId.equals(workspace._id)) notFound();

  const [projectDto, assets] = await Promise.all([
    getProjectDto(project),
    listAssets({ projectId: project._id }),
  ]);

  return (
    <ProjectWorkspace
      workspace={serializeWorkspace(workspace, role)}
      project={projectDto}
      assets={assets.items}
      nextCursor={assets.nextCursor}
      canUpload={roleCan(role, "asset.upload")}
      canEdit={roleCan(role, "asset.update")}
      canDelete={roleCan(role, "asset.delete")}
    />
  );
}
