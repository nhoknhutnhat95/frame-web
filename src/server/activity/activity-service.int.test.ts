import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import { listActivity, recordActivity } from "@/server/activity/activity-service";
import { closeMongoClient } from "@/server/db/mongodb";
import { activityLogsCollection, type ProjectDocument } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";

/**
 * Paging the activity feed as a client reviewer.
 *
 * The feed's visibility rule is an `$or` — everything outside the client-only
 * projects, plus the client-visible events inside them — and so is the keyset
 * that finds the next page. Written into the same filter object one after the
 * other, the second replaced the first, and the one that lost was the cursor.
 *
 * Nothing about that looks broken. Each page comes back in perfect order; it is
 * the same page every time. So the test pages all the way through and asks
 * whether it saw every row once, which is the only question that catches it.
 *
 * Bounded, because the bug it was written for does not terminate.
 */

const ROWS = 5;
const PER_PAGE = 2;
const GIVE_UP_AFTER = 10;

describe("the activity feed, paged", () => {
  let owner: Awaited<ReturnType<typeof makeOwner>>;
  let project: ProjectDocument;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    owner = await makeOwner();
    project = await makeProject(owner.userId);

    for (let n = 1; n <= ROWS; n += 1) {
      await recordActivity({
        projectId: project._id,
        actor: { type: "user", userId: owner.userId },
        action: "video.created",
        entityType: "video",
        entityId: `entity-${n}`,
        summary: `Sự kiện ${n}`,
        clientVisible: true,
      });
    }
  });

  /** Every page, until there are none left or the feed stops making progress. */
  async function pageThrough(clientOnly?: Set<string>): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < GIVE_UP_AFTER; page += 1) {
      const result = await listActivity({
        projectId: project._id,
        visibleProjectIds: [project._id],
        clientOnlyProjectIds: clientOnly,
        limit: PER_PAGE,
        cursor,
      });

      seen.push(...result.items.map((item) => item.id));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }

    return seen;
  }

  it("hands every row to a client reviewer exactly once", async () => {
    const seen = await pageThrough(new Set([idToString(project._id)]));

    expect(seen).toHaveLength(ROWS);
    expect(new Set(seen).size).toBe(ROWS);
  });

  it("does the same for somebody who is not one", async () => {
    const seen = await pageThrough();

    expect(seen).toHaveLength(ROWS);
    expect(new Set(seen).size).toBe(ROWS);
  });

  /**
   * The visibility rule still has to be a rule.
   *
   * Combining it with the keyset must not weaken it — an internal event stays
   * unreadable in a project the viewer only sees as a client.
   *
   * Dated older than everything else on purpose. The feed is newest first, so a
   * freshly written row lands on the first page, which is the one page a broken
   * combination still filters correctly. Put where the second page has to reach
   * it, it catches a rule that survives only until the cursor appears.
   */
  it("still keeps an internal event out of a client reviewer's feed", async () => {
    await recordActivity({
      projectId: project._id,
      actor: { type: "user", userId: owner.userId },
      action: "video.created",
      entityType: "video",
      entityId: "internal-only",
      summary: "Chỉ nội bộ",
      clientVisible: false,
    });

    const activity = await activityLogsCollection();
    await activity.updateOne(
      { entityId: "internal-only" },
      { $set: { createdAt: new Date("2020-01-01T00:00:00.000Z") } },
    );

    const seen = await pageThrough(new Set([idToString(project._id)]));

    expect(seen).toHaveLength(ROWS);
  });
});
