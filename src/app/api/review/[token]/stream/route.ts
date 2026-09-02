import { shareTokenSchema } from "@/schemas/share-link";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { streamMedia } from "@/server/http/stream";
import { resolveStreamSource } from "@/server/video/pick-rendition";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public stream. The token grants access to exactly one asset. */
async function handle(request: Request, rawToken: string) {
  const token = shareTokenSchema.parse(rawToken);
  const { asset } = await resolvePublicReviewAccess(token);

  // The same parameter the signed-in route takes, resolved by the same
  // function: a guest and a member must not get different bytes for the same
  // request.
  const source = resolveStreamSource(asset, new URL(request.url).searchParams.get("height"));

  return streamMedia({ storageKey: source.storageKey, request, contentType: source.contentType });
}

export async function GET(request: Request, ctx: RouteContext<"/api/review/[token]/stream">) {
  try {
    const { token } = await ctx.params;
    return await handle(request, token);
  } catch (error) {
    return handleRouteError(error, { action: "review.stream" });
  }
}

export async function HEAD(request: Request, ctx: RouteContext<"/api/review/[token]/stream">) {
  try {
    const { token } = await ctx.params;
    return await handle(request, token);
  } catch (error) {
    return handleRouteError(error, { action: "review.stream.head" });
  }
}
