import "server-only";
import { ObjectId } from "mongodb";
import {
  assetsCollection,
  videosCollection,
  type AssetVersionDocument,
} from "@/server/db/collections";
import { mediaKindOf } from "@/lib/media-kind";

/**
 * Which script a piece of work came from.
 *
 * An asset made from a script traces back to it, so this is resolved when a
 * version is linked to its video and then stored. Storing it rather than
 * deriving it later is the whole point: a script gets rewritten, and a cut made
 * from the approved v2 must not start claiming to come from v5 because somebody
 * else revised the words afterwards.
 *
 * The approved script wins over a newer unapproved one. A draft rewrite sitting
 * in review is not what anybody shot from — the signed-off version is.
 */
export async function resolveScriptSourceFor(videoId: ObjectId): Promise<ObjectId | null> {
  const assets = await assetsCollection();

  // Every asset is its own card, so the script is not on this one — the card
  // points at the script's card instead. A card that points at nothing was
  // made from no script or predates the link, and its own versions are not
  // scripts — only media is asked about — so it answers null below.
  const videos = await videosCollection();
  const video = await videos.findOne({ _id: videoId }, { projection: { scriptVideoId: 1 } });
  const scriptCard = video?.scriptVideoId ?? videoId;

  const scripts = (await assets
    .find({ videoId: scriptCard, status: { $ne: "deleted" } })
    .sort({ versionNumber: -1 })
    .toArray()) as AssetVersionDocument[];

  const onlyScripts = scripts.filter((asset) => mediaKindOf(asset) === "script");
  if (onlyScripts.length === 0) return null;

  const approved = onlyScripts.find((asset) => asset.workflowStatus === "approved");
  return (approved ?? onlyScripts[0])._id;
}
