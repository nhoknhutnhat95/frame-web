import type { Metadata } from "next";
import { DashboardView } from "@/components/workflow/dashboard-view";
import { WorkspaceTopBar } from "@/components/app-shell/workspace-top-bar";
import { requireWorkspaceContextBySlug } from "@/server/permissions/permission-service";
import { guardPage } from "@/server/http/page-guard";
import { getAdminOverview, getMyWorkDashboard } from "@/server/dashboard/dashboard-service";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage({ params }: PageProps<"/w/[workspaceSlug]/dashboard">) {
  const { workspaceSlug } = await params;
  const context = await guardPage(() => requireWorkspaceContextBySlug(workspaceSlug), {
    returnTo: `/w/${workspaceSlug}/dashboard`,
  });

  const [myWork, overview] = await Promise.all([
    getMyWorkDashboard(context),
    // The workspace overview is admin-only, so a member simply never loads it.
    context.isWorkspaceAdmin ? getAdminOverview(context) : Promise.resolve(null),
  ]);

  return (
    <>
      <WorkspaceTopBar />
      <DashboardView workspaceSlug={context.workspace.slug} data={myWork} overview={overview} />
    </>
  );
}
