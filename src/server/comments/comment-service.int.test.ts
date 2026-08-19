import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeAsset,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import type { AssetDocument, ProjectDocument } from "@/server/db/collections";
import {
  createComment,
  deleteComment,
  listComments,
  toggleResolveComment,
  updateComment,
} from "@/server/comments/comment-service";
import { AppError } from "@/lib/errors";

describe("comment service", () => {
  let workspace: TestWorkspace;
  let project: ProjectDocument;
  let asset: AssetDocument;

  /** Mirrors what commentViewerFor derives from a permission context. */
  const viewerFor = (userId: string | null, kind: "moderator" | "member" | "readonly") => ({
    userId,
    canModerate: kind === "moderator",
    canComment: kind !== "readonly",
  });

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    workspace = await makeWorkspace("owner", "c");
    project = await makeProject(workspace.workspaceId, workspace.userId);
    asset = await makeAsset(project, workspace.userId);
  });

  async function addComment(overrides: Partial<Parameters<typeof createComment>[0]> = {}) {
    return createComment({
      asset,
      author: { type: "user", userId: workspace.userId },
      body: "Looks good",
      timeMs: 2500,
      audience: "internal",
      annotation: null,
      viewer: viewerFor(workspace.userId, "moderator"),
      ...overrides,
    });
  }

  it("creates a comment and lists it in timeline order", async () => {
    await addComment({ body: "Second", timeMs: 5000 });
    await addComment({ body: "First", timeMs: 1000 });

    const timeline = await listComments({
      assetId: asset._id,
      viewer: viewerFor(workspace.userId, "moderator"),
      sort: "timeline",
    });
    expect(timeline.map((comment) => comment.body)).toEqual(["First", "Second"]);

    const newest = await listComments({
      assetId: asset._id,
      viewer: viewerFor(workspace.userId, "moderator"),
      sort: "newest",
    });
    expect(newest[0].body).toBe("First");
  });

  it("stores the timestamp exactly", async () => {
    // Sub-second precision must survive the round trip: a comment placed on a
    // specific frame has to come back on that frame.
    const created = await addComment({ timeMs: 9_150 });
    expect(created.timeMs).toBe(9_150);
  });

  it("rejects a timestamp beyond the video duration", async () => {
    // The asset fixture is 10 seconds long.
    await expect(addComment({ timeMs: 30_000 })).rejects.toBeInstanceOf(AppError);
  });

  it("allows a timestamp on the final frame within tolerance", async () => {
    const created = await addComment({ timeMs: 10_100 });
    expect(created.timeMs).toBe(10_100);
  });

  it("stores an annotation and returns it intact", async () => {
    const annotation = {
      version: 1 as const,
      shapes: [
        {
          id: "shape-1",
          type: "rect" as const,
          start: { x: 0.1, y: 0.2 },
          end: { x: 0.8, y: 0.9 },
          color: "#ff3ea5",
          strokeWidth: 3,
        },
      ],
    };

    const created = await addComment({ body: "", annotation });
    expect(created.annotation).toEqual(annotation);

    const [listed] = await listComments({
      assetId: asset._id,
      viewer: viewerFor(workspace.userId, "moderator"),
    });
    expect(listed.annotation?.shapes).toHaveLength(1);
  });

  it("treats an empty annotation as absent", async () => {
    const created = await addComment({ annotation: { version: 1, shapes: [] } });
    expect(created.annotation).toBeNull();
  });

  it("edits a comment and stamps editedAt", async () => {
    const created = await addComment();
    const updated = await updateComment(
      {
        commentId: ObjectId.createFromHexString(created.id),
        userId: workspace.userId,
        canModerate: true,
        canComment: true,
      },
      { body: "Changed my mind" },
    );

    expect(updated.body).toBe("Changed my mind");
    expect(updated.editedAt).not.toBeNull();
  });

  it("stops a commenter editing someone else's comment", async () => {
    const created = await addComment();
    const stranger = new ObjectId().toHexString();

    await expect(
      updateComment(
        {
          commentId: ObjectId.createFromHexString(created.id),
          userId: stranger,
          canModerate: false,
          canComment: true,
        },
        { body: "Hijacked" },
      ),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("lets an editor edit someone else's comment", async () => {
    const created = await addComment();
    const editor = new ObjectId().toHexString();

    const updated = await updateComment(
      {
        commentId: ObjectId.createFromHexString(created.id),
        userId: editor,
        canModerate: true,
        canComment: true,
      },
      { body: "Moderated" },
    );
    expect(updated.body).toBe("Moderated");
  });

  it("toggles resolve and back", async () => {
    const created = await addComment();
    const ctx = {
      commentId: ObjectId.createFromHexString(created.id),
      userId: workspace.userId,
      canModerate: true,
      canComment: true,
    };

    const resolved = await toggleResolveComment(ctx);
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolvedAt).not.toBeNull();

    const reopened = await toggleResolveComment(ctx);
    expect(reopened.status).toBe("open");
    expect(reopened.resolvedAt).toBeNull();
  });

  it("stops a viewer resolving anything", async () => {
    const created = await addComment();
    await expect(
      toggleResolveComment({
        commentId: ObjectId.createFromHexString(created.id),
        userId: workspace.userId,
        canModerate: false,
        canComment: false,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("deletes a comment", async () => {
    const created = await addComment();
    await deleteComment({
      commentId: ObjectId.createFromHexString(created.id),
      userId: workspace.userId,
      canModerate: true,
      canComment: true,
    });

    const remaining = await listComments({
      assetId: asset._id,
      viewer: viewerFor(workspace.userId, "moderator"),
    });
    expect(remaining).toHaveLength(0);
  });

  it("hides team-only comments from a public viewer", async () => {
    await addComment({ body: "Internal note", audience: "internal" });
    await addComment({ body: "Client visible", audience: "public" });

    const publicView = await listComments({
      assetId: asset._id,
      viewer: viewerFor(null, "member"),
      publicOnly: true,
    });

    expect(publicView.map((comment) => comment.body)).toEqual(["Client visible"]);
  });

  it("never lets an anonymous guest edit or delete a comment", async () => {
    await addComment({
      author: { type: "guest", name: "Client A" },
      body: "Please trim this shot",
      audience: "public",
    });

    const [guestComment] = await listComments({
      assetId: asset._id,
      viewer: viewerFor(null, "member"),
      publicOnly: true,
    });

    expect(guestComment.author.type).toBe("guest");
    expect(guestComment.author.name).toBe("Client A");
    // With no user id, nothing is ever "their own".
    expect(guestComment.canEdit).toBe(false);
    expect(guestComment.canDelete).toBe(false);
  });

  it("filters to open comments only", async () => {
    const first = await addComment({ body: "Open" });
    const second = await addComment({ body: "Done" });

    await toggleResolveComment({
      commentId: ObjectId.createFromHexString(second.id),
      userId: workspace.userId,
      canModerate: true,
      canComment: true,
    });

    const open = await listComments({
      assetId: asset._id,
      viewer: viewerFor(workspace.userId, "moderator"),
      status: "open",
    });
    expect(open.map((comment) => comment.id)).toEqual([first.id]);
  });
});
