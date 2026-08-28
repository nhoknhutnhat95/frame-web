import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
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
  foldersCollection,
  videosCollection,
  type FolderDocument,
  type ProjectDocument,
} from "@/server/db/collections";
import {
  breadcrumbFor,
  createFolder,
  deleteFolder,
  folderTree,
  listFolders,
  MAX_FOLDER_DEPTH,
  moveFolder,
  moveVideos,
  renameFolder,
} from "@/server/folders/folder-service";
import { listVideos } from "@/server/videos/video-service";
import { AppError } from "@/lib/errors";

/**
 * The folder tree.
 *
 * Every folder carries its whole ancestor chain, which makes reads cheap and
 * writes the risky part: a move has to rewrite that chain for everything
 * underneath, and getting it wrong leaves folders that are unreachable from
 * the root while still existing. These tests are mostly about the chain.
 */

describe("project folders", () => {
  let owner: TestOwner;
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
    owner = await makeOwner();
    project = await makeProject(owner.userId);
  });

  const make = (name: string, parent: FolderDocument | null = null) =>
    createFolder({ project, name, parent, createdBy: owner.userId });

  const reload = async (folder: FolderDocument) =>
    (await foldersCollection()).findOne({ _id: folder._id });

  describe("creating", () => {
    it("puts a folder at the root with no ancestors", async () => {
      const folder = await make("Locations");
      expect(folder.parentFolderId).toBeNull();
      expect(folder.ancestorIds).toEqual([]);
    });

    it("records the whole chain, not just the parent", async () => {
      const a = await make("A");
      const b = await make("B", a);
      const c = await make("C", b);

      expect(c.parentFolderId).toEqual(b._id);
      expect(c.ancestorIds.map(String)).toEqual([a._id, b._id].map(String));
    });

    it("collapses whitespace so two names cannot look alike", async () => {
      const folder = await make("  Pre   Production  ");
      expect(folder.name).toBe("Pre Production");
    });

    it("refuses a second folder of the same name beside the first", async () => {
      await make("Locations");
      await expect(make("Locations")).rejects.toThrow(AppError);
    });

    it("treats a name differing only in case as the same name", async () => {
      await make("Locations");
      await expect(make("LOCATIONS")).rejects.toThrow(AppError);
    });

    it("allows the same name in a different folder", async () => {
      const a = await make("A");
      const b = await make("B");
      await make("Shots", a);
      await expect(make("Shots", b)).resolves.toBeTruthy();
    });

    it("still refuses a duplicate on a database with no unique index", async () => {
      // The E2E database was exactly this: dropped and never re-indexed, so
      // the constraint the index enforces was simply absent. The rule has to
      // hold in code too, not only in the schema.
      const folders = await foldersCollection();
      await folders.dropIndex("folders_unique_name").catch(() => {});
      try {
        await make("Locations");
        await expect(make("LOCATIONS")).rejects.toThrow(AppError);
      } finally {
        await folders.createIndex(
          { projectId: 1, parentFolderId: 1, name: 1 },
          { name: "folders_unique_name", unique: true, collation: { locale: "en", strength: 2 } },
        );
      }
    });

    it("refuses a name that would read as a path", async () => {
      await expect(make("a/b")).rejects.toThrow(AppError);
      await expect(make("..")).rejects.toThrow(AppError);
    });

    it("stops nesting at the depth limit", async () => {
      let parent: FolderDocument | null = null;
      for (let depth = 0; depth < MAX_FOLDER_DEPTH; depth += 1) {
        parent = await make(`Level ${depth}`, parent);
      }
      await expect(make("One too deep", parent)).rejects.toThrow(AppError);
    });
  });

  describe("renaming", () => {
    it("keeps the folder where it is", async () => {
      const parent = await make("Parent");
      const child = await make("Child", parent);
      const renamed = await renameFolder(child, "Renamed");

      expect(renamed.name).toBe("Renamed");
      expect((await reload(child))?.parentFolderId).toEqual(parent._id);
    });

    it("refuses a name already taken beside it", async () => {
      await make("A");
      const b = await make("B");
      await expect(renameFolder(b, "A")).rejects.toThrow(AppError);
    });
  });

  describe("moving", () => {
    it("rewrites the ancestor chain of everything it carries", async () => {
      const source = await make("Source");
      const moving = await make("Moving", source);
      const deep = await make("Deep", moving);
      const destination = await make("Destination");

      await moveFolder(moving, destination);

      expect((await reload(moving))?.ancestorIds.map(String)).toEqual([String(destination._id)]);
      expect((await reload(deep))?.ancestorIds.map(String)).toEqual(
        [destination._id, moving._id].map(String),
      );
      // The chain still leads back to the root, which is what makes it findable.
      expect((await reload(deep))?.parentFolderId).toEqual(moving._id);
    });

    it("moves a folder back to the root", async () => {
      const parent = await make("Parent");
      const child = await make("Child", parent);
      const deep = await make("Deep", child);

      await moveFolder(child, null);

      expect((await reload(child))?.parentFolderId).toBeNull();
      expect((await reload(child))?.ancestorIds).toEqual([]);
      expect((await reload(deep))?.ancestorIds.map(String)).toEqual([String(child._id)]);
    });

    it("refuses to put a folder inside itself", async () => {
      const folder = await make("Folder");
      await expect(moveFolder(folder, folder)).rejects.toThrow(AppError);
    });

    it("refuses to put a folder inside its own descendant", async () => {
      const parent = await make("Parent");
      const child = await make("Child", parent);
      const grandchild = await make("Grandchild", child);

      // This is the move that would orphan the whole branch from the root.
      await expect(moveFolder(parent, grandchild)).rejects.toThrow(AppError);
      expect((await reload(parent))?.parentFolderId).toBeNull();
    });

    it("refuses a move that would push its deepest child past the limit", async () => {
      // A two-deep stack, and a destination already near the floor.
      const top = await make("Top");
      await make("Under top", top);

      let parent: FolderDocument | null = null;
      for (let depth = 0; depth < MAX_FOLDER_DEPTH - 1; depth += 1) {
        parent = await make(`Deep ${depth}`, parent);
      }

      await expect(moveFolder(top, parent)).rejects.toThrow(AppError);
      expect((await reload(top))?.parentFolderId).toBeNull();
    });

    it("refuses to land beside a folder of the same name", async () => {
      const destination = await make("Destination");
      await make("Shots", destination);
      const source = await make("Source");
      const shots = await make("Shots", source);

      await expect(moveFolder(shots, destination)).rejects.toThrow(AppError);
    });
  });

  describe("deleting", () => {
    it("lifts child folders up one level rather than destroying them", async () => {
      const parent = await make("Parent");
      const doomed = await make("Doomed", parent);
      const survivor = await make("Survivor", doomed);
      const deep = await make("Deep", survivor);

      const lifted = await deleteFolder(doomed);

      expect(lifted.movedFolders).toBe(1);
      expect(await reload(doomed)).toBeNull();
      expect((await reload(survivor))?.parentFolderId).toEqual(parent._id);
      expect((await reload(survivor))?.ancestorIds.map(String)).toEqual([String(parent._id)]);
      expect((await reload(deep))?.ancestorIds.map(String)).toEqual(
        [parent._id, survivor._id].map(String),
      );
    });

    it("lifts videos out instead of deleting them", async () => {
      const folder = await make("Folder");
      const video = await makeVideo(project, { createdBy: owner.userId });
      await moveVideos(project._id, [video._id], folder);

      const lifted = await deleteFolder(folder);

      expect(lifted.movedVideos).toBe(1);
      const videos = await videosCollection();
      const after = await videos.findOne({ _id: video._id });
      expect(after?.folderId).toBeNull();
      expect(after?.lifecycleStatus).toBe("active");
    });

    it("suffixes rather than failing when a lifted name is already taken", async () => {
      const parent = await make("Parent");
      await make("Shots", parent);
      const doomed = await make("Doomed", parent);
      const clashing = await make("Shots", doomed);

      await deleteFolder(doomed);

      const survivor = await reload(clashing);
      expect(survivor?.parentFolderId).toEqual(parent._id);
      expect(survivor?.name).toBe("Shots (2)");
    });
  });

  describe("listing a level", () => {
    const posterUrlFor = (assetId: ObjectId) => `/api/assets/${assetId.toHexString()}/poster`;

    async function videoIn(folder: FolderDocument | null, title: string) {
      const video = await makeVideo(project, { createdBy: owner.userId, title });
      await makeVersion(project, video, { uploadedBy: owner.userId });
      if (folder) await moveVideos(project._id, [video._id], folder);
      return (await (await videosCollection()).findOne({ _id: video._id }))!;
    }

    it("counts direct children only, folders and videos alike", async () => {
      const folder = await make("Folder");
      await make("Child", folder);
      await videoIn(folder, "Direct");
      const nested = await make("Nested", folder);
      await videoIn(nested, "Indirect");

      const [dto] = await listFolders({
        projectId: project._id,
        parentFolderId: null,
        visibleVideoIds: (await (await videosCollection()).find({}).toArray()).map((v) => v._id),
        posterUrlFor,
      });

      // Two child folders and one video sitting directly inside.
      expect(dto.itemCount).toBe(3);
    });

    it("sums bytes from the whole subtree, not just the top", async () => {
      const folder = await make("Folder");
      const nested = await make("Nested", folder);
      await videoIn(folder, "Top");
      await videoIn(nested, "Deep");

      const [dto] = await listFolders({
        projectId: project._id,
        parentFolderId: null,
        visibleVideoIds: (await (await videosCollection()).find({}).toArray()).map((v) => v._id),
        posterUrlFor,
      });

      // Both versions, at 1024 bytes each: the nested one counts too.
      expect(dto.byteSize).toBe(2048);
    });

    it("reports nothing for content the viewer may not see", async () => {
      const folder = await make("Folder");
      await videoIn(folder, "Hidden");

      // The list a client reviewer would get for a folder of internal drafts.
      const [dto] = await listFolders({
        projectId: project._id,
        parentFolderId: null,
        visibleVideoIds: [],
        posterUrlFor,
      });

      expect(dto.itemCount).toBe(0);
      expect(dto.byteSize).toBe(0);
      expect(dto.previewPosterUrls).toEqual([]);
    });
  });

  describe("the path and the tree", () => {
    it("reads the breadcrumb outermost first", async () => {
      const a = await make("A");
      const b = await make("B", a);
      const c = await make("C", b);

      expect((await breadcrumbFor(c)).map((crumb) => crumb.name)).toEqual(["A", "B", "C"]);
    });

    it("has no breadcrumb at the root", async () => {
      expect(await breadcrumbFor(null)).toEqual([]);
    });

    it("flattens the tree depth first, so a picker reads as a tree", async () => {
      const a = await make("A");
      await make("A2", a);
      await make("A1", a);
      await make("B");

      expect((await folderTree(project._id)).map((folder) => folder.name)).toEqual([
        "A",
        "A1",
        "A2",
        "B",
      ]);
    });
  });

  describe("videos inside folders", () => {
    it("lists a folder's videos without the ones outside it", async () => {
      const folder = await make("Folder");
      const inside = await makeVideo(project, { createdBy: owner.userId, title: "Inside" });
      await makeVideo(project, { createdBy: owner.userId, title: "Outside" });
      await moveVideos(project._id, [inside._id], folder);

      const inFolder = await listVideos({ projectId: project._id, folderId: folder._id });
      expect(inFolder.items.map((video) => video.title)).toEqual(["Inside"]);

      const atRoot = await listVideos({ projectId: project._id, folderId: null });
      expect(atRoot.items.map((video) => video.title)).toEqual(["Outside"]);
    });

    it("keeps a video written before folders existed at the root", async () => {
      const video = await makeVideo(project, { createdBy: owner.userId, title: "Legacy" });
      // Exactly what a pre-folders row looks like: no folderId field at all.
      await (await videosCollection()).updateOne({ _id: video._id }, { $unset: { folderId: "" } });

      const atRoot = await listVideos({ projectId: project._id, folderId: null });
      expect(atRoot.items.map((item) => item.title)).toEqual(["Legacy"]);
    });

    it("lists every folder at once when no folder is named", async () => {
      const folder = await make("Folder");
      const inside = await makeVideo(project, { createdBy: owner.userId, title: "Inside" });
      await makeVideo(project, { createdBy: owner.userId, title: "Outside" });
      await moveVideos(project._id, [inside._id], folder);

      const everywhere = await listVideos({ projectId: project._id });
      expect(everywhere.items.map((video) => video.title).sort()).toEqual(["Inside", "Outside"]);
    });

    it("moves a video back to the root", async () => {
      const folder = await make("Folder");
      const video = await makeVideo(project, { createdBy: owner.userId });
      await moveVideos(project._id, [video._id], folder);
      await moveVideos(project._id, [video._id], null);

      const atRoot = await listVideos({ projectId: project._id, folderId: null });
      expect(atRoot.items).toHaveLength(1);
    });

    it("ignores ids belonging to another project", async () => {
      const other = await makeProject(owner.userId, "Other");
      const stranger = await makeVideo(other, { createdBy: owner.userId });
      const folder = await make("Folder");

      const moved = await moveVideos(project._id, [stranger._id], folder);

      expect(moved).toBe(0);
      const videos = await videosCollection();
      expect((await videos.findOne({ _id: stranger._id }))?.folderId ?? null).toBeNull();
    });
  });

  /**
   * The order a level of the tree comes back in.
   *
   * Folders and assets sit on the same board, so they have to agree about the
   * alphabet or the screen reads as two lists that were sorted by different
   * rules. Mongo's default is bytes: capitals first, then lowercase, then every
   * Vietnamese letter after the whole of ASCII.
   */
  describe("the order a level comes back in", () => {
    it("reads as a Vietnamese alphabet rather than as bytes", async () => {
      for (const name of ["Zebra", "apple", "Ánh", "IMG_7402", "đá", "Bình", "Ăn"]) {
        await make(name);
      }

      const level = await listFolders({
        projectId: project._id,
        parentFolderId: null,
        visibleVideoIds: [],
        posterUrlFor: (assetId) => `/api/assets/${assetId.toHexString()}/poster`,
      });

      expect(level.map((folder) => folder.name)).toEqual([
        "Ánh",
        "apple",
        "Ăn",
        "Bình",
        "đá",
        "IMG_7402",
        "Zebra",
      ]);
    });
  });
});
