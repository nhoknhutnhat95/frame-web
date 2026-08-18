import { redirect } from "next/navigation";

/** The dashboard lives under /w/[workspaceSlug]; this resolves the default one. */
export default function RootPage() {
  redirect("/home");
}
