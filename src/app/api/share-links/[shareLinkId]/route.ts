import { ObjectId } from "mongodb";
import { ERROR_CODES, notFound } from "@/lib/errors";
import { requireAssetAccess } from "@/server/permissions/access";
import { shareLinksCollection } from "@/server/db/collections";
import { revokeShareLink } from "@/server/share/share-service";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, noContent } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/share-links/[shareLinkId]">,
) {
  try {
    const { shareLinkId } = await ctx.params;
    if (!ObjectId.isValid(shareLinkId)) {
      throw notFound(ERROR_CODES.SHARE_LINK_NOT_FOUND, "Không tìm thấy link chia sẻ");
    }

    // Permission comes from the asset the link points at.
    const links = await shareLinksCollection();
    const link = await links.findOne({ _id: new ObjectId(shareLinkId) });
    if (!link) throw notFound(ERROR_CODES.SHARE_LINK_NOT_FOUND, "Không tìm thấy link chia sẻ");

    const { asset, user } = await requireAssetAccess(link.assetId, "share.manage");
    await revokeShareLink(link._id, user.id);

    // Revoking is what closes that door again, so it belongs on the record
    // just as much as opening it.
    await recordActivity({
      projectId: link.projectId,
      assetId: link.assetId,
      actor: { type: "user", userId: user.id },
      action: "share.revoked",
      entityType: "share",
      entityId: shareLinkId,
      summary: `Thu hồi link chia sẻ của "${asset.displayName}"`,
    });

    return noContent();
  } catch (error) {
    return handleRouteError(error, { action: "share.revoke" });
  }
}
