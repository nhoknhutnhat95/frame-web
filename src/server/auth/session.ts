import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { unauthorized } from "@/lib/errors";
import { getAuth } from "@/server/auth/auth";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

/**
 * Reads the session for the current request.
 *
 * `cache` dedupes this across a single render pass so a layout, a page and a
 * data helper all share one lookup.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const auth = await getAuth();
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session?.user) return null;
  return {
    id: String(session.user.id),
    name: session.user.name ?? "",
    email: session.user.email ?? "",
    image: session.user.image ?? null,
  };
});

/** Throws 401 when unauthenticated. Route handlers convert it to a response. */
export async function requireSession(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw unauthorized();
  return user;
}
