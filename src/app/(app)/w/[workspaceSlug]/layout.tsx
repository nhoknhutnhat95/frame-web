import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { getSessionUser } from "@/server/auth/session";
import { listAccessibleProjectIds } from "@/server/permissions/permission-service";
import { guardPage } from "@/server/http/page-guard";
import { requireWorkspaceBySlug } from "@/server/permissions/access";
import { serializeWorkspace } from "@/server/db/serialize";
import { listProjects } from "@/server/projects/project-service";

export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/w/[workspaceSlug]">) {
  // Coarse redirect for signed-out visitors; every data path re-checks access.
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const { workspaceSlug } = await params;
  const { workspace, role, capabilities } = await guardPage(
    () => requireWorkspaceBySlug(workspaceSlug),
    {
      returnTo: `/w/${workspaceSlug}`,
    },
  );

  // The rail upload action needs somewhere to put the file, and offering a
  // project this person has no role in would only produce a 404 on submit.
  const uploadTargets = capabilities.has("version.upload")
    ? await listProjects({
        workspaceId: workspace._id,
        visibleProjectIds: await listAccessibleProjectIds(workspace._id, user.id, role),
        status: "active",
        limit: 50,
      })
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
