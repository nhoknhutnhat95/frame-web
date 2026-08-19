import { updateAssetSchema } from "@/schemas/asset";
import { requireAssetAccess } from "@/server/permissions/access";
import { deleteAsset, getAssetDto, renameAsset } from "@/server/assets/asset-service";
import { handleRouteError, jsonOk, noContent, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: RouteContext<"/api/assets/[assetId]">) {
  try {
    const { assetId } = await ctx.params;
    const { asset } = await requireAssetAccess(assetId, "video.view");
    return jsonOk(await getAssetDto(asset));
  } catch (error) {
    return handleRouteError(error, { action: "asset.get" });
  }
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/assets/[assetId]">) {
  try {
    const { assetId } = await ctx.params;
    const input = updateAssetSchema.parse(await readJsonBody(request));
    const { asset, user } = await requireAssetAccess(assetId, "video.updateMetadata");
    return jsonOk(await renameAsset(asset._id, input.displayName, user.id));
  } catch (error) {
    return handleRouteError(error, { action: "video.updateMetadata" });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/assets/[assetId]">) {
  try {
    const { assetId } = await ctx.params;
    const { asset, user } = await requireAssetAccess(assetId, "video.archive");
    await deleteAsset(asset, user.id);
    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "video.archive" });
  }
}
