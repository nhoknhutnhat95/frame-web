import type { Metadata } from "next";
import { requireSession } from "@/server/auth/session";
import { ProjectDashboard } from "@/components/projects/project-dashboard";
import { listAccessibleProjectIds } from "@/server/permissions/permission-service";
import { guardPage } from "@/server/http/page-guard";
import { listProjects } from "@/server/projects/project-service";
import { listPendingInvitationsForEmail } from "@/server/projects/project-member-service";
import { projectSortSchema, projectStatusSchema } from "@/schemas/project";

export const metadata: Metadata = { title: "Projects" };

// Per-user data must never be statically rendered or shared in a cache.
export const dynamic = "force-dynamic";

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const query = await searchParams;
  const user = await guardPage(() => requireSession(), { returnTo: "/projects" });

  const status = projectStatusSchema.catch("active").parse(query.status);
  const sort = projectSortSchema.catch("updated-desc").parse(query.sort);

  // Membership is the whole of it: a project you have no role in is a project
  // you cannot see, and there is no wider role that could grant them all.
  const { items, nextCursor } = await listProjects({
    visibleProjectIds: await listAccessibleProjectIds(user.id),
    viewerId: user.id,
    status,
    sort,
  });

  // Invitations follow the person: one to a project they cannot see yet still
  // has to be reachable from the only page they can.
  const invitations = await listPendingInvitationsForEmail(user.email);

  return (
    <ProjectDashboard
      invitations={invitations}
      projects={items}
      nextCursor={nextCursor}
      status={status}
      sort={sort}
      // Anyone signed in may start one. A project is the top of the tree, so
      // there is nothing above it to grant the right to create one.
      canCreate
    />
  );
}
