import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { getSessionUser } from "@/server/auth/session";
import { listProjectIdsWithCapability } from "@/server/permissions/permission-service";
import { listProjects } from "@/server/projects/project-service";
import { isAdmin } from "@/server/admin/admin-role";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  // Coarse redirect for signed-out visitors; every data path re-checks access.
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  // The rail upload action needs somewhere to put the file. Which projects
  // qualify is a per-project answer now — a project is the top of the tree, so
  // there is no wider role that could have said yes to all of them at once.
  const targets = await listProjectIdsWithCapability(user.id, "version.upload");
  const administers = await isAdmin(user.id);
  const uploadTargets =
    targets.length > 0
      ? await listProjects({ visibleProjectIds: targets, status: "active", limit: 50 })
      : { items: [], nextCursor: null };

  return (
    <AppShell
      user={{ name: user.name, username: user.username }}
      uploadTargets={uploadTargets.items}
      canAdminister={administers}
    >
      {children}
    </AppShell>
  );
}
