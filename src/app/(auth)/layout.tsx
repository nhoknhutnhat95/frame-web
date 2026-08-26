import { redirect } from "next/navigation";
import { Clapperboard } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { APP_NAME } from "@/lib/constants";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  // Signed-in users have no business on the sign-in screen.
  const user = await getSessionUser();
  if (user) redirect("/projects");

  return (
    <main className="flex min-h-svh items-center justify-center px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary">
            <Clapperboard className="size-5 text-primary-foreground" aria-hidden />
          </span>
          <span className="text-lg font-semibold tracking-tight">{APP_NAME}</span>
        </div>
        {children}
      </div>
    </main>
  );
}
