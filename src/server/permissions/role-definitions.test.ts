import { describe, expect, it } from "vitest";
import {
  capabilitiesForProjectRole,
  capabilitiesForWorkspaceRole,
  isClientOnly,
  isWorkspaceAdminRole,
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
  "workspace.view": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "workspace.manage": [],
  "workspace.members.manage": [],

  "project.create": [],
  "project.view": [
    "project_admin",
    "content_creator",
    "internal_reviewer",
    "client_reviewer",
    "viewer",
  ],
  "project.update": ["project_admin"],
  "project.archive": ["project_admin"],
  "project.delete": [],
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

  "tag.assign": ["project_admin", "content_creator"],
  "tag.manage": ["project_admin"],

  "folder.manage": ["project_admin", "content_creator"],

  "review.submitInternal": ["project_admin", "content_creator"],
  "review.internalDecision": ["project_admin", "internal_reviewer"],
  "review.clientDecision": ["client_reviewer"],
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
      "video.create",
      "video.updateMetadata",
      "project.members.manage",
      "tag.manage",
      "review.submitInternal",
      "review.internalDecision",
      "review.override",
    ] as Capability[]) {
      expect(client.has(capability), capability).toBe(false);
    }
  });

  it("keeps internal decisions away from creators and viewers", () => {
    expect(capabilitiesForProjectRole("content_creator").has("review.internalDecision")).toBe(
      false,
    );
    expect(capabilitiesForProjectRole("viewer").has("review.internalDecision")).toBe(false);
  });

  it("gives a viewer no write capability at all", () => {
    const viewer = capabilitiesForProjectRole("viewer");
    const writes = [...viewer].filter(
      (capability) => !capability.endsWith(".view") && !capability.startsWith("activity."),
    );
    expect(writes.filter((c) => !c.startsWith("version.view"))).toEqual([]);
  });

  it("makes project_admin a superset of creator and internal reviewer", () => {
    const admin = capabilitiesForProjectRole("project_admin");
    for (const role of ["content_creator", "internal_reviewer", "viewer"] as ProjectRole[]) {
      for (const capability of capabilitiesForProjectRole(role)) {
        expect(admin.has(capability), `project_admin should allow ${capability}`).toBe(true);
      }
    }
  });

  it("does not fold client_reviewer into project_admin's client-only view", () => {
    // A project admin can act for a client when overriding, but the client
    // reviewer role itself stays distinct so client-only filtering still works.
    expect(capabilitiesForProjectRole("project_admin").has("review.clientDecision")).toBe(false);
  });
});

describe("workspace role capabilities", () => {
  it("gives owner and admin the administration capabilities", () => {
    for (const role of ["workspace_owner", "workspace_admin"] as const) {
      const capabilities = capabilitiesForWorkspaceRole(role);
      expect(capabilities.has("workspace.members.manage")).toBe(true);
      expect(capabilities.has("project.create")).toBe(true);
      expect(capabilities.has("review.override")).toBe(true);
    }
  });

  it("gives a plain workspace member nothing beyond seeing the workspace", () => {
    const member = capabilitiesForWorkspaceRole("workspace_member");
    expect([...member]).toEqual(["workspace.view"]);
  });

  it("maps legacy MVP roles onto sensible Phase 2 equivalents", () => {
    expect(capabilitiesForWorkspaceRole("owner").has("workspace.members.manage")).toBe(true);
    expect(capabilitiesForWorkspaceRole("editor").has("version.upload")).toBe(true);
    expect(capabilitiesForWorkspaceRole("commenter").has("review.internalDecision")).toBe(true);
    expect(capabilitiesForWorkspaceRole("viewer").has("version.upload")).toBe(false);
  });

  it("identifies which workspace roles administer the workspace", () => {
    expect(isWorkspaceAdminRole("workspace_owner")).toBe(true);
    expect(isWorkspaceAdminRole("workspace_admin")).toBe(true);
    expect(isWorkspaceAdminRole("workspace_member")).toBe(false);
    expect(isWorkspaceAdminRole("viewer")).toBe(false);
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
    // ...and from reviewer, which is what makes the self-approval guard matter.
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
