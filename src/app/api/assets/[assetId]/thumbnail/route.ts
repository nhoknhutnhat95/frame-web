import { mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { assetsCollection } from "@/server/db/collections";
import { requireAssetAccess } from "@/server/permissions/access";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { posterKey as buildPosterKey } from "@/server/storage/paths";
import { generatePoster } from "@/server/video/poster";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ atSeconds: z.number().min(0).max(24 * 60 * 60) }).strict();

/**
 * Replaces the version's poster with the frame somebody is looking at.
 *
 * Cut from the master rather than from whatever the player happened to be
 * streaming: a card should show the picture at full quality, not a still lifted
 * from a 480p copy. The frame is taken by the same code that made the original
 * poster, at a timestamp instead of a guess.
 */
export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/assets/[assetId]/thumbnail">,
) {
  try {
    const { assetId } = await ctx.params;
    const { atSeconds } = bodySchema.parse(await readJsonBody(request));

    // Changing what a card shows is editing the video, not watching it.
    const { asset } = await requireAssetAccess(assetId, "video.updateMetadata");

    if (!asset.storageKey || asset.status !== "ready") {
      throw new AppError(ERROR_CODES.ASSET_NOT_READY, "This asset is not ready yet", 409);
    }

    const storage = getMediaStorage();
    const posterStorageKey = buildPosterKey(
      asset.workspaceId.toHexString(),
      asset.projectId.toHexString(),
      asset._id.toHexString(),
    );
    const outputPath = storage.resolvePath(posterStorageKey);
    await mkdir(path.dirname(outputPath), { recursive: true });

    const created = await generatePoster({
      sourcePath: storage.resolvePath(asset.storageKey),
      outputPath,
      durationMs: asset.durationMs,
      atSeconds,
    });

    if (!created) {
      throw new AppError(
        ERROR_CODES.INTERNAL_ERROR,
        "That frame could not be saved as the thumbnail",
        500,
      );
    }

    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: asset._id },
      { $set: { posterKey: posterStorageKey, updatedAt: new Date() } },
    );

    // The file keeps its name, so anything holding the old URL would show the
    // old picture from cache. The caller is told to ask again.
    return jsonOk({ posterUrl: `/api/assets/${assetId}/poster?v=${Date.now()}` });
  } catch (error) {
    return handleRouteError(error, { action: "asset.thumbnail" });
  }
}
