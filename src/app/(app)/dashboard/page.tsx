import type { Metadata } from "next";
import { DashboardView } from "@/components/workflow/dashboard-view";
import { requireSession } from "@/server/auth/session";
import { guardPage } from "@/server/http/page-guard";
import { listProjectIdsWithCapability } from "@/server/permissions/permission-service";
import { getAdminOverview, getMyWorkDashboard } from "@/server/dashboard/dashboard-service";

export const metadata: Metadata = { title: "Tổng quan" };
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await guardPage(() => requireSession(), { returnTo: "/dashboard" });

  // The overview is for whoever runs a project, so it loads only for someone
  // who runs at least one. There is no workspace-wide administrator to ask.
  const administers = await listProjectIdsWithCapability(user.id, "project.members.manage");

  const [myWork, overview] = await Promise.all([
    getMyWorkDashboard(user),
    administers.length > 0 ? getAdminOverview(user) : Promise.resolve(null),
  ]);

  return <DashboardView data={myWork} overview={overview} />;
}
