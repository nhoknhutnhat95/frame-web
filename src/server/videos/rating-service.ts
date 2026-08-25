import "server-only";
import { ObjectId } from "mongodb";
import { validationFailed } from "@/lib/errors";
import { ratingsCollection, type VideoDocument } from "@/server/db/collections";

/**
 * Scoring a video out of five.
 *
 * Each person's score is stored separately and the row shows the average. A
 * single shared field would have been less work, and would let whoever rates
 * last quietly replace everyone before them — which in a tool where a client
 * and an internal reviewer look at the same cut is exactly the disagreement
 * worth keeping.
 *
 * Clearing a rating deletes the row rather than storing a zero, so "nobody has
 * rated this" and "somebody rated it nothing" stay different states and the
 * average is never dragged down by a withdrawal.
 */

export const MIN_RATING = 1;
export const MAX_RATING = 5;

export interface RatingSummary {
  /** Mean across everyone who rated, or null when nobody has. */
  average: number | null;
  count: number;
  /** What the person looking at it gave, if anything. */
  mine: number | null;
}

export const NO_RATING: RatingSummary = { average: null, count: 0, mine: null };

export async function setRating(input: {
  video: VideoDocument;
  userId: string;
  value: number;
}): Promise<void> {
  if (!Number.isInteger(input.value) || input.value < MIN_RATING || input.value > MAX_RATING) {
    throw validationFailed(`A rating is a whole number from ${MIN_RATING} to ${MAX_RATING}`);
  }

  const ratings = await ratingsCollection();
  const now = new Date();

  // Upsert against the unique index, so rating again replaces your score
  // rather than adding a second opinion from the same person.
  await ratings.updateOne(
    { videoId: input.video._id, userId: input.userId },
    {
      $set: { value: input.value, updatedAt: now },
      $setOnInsert: {
        _id: new ObjectId(),
        workspaceId: input.video.workspaceId,
        projectId: input.video.projectId,
        videoId: input.video._id,
        userId: input.userId,
        createdAt: now,
      },
    },
    { upsert: true },
  );
}

export async function clearRating(input: { videoId: ObjectId; userId: string }): Promise<void> {
  const ratings = await ratingsCollection();
  await ratings.deleteOne({ videoId: input.videoId, userId: input.userId });
}

/**
 * Averages for a page of videos, in one query rather than one per row.
 *
 * The viewer's own score comes from the same pass: it is already in the
 * documents being grouped, so pulling it out costs nothing and saves a second
 * round trip for the thing the stars actually need to highlight.
 */
export async function ratingsFor(
  videoIds: ObjectId[],
  viewerId?: string,
): Promise<Map<string, RatingSummary>> {
  const summaries = new Map<string, RatingSummary>();
  if (videoIds.length === 0) return summaries;

  const ratings = await ratingsCollection();
  const rows = await ratings
    .aggregate<{ _id: ObjectId; total: number; count: number; mine: number | null }>([
      { $match: { videoId: { $in: videoIds } } },
      {
        $group: {
          _id: "$videoId",
          total: { $sum: "$value" },
          count: { $sum: 1 },
          // $max ignores nulls, so this is the viewer's own score where they
          // have one and null where they do not — and there is only ever one
          // row per person, which the unique index guarantees.
          mine: {
            $max: { $cond: [{ $eq: ["$userId", viewerId ?? null] }, "$value", null] },
          },
        },
      },
    ])
    .toArray();

  for (const row of rows) {
    summaries.set(row._id.toHexString(), {
      average: row.count > 0 ? row.total / row.count : null,
      count: row.count,
      mine: row.mine ?? null,
    });
  }

  return summaries;
}

export async function ratingFor(
  videoId: ObjectId,
  viewerId?: string,
): Promise<RatingSummary> {
  const summaries = await ratingsFor([videoId], viewerId);
  return summaries.get(videoId.toHexString()) ?? NO_RATING;
}
