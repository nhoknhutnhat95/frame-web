import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { makeVideo } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import { ratingsCollection, type ProjectDocument } from "@/server/db/collections";
import { clearRating, ratingFor, ratingsFor, setRating } from "@/server/videos/rating-service";
import { listVideos } from "@/server/videos/video-service";
import { AppError } from "@/lib/errors";

/**
 * Scores, and the average the row shows.
 *
 * The arithmetic is the whole feature, so what is worth pinning is the parts
 * that could silently be wrong: a second score from the same person replacing
 * their first rather than being counted twice, a withdrawal leaving the average
 * of the rest rather than dragging it toward zero, and "what did I give"
 * surviving a query that groups everybody together.
 */

describe("ratings", () => {
  let workspace: TestWorkspace;
  let project: ProjectDocument;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    workspace = await makeWorkspace("owner", "r");
    project = await makeProject(workspace.workspaceId, workspace.userId);
  });

  const newVideo = (title: string) =>
    makeVideo(project, { createdBy: workspace.userId, title });

  it("averages what everybody gave", async () => {
    const video = await newVideo("Averaged");
    await setRating({ video, userId: "ann", value: 5 });
    await setRating({ video, userId: "bob", value: 4 });
    await setRating({ video, userId: "cal", value: 3 });

    const summary = await ratingFor(video._id);
    expect(summary.average).toBe(4);
    expect(summary.count).toBe(3);
  });

  it("keeps a fractional average rather than rounding it away", async () => {
    const video = await newVideo("Fractional");
    await setRating({ video, userId: "ann", value: 4 });
    await setRating({ video, userId: "bob", value: 3 });

    // The screen decides how to draw 3.5; throwing away the half here would
    // make four ratings of 3 look the same as two of 3 and two of 4.
    expect((await ratingFor(video._id)).average).toBe(3.5);
  });

  it("replaces a person's own score instead of counting it twice", async () => {
    const video = await newVideo("Changed mind");
    await setRating({ video, userId: "ann", value: 2 });
    await setRating({ video, userId: "ann", value: 5 });

    const summary = await ratingFor(video._id, "ann");
    expect(summary.count).toBe(1);
    expect(summary.average).toBe(5);
    expect(summary.mine).toBe(5);

    // And only one row exists, which is what the unique index is for.
    const ratings = await ratingsCollection();
    expect(await ratings.countDocuments({ videoId: video._id })).toBe(1);
  });

  it("tells each person what they themselves gave", async () => {
    const video = await newVideo("Mine");
    await setRating({ video, userId: "ann", value: 5 });
    await setRating({ video, userId: "bob", value: 1 });

    expect((await ratingFor(video._id, "ann")).mine).toBe(5);
    expect((await ratingFor(video._id, "bob")).mine).toBe(1);
    // Somebody who has not rated sees the average and no score of their own.
    const stranger = await ratingFor(video._id, "cal");
    expect(stranger.mine).toBeNull();
    expect(stranger.average).toBe(3);
  });

  it("leaves the others alone when somebody withdraws", async () => {
    const video = await newVideo("Withdrawn");
    await setRating({ video, userId: "ann", value: 5 });
    await setRating({ video, userId: "bob", value: 3 });
    await clearRating({ videoId: video._id, userId: "ann" });

    const summary = await ratingFor(video._id, "ann");
    // Not 4, which is what storing a zero for Ann would have produced.
    expect(summary.average).toBe(3);
    expect(summary.count).toBe(1);
    expect(summary.mine).toBeNull();
  });

  it("says nobody has rated rather than nothing at all", async () => {
    const video = await newVideo("Unrated");
    const summary = await ratingFor(video._id, "ann");
    expect(summary).toEqual({ average: null, count: 0, mine: null });
  });

  it("refuses a score outside the scale", async () => {
    const video = await newVideo("Out of range");
    for (const value of [0, 6, -1, 2.5]) {
      await expect(setRating({ video, userId: "ann", value })).rejects.toBeInstanceOf(AppError);
    }
    expect((await ratingFor(video._id)).count).toBe(0);
  });

  it("summarises a whole page in one pass, without mixing videos up", async () => {
    const first = await newVideo("First");
    const second = await newVideo("Second");
    await setRating({ video: first, userId: "ann", value: 5 });
    await setRating({ video: second, userId: "ann", value: 1 });
    await setRating({ video: second, userId: "bob", value: 3 });

    const summaries = await ratingsFor([first._id, second._id], "ann");
    expect(summaries.get(first._id.toHexString())).toEqual({ average: 5, count: 1, mine: 5 });
    expect(summaries.get(second._id.toHexString())).toEqual({ average: 2, count: 2, mine: 1 });
  });

  it("reaches the card through the listing", async () => {
    const video = await newVideo("On a card");
    await setRating({ video, userId: "ann", value: 4 });
    await setRating({ video, userId: workspace.userId, value: 2 });

    const page = await listVideos({
      projectId: project._id,
      viewer: { userId: workspace.userId, projectRoles: ["project_admin"] },
    });
    const card = page.items.find((item) => item.title === "On a card")!;

    expect(card.rating.average).toBe(3);
    expect(card.rating.count).toBe(2);
    expect(card.rating.mine).toBe(2);
  });
});
