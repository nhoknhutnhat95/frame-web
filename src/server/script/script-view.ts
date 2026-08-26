import "server-only";
import { ObjectId } from "mongodb";
import {
  assetsCollection,
  videosCollection,
  type AssetVersionDocument,
  type VideoDocument,
} from "@/server/db/collections";
import { idToString, serializeAsset } from "@/server/db/serialize";
import { mediaKindOf } from "@/lib/media-kind";
import { resolveScriptSourceFor } from "@/server/script/script-link";
import { isClientVisibleStatus } from "@/server/workflow/transition-policy";
import type { ScriptSourceDto } from "@/types/workflow-dto";

/**
 * The script a piece of work is to be read against.
 *
 * A cut, a voiceover or a still is reviewed with the words beside it, so the
 * review screen carries the script it was made from. Which one that is comes
 * from the version's own `scriptAssetId` — recorded when it was uploaded and
 * deliberately frozen. A script gets rewritten, and a cut made from the
 * approved v2 must not start showing v5 because somebody revised the words
 * afterwards; the reviewer would be marking the cut against a document nobody
 * shot from.
 *
 * Anything uploaded before that link existed has none, and falls back to
 * resolving the card's approved script — the same rule the link itself was
 * written with.
 *
 * Null when there is nothing to show: a script has no script of its own, and a
 * card that never came from one has nothing to point at.
 */
export async function scriptSourceFor(
  video: VideoDocument,
  version: AssetVersionDocument | null,
  options: { clientOnly: boolean },
): Promise<ScriptSourceDto | null> {
  if (version && mediaKindOf(version) === "script") return null;

  const assets = await assetsCollection();

  const candidates: ObjectId[] = [];
  if (version?.scriptAssetId) candidates.push(version.scriptAssetId);
  const resolved = await resolveScriptSourceFor(video._id);
  if (resolved && !candidates.some((id) => id.equals(resolved))) candidates.push(resolved);

  for (const candidate of candidates) {
    const found = await assets.findOne({ _id: candidate, status: { $ne: "deleted" } });
    if (!found) continue;

    const script = found as AssetVersionDocument;
    // A client reviewer sees a script only once it has reached them. Opening a
    // panel onto an internal draft would disclose it just as surely as showing
    // the document itself would.
    if (options.clientOnly && !isClientVisibleStatus(script.workflowStatus)) continue;

    const videos = await videosCollection();
    const card = await videos.findOne({ _id: script.videoId }, { projection: { title: 1 } });

    return {
      asset: serializeAsset(script),
      videoId: idToString(script.videoId),
      title: card?.title ?? "Script",
      versionNumber: script.versionNumber,
      isApproved: script.workflowStatus === "approved",
    };
  }

  return null;
}
