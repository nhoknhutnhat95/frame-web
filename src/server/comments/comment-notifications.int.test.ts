import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  nameUser,
  reloadVideo,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  commentsCollection,
  notificationsCollection,
  projectMembersCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { requireSession } from "@/server/auth/session";
import { announceComment, type AnnouncedComment } from "@/server/comments/comment-notifications";
import { createShareLink } from "@/server/share/share-service";
import { performTransition } from "@/server/workflow/workflow-service";
import { POST as postComment } from "@/app/api/assets/[assetId]/comments/route";
import { POST as postGuestComment } from "@/app/api/review/[token]/comments/route";

/**
 * Who hears of a comment (D149).
 *
 * The people it concerns — whoever made the version and the card, whoever is
 * already in its conversation, whoever it is waiting on — and nobody who could
 * not read it: an internal note never reaches a client, and a client hears
 * nothing of a version they were never handed.
 */

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSession: vi.fn(),
}));

describe("who hears of a comment", () => {
  let project: ProjectDocument;
  let owner: { userId: string };
  let creator: TestActor;
  let reviewer: TestActor;
  let otherReviewer: TestActor;
  let client: TestActor;
  let viewer: TestActor;
  let video: VideoDocument;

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
    otherReviewer = await addProjectMember(project, ["internal_reviewer"]);
    client = await addProjectMember(project, ["client_reviewer"]);
    viewer = await addProjectMember(project, ["viewer"]);
    for (const [actor, name] of [
      [creator, "Minh"],
      [reviewer, "Lan"],
      [otherReviewer, "Hoa"],
      [client, "Bảo"],
    ] as const) {
      await nameUser(actor.userId, name);
    }
    video = await makeVideo(project, {
      createdBy: creator.userId,
      title: "Phim quảng cáo",
      internalReviewerIds: [reviewer.userId],
      clientReviewerIds: [client.userId],
    });
  });

  async function version(
    workflowStatus: VideoVersionWorkflowStatus,
    sentToClient: boolean,
    uploadedBy = creator.userId,
  ): Promise<AssetVersionDocument> {
    const made = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy,
      workflowStatus,
    });
    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: made._id },
      { $set: { clientSubmittedAt: sentToClient ? new Date() : null } },
    );
    return made;
  }

  /** Somebody already in the version's conversation. */
  async function hasCommented(on: AssetVersionDocument, userId: string) {
    const comments = await commentsCollection();
    const now = new Date();
    await comments.insertOne({
      _id: new ObjectId(),
      projectId: project._id,
      assetId: on._id,
      author: { type: "user", userId },
      body: "Trước đó",
      timeMs: 0,
      visibility: "project",
      audience: "client",
      status: "open",
      annotation: null,
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      resolvedAt: null,
      resolvedBy: null,
    });
  }

  function said(by: TestActor, overrides: Partial<AnnouncedComment> = {}): AnnouncedComment {
    return {
      id: new ObjectId().toHexString(),
      body: "Cắt ngắn đoạn mở",
      audience: "internal",
      author: { userId: by.userId, isClient: by === client },
      ...overrides,
    };
  }

  /** What the comment notifications said, leaving out the workflow's own. */
  async function told(on: AssetVersionDocument) {
    const notifications = await notificationsCollection();
    const rows = await notifications
      .find({ assetId: on._id, dedupeKey: { $regex: "^comment:" } })
      .toArray();
    return {
      who: rows.map((row) => row.recipientId).sort(),
      rows,
    };
  }

  const sorted = (...actors: { userId: string }[]) => actors.map((actor) => actor.userId).sort();

  it("tells whoever made the version and whoever it waits on, not its author", async () => {
    const v1 = await version("pending_internal_review", false);

    await announceComment(v1._id, said(otherReviewer));

    const { who, rows } = await told(v1);
    // The maker of the work, and the internal reviewer the card names.
    expect(who).toEqual(sorted(creator, reviewer));
    expect(rows[0]).toMatchObject({
      type: "comment.created",
      title: "Bình luận mới",
      body: 'Hoa bình luận về v1 của "Phim quảng cáo": “Cắt ngắn đoạn mở”',
    });
  });

  it("asks everyone who may review when the card names nobody", async () => {
    video = await makeVideo(project, { createdBy: creator.userId, title: "Phim quảng cáo" });
    const v1 = await version("pending_internal_review", false);

    await announceComment(v1._id, said(creator));

    // The people told it was waiting on them: the internal reviewers, and the
    // project's admin, who may decide there too.
    expect((await told(v1)).who).toEqual(sorted(owner, reviewer, otherReviewer));
  });

  it("asks every client when the card names none", async () => {
    video = await makeVideo(project, { createdBy: creator.userId, title: "Phim quảng cáo" });
    const v1 = await version("pending_client_review", true);

    await announceComment(v1._id, said(reviewer, { audience: "client" }));

    expect((await told(v1)).who).toEqual(sorted(creator, client));
  });

  it("tells whoever uploaded the version as well as whoever made the card", async () => {
    const editor = await addProjectMember(project, ["content_creator"]);
    const v1 = await version("internal_changes_requested", false, editor.userId);

    await announceComment(v1._id, said(reviewer));

    expect((await told(v1)).who).toEqual(sorted(creator, editor));
  });

  it("tells everyone already in the conversation", async () => {
    const v1 = await version("internal_changes_requested", false);
    await hasCommented(v1, otherReviewer.userId);

    await announceComment(v1._id, said(creator));

    expect((await told(v1)).who).toEqual(sorted(otherReviewer));
  });

  it("never tells a client of an internal note, even one in the conversation", async () => {
    const v1 = await version("pending_client_review", true);
    await hasCommented(v1, client.userId);

    await announceComment(v1._id, said(reviewer));

    const { who } = await told(v1);
    expect(who).not.toContain(client.userId);
    expect(who).toContain(creator.userId);
  });

  it("tells the client of a note the team writes for them", async () => {
    const v1 = await version("pending_client_review", true);

    await announceComment(v1._id, said(reviewer, { audience: "client" }));

    expect((await told(v1)).who).toEqual(sorted(creator, client));
  });

  it("tells a client nothing of a version never handed to them", async () => {
    const v1 = await version("pending_internal_review", false);
    // Written while they were on the team; they are a client now.
    await hasCommented(v1, client.userId);

    await announceComment(v1._id, said(reviewer, { audience: "client" }));

    expect((await told(v1)).who).toEqual(sorted(creator));
  });

  it("stops asking the client once they have answered", async () => {
    const v1 = await version("client_changes_requested", true);

    await announceComment(v1._id, said(reviewer, { audience: "client" }));

    // Not waiting on them any more, and they wrote nothing on it.
    expect((await told(v1)).who).toEqual(sorted(creator));
  });

  it("says a client's first answer stopped the clock, to the internal reviewers too", async () => {
    const v1 = await version("pending_client_review", true);

    await announceComment(
      v1._id,
      said(client, { audience: "client", isFirstClientResponse: true }),
    );

    const { who, rows } = await told(v1);
    expect(who).toEqual(sorted(creator, reviewer));
    expect(rows[0]).toMatchObject({ type: "review.client_comment", title: "Khách đã góp ý" });
    expect(rows[0].body).toMatch(/Việc tự động duyệt tạm dừng cho tới khi họ quyết\.$/);
  });

  it("calls a client's later comment just that", async () => {
    const v1 = await version("pending_client_review", true);

    await announceComment(v1._id, said(client, { audience: "client" }));

    const { rows } = await told(v1);
    expect(rows[0]).toMatchObject({ title: "Khách bình luận" });
    expect(rows[0].body).toBe('Bảo bình luận về v1 của "Phim quảng cáo": “Cắt ngắn đoạn mở”');
  });

  it("passes a client's note on a version being revised to whoever is revising it", async () => {
    const v1 = await version("superseded", true);
    const reviser = await addProjectMember(project, ["content_creator"]);
    await version("pending_internal_review", false, reviser.userId);

    await announceComment(v1._id, said(client, { audience: "client" }));

    const { who, rows } = await told(v1);
    expect(who).toEqual(sorted(creator, reviser));
    expect(rows[0]).toMatchObject({ title: "Khách góp ý thêm" });
    expect(rows[0].body).toContain("trong lúc đội đang sửa");
  });

  it("passes the team's own notes on a version being revised along too", async () => {
    const v1 = await version("superseded", true);
    const reviser = await addProjectMember(project, ["content_creator"]);
    await version("pending_internal_review", false, reviser.userId);

    await announceComment(v1._id, said(reviewer));

    const { who, rows } = await told(v1);
    expect(who).toEqual(sorted(creator, reviser));
    expect(rows[0]).toMatchObject({ title: "Bình luận mới" });
  });

  it("treats a reopened version the client had as one being revised", async () => {
    const v1 = await version("draft", true);

    await announceComment(v1._id, said(client, { audience: "client" }));

    const { who, rows } = await told(v1);
    expect(who).toEqual(sorted(creator));
    expect(rows[0]).toMatchObject({ title: "Khách góp ý thêm" });
  });

  it("does not call it being revised once the newer version has reached them", async () => {
    const v1 = await version("superseded", true);
    const reviser = await addProjectMember(project, ["content_creator"]);
    await version("pending_client_review", true, reviser.userId);

    await announceComment(v1._id, said(client, { audience: "client" }));

    const { who, rows } = await told(v1);
    expect(rows[0]).toMatchObject({ title: "Khách bình luận" });
    expect(who).not.toContain(reviser.userId);
  });

  it("tells the team of a guest's comment on a share link", async () => {
    const v1 = await version("pending_client_review", true);

    await announceComment(v1._id, {
      id: new ObjectId().toHexString(),
      body: "Nhạc hơi to",
      audience: "public",
      author: { guestName: "Anh Tuấn" },
    });

    const { who, rows } = await told(v1);
    expect(who).toEqual(sorted(creator, client));
    expect(rows[0]).toMatchObject({
      type: "comment.created",
      title: "Góp ý qua link chia sẻ",
      body: 'Anh Tuấn bình luận về v1 của "Phim quảng cáo": “Nhạc hơi to”',
      actorId: null,
    });
  });

  it("tells nobody who has left the project", async () => {
    const v1 = await version("internal_changes_requested", false);
    await hasCommented(v1, otherReviewer.userId);
    const members = await projectMembersCollection();
    await members.deleteOne({ projectId: project._id, userId: otherReviewer.userId });

    await announceComment(v1._id, said(reviewer));

    expect((await told(v1)).who).toEqual(sorted(creator));
  });

  it("tells each person once, however often it is asked", async () => {
    const v1 = await version("pending_internal_review", false);
    const comment = said(otherReviewer);

    await announceComment(v1._id, comment);
    await announceComment(v1._id, comment);

    expect((await told(v1)).who).toEqual(sorted(creator, reviewer));
  });

  it("quotes a long comment on one line, cut short", async () => {
    const v1 = await version("pending_internal_review", false);

    await announceComment(
      v1._id,
      said(otherReviewer, { body: `Dòng một\n\n${"chữ ".repeat(60)}` }),
    );

    const { rows } = await told(v1);
    const quoted = rows[0].body.split(": “")[1];
    expect(quoted).not.toContain("\n");
    expect(quoted.endsWith("…”")).toBe(true);
    expect([...quoted.slice(0, -1)].length).toBeLessThanOrEqual(100);
  });

  it("leaves out a viewer, who neither made it nor is asked to look", async () => {
    const v1 = await version("pending_internal_review", false);

    await announceComment(v1._id, said(otherReviewer));

    expect((await told(v1)).who).not.toContain(viewer.userId);
  });

  describe("from the routes", () => {
    it("tells the team of a member's comment", async () => {
      const v1 = await version("pending_internal_review", false);
      vi.mocked(requireSession).mockResolvedValue({
        id: otherReviewer.userId,
        name: "Hoa",
        username: "hoa",
        image: null,
      });

      const response = await postComment(
        new Request(`http://localhost/api/assets/${v1._id.toHexString()}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "Màu hơi ấm", timeMs: 0, audience: "internal" }),
        }),
        { params: Promise.resolve({ assetId: v1._id.toHexString() }) },
      );
      expect(response.status).toBe(201);

      const { who, rows } = await told(v1);
      expect(who).toEqual(sorted(creator, reviewer));
      expect(rows[0].title).toBe("Bình luận mới");
    });

    it("says so when a client's first answer comes in", async () => {
      // Driven the whole way, so the round has a clock for the answer to stop.
      const made = await makeVersion(project, video, { uploadedBy: creator.userId });
      const submitted = await performTransition({
        video,
        version: made,
        action: "submit_internal",
        actor: { userId: creator.userId, roles: creator.roles, isProjectAdmin: false },
      });
      const { version: v1 } = await performTransition({
        video,
        version: submitted.version,
        action: "internal_approve",
        actor: { userId: reviewer.userId, roles: reviewer.roles, isProjectAdmin: false },
      });
      vi.mocked(requireSession).mockResolvedValue({
        id: client.userId,
        name: "Bảo",
        username: "bao",
        image: null,
      });

      const response = await postComment(
        new Request(`http://localhost/api/assets/${v1._id.toHexString()}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "Đổi nhạc nền", timeMs: 0, audience: "client" }),
        }),
        { params: Promise.resolve({ assetId: v1._id.toHexString() }) },
      );
      expect(response.status).toBe(201);

      const { who, rows } = await told(v1);
      expect(who).toEqual(sorted(creator, reviewer));
      expect(rows[0]).toMatchObject({ type: "review.client_comment", title: "Khách đã góp ý" });
    });

    it("tells the team of a guest's comment on a share link", async () => {
      const v1 = await version("pending_client_review", true);
      const link = await createShareLink({
        asset: v1,
        permission: "comment",
        expiresAt: null,
        createdBy: creator.userId,
        appUrl: "http://localhost",
      });

      const response = await postGuestComment(
        new Request(`http://localhost/api/review/${link.token}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: "Nhạc hơi to", timeMs: 0, guestName: "Anh Tuấn" }),
        }),
        { params: Promise.resolve({ token: link.token }) },
      );
      expect(response.status).toBe(201);

      const { who, rows } = await told(v1);
      expect(who).toContain(creator.userId);
      expect(rows[0].title).toBe("Góp ý qua link chia sẻ");
    });
  });
});
