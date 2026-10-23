import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  reloadVideo,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  activityLogsCollection,
  videosCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { requireSession } from "@/server/auth/session";
import { listVideos } from "@/server/videos/video-service";
import { discardAbandonedCards, discardEmptyVideo } from "@/server/upload/version-upload";
import { POST as createCard } from "@/app/api/projects/[projectId]/videos/route";
import {
  DELETE as deleteCard,
  GET as readCard,
  PATCH as updateCard,
} from "@/app/api/videos/[videoId]/route";

/**
 * Cards that are only a web address (D154).
 *
 * A script kept somewhere else sits on the board as a card that opens it in a
 * new tab. It has no versions, which is what keeps it from every client and
 * every review — and what a clean-up of abandoned uploads must not mistake
 * it for.
 */

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSession: vi.fn(),
}));

const SCRIPT_URL = "https://docs.google.com/document/d/abc123/edit";

describe("link cards", () => {
  let project: ProjectDocument;
  let creator: TestActor;
  let viewer: TestActor;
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
    project = await makeProject((await makeOwner()).userId);
    creator = await addProjectMember(project, ["content_creator"]);
    viewer = await addProjectMember(project, ["viewer"]);
    client = await addProjectMember(project, ["client_reviewer"]);
    signIn(creator);
  });

  function signIn(actor: TestActor) {
    vi.mocked(requireSession).mockResolvedValue({
      id: actor.userId,
      name: "Minh",
      username: `user-${actor.userId.slice(-6)}`,
      image: null,
    });
  }

  async function add(body: Record<string, unknown>) {
    return createCard(
      new Request(`http://localhost/api/projects/${project._id.toHexString()}/videos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ projectId: project._id.toHexString() }) },
    );
  }

  async function update(videoId: ObjectId, body: Record<string, unknown>) {
    return updateCard(
      new Request(`http://localhost/api/videos/${videoId.toHexString()}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ videoId: videoId.toHexString() }) },
    );
  }

  async function board(clientVisibleOnly = false) {
    const page = await listVideos({
      projectId: project._id,
      clientVisibleOnly,
      limit: 50,
      viewer: { userId: creator.userId, projectRoles: creator.roles },
    });
    return page.items;
  }

  async function onlyLink() {
    const videos = await videosCollection();
    const card = await videos.findOne({ projectId: project._id, link: { $ne: null } });
    if (!card) throw new Error("no link card");
    return card;
  }

  it("puts a script link on the board, named, with nowhere to review it", async () => {
    const response = await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL, folderId: "root" });
    expect(response.status).toBe(201);

    const [card] = await board();
    expect(card).toMatchObject({
      title: "Kịch bản tập 1",
      link: { url: SCRIPT_URL, host: "docs.google.com" },
      workflowStatus: null,
      currentVersionId: null,
    });

    const activity = await activityLogsCollection();
    expect(await activity.findOne({ action: "video.created" })).toMatchObject({
      summary: 'Thêm link kịch bản "Kịch bản tập 1"',
    });
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["ftp://files.example.com/script.docx"],
    ["docs.google.com/document/d/abc123"],
    [`https://example.com/${"a".repeat(2100)}`],
  ])("refuses %s as an address", async (linkUrl) => {
    const response = await add({ title: "Kịch bản", linkUrl });

    expect(response.status).toBe(422);
    expect(await board()).toEqual([]);
  });

  it("is added only by somebody who may add content", async () => {
    signIn(viewer);

    const response = await add({ title: "Kịch bản", linkUrl: SCRIPT_URL });

    expect(response.status).toBe(403);
    expect(await board()).toEqual([]);
  });

  it("never reaches a client", async () => {
    await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL });

    expect(await board(true)).toEqual([]);

    // Nor by its own address.
    const id = (await onlyLink())._id.toHexString();
    signIn(client);
    const response = await readCard(new Request(`http://localhost/api/videos/${id}`), {
      params: Promise.resolve({ videoId: id }),
    });
    expect(response.status).toBe(404);
  });

  it("takes a new address, and says so in the log", async () => {
    await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL });
    const card = await onlyLink();

    const response = await update(card._id, {
      title: "Kịch bản tập 1",
      linkUrl: "https://docs.google.com/document/d/xyz789/edit",
    });

    expect(response.status).toBe(200);
    expect((await reloadVideo(card._id)).link).toEqual({
      url: "https://docs.google.com/document/d/xyz789/edit",
    });
    const activity = await activityLogsCollection();
    expect(await activity.findOne({ action: "video.renamed" })).toMatchObject({
      summary: 'Đổi link của "Kịch bản tập 1"',
    });
  });

  it("refuses an address on a card that holds a file", async () => {
    const video = await makeVideo(project, { createdBy: creator.userId });
    await makeVersion(project, await reloadVideo(video._id), { uploadedBy: creator.userId });

    const response = await update(video._id, { linkUrl: SCRIPT_URL });

    expect(response.status).toBe(409);
    expect((await reloadVideo(video._id)).link ?? null).toBeNull();
  });

  it("is deleted whole by whoever added it", async () => {
    await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL });
    const card = await onlyLink();

    const response = await deleteCard(
      new Request(`http://localhost/api/videos/${card._id.toHexString()}`, { method: "DELETE" }),
      { params: Promise.resolve({ videoId: card._id.toHexString() }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ removed: "asset" });
    expect(await board()).toEqual([]);
  });

  describe("the clean-up of abandoned uploads", () => {
    it("leaves a link alone, and still clears an upload that never finished", async () => {
      await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL });
      const link = await onlyLink();
      const abandoned = await makeVideo(project, { createdBy: creator.userId });

      const discarded = await discardAbandonedCards(new Date(Date.now() + 60_000));

      expect(discarded).toBe(1);
      const videos = await videosCollection();
      expect(await videos.findOne({ _id: link._id })).not.toBeNull();
      expect(await videos.findOne({ _id: abandoned._id })).toBeNull();
    });

    it("leaves a link alone when asked about it by name", async () => {
      await add({ title: "Kịch bản tập 1", linkUrl: SCRIPT_URL });
      const link = await onlyLink();

      await discardEmptyVideo(link._id);

      const videos = await videosCollection();
      expect(await videos.findOne({ _id: link._id })).not.toBeNull();
    });
  });
});
