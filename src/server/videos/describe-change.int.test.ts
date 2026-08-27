import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import { makeVideo } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import type { ProjectDocument, VideoDocument } from "@/server/db/collections";
import { createTag } from "@/server/tags/tag-service";
import { describeVideoChange } from "@/server/videos/describe-change";

/**
 * What the activity feed and the audit log are told.
 *
 * Neither stores the old values, so a line that does not say what changed can
 * never be made to say it afterwards. Every edit used to arrive as
 * `Updated "IMG_7402"` — two of those in a row, which is what putting two tags
 * on produces, told a reader nothing whatsoever.
 */
describe("describing a change to an asset", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let video: VideoDocument;
  const tagIds = new Map<string, ObjectId>();

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    tagIds.clear();
    owner = await makeOwner();
    project = await makeProject(owner.userId);
    video = await makeVideo(project, { createdBy: owner.userId, title: "IMG_7402" });

    // Through the service rather than by hand: a fixture that writes the
    // document itself drifts from the shape the application actually stores.
    for (const name of ["Hero", "Teaser", "Behind the scenes"]) {
      const tag = await createTag({ project, name, color: "violet", createdBy: owner.userId });
      tagIds.set(name, tag._id);
    }
  });

  /** The same video with a different set of tags on it. */
  const withTags = (names: string[]): VideoDocument => ({
    ...video,
    tagIds: names.map((name) => tagIds.get(name)!),
  });

  it("names the tag that went on", async () => {
    const described = await describeVideoChange(withTags([]), withTags(["Hero"]), {
      tagIds: ["x"],
    });

    expect(described.action).toBe("video.tags_changed");
    expect(described.summary).toBe('Gắn thẻ Hero cho "IMG_7402"');
  });

  it("reads two tags as a sentence rather than a list", async () => {
    const described = await describeVideoChange(withTags([]), withTags(["Hero", "Teaser"]), {
      tagIds: ["x"],
    });
    expect(described.summary).toBe('Gắn thẻ Hero và Teaser cho "IMG_7402"');
  });

  it("names the tag that came off", async () => {
    const described = await describeVideoChange(withTags(["Hero"]), withTags([]), {
      tagIds: [],
    });
    expect(described.summary).toBe('Gỡ thẻ Hero khỏi "IMG_7402"');
  });

  it("says both halves when one goes on and another comes off", async () => {
    const described = await describeVideoChange(withTags(["Hero"]), withTags(["Teaser"]), {
      tagIds: ["x"],
    });
    expect(described.summary).toBe('Gắn thẻ Teaser cho "IMG_7402" và gỡ thẻ Hero');
  });

  it("does not claim an edit when the same tags are sent back", async () => {
    const described = await describeVideoChange(withTags(["Hero"]), withTags(["Hero"]), {
      tagIds: ["x"],
    });
    expect(described.summary).toBe('Giữ nguyên các thẻ của "IMG_7402"');
  });

  it("says what a title was before, which is the part a log cannot recover", async () => {
    const described = await describeVideoChange(
      video,
      { ...video, title: "Hero cut" },
      {
        title: "Hero cut",
      },
    );
    expect(described.action).toBe("video.renamed");
    expect(described.summary).toBe('Đổi tên "IMG_7402" thành "Hero cut"');
  });

  it("names the stage whose reviewers changed", async () => {
    expect((await describeVideoChange(video, video, { internalReviewerIds: [] })).summary).toBe(
      'Đổi người duyệt nội bộ của "IMG_7402"',
    );

    expect(
      (await describeVideoChange(video, video, { internalReviewerIds: [], clientReviewerIds: [] }))
        .summary,
    ).toBe('Đổi người duyệt nội bộ và khách của "IMG_7402"');
  });

  it("tells archiving from restoring, which one action could not", async () => {
    const archived = await describeVideoChange(video, video, { lifecycleStatus: "archived" });
    expect(archived.action).toBe("video.archived");
    expect(archived.summary).toBe('Lưu trữ "IMG_7402"');

    // Both used to arrive as `video.archived`, saying "Set X to active" — a
    // line that reads as an archive at a glance and is the opposite of one.
    const restored = await describeVideoChange(video, video, { lifecycleStatus: "active" });
    expect(restored.action).toBe("video.restored");
    expect(restored.summary).toBe('Khôi phục "IMG_7402"');
  });
});
