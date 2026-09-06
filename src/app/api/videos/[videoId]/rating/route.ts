import { z } from "@/schemas/zod";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { assertCan } from "@/server/permissions/permission-service";
import {
  clearRating,
  MAX_RATING,
  MIN_RATING,
  ratingFor,
  setRating,
} from "@/server/videos/rating-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `null` withdraws a rating; a number sets one. */
const bodySchema = z
  .object({ value: z.number().int().min(MIN_RATING).max(MAX_RATING).nullable() })
  .strict();

/**
 * Scores a video out of five, as the person signed in.
 *
 * Everyone who may leave an opinion may leave this one, which is why it is
 * gated on `video.rate` rather than on editing the video: a client reviewer
 * cannot rename a cut and their score is the one most worth having.
 *
 * Returns the whole summary rather than an acknowledgement, so the row can
 * redraw the average without asking again — the number it shows depends on
 * everybody, not only on what was just sent.
 */
export async function PUT(request: Request, ctx: RouteContext<"/api/videos/[videoId]/rating">) {
  try {
    const { videoId } = await ctx.params;
    const { value } = bodySchema.parse(await readJsonBody(request));

    const context = await requireVideoContext(videoId, "video.view");
    assertCan(context, "video.rate");

    if (value == null) {
      await clearRating({ videoId: context.video._id, userId: context.user.id });
    } else {
      await setRating({ video: context.video, userId: context.user.id, value });
    }

    return jsonOk(await ratingFor(context.video._id, context.user.id));
  } catch (error) {
    return handleRouteError(error, { action: "video.rate" });
  }
}
