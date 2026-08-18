import { redirect } from "next/navigation";
import { resolveDefaultWorkspace } from "@/server/workspaces/queries";

/** Entry point after sign-in: sends the user to their default workspace. */
export default async function HomePage() {
  const workspace = await resolveDefaultWorkspace();
  redirect(`/w/${workspace.slug}`);
}
