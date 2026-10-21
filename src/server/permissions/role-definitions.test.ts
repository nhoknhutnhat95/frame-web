import { describe, expect, it } from "vitest";
import {
  capabilitiesForProjectRole,
  isClientOnly,
  PROJECT_ROLES,
  unionProjectCapabilities,
  type Capability,
} from "@/server/permissions/role-definitions";
import type { ProjectRole } from "@/server/db/collections";

/**
 * The matrix is asserted role by role. A capability widened by accident should
 * fail here rather than ship.
 */
const EXPECTED: Record<Capability, ProjectRole[]> = {
  "project.view": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "project.update": ["project_admin"],
  "project.archive": ["project_admin"],
  "project.delete": ["project_admin"],
  // Everybody in the project, the client reviewer included: they are a member
  // of it, and who else is on it is not the internal material they are kept
  // from. Changing the roster is the next entry, and stays the admin's.
  "project.members.view": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "project.members.manage": ["project_admin"],
  "project.settings.manage": ["project_admin"],

  "video.create": ["project_admin", "content_creator"],
  "video.view": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "video.updateMetadata": ["project_admin", "content_creator"],
  "video.archive": ["project_admin"],
  "video.deleteOwnDraft": ["project_admin", "content_creator"],
  // An opinion, so everyone who may leave one gets it — including the client,
  // whose score is the whole point. A plain viewer is read-only and does not.
  "video.rate": ["project_admin", "content_creator", "internal_reviewer", "client_reviewer"],
  "version.upload": ["project_admin", "content_creator"],
  "version.viewInternal": ["project_admin", "content_creator", "internal_reviewer", "viewer"],
  "version.viewClientVisible": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],

  // Everybody. Filing is how people find their way back to something, and the
  // person who needs to find it is not always the one who may rename it.
  "tag.assign": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "tag.manage": ["project_admin"],

  "folder.manage": ["project_admin", "content_creator"],

  "review.internalDecision": ["project_admin", "internal_reviewer"],
  // The project's admin too, in the client's place (D144).
  "review.clientDecision": ["project_admin", "client_reviewer"],
  "review.reissueRequest": ["project_admin"],
  "review.override": ["project_admin"],

  "comment.internal": ["project_admin", "content_creator", "internal_reviewer"],
  "comment.client": ["client_reviewer"],
  "comment.moderateAny": ["project_admin"],

  "share.view": ["project_admin", "content_creator"],
  "share.manage": ["project_admin", "content_creator"],

  "activity.viewInternal": ["project_admin", "content_creator", "internal_reviewer", "viewer"],
  "activity.viewClient": ["client_reviewer"],
  "notification.receiveInternal": ["project_admin", "content_creator", "internal_reviewer"],
};

describe("project role capabilities", () => {
  it.each(Object.entries(EXPECTED) as Array<[Capability, ProjectRole[]]>)(
    "grants %s to exactly the expected project roles",
    (capability, allowedRoles) => {
      for (const role of PROJECT_ROLES) {
        expect(capabilitiesForProjectRole(role).has(capability), `${role} -> ${capability}`).toBe(
          allowedRoles.includes(role),
        );
      }
    },
  );

  it("never lets a client reviewer see internal material", () => {
    const client = capabilitiesForProjectRole("client_reviewer");
    expect(client.has("version.viewInternal")).toBe(false);
    expect(client.has("comment.internal")).toBe(false);
    expect(client.has("activity.viewInternal")).toBe(false);
    expect(client.has("notification.receiveInternal")).toBe(false);
  });

  it("never lets a client reviewer change content or membership", () => {
    const client = capabilitiesForProjectRole("client_reviewer");
    for (const capability of [
      "version.upload",
      "tag.manage",
      "video.create",
      "video.updateMetadata",
      "project.members.manage",
      "tag.manage",
      "review.internalDecision",
      "review.override",
    ] as Capability[]) {
      expect(client.has(capability), capability).toBe(false);
    }
  });

  it("lets every role read the roster and only an admin change it", () => {
    // The pair that used to be one capability. Hiding the roster in order to
    // hide it from the client cost everybody the answer to "who else is on
    // this", which is not administration; the client is now told as well, and
    // what they are kept from is asserted right below.
    for (const role of PROJECT_ROLES) {
      const capabilities = capabilitiesForProjectRole(role);
      expect(capabilities.has("project.members.view"), role).toBe(true);
      expect(capabilities.has("project.members.manage"), role).toBe(role === "project_admin");
    }
  });

  it("keeps internal decisions away from creators and viewers", () => {
    expect(capabilitiesForProjectRole("content_creator").has("review.internalDecision")).toBe(
      false,
    );
    expect(capabilitiesForProjectRole("viewer").has("review.internalDecision")).toBe(false);
  });

  it("gives a viewer nothing to write but the label it files something under", () => {
    const viewer = capabilitiesForProjectRole("viewer");
    const writes = [...viewer].filter(
      (capability) => !capability.endsWith(".view") && !capability.startsWith("activity."),
    );
    // Tagging is the one exception, and a deliberate one: a viewer who cannot
    // file what they are reading cannot find it again. It touches no content —
    // making, renaming and archiving the tags themselves stay elsewhere.
    expect(writes.filter((c) => !c.startsWith("version.view"))).toEqual(["tag.assign"]);
  });

  it("makes project_admin a superset of creator and internal reviewer", () => {
    const admin = capabilitiesForProjectRole("project_admin");
    for (const role of ["content_creator", "internal_reviewer", "viewer"] as ProjectRole[]) {
      for (const capability of capabilitiesForProjectRole(role)) {
        expect(admin.has(capability), `project_admin should allow ${capability}`).toBe(true);
      }
    }
  });

  it("lets a project admin decide in the client's place, and nothing else of theirs", () => {
    // Deciding at the client's stage is the admin's too (D144). The client's
    // thread and the client's view of the activity are not, so the client
    // reviewer role stays distinct and client-only filtering still works.
    const admin = capabilitiesForProjectRole("project_admin");
    expect(admin.has("review.clientDecision")).toBe(true);
    expect(admin.has("comment.client")).toBe(false);
    expect(admin.has("activity.viewClient")).toBe(false);
  });
});

describe("unionProjectCapabilities", () => {
  it("returns nothing for no roles", () => {
    expect(unionProjectCapabilities([]).size).toBe(0);
  });

  it("unions the capabilities of every role held", () => {
    const both = unionProjectCapabilities(["content_creator", "internal_reviewer"]);
    // From creator...
    expect(both.has("version.upload")).toBe(true);
    // ...and from reviewer, which is how one person covers both on a small team.
    expect(both.has("review.internalDecision")).toBe(true);
  });

  it("lets a creator who is also a client reviewer hold both sets", () => {
    const both = unionProjectCapabilities(["content_creator", "client_reviewer"]);
    expect(both.has("version.upload")).toBe(true);
    expect(both.has("review.clientDecision")).toBe(true);
    // Internal viewing still comes from the creator role.
    expect(both.has("version.viewInternal")).toBe(true);
  });
});

describe("isClientOnly", () => {
  it("is true only when every role is client_reviewer", () => {
    expect(isClientOnly(["client_reviewer"])).toBe(true);
    expect(isClientOnly(["client_reviewer", "client_reviewer"])).toBe(true);
    expect(isClientOnly(["client_reviewer", "viewer"])).toBe(false);
    expect(isClientOnly(["viewer"])).toBe(false);
    expect(isClientOnly([])).toBe(false);
  });
});
