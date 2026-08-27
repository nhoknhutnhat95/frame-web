import { ERROR_CODES, AppError } from "@/lib/errors";
import { shareTokenSchema } from "@/schemas/share-link";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { contentTypeForExtension, streamMedia } from "@/server/http/stream";
import { pickRendition } from "@/server/video/pick-rendition";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public stream. The token grants access to exactly one asset. */
async function handle(request: Request, rawToken: string) {
  const token = shareTokenSchema.parse(rawToken);
  const { asset } = await resolvePublicReviewAccess(token);

  if (!asset.storageKey || asset.status !== "ready") {
    throw new AppError(ERROR_CODES.ASSET_NOT_READY, "Nội dung này chưa sẵn sàng để phát", 409);
  }

  // The same parameter the signed-in route takes, resolved by the same
  // function: a guest and a member must not get different bytes for the same
  // request.
  const rendition = pickRendition(asset, new URL(request.url).searchParams.get("height"));

  return streamMedia({
    storageKey: rendition?.storageKey ?? asset.storageKey,
    request,
    contentType: rendition ? "video/mp4" : contentTypeForExtension(asset.safeExtension),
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
