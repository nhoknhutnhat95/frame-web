import { describe, expect, it } from "vitest";
import { planDirectoryUpload, splitPath } from "@/lib/directory-upload";

/**
 * Rebuilding a directory from what the picker hands back.
 *
 * The failure this guards against is quiet: a file placed in the wrong folder
 * looks like a successful upload, and nobody finds out until they go looking
 * for it.
 */

function fileAt(path: string, type = "video/mp4"): File {
  const name = path.split("/").pop() ?? path;
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

const isVideo = (file: File) => file.type === "video/mp4" || file.type === "video/webm";

describe("planning a directory upload", () => {
  it("names the folder that was picked", () => {
    const plan = planDirectoryUpload([fileAt("Rushes/a.mp4")], isVideo);
    expect(plan.folderPaths).toEqual(["Rushes"]);
    expect(plan.files).toEqual([{ file: expect.anything(), folderPath: "Rushes" }]);
  });

  it("creates parents before children", () => {
    const plan = planDirectoryUpload(
      [fileAt("Rushes/Day 2/Cam B/a.mp4"), fileAt("Rushes/b.mp4")],
      isVideo,
    );
    // Every prefix exists, and never after something it has to contain.
    expect(plan.folderPaths).toEqual(["Rushes", "Rushes/Day 2", "Rushes/Day 2/Cam B"]);
  });

  it("does not invent folders for directories holding nothing to upload", () => {
    const plan = planDirectoryUpload(
      [fileAt("Rushes/a.mp4"), fileAt("Rushes/Stills/photo.jpg", "image/jpeg")],
      isVideo,
    );
    expect(plan.folderPaths).toEqual(["Rushes"]);
    expect(plan.skipped).toBe(1);
  });

  it("still counts a directory that only holds a video deep inside", () => {
    const plan = planDirectoryUpload([fileAt("A/B/C/deep.mp4")], isVideo);
    expect(plan.folderPaths).toEqual(["A", "A/B", "A/B/C"]);
  });

  it("puts a loose file at the top rather than in a folder", () => {
    // What a plain multi-file pick looks like: no relative path at all.
    const plan = planDirectoryUpload([new File(["x"], "loose.mp4", { type: "video/mp4" })], isVideo);
    expect(plan.folderPaths).toEqual([]);
    expect(plan.files[0].folderPath).toBe("");
  });

  it("reports what it left behind", () => {
    const plan = planDirectoryUpload(
      [fileAt("A/a.mp4"), fileAt("A/notes.txt", "text/plain"), fileAt("A/cover.png", "image/png")],
      isVideo,
    );
    expect(plan.files).toHaveLength(1);
    expect(plan.skipped).toBe(2);
  });

  it("keeps folders with the same name under different parents apart", () => {
    const plan = planDirectoryUpload(
      [fileAt("Job/Day 1/Cam A/a.mp4"), fileAt("Job/Day 2/Cam A/b.mp4")],
      isVideo,
    );
    expect(plan.folderPaths).toContain("Job/Day 1/Cam A");
    expect(plan.folderPaths).toContain("Job/Day 2/Cam A");
    expect(plan.files.map((entry) => entry.folderPath)).toEqual([
      "Job/Day 1/Cam A",
      "Job/Day 2/Cam A",
    ]);
  });
});

describe("splitting a path", () => {
  it("separates the parent from the name", () => {
    expect(splitPath("A/B/C")).toEqual({ parentPath: "A/B", name: "C" });
    expect(splitPath("A")).toEqual({ parentPath: "", name: "A" });
  });
});
