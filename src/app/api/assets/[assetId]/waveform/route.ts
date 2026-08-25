import { ERROR_CODES, notFound } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { streamMedia } from "@/server/http/stream";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The waveform strip an audio timeline is drawn against. */
export async function GET(request: Request, ctx: RouteContext<"/api/assets/[assetId]/waveform">) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");

    if (!asset.waveformKey) {
      throw notFound(ERROR_CODES.NOT_FOUND, "This version has no waveform");
    }

    return await streamMedia({
      storageKey: asset.waveformKey,
      request,
      // PNG, because the waveform is drawn white on transparent so the screen
      // can tint it to match the theme.
      contentType: "image/png",
      // Fixed for the life of the version, and fetched as soon as the timeline
      // is drawn, so it is worth keeping out of the way.
      cacheControl: "private, max-age=3600",
    });
  } catch (error) {
    return handleRouteError(error, { action: "asset.waveform" });
  }
}
