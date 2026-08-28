import { ObjectId } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureTestDatabase } from "@/test/helpers/db";
import { NAME_COLLATION } from "@/server/db/collation";
import { closeMongoClient, getDb } from "@/server/db/mongodb";

/**
 * Whether the indexes answer the questions the app actually asks.
 *
 * An index that is missing shows up as a slow page. An index that is one key
 * short does not show up at all: the planner picks it, scans it, and then sorts
 * the result in memory anyway. `explain` says so and nothing else does — which
 * is how the two indexes D099 added to stop the board sorting in memory sat
 * there for a release not stopping it.
 *
 * The trailing `_id` is the key in question. `sortSpec` appends it so that rows
 * sharing a sort value still come back in one order, so the sort every listing
 * asks for is `{ field, _id }`, and an index that stops at `field` cannot
 * supply it.
 *
 * Shapes rather than fixtures: what is being asserted is the plan, and the
 * planner works from the query and the indexes, not from the rows. So these run
 * against an empty collection on purpose — there is nothing to keep in step.
 */

const PROJECT = new ObjectId();
const OTHER = new ObjectId();

/** The "next page" half of a keyset, which is where a wrong index hurts most. */
function keyset(field: string, value: unknown) {
  return { $or: [{ [field]: { $lt: value } }, { [field]: value, _id: { $lt: OTHER } }] };
}

interface Listing {
  what: string;
  collection: string;
  filter: Record<string, unknown>;
  sort: Record<string, 1 | -1>;
  index: string;
  byName?: boolean;
}

const LISTINGS: Listing[] = [
  {
    what: "the board, newest first",
    collection: "videos",
    filter: { projectId: PROJECT, lifecycleStatus: "active" },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_listing",
  },
  {
    what: "the board's second page",
    collection: "videos",
    filter: {
      projectId: PROJECT,
      lifecycleStatus: "active",
      ...keyset("updatedAt", new Date("2026-01-01")),
    },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_listing",
  },
  {
    // Read backwards off the same index, which is why `_id` has to run the same
    // way as the key in front of it.
    what: "the board, oldest first",
    collection: "videos",
    filter: { projectId: PROJECT, lifecycleStatus: "active" },
    sort: { updatedAt: 1, _id: 1 },
    index: "videos_listing",
  },
  {
    what: "the board A–Z",
    collection: "videos",
    filter: { projectId: PROJECT, lifecycleStatus: "active" },
    sort: { title: 1, _id: 1 },
    index: "videos_listing_by_name",
    byName: true,
  },
  {
    what: "the board Z–A",
    collection: "videos",
    filter: { projectId: PROJECT, lifecycleStatus: "active" },
    sort: { title: -1, _id: -1 },
    index: "videos_listing_by_name",
    byName: true,
  },
  {
    what: "one folder",
    collection: "videos",
    filter: { projectId: PROJECT, folderId: OTHER, lifecycleStatus: "active" },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_by_folder",
  },
  {
    what: "one folder A–Z",
    collection: "videos",
    filter: { projectId: PROJECT, folderId: OTHER, lifecycleStatus: "active" },
    sort: { title: 1, _id: 1 },
    index: "videos_by_folder_name",
    byName: true,
  },
  {
    what: "filtered by tag",
    collection: "videos",
    filter: { projectId: PROJECT, tagIds: { $in: [OTHER] } },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_by_tag",
  },
  {
    what: "waiting on an internal reviewer",
    collection: "videos",
    filter: { projectId: PROJECT, internalReviewerIds: "user-1" },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_by_internal_reviewer",
  },
  {
    what: "waiting on a client reviewer",
    collection: "videos",
    filter: { projectId: PROJECT, clientReviewerIds: "user-1" },
    sort: { updatedAt: -1, _id: -1 },
    index: "videos_by_client_reviewer",
  },
  {
    what: "a project's activity",
    collection: "activity_logs",
    filter: { projectId: PROJECT },
    sort: { createdAt: -1, _id: -1 },
    index: "activity_by_project",
  },
  {
    what: "one asset's activity",
    collection: "activity_logs",
    filter: { videoId: PROJECT },
    sort: { createdAt: -1, _id: -1 },
    index: "activity_by_video",
  },
  {
    what: "somebody's notifications",
    collection: "notifications",
    filter: { recipientId: "user-1" },
    sort: { createdAt: -1, _id: -1 },
    index: "notifications_by_recipient",
  },
  {
    what: "the unread ones",
    collection: "notifications",
    filter: { recipientId: "user-1", readAt: null },
    sort: { createdAt: -1, _id: -1 },
    index: "notifications_unread",
  },
];

async function planFor(listing: Listing): Promise<{ index: string; sorted: boolean }> {
  const db = await getDb();
  const query = db.collection(listing.collection).find(listing.filter).sort(listing.sort);
  const explained = await (listing.byName ? query.collation(NAME_COLLATION) : query).explain(
    "queryPlanner",
  );

  const plan = JSON.stringify(explained.queryPlanner.winningPlan);
  return {
    index: plan.match(/"indexName":"([^"]+)"/)?.[1] ?? "none, a collection scan",
    sorted: plan.includes('"stage":"SORT"'),
  };
}

describe("what the planner does with each listing", () => {
  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await closeMongoClient();
  });

  for (const listing of LISTINGS) {
    it(`answers ${listing.what} from an index, in order`, async () => {
      const { index, sorted } = await planFor(listing);

      expect(index).toBe(listing.index);
      // The one that is easy to miss: an index chosen and then sorted on top of
      // is an index that is being used and is not helping.
      expect(sorted).toBe(false);
    });
  }
});

/**
 * Indexes for fields nothing reads any more.
 *
 * `workspaceId` is removed by the `drop-workspaces` migration and queried
 * nowhere since. An index left on it is not inert — it is written on every
 * update and offered to the planner on every read.
 */
describe("indexes for fields nothing queries", () => {
  beforeAll(async () => {
    await ensureTestDatabase();
  });

  it("are not created, on any collection", async () => {
    const db = await getDb();
    const survivors: string[] = [];

    for (const name of [
      "projects",
      "assets",
      "activity_logs",
      "videos",
      "notification_preferences",
    ]) {
      for (const index of await db.collection(name).indexes()) {
        if ("workspaceId" in index.key) survivors.push(`${name}.${index.name}`);
      }
    }

    expect(survivors, "indexes keyed on a field the app removed").toEqual([]);
  });
});
