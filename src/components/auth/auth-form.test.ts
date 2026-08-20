import { describe, expect, it } from "vitest";
import { safeRedirect } from "@/components/auth/auth-form";

/**
 * Where a sign-in sends you afterwards.
 *
 * The `next` parameter exists so an invitation link survives signing in. It is
 * also the classic open-redirect hole: land on a real sign-in page, hand over
 * real credentials, get forwarded somewhere else entirely. Only a path inside
 * this app is followed.
 */

describe("post sign-in redirect", () => {
  it("follows a path within the app", () => {
    expect(safeRedirect("/invitations/abc")).toBe("/invitations/abc");
    expect(safeRedirect("/w/demo/projects/123?tab=members")).toBe(
      "/w/demo/projects/123?tab=members",
    );
  });

  it("falls back home when nothing was asked for", () => {
    expect(safeRedirect(null)).toBe("/home");
    expect(safeRedirect("")).toBe("/home");
  });

  it("refuses another origin", () => {
    for (const hostile of [
      "https://evil.test/steal",
      "http://evil.test",
      "//evil.test",
      "//evil.test/path",
      "javascript:alert(1)",
      "evil.test",
    ]) {
      expect(safeRedirect(hostile), hostile).toBe("/home");
    }
  });
});
