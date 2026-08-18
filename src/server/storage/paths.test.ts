import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertAllowedExtension,
  assetDirectoryKey,
  chunkKey,
  keyToAbsolutePath,
  originalKey,
  posterKey,
  resolveWithinRoot,
  UnsafePathError,
  uploadSessionKey,
} from "@/server/storage/paths";
import { resolveExtension, sanitizeDisplayName } from "@/server/storage/sanitize";

const ROOT = path.resolve("/srv/media");
const WORKSPACE = "64b7f1a2c3d4e5f601020304";
const PROJECT = "64b7f1a2c3d4e5f601020305";
const ASSET = "64b7f1a2c3d4e5f601020306";

describe("resolveWithinRoot", () => {
  it("resolves a normal nested path", () => {
    expect(resolveWithinRoot(ROOT, "a", "b")).toBe(path.join(ROOT, "a", "b"));
  });

  it("blocks parent-directory traversal", () => {
    expect(() => resolveWithinRoot(ROOT, "..", "etc", "passwd")).toThrow(UnsafePathError);
    expect(() => resolveWithinRoot(ROOT, "a/../../b")).toThrow(UnsafePathError);
  });

  it("blocks absolute path injection", () => {
    expect(() => resolveWithinRoot(ROOT, path.resolve("/etc/passwd"))).toThrow(UnsafePathError);
  });
});

describe("storage keys", () => {
  it("builds an asset directory from ids only", () => {
    expect(assetDirectoryKey(WORKSPACE, PROJECT, ASSET)).toBe(
      `workspaces/${WORKSPACE}/projects/${PROJECT}/assets/${ASSET}`,
    );
  });

  it("builds original and poster keys", () => {
    expect(originalKey(WORKSPACE, PROJECT, ASSET, "mp4")).toMatch(/\/original\.mp4$/);
    expect(originalKey(WORKSPACE, PROJECT, ASSET, ".webm")).toMatch(/\/original\.webm$/);
    expect(posterKey(WORKSPACE, PROJECT, ASSET)).toMatch(/\/poster\.jpg$/);
  });

  it("rejects ids that are not ObjectIds", () => {
    expect(() => assetDirectoryKey("../../etc", PROJECT, ASSET)).toThrow(UnsafePathError);
    expect(() => assetDirectoryKey(WORKSPACE, "short", ASSET)).toThrow(UnsafePathError);
  });

  it("rejects extensions outside the whitelist", () => {
    expect(() => originalKey(WORKSPACE, PROJECT, ASSET, "exe")).toThrow(UnsafePathError);
    expect(() => assertAllowedExtension("sh")).toThrow(UnsafePathError);
    expect(assertAllowedExtension(".MP4")).toBe("mp4");
  });

  it("pads chunk indexes so they sort lexically", () => {
    expect(chunkKey(ASSET, 0)).toMatch(/000000\.part$/);
    expect(chunkKey(ASSET, 12)).toMatch(/000012\.part$/);
    expect(() => chunkKey(ASSET, -1)).toThrow(UnsafePathError);
    expect(() => chunkKey(ASSET, 1.5)).toThrow(UnsafePathError);
  });

  it("scopes upload sessions under tmp", () => {
    expect(uploadSessionKey(ASSET)).toBe(`tmp/uploads/${ASSET}`);
  });
});

describe("keyToAbsolutePath", () => {
  it("maps a POSIX key to a contained absolute path", () => {
    const key = originalKey(WORKSPACE, PROJECT, ASSET, "mp4");
    expect(keyToAbsolutePath(ROOT, key).startsWith(ROOT)).toBe(true);
  });

  it("rejects traversal, absolute keys and null bytes", () => {
    expect(() => keyToAbsolutePath(ROOT, "../../secret")).toThrow(UnsafePathError);
    expect(() => keyToAbsolutePath(ROOT, "/etc/passwd")).toThrow(UnsafePathError);
    expect(() => keyToAbsolutePath(ROOT, "C:/Windows/system32")).toThrow(UnsafePathError);
    expect(() => keyToAbsolutePath(ROOT, "a\0b")).toThrow(UnsafePathError);
    expect(() => keyToAbsolutePath(ROOT, "")).toThrow(UnsafePathError);
  });
});

describe("sanitizeDisplayName", () => {
  it("strips directory components", () => {
    expect(sanitizeDisplayName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeDisplayName("C:\\Users\\Admin\\clip.mp4")).toBe("clip.mp4");
  });

  it("replaces characters that are unsafe on any platform", () => {
    expect(sanitizeDisplayName("my<>:\"|?*clip.mp4")).toBe("my_______clip.mp4");
  });

  it("removes control characters", () => {
    expect(sanitizeDisplayName("clip\u0000\u001f.mp4")).toBe("clip.mp4");
  });

  it("falls back to a placeholder for empty or reserved names", () => {
    expect(sanitizeDisplayName("")).toBe("untitled");
    expect(sanitizeDisplayName("   ")).toBe("untitled");
    expect(sanitizeDisplayName("...")).toBe("untitled");
    expect(sanitizeDisplayName("CON")).toBe("untitled");
    expect(sanitizeDisplayName("nul.mp4")).toBe("untitled");
  });

  it("truncates very long names", () => {
    expect(sanitizeDisplayName("a".repeat(400)).length).toBe(200);
  });

  it("keeps ordinary names intact", () => {
    expect(sanitizeDisplayName("Final Cut v3.mp4")).toBe("Final Cut v3.mp4");
  });
});

describe("resolveExtension", () => {
  it("prefers the declared MIME type", () => {
    expect(resolveExtension("video/mp4", "clip.webm")).toBe("mp4");
    expect(resolveExtension("video/webm", "clip.mp4")).toBe("webm");
  });

  it("falls back to the file extension", () => {
    expect(resolveExtension("application/octet-stream", "clip.mp4")).toBe("mp4");
  });

  it("returns null when nothing is recognised", () => {
    expect(resolveExtension("video/x-matroska", "clip.mkv")).toBeNull();
  });
});
