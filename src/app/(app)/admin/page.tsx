import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminScreen } from "@/components/admin/admin-screen";
import { requireSession } from "@/server/auth/session";
import { isAdmin } from "@/server/admin/admin-role";
import { listDeletedUsers, listUsers } from "@/server/admin/admin-service";
import { listActivity } from "@/server/activity/activity-service";
import { guardPage } from "@/server/http/page-guard";

export const metadata: Metadata = { title: "Quản trị" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await guardPage(() => requireSession(), { returnTo: "/admin" });

  // Not a 403: somebody who is not an administrator has no business knowing
  // this page is here, and the projects list is where they were going anyway.
  if (!(await isAdmin(user.id))) redirect("/projects");

  const [users, deletedUsers, activity] = await Promise.all([
    listUsers(),
    listDeletedUsers(),
    listActivity({ visibleProjectIds: "all", limit: 50 }),
  ]);

  return (
    <AdminScreen
      users={users}
      deletedUsers={deletedUsers}
      activity={activity.items}
      viewerId={user.id}
    />
  );
}
