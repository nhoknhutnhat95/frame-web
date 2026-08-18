import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Better Auth owns every /api/auth/* path (sign-up, sign-in, sign-out, session). */
async function handler(request: Request) {
  const auth = await getAuth();
  const handlers = toNextJsHandler(auth);
  return request.method === "GET" ? handlers.GET(request) : handlers.POST(request);
}

export { handler as GET, handler as POST };
