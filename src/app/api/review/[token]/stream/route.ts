import { ERROR_CODES, AppError } from "@/lib/errors";
import { shareTokenSchema } from "@/schemas/share-link";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { contentTypeForExtension, streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public stream. The token grants access to exactly one asset. */
async function handle(request: Request, rawToken: string) {
  const token = shareTokenSchema.parse(rawToken);
  const { asset } = await resolvePublicReviewAccess(token);

  if (!asset.storageKey || asset.status !== "ready") {
    throw new AppError(ERROR_CODES.ASSET_NOT_READY, "This video is not ready to play", 409);
  }

  return streamMedia({
    storageKey: asset.storageKey,
    request,
    contentType: contentTypeForExtension(asset.safeExtension),
  });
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
