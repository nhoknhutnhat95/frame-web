import { describe, expect, it } from "vitest";
import { describeTagChange, listed, namedRoles } from "@/server/activity/wording";

/**
 * How the logs say things.
 *
 * Neither the activity feed nor the audit log stores anything but the sentence
 * it was handed — no old values, no field names. The wording *is* the record,
 * so what it leaves out is gone.
 */

describe("listing things a person will read", () => {
  it("joins with a conjunction rather than commas throughout", () => {
    expect(listed([])).toBe("");
    expect(listed(["Hero"])).toBe("Hero");
    expect(listed(["Hero", "Teaser"])).toBe("Hero and Teaser");
    expect(listed(["Hero", "Teaser", "Cutdown"])).toBe("Hero, Teaser and Cutdown");
  });
});

describe("naming roles", () => {
  it("uses the words the screens use, not the keys the database stores", () => {
    expect(namedRoles(["content_creator"])).toBe("Content creator");
    expect(namedRoles(["project_admin", "internal_reviewer"])).toBe(
      "Project admin and Internal reviewer",
    );
  });

  it("says so out loud when somebody is left holding none", () => {
    // "Changed Chris from Content creator to" is a sentence that stops in the
    // middle, and the empty case is exactly when a reader is looking hardest.
    expect(namedRoles([])).toBe("no roles");
  });
});

describe("describing a change to a tag", () => {
  const tag = { name: "Hero", color: "violet" };

  it("names both sides of a rename", () => {
    expect(describeTagChange(tag, { name: "Hero cut", color: "violet" })).toBe(
      'Renamed the tag "Hero" to "Hero cut"',
    );
  });

  it("says which colour it became", () => {
    expect(describeTagChange(tag, { name: "Hero", color: "amber" })).toBe(
      'Recoloured the tag "Hero" amber',
    );
  });

  it("says both when both changed", () => {
    expect(describeTagChange(tag, { name: "Hero cut", color: "amber" })).toBe(
      'Renamed the tag "Hero" to "Hero cut" and recoloured it amber',
    );
  });

  it("does not claim an edit that did not happen", () => {
    expect(describeTagChange(tag, tag)).toBe('Left the tag "Hero" as it was');
  });
});
