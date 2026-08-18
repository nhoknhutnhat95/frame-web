import type { Metadata } from "next";
import { WorkspaceTopBar } from "@/components/app-shell/workspace-top-bar";
import { ProjectDashboard } from "@/components/projects/project-dashboard";
import { requireWorkspaceBySlug } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { listProjects } from "@/server/projects/project-service";
import { roleCan } from "@/server/permissions/roles";
import { projectSortSchema, projectStatusSchema } from "@/schemas/project";

export const metadata: Metadata = { title: "Projects" };

// Per-user data must never be statically rendered or shared in a cache.
export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  params,
  searchParams,
}: PageProps<"/w/[workspaceSlug]">) {
  const { workspaceSlug } = await params;
  const query = await searchParams;

  const { workspace, role } = await requireWorkspaceBySlug(workspaceSlug);

  const status = projectStatusSchema.catch("active").parse(query.status);
  const sort = projectSortSchema.catch("updated-desc").parse(query.sort);

  const { items, nextCursor } = await listProjects({ workspaceId: workspace._id, status, sort });

  return (
    <>
      <WorkspaceTopBar />
      <ProjectDashboard
        workspace={serializeWorkspace(workspace, role)}
        projects={items}
        nextCursor={nextCursor}
        status={status}
        sort={sort}
        canCreate={roleCan(role, "project.create")}
        canEdit={roleCan(role, "project.update")}
        canDelete={roleCan(role, "project.delete")}
      />
    </>
  );
}
