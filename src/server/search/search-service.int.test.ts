import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { makeVersion, makeVideo } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  videosCollection,
  type ProjectDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { escapeRegex, searchEverything } from "@/server/search/search-service";

/**
 * Search, as a listing that has to obey the same visibility rules as the rest.
 *
 * Search is the easiest place to leak: it crosses every project in a workspace
 * in one query, so a filter applied anywhere but in the query itself is a title
 * handed to someone who cannot open the thing it names.
 */

describe("workspace search", () => {
  let owner: TestOwner;
  let alpha: ProjectDocument;
  let beta: ProjectDocument;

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
    alpha = await makeProject(owner.userId, "Alpha Campaign");
    beta = await makeProject(owner.userId, "Beta Campaign");
  });

  /** A video whose current version sits at the given workflow status. */
  async function videoAt(
    project: ProjectDocument,
    title: string,
    status: VideoVersionWorkflowStatus,
  ) {
    const video = await makeVideo(project, { createdBy: owner.userId, title });
    const version = await makeVersion(project, video, {
      uploadedBy: owner.userId,
      workflowStatus: status,
    });

    return { video, version };
  }

  const search = (query: string, overrides: Partial<Parameters<typeof searchEverything>[0]> = {}) =>
    searchEverything({
      query,
      projectScope: "all",
      clientOnlyProjectIds: new Set(),
      ...overrides,
    });

  it("escapes a query so it cannot act as a regular expression", () => {
    expect(escapeRegex("a.b*c")).toBe("a\\.b\\*c");
  });

  it("treats regex metacharacters as literal text", async () => {
    await videoAt(alpha, "Hero cut", "draft");

    // Without escaping, ".*" would match everything.
    const results = await search(".*");
    expect(results.assets).toHaveLength(0);
  });

  it("finds a video by title and links to its review screen", async () => {
    const { video } = await videoAt(alpha, "Hero cut v final", "draft");

    const results = await search("hero");
    expect(results.assets).toHaveLength(1);
    expect(results.assets[0]).toMatchObject({
      id: video._id.toHexString(),
      projectId: alpha._id.toHexString(),
      displayName: "Hero cut v final",
    });
  });

  it("says which project a hit is in, what it is, and where it stands", async () => {
    // A result list crosses every project at once, so a row that carries only
    // a title cannot be read: two projects can hold a "Hero cut", and knowing
    // whether one is a script still in draft is the whole use of the row.
    const { video } = await videoAt(alpha, "Hero cut v final", "pending_internal_review");

    const results = await search("hero");
    expect(results.assets[0]).toMatchObject({
      id: video._id.toHexString(),
      projectName: "Alpha Campaign",
      kind: "video",
      workflowStatus: "pending_internal_review",
    });
  });

  it("returns one row per video, not one per version", async () => {
    const { video } = await videoAt(alpha, "Hero cut", "draft");
    // A second and third revision of the same content.
    await makeVersion(alpha, video, { uploadedBy: owner.userId, versionNumber: 2 });
    await makeVersion(alpha, video, { uploadedBy: owner.userId, versionNumber: 3 });

    const results = await search("hero");
    expect(results.assets).toHaveLength(1);
  });

  it("finds projects by name", async () => {
    const results = await search("campaign");
    expect(results.projects.map((project) => project.name).sort()).toEqual([
      "Alpha Campaign",
      "Beta Campaign",
    ]);
  });

  /* --- Visibility -------------------------------------------------------- */

  it("hides a project the viewer is not a member of", async () => {
    await videoAt(beta, "Secret trailer", "draft");

    const results = await search("secret", { projectScope: [alpha._id] });
    expect(results.assets).toHaveLength(0);
    expect(results.projects).toHaveLength(0);
  });

  it("returns nothing at all when the viewer has no projects", async () => {
    await videoAt(alpha, "Hero cut", "draft");

    const results = await search("hero", { projectScope: [] });
    expect(results).toEqual({ projects: [], assets: [] });
  });

  it("hides a draft title from a client-only member", async () => {
    await videoAt(alpha, "Hero cut draft", "draft");
    await videoAt(alpha, "Hero cut internal", "pending_internal_review");

    const results = await search("hero", {
      projectScope: [alpha._id],
      clientOnlyProjectIds: new Set([alpha._id.toHexString()]),
    });
    expect(results.assets).toHaveLength(0);
  });

  it("shows a client-visible video to a client-only member", async () => {
    await videoAt(alpha, "Hero cut for review", "pending_client_review");
    await videoAt(alpha, "Hero cut draft", "draft");

    const results = await search("hero", {
      projectScope: [alpha._id],
      clientOnlyProjectIds: new Set([alpha._id.toHexString()]),
    });
    expect(results.assets.map((asset) => asset.displayName)).toEqual(["Hero cut for review"]);
  });

  it("applies the client rule per project, not workspace-wide", async () => {
    await videoAt(alpha, "Hero alpha", "draft");
    await videoAt(beta, "Hero beta", "draft");

    // A client in alpha, but a full member of beta.
    const results = await search("hero", {
      projectScope: [alpha._id, beta._id],
      clientOnlyProjectIds: new Set([alpha._id.toHexString()]),
    });
    expect(results.assets.map((asset) => asset.displayName)).toEqual(["Hero beta"]);
  });

  it("skips a video whose current version is missing", async () => {
    await makeVideo(alpha, { createdBy: owner.userId, title: "Hero placeholder" });

    const results = await search("hero");
    expect(results.assets).toHaveLength(0);
  });

  it("ignores archived videos", async () => {
    const { video } = await videoAt(alpha, "Hero cut", "draft");
    const videos = await videosCollection();
    await videos.updateOne({ _id: video._id }, { $set: { lifecycleStatus: "archived" } });

    const results = await search("hero");
    expect(results.assets).toHaveLength(0);
  });

  it("returns nothing for a blank query", async () => {
    await videoAt(alpha, "Hero cut", "draft");
    expect(await search("   ")).toEqual({ projects: [], assets: [] });
  });
});
