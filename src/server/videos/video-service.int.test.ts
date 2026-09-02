import { idToString } from "@/server/db/serialize";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  nameUser,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  reviewRequestsCollection,
  videosCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { createComment } from "@/server/comments/comment-service";
import type { ProjectRole } from "@/server/db/collections";
import { countProjectQueue, listVideos } from "@/server/videos/video-service";
import { performTransition } from "@/server/workflow/workflow-service";
import { runDeadlinePass } from "@/server/workers/review-deadline-worker";
import { INTERNAL_REVIEW_TIMEOUT_HOURS } from "@/server/workflow/transition-policy";

/**
 * What a project card is built from.
 *
 * The card answers "which stage, and who is holding it up" without opening
 * anything, so these fields are the difference between a useful grid and a wall
 * of identical thumbnails. Each is derived rather than stored, which is exactly
 * why it is worth asserting.
 */

describe("video summaries for the project grid", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
  let reviewer: TestActor;
  let client: TestActor;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    owner = await makeOwner();
    project = await makeProject(owner.userId);

    creator = await addProjectMember(project, ["content_creator"]);
    reviewer = await addProjectMember(project, ["internal_reviewer"]);
    client = await addProjectMember(project, ["client_reviewer"]);

    await nameUser(creator.userId, "Chris");
    await nameUser(reviewer.userId, "Ivan");
    await nameUser(client.userId, "Clara");
  });

  const actorOf = (actor: TestActor) => ({
    userId: actor.userId,
    roles: actor.roles,
    isProjectAdmin: false,
  });

  /** A video whose current version has been driven to the given stage. */
  async function videoAt(stage: "draft" | "internal" | "changes" | "client" | "approved") {
    const video = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [reviewer.userId],
      clientReviewerIds: [client.userId],
      title: `Video ${stage}`,
    });
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    if (stage === "draft") return video;

    let current = await performTransition({
      video,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
      clientReviewType: "urgent",
    });
    if (stage === "internal") return video;

    if (stage === "changes") {
      await performTransition({
        video,
        version: current.version,
        action: "internal_request_changes",
        actor: actorOf(reviewer),
        note: "Trim the opening",
      });
      return video;
    }

    current = await performTransition({
      video,
      version: current.version,
      action: "internal_approve",
      actor: actorOf(reviewer),
    });
    if (stage === "client") return video;

    await performTransition({
      video,
      version: current.version,
      action: "client_approve",
      actor: actorOf(client),
    });
    return video;
  }

  /** Plants a comment on the video's current version. */
  async function commentOn(
    video: Awaited<ReturnType<typeof makeVideo>>,
    audience: "internal" | "client",
    body: string,
  ) {
    const videos = await videosCollection();
    const fresh = await videos.findOne({ _id: video._id });
    const assets = await assetsCollection();
    const asset = await assets.findOne({ _id: fresh!.currentAssetId! });

    await createComment({
      asset: asset!,
      author: { type: "user", userId: audience === "client" ? client.userId : reviewer.userId },
      body,
      timeMs: 0,
      audience,
      annotation: null,
      viewer: { userId: reviewer.userId, canModerate: true, canComment: true },
    });
  }

  const summaryFor = async (title: string) => {
    const page = await listVideos({ projectId: project._id, limit: 50 });
    const found = page.items.find((item) => item.title === title);
    if (!found) throw new Error(`No summary for ${title}`);
    return found;
  };

  /** The same summary, asked on behalf of somebody in particular. */
  const summaryAsSeenBy = async (
    title: string,
    viewer: { userId: string; projectRoles: ProjectRole[] },
  ) => {
    const page = await listVideos({ projectId: project._id, limit: 50, viewer });
    const found = page.items.find((item) => item.title === title);
    if (!found) throw new Error(`No summary for ${title}`);
    return found;
  };

  /* --- Who a stage is waiting on ---------------------------------------- */

  it("names the internal reviewers while it waits on them", async () => {
    await videoAt("internal");
    const summary = await summaryFor("Video internal");

    expect(summary.waitingOnIds).toEqual([reviewer.userId]);
    expect(summary.waitingOnNames).toEqual(["Ivan"]);
  });

  it("names the client reviewers once it moves to the client", async () => {
    await videoAt("client");
    const summary = await summaryFor("Video client");

    expect(summary.waitingOnIds).toEqual([client.userId]);
    expect(summary.waitingOnNames).toEqual(["Clara"]);
  });

  it("puts the ball back with the uploader on a draft or a change request", async () => {
    await videoAt("draft");
    await videoAt("changes");

    for (const title of ["Video draft", "Video changes"]) {
      const summary = await summaryFor(title);
      expect(summary.waitingOnIds, title).toEqual([creator.userId]);
      expect(summary.waitingOnNames, title).toEqual(["Chris"]);
    }
  });

  it("waits on nobody once it is approved", async () => {
    await videoAt("approved");
    const summary = await summaryFor("Video approved");
    expect(summary.waitingOnIds).toEqual([]);
  });

  it("returns an empty list when the video names no reviewer", async () => {
    // Meaningful rather than missing: anyone with the role may act, and the
    // card says so instead of inventing a name.
    const video = await makeVideo(project, { createdBy: creator.userId, title: "Unassigned" });
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    await performTransition({
      video,
      version,
      action: "submit_internal",
      actor: actorOf(creator),
    });

    const summary = await summaryFor("Unassigned");
    expect(summary.workflowStatus).toBe("pending_internal_review");
    expect(summary.waitingOnIds).toEqual([]);
    expect(summary.waitingOnNames).toEqual([]);
  });

  /* --- The same question asked of a whole project ------------------------ */

  it("counts only what is actually in review", async () => {
    await videoAt("draft");
    await videoAt("internal");
    await videoAt("changes");
    await videoAt("client");
    await videoAt("approved");

    const counts = await countProjectQueue(project._id, {
      userId: owner.userId,
      projectRoles: ["project_admin"],
    });

    // Three stages make up the queue. A draft has not been sent anywhere, and
    // approved work has left it.
    expect(counts.inReview).toBe(3);
  });

  it("counts whose turn it is per person, out of the same queue", async () => {
    await videoAt("internal");
    await videoAt("changes");
    await videoAt("client");

    const asReviewer = await countProjectQueue(project._id, {
      userId: reviewer.userId,
      projectRoles: ["internal_reviewer"],
    });
    expect(asReviewer).toEqual({ inReview: 3, waitingOnViewer: 1 });

    // The one that came back for changes is the uploader's to fix.
    const asCreator = await countProjectQueue(project._id, {
      userId: creator.userId,
      projectRoles: ["content_creator"],
    });
    expect(asCreator).toEqual({ inReview: 3, waitingOnViewer: 1 });

    const asClient = await countProjectQueue(project._id, {
      userId: client.userId,
      projectRoles: ["client_reviewer"],
    });
    expect(asClient).toEqual({ inReview: 3, waitingOnViewer: 1 });
  });

  it("reads the current version only, not what an older one was left at", async () => {
    const video = await videoAt("internal");

    // A new cut goes up while the old one is still marked as under review.
    // The card is a draft again, and nobody is waiting on anything.
    // Numbered here because `videoAt` handed back the document as it was
    // before the transitions, and its version count is one behind.
    await makeVersion(project, video, { uploadedBy: creator.userId, versionNumber: 2 });

    const counts = await countProjectQueue(project._id, {
      userId: reviewer.userId,
      projectRoles: ["internal_reviewer"],
    });
    expect(counts).toEqual({ inReview: 0, waitingOnViewer: 0 });
  });

  /* --- Whose turn it is, as the header counts it ------------------------- */

  it("does not count a draft as waiting on the person who uploaded it", async () => {
    await videoAt("draft");
    const summary = await summaryAsSeenBy("Video draft", {
      userId: creator.userId,
      projectRoles: ["content_creator"],
    });

    // The card still names them — a draft really is theirs to submit — but it
    // is not queued work, and the header's count sits next to a button that
    // opens the review queue, which has no group that could show it.
    expect(summary.waitingOnIds).toEqual([creator.userId]);
    expect(summary.isWaitingOnViewer).toBe(false);
  });

  it("counts a change request as waiting on the person who has to fix it", async () => {
    await videoAt("changes");
    const summary = await summaryAsSeenBy("Video changes", {
      userId: creator.userId,
      projectRoles: ["content_creator"],
    });
    expect(summary.isWaitingOnViewer).toBe(true);
  });

  it("counts an unassigned review for anyone who holds the role", async () => {
    // The case the old count missed entirely. Nobody is named, so it read the
    // empty list as "waiting on nobody" — while being exactly the work a
    // reviewer needed to do, and the only thing in the queue.
    const video = await makeVideo(project, { createdBy: creator.userId, title: "Open stage" });
    const version = await makeVersion(project, video, { uploadedBy: creator.userId });
    await performTransition({ video, version, action: "submit_internal", actor: actorOf(creator) });

    const asReviewer = await summaryAsSeenBy("Open stage", {
      userId: reviewer.userId,
      projectRoles: ["internal_reviewer"],
    });
    expect(asReviewer.waitingOnIds).toEqual([]);
    expect(asReviewer.isWaitingOnViewer).toBe(true);

    // A project admin may decide at that stage too.
    const asAdmin = await summaryAsSeenBy("Open stage", {
      userId: reviewer.userId,
      projectRoles: ["project_admin"],
    });
    expect(asAdmin.isWaitingOnViewer).toBe(true);

    // The client's turn has not come, and the uploader's has passed.
    const asClient = await summaryAsSeenBy("Open stage", {
      userId: client.userId,
      projectRoles: ["client_reviewer"],
    });
    expect(asClient.isWaitingOnViewer).toBe(false);

    const asCreator = await summaryAsSeenBy("Open stage", {
      userId: creator.userId,
      projectRoles: ["content_creator"],
    });
    expect(asCreator.isWaitingOnViewer).toBe(false);
  });

  it("counts a named reviewer only, once somebody is assigned", async () => {
    await videoAt("internal");

    const named = await summaryAsSeenBy("Video internal", {
      userId: reviewer.userId,
      projectRoles: ["internal_reviewer"],
    });
    expect(named.isWaitingOnViewer).toBe(true);

    // Assignment narrows: another reviewer holding the same role is not the
    // one being waited on.
    const other = await summaryAsSeenBy("Video internal", {
      userId: client.userId,
      projectRoles: ["internal_reviewer"],
    });
    expect(other.isWaitingOnViewer).toBe(false);
  });

  it("waits on nobody at all once it is approved", async () => {
    await videoAt("approved");
    for (const roles of [["internal_reviewer"], ["client_reviewer"], ["project_admin"]] as const) {
      const summary = await summaryAsSeenBy("Video approved", {
        userId: reviewer.userId,
        projectRoles: [...roles],
      });
      expect(summary.isWaitingOnViewer, roles.join()).toBe(false);
    }
  });

  /* --- The review deadline ----------------------------------------------- */

  it("carries the live client review deadline", async () => {
    await videoAt("client");
    const summary = await summaryFor("Video client");

    expect(summary.reviewClock).not.toBeNull();
    expect(summary.reviewClock?.stage).toBe("client");
    expect(summary.reviewClock?.isOverdue).toBe(false);
    expect(summary.reviewClock?.hasResponded).toBe(false);

    // Urgent is five hours, so the deadline is ahead of us and inside a day.
    const remaining = new Date(summary.reviewClock!.dueAt).getTime() - Date.now();
    expect(remaining).toBeGreaterThan(4 * 60 * 60 * 1000);
    expect(remaining).toBeLessThan(6 * 60 * 60 * 1000);
  });

  /**
   * The stage where running out of time does the most, and the one a card said
   * nothing about: internal review passing on its own does not merely go late,
   * it approves the version and hands it to the client.
   */
  it("carries the internal review deadline while it is the stage that is running", async () => {
    await videoAt("internal");
    const summary = await summaryFor("Video internal");

    expect(summary.reviewClock?.stage).toBe("internal");
    expect(summary.reviewClock?.isOverdue).toBe(false);

    // `videoAt` submits urgent, and urgent now shortens this stage too — it was
    // a flat day here, which left an urgent asset waiting one before its five
    // hours with the client began.
    const hours = INTERNAL_REVIEW_TIMEOUT_HOURS.urgent;
    const remaining = new Date(summary.reviewClock!.dueAt).getTime() - Date.now();
    expect(remaining).toBeGreaterThan((hours - 1) * 60 * 60 * 1000);
    expect(remaining).toBeLessThan((hours + 1) * 60 * 60 * 1000);
    expect(hours).toBeLessThan(INTERNAL_REVIEW_TIMEOUT_HOURS.standard);
  });

  /**
   * What the server had left when it answered, which is what the screen draws
   * before it has a clock of its own — on the server, and again on the first
   * pass of hydration, where a number worked out from the browser's clock
   * would not match the HTML it is hydrating.
   */
  it("says how long was left when it answered, agreeing with the deadline", async () => {
    await videoAt("client");
    const clock = (await summaryFor("Video client")).reviewClock!;

    const impliedNow = new Date(clock.dueAt).getTime() - clock.msRemaining;
    expect(Math.abs(impliedNow - Date.now())).toBeLessThan(60_000);
  });

  it("reports a passed deadline as overdue", async () => {
    const video = await videoAt("client");
    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { videoId: video._id, status: "pending" },
      { $set: { dueAt: new Date(Date.now() - 60_000) } },
    );

    const summary = await summaryFor("Video client");
    expect(summary.reviewClock?.isOverdue).toBe(true);
    expect(summary.reviewClock!.msRemaining).toBeLessThan(0);
  });

  it("has no deadline where nothing is counting", async () => {
    await videoAt("draft");
    await videoAt("changes");
    await videoAt("approved");

    // A draft, a version sent back, and one that is finished are all waiting on
    // a person rather than on a clock. Inventing a deadline for them would be
    // a number the server would never act on.
    for (const title of ["Video draft", "Video changes", "Video approved"]) {
      expect((await summaryFor(title)).reviewClock, title).toBeNull();
    }
  });

  /* --- The pace it is reviewed at ---------------------------------------- */

  /**
   * Carried from the moment of upload, at every stage, because that is what
   * makes it something a board can be grouped by. A field that only existed
   * while the work was with the client would empty the urgent group exactly
   * when the urgency still mattered.
   */
  it("carries the pace at every stage, including before anything is submitted", async () => {
    await videoAt("draft");
    await videoAt("internal");
    await videoAt("client");

    // `videoAt` submits urgent; a draft was never submitted, so it holds
    // whatever the upload asked for, and this one asked for nothing.
    expect((await summaryFor("Video draft")).reviewPriority).toBe("standard");
    expect((await summaryFor("Video internal")).reviewPriority).toBe("urgent");
    expect((await summaryFor("Video client")).reviewPriority).toBe("urgent");
  });

  /* --- The open-feedback count ------------------------------------------- */

  it("counts every open comment for an internal viewer", async () => {
    const video = await videoAt("client");
    await commentOn(video, "internal", "Colour pass needed");
    await commentOn(video, "client", "Can we see an alternate ending?");

    expect((await summaryFor("Video client")).unresolvedFeedbackCount).toBe(2);
  });

  it("hides the internal thread from a client reviewer, count included", async () => {
    // A badge reading "2" tells a client there is internal discussion just as
    // surely as showing them the comments would.
    const video = await videoAt("client");
    await commentOn(video, "internal", "Colour pass needed");
    await commentOn(video, "client", "Can we see an alternate ending?");

    const page = await listVideos({
      projectId: project._id,
      limit: 50,
      clientVisibleOnly: true,
    });
    const summary = page.items.find((item) => item.title === "Video client")!;

    expect(summary.unresolvedFeedbackCount).toBe(1);
  });

  /* --- Automatic versus human approval ----------------------------------- */

  it("does not mark a human approval as automatic", async () => {
    await videoAt("approved");
    const summary = await summaryFor("Video approved");

    expect(summary.workflowStatus).toBe("approved");
    expect(summary.isAutoApproved).toBe(false);
  });

  it("marks an approval the worker made as automatic", async () => {
    const video = await videoAt("client");

    const requests = await reviewRequestsCollection();
    await requests.updateOne(
      { videoId: video._id, status: "pending" },
      { $set: { dueAt: new Date(Date.now() - 60_000) } },
    );

    // The real worker pass, not a hand-written status.
    const result = await runDeadlinePass();
    expect(result.autoApproved).toBe(1);

    const summary = await summaryFor("Video client");
    expect(summary.workflowStatus).toBe("approved");
    // The difference between "the client approved this" and "nobody looked".
    expect(summary.isAutoApproved).toBe(true);
    expect(summary.reviewClock).toBeNull();
  });

  /* --- The order they come back in --------------------------------------- */

  /**
   * Two cards whose alphabetical order and recency deliberately disagree.
   *
   * The dates are stamped rather than left to the clock: two inserts a line
   * apart can share a millisecond, and then whichever order came back would
   * have proved nothing.
   */
  async function twoCardsOutOfStep() {
    const videos = await videosCollection();

    const first = await makeVideo(project, { createdBy: creator.userId, title: "Aardvark cut" });
    await makeVersion(project, first, { uploadedBy: creator.userId });
    const second = await makeVideo(project, { createdBy: creator.userId, title: "Zebra cut" });
    await makeVersion(project, second, { uploadedBy: creator.userId });

    await videos.updateOne({ _id: first._id }, { $set: { updatedAt: new Date("2024-01-01") } });
    await videos.updateOne({ _id: second._id }, { $set: { updatedAt: new Date("2024-06-01") } });
  }

  const titlesOf = async (sort?: string) => {
    const page = await listVideos({ projectId: project._id, limit: 50, sort });
    return page.items.map((item) => item.title);
  };

  it("orders by name A–Z when nothing asked for an order", async () => {
    await twoCardsOutOfStep();

    expect(await titlesOf()).toEqual(["Aardvark cut", "Zebra cut"]);
  });

  it("falls back to that same default for a sort it does not recognise", async () => {
    await twoCardsOutOfStep();

    // The board labels an unrecognised sort with the default; answering it here
    // with a different order is how a screen and its API quietly disagree.
    expect(await titlesOf("by-vibes")).toEqual(["Aardvark cut", "Zebra cut"]);
  });

  it("still orders by recency when recency is what was asked for", async () => {
    await twoCardsOutOfStep();

    expect(await titlesOf("updated-desc")).toEqual(["Zebra cut", "Aardvark cut"]);
  });

  /**
   * What A→Z means once the names are not all ASCII capitals.
   *
   * Mongo compares bytes unless told otherwise, and bytes are not an alphabet:
   * every capital sorts before every lowercase, and every Vietnamese letter
   * after the whole of ASCII. On a Vietnamese board that puts `Ánh` past
   * `Zebra`, at the end of a list somebody is scanning alphabetically. D099
   * shipped this knowingly; these hold the fix.
   */
  const MIXED = ["Zebra", "apple", "Ánh", "IMG_7402", "đá", "Bình", "Ăn"];

  async function boardOfMixedNames() {
    for (const title of MIXED) {
      const video = await makeVideo(project, { createdBy: creator.userId, title });
      await makeVersion(project, video, { uploadedBy: creator.userId });
    }
  }

  it("reads as an alphabet rather than as bytes", async () => {
    await boardOfMixedNames();

    // Vietnamese order: a, ă, â, b … d, đ … and case is not a difference.
    expect(await titlesOf("name-asc")).toEqual([
      "Ánh",
      "apple",
      "Ăn",
      "Bình",
      "đá",
      "IMG_7402",
      "Zebra",
    ]);
  });

  it("reverses into the same alphabet, not a different one", async () => {
    await boardOfMixedNames();

    expect(await titlesOf("name-desc")).toEqual([
      "Zebra",
      "IMG_7402",
      "đá",
      "Bình",
      "Ăn",
      "apple",
      "Ánh",
    ]);
  });

  /**
   * The half of this that is easy to get wrong.
   *
   * Paging is a keyset: the next page asks for everything after the last title
   * of this one. That comparison has to be made in the same alphabet as the
   * sort, or the boundary falls in a different place than the ordering does and
   * the rows in between are never returned by any page. It goes unnoticed
   * because each page is in order on its own.
   */
  it("hands the same alphabet to the cursor, so no row falls between pages", async () => {
    await boardOfMixedNames();

    const seen: string[] = [];
    let cursor: string | null = null;

    do {
      const page = await listVideos({
        projectId: project._id,
        limit: 2,
        sort: "name-asc",
        cursor: cursor ?? undefined,
      });
      seen.push(...page.items.map((item) => item.title));
      cursor = page.nextCursor;
    } while (cursor);

    // Both halves matter. Against the unpaged answer, because a cursor that
    // disagrees with the sort is the bug; and against the alphabet written out,
    // because otherwise the two would agree about being wrong together.
    expect(seen).toEqual(await titlesOf("name-asc"));
    expect(seen).toEqual(["Ánh", "apple", "Ăn", "Bình", "đá", "IMG_7402", "Zebra"]);
  });

  /**
   * What "case is not a difference" costs, and what pays for it.
   *
   * Under this collation `apple` and `Apple` compare equal, so the sort cannot
   * separate them and the keyset filter's `>` would exclude both. What saves it
   * is the `_id` tie-break the cursor carries — which is load-bearing precisely
   * here and nowhere else on this board, since two names equal under the
   * collation is the only way a sort value repeats.
   *
   * Paged one at a time so every boundary is a boundary between two of them.
   */
  it("loses neither of two names that differ only in case", async () => {
    for (const title of ["apple", "Apple", "Banana"]) {
      const video = await makeVideo(project, { createdBy: creator.userId, title });
      await makeVersion(project, video, { uploadedBy: creator.userId });
    }

    const seen: string[] = [];
    let cursor: string | null = null;

    do {
      const page = await listVideos({
        projectId: project._id,
        limit: 1,
        sort: "name-asc",
        cursor: cursor ?? undefined,
      });
      seen.push(...page.items.map((item) => item.title));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen.slice().sort()).toEqual(["Apple", "Banana", "apple"]);
  });

  /**
   * Paging a board that has been searched.
   *
   * The search is an `$or` across the title and the description, and so is the
   * keyset that finds the next page. Assigned into the same filter one after
   * the other, the search replaced the cursor and every "load more" answered
   * with the first page again — in perfect order, which is what made it
   * invisible.
   *
   * Bounded, because the bug this was written for does not terminate.
   */
  it("hands every match to a searched board exactly once", async () => {
    for (const title of ["Cut một", "Cut hai", "Cut ba", "Cut bốn", "Cut năm", "Bản khác"]) {
      const video = await makeVideo(project, { createdBy: creator.userId, title });
      await makeVersion(project, video, { uploadedBy: creator.userId });
    }

    const seen: string[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 10; page += 1) {
      const result = await listVideos({
        projectId: project._id,
        search: "Cut",
        sort: "name-asc",
        limit: 2,
        cursor,
      });
      seen.push(...result.items.map((item) => item.title));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }

    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen).not.toContain("Bản khác");
  });

  /**
   * Whether a card can be watched, for a master no browser plays.
   *
   * Processing status alone cannot say: an HEVC version is fully processed the
   * moment its poster exists and has nothing to show until the worker has made
   * a copy. So the summary answers a different question, and these hold each
   * of its three answers against the state that produces it.
   */
  describe("playback of an HEVC version", () => {
    async function hevcVersion(fields: Record<string, unknown>) {
      const video = await makeVideo(project, { createdBy: creator.userId, title: "Phone clip" });
      const version = await makeVersion(project, video, { uploadedBy: creator.userId });
      const assets = await assetsCollection();
      await assets.updateOne(
        { _id: version._id },
        {
          $set: {
            videoCodec: "hevc",
            originalPlayable: false,
            renditionStatus: "pending",
            renditions: [],
            ...fields,
          },
        },
      );
      const page = await listVideos({ projectId: project._id, limit: 50 });
      return page.items.find((item) => item.id === idToString(video._id))!;
    }

    it("is preparing while the copies are still being made", async () => {
      const item = await hevcVersion({});

      expect(item.processingStatus).toBe("ready");
      expect(item.playback).toBe("preparing");
      expect(item.processingError).toBeNull();
    });

    it("is unplayable, with a reason, once the copies could not be made", async () => {
      const item = await hevcVersion({ renditionStatus: "error" });

      expect(item.playback).toBe("unplayable");
      expect(item.processingError).toContain("Không dựng được bản phát được");
    });

    it("is ready the moment one copy exists", async () => {
      const item = await hevcVersion({
        renditionStatus: "done",
        renditions: [{ height: 360, width: 640, byteSize: 1, storageKey: "k/rendition-360.mp4" }],
      });

      expect(item.playback).toBe("ready");
      expect(item.processingError).toBeNull();
    });
  });
});
