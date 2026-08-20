import { redirect } from "next/navigation";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { guardPage } from "@/server/http/page-guard";

export const dynamic = "force-dynamic";

/**
 * Stable permalink for a video.
 *
 * Notifications and activity records store `/videos/{id}` because they are
 * written by services that do not know the workspace slug. This resolves the
 * real path, re-checking access on the way, so a stored link never becomes a
 * back door.
 */
export default async function VideoPermalinkPage({
  params,
  searchParams,
}: PageProps<"/videos/[videoId]">) {
  const { videoId } = await params;
  const query = await searchParams;

  const context = await guardPage(() => requireVideoContext(videoId, "video.view"), {
    returnTo: `/videos/${videoId}`,
  });

  const version = typeof query.version === "string" ? `?version=${query.version}` : "";
  redirect(
    `/w/${context.workspace.slug}/projects/${context.project._id.toHexString()}/videos/${videoId}${version}`,
  );
}
