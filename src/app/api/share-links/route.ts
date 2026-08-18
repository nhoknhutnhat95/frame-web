import { env } from "@/lib/env";
import { createShareLinkSchema } from "@/schemas/share-link";
import { requireAssetAccess } from "@/server/permissions/access";
import { createShareLink, listShareLinks } from "@/server/share/share-service";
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

    return jsonCreated(created);
  } catch (error) {
    return handleRouteError(error, { action: "share.create" });
  }
}
