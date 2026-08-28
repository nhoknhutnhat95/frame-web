import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { notificationPreferencesCollection } from "@/server/db/collections";
import { getMutedProjectIds } from "@/server/notifications/notification-service";
import { mergeDuplicatePreferences } from "@/server/migrations/merge-notification-preferences";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { createIndexes } from "@/server/db/indexes";

/**
 * Two rows of preferences for one person.
 *
 * There used to be one row per person per workspace, and the unique index said
 * so. `drop-workspaces` removed the field but not the rows, so a person who had
 * preferences in two workspaces can still have two — and nothing reading them
 * knows: `getMutedProjectIds` takes whichever row comes back first, so muting
 * applies on some page loads and not others.
 *
 * Merged rather than resolved by picking one, because a muted project is
 * something a person chose and the union keeps all of those choices.
 */

const USER = "user-with-two-rows";
const ALPHA = new ObjectId();
const BETA = new ObjectId();

/**
 * The state the migration is written for.
 *
 * The unique index has to come off first — with it in place these two rows
 * cannot exist, which is the whole point of adding it and exactly why the
 * duplicates have to be dealt with before it goes on.
 */
async function twoRowsForOnePerson() {
  const preferences = await notificationPreferencesCollection();
  await preferences.dropIndex("notification_preferences_user").catch(() => undefined);
  await preferences.insertMany([
    {
      _id: new ObjectId(),
      userId: USER,
      mutedProjectIds: [ALPHA],
      createdAt: new Date("2025-01-01"),
      updatedAt: new Date("2025-01-01"),
    },
    {
      _id: new ObjectId(),
      userId: USER,
      mutedProjectIds: [BETA],
      createdAt: new Date("2025-06-01"),
      updatedAt: new Date("2025-06-01"),
    },
  ]);
}

describe("preferences left behind by the workspaces that owned them", () => {
  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("become one row", async () => {
    await twoRowsForOnePerson();

    const removed = await mergeDuplicatePreferences(await getDb());

    expect(removed).toBe(1);
    const preferences = await notificationPreferencesCollection();
    expect(await preferences.countDocuments({ userId: USER })).toBe(1);
  });

  it("keeps every project either row had muted", async () => {
    await twoRowsForOnePerson();

    await mergeDuplicatePreferences(await getDb());

    // Picking a row and dropping the other would un-mute whichever project was
    // only on the loser — a preference somebody set, quietly reversed.
    const muted = (await getMutedProjectIds(USER)).map((id) => id.toHexString());
    expect(muted.sort()).toEqual([ALPHA.toHexString(), BETA.toHexString()].sort());
  });

  it("leaves a person who only ever had one row alone", async () => {
    const preferences = await notificationPreferencesCollection();
    await preferences.insertOne({
      _id: new ObjectId(),
      userId: "tidy-user",
      mutedProjectIds: [ALPHA],
      createdAt: new Date("2025-01-01"),
      updatedAt: new Date("2025-01-01"),
    });

    expect(await mergeDuplicatePreferences(await getDb())).toBe(0);
    expect((await getMutedProjectIds("tidy-user")).map((id) => id.toHexString())).toEqual([
      ALPHA.toHexString(),
    ]);
  });
});

describe("the index that keeps them from splitting again", () => {
  beforeAll(async () => {
    await ensureTestDatabase();
    // Put back what the tests above take off, the way a deployment would.
    await createIndexes(await getDb());
  });

  it("is keyed on the person, and on nothing that no longer exists", async () => {
    const preferences = await notificationPreferencesCollection();
    const unique = (await preferences.indexes()).filter((index) => index.unique);

    expect(unique.map((index) => index.key)).toEqual([{ userId: 1 }]);
  });

  it("refuses a second row for the same person", async () => {
    const preferences = await notificationPreferencesCollection();
    const row = {
      userId: "one-row-only",
      mutedProjectIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await preferences.insertOne({ _id: new ObjectId(), ...row });
    await expect(preferences.insertOne({ _id: new ObjectId(), ...row })).rejects.toThrow();
  });
});
