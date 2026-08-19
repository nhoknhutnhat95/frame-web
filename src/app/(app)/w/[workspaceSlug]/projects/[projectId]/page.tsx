import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectWorkspace } from "@/components/assets/project-workspace";
import { requireProjectAccess, requireWorkspaceBySlug } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { getProjectDto } from "@/server/projects/project-service";
import { listAssets } from "@/server/assets/asset-service";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]">): Promise<Metadata> {
  try {
    const { projectId } = await params;
    const projectAccess = await requireProjectAccess(projectId, "project.view");
  const { project, capabilities } = projectAccess;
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
  const projectAccess = await requireProjectAccess(projectId, "project.view");
  const { project, capabilities } = projectAccess;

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
      canUpload={capabilities.has("version.upload")}
      canEdit={capabilities.has("video.updateMetadata")}
      canDelete={capabilities.has("video.archive")}
    />
  );
}
