import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";

export default async function RootPage() {
  const user = await getSessionUser();
  redirect(user ? "/projects" : "/sign-in");
}
