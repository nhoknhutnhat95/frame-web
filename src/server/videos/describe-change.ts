import "server-only";
import { ObjectId } from "mongodb";
import { tagsCollection, type VideoDocument } from "@/server/db/collections";
import type { ActivityAction } from "@/server/activity/activity-service";
import { listed } from "@/server/activity/wording";

/**
 * What an edit actually did, in the words somebody reading the log would use.
 *
 * Every edit used to be filed as `Updated "IMG_7402"` — the same line whether a
 * title was fixed, a reviewer swapped or a tag put on. Two of them in a row,
 * which is what putting on two tags produces, said nothing at all about what
 * had happened.
 *
 * The summary is written here rather than in the route because it is the only
 * thing the activity feed and the audit log have to go on: neither stores the
 * old values, so a line that does not say what changed cannot be made to say it
 * afterwards.
 */

export interface VideoChange {
  action: ActivityAction;
  summary: string;
}

interface Changes {
  title?: string;
  description?: string;
  tagIds?: string[];
  internalReviewerIds?: string[];
  clientReviewerIds?: string[];
  lifecycleStatus?: "active" | "archived";
  folderId?: unknown;
  /** Where it went, when this change moved it. Null is the top level. */
  destinationName?: string | null;
}

/** Tag names for a set of ids, in the order the ids were given. */
async function namesOf(projectId: ObjectId, ids: ObjectId[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const tags = await tagsCollection();
  const found = await tags.find({ projectId, _id: { $in: ids } }).toArray();
  const byId = new Map(found.map((tag) => [tag._id.toHexString(), tag.name]));
  return ids.map((id) => byId.get(id.toHexString())).filter((name): name is string => name != null);
}

export async function describeVideoChange(
  before: VideoDocument,
  after: VideoDocument,
  changes: Changes,
): Promise<VideoChange> {
  const title = after.title;

  if (changes.lifecycleStatus) {
    const archived = changes.lifecycleStatus === "archived";
    return {
      action: archived ? "video.archived" : "video.restored",
      summary: archived ? `Archived "${title}"` : `Restored "${title}"`,
    };
  }

  // Tags first, and on their own action: it is the one edit anybody in the
  // project may make, so it is also the one the log carries most of.
  if (changes.tagIds !== undefined) {
    const had = new Set(before.tagIds.map((id) => id.toHexString()));
    const has = new Set(after.tagIds.map((id) => id.toHexString()));

    const added = await namesOf(
      after.projectId,
      after.tagIds.filter((id) => !had.has(id.toHexString())),
    );
    const removed = await namesOf(
      after.projectId,
      before.tagIds.filter((id) => !has.has(id.toHexString())),
    );

    const parts: string[] = [];
    if (added.length > 0) parts.push(`Tagged "${title}" ${listed(added)}`);
    if (removed.length > 0) {
      parts.push(
        added.length > 0
          ? `and took off ${listed(removed)}`
          : `Took ${listed(removed)} off "${title}"`,
      );
    }

    return {
      action: "video.tags_changed",
      // A request that sends the same tags back changes nothing, and saying so
      // beats a line claiming an edit that did not happen.
      summary: parts.length > 0 ? parts.join(" ") : `Left the tags on "${title}" as they were`,
    };
  }

  if (changes.title !== undefined && before.title !== after.title) {
    return { action: "video.renamed", summary: `Renamed "${before.title}" to "${title}"` };
  }

  if (changes.internalReviewerIds !== undefined || changes.clientReviewerIds !== undefined) {
    const stages = [
      changes.internalReviewerIds !== undefined ? "internal" : null,
      changes.clientReviewerIds !== undefined ? "client" : null,
    ].filter((stage): stage is string => stage != null);
    return {
      action: "video.renamed",
      summary: `Changed the ${listed(stages)} reviewers on "${title}"`,
    };
  }

  if (changes.description !== undefined) {
    return { action: "video.renamed", summary: `Rewrote the description of "${title}"` };
  }

  if (changes.folderId !== undefined) {
    return {
      action: "video.moved",
      summary: changes.destinationName
        ? `Moved "${title}" into "${changes.destinationName}"`
        : `Moved "${title}" to the top level`,
    };
  }

  return { action: "video.renamed", summary: `Updated "${title}"` };
}
