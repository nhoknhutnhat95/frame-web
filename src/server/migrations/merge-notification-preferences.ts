import "server-only";
import type { Db } from "mongodb";
import {
  PHASE2_COLLECTION_NAMES,
  type NotificationPreferenceDocument,
} from "@/server/db/collections";

/**
 * One row of notification preferences per person.
 *
 * There used to be one per person per workspace, and the unique index said so.
 * `drop-workspaces` removed the field but not the rows it had allowed, so a
 * person who had preferences in two workspaces can still have two rows — and
 * nothing that reads them knows that. `getMutedProjectIds` takes whichever row
 * `findOne` hands back and `setMutedProjectIds` upserts into whichever row it
 * matches, so the muting somebody set applies on some page loads and not
 * others.
 *
 * Merged rather than deleted. A muted project is something a person chose, and
 * the union of two lists loses none of those choices; picking a row and
 * dropping the other would silently un-mute whatever was only in the loser.
 *
 * Runs before the unique index is created, because the index cannot be built
 * over duplicates — and a `createIndex` that fails leaves the old constraint in
 * place, which is the shape of failure where nothing looks wrong.
 */
export async function mergeDuplicatePreferences(db: Db): Promise<number> {
  const preferences = db.collection<NotificationPreferenceDocument>(
    PHASE2_COLLECTION_NAMES.notificationPreferences,
  );

  const duplicated = await preferences
    .aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$userId", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  let removed = 0;

  for (const { _id: userId } of duplicated) {
    // Newest last, so the row that survives is the one most recently written.
    const rows = await preferences.find({ userId }).sort({ updatedAt: 1 }).toArray();
    const survivor = rows[rows.length - 1];

    const muted = new Map(
      rows.flatMap((row) => (row.mutedProjectIds ?? []).map((id) => [id.toHexString(), id])),
    );

    await preferences.updateOne(
      { _id: survivor._id },
      { $set: { mutedProjectIds: [...muted.values()], updatedAt: new Date() } },
    );
    const result = await preferences.deleteMany({
      userId,
      _id: { $ne: survivor._id },
    });
    removed += result.deletedCount;
  }

  return removed;
}
