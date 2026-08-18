import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { getSessionUser } from "@/server/auth/session";
import { requireWorkspaceBySlug } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { listProjects } from "@/server/projects/project-service";
import { roleCan } from "@/server/permissions/roles";

export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/w/[workspaceSlug]">) {
  // Coarse redirect for signed-out visitors; every data path re-checks access.
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const { workspaceSlug } = await params;
  const { workspace, role } = await requireWorkspaceBySlug(workspaceSlug);

  // The rail upload action needs somewhere to put the file.
  const uploadTargets = roleCan(role, "asset.upload")
    ? await listProjects({ workspaceId: workspace._id, status: "active", limit: 50 })
    : { items: [], nextCursor: null };

  return (
    <AppShell
      user={{ name: user.name, email: user.email }}
      workspace={serializeWorkspace(workspace, role)}
      uploadTargets={uploadTargets.items}
    >
      {children}
    </AppShell>
  );
}
