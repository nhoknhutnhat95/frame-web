import { env } from "@/lib/env";
import { createShareLinkSchema } from "@/schemas/share-link";
import { requireAssetAccess } from "@/server/permissions/access";
import { createShareLink, listShareLinks } from "@/server/share/share-service";
import { recordActivity } from "@/server/activity/activity-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";
import { badRequest } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const assetId = new URL(request.url).searchParams.get("assetId");
    if (!assetId) throw badRequest("assetId is required");

    const { asset } = await requireAssetAccess(assetId, "share.view");
    return jsonOk({ items: await listShareLinks(asset._id) });
  } catch (error) {
    return handleRouteError(error, { action: "share.list" });
  }
}

export async function POST(request: Request) {
  try {
    const input = createShareLinkSchema.parse(await readJsonBody(request));
    const { asset, user } = await requireAssetAccess(input.assetId, "share.manage");

    const created = await createShareLink({
      asset,
      permission: input.permission,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      createdBy: user.id,
      appUrl: env().PUBLIC_APP_URL,
    });

    // The one act here that reaches outside the system entirely: a link works
    // for whoever holds it, account or not. It had no line in the log at all.
    await recordActivity({
      projectId: asset.projectId,
      assetId: asset._id,
      actor: { type: "user", userId: user.id },
      action: "share.created",
      entityType: "share",
      entityId: created.id,
      summary: `Shared "${asset.displayName}" by link, ${
        input.permission === "comment" ? "with commenting" : "to view only"
      }${input.expiresAt ? ", expiring" : ""}`,
      metadata: { permission: input.permission },
    });

    return jsonCreated(created);
  } catch (error) {
    return handleRouteError(error, { action: "share.create" });
  }
}
